use crate::{capture, config::AppSettings, selection, AppState};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{
    image::Image,
    ipc::{InvokeBody, Request, Response},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use uuid::Uuid;
use base64::Engine;

pub const OVERLAY_LABEL: &str = "screenshot";
const PIN_PREFIX: &str = "pin-";
const READY_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    pub id: u64,
    pub width: u32,
    pub height: u32,
    /// Monitor bounds in image pixels, relative to the captured virtual desktop.
    pub monitors: Vec<Rect>,
    pub windows: Vec<Rect>,
    pub initial: Option<Rect>,
    pub scale_factor: Option<f64>,
    pub cursor: Option<(i32, i32)>,
    pub select_hovered_window: bool,
}

struct Session {
    info: SessionInfo,
    origin: (i32, i32),
    rgba: Arc<Vec<u8>>,
    shown: bool,
    finishing: bool,
    edit_view: Option<Rect>,
    started: Instant,
}

struct PinImage {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    rgba: Vec<u8>,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PinInfo {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrCode {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub content: String,
}

#[derive(Default)]
pub struct ScreenshotState {
    busy: AtomicBool,
    next_id: AtomicU64,
    session: Mutex<Option<Session>>,
    hidden: Mutex<Vec<String>>,
    restore_hidden: AtomicBool,
    pins: Mutex<HashMap<String, PinImage>>,
    library: Mutex<()>,
    qr_results: Mutex<HashMap<String, Vec<QrCode>>>,
}

pub fn is_active(app: &AppHandle) -> bool {
    app.state::<ScreenshotState>().busy.load(Ordering::SeqCst)
}

/// Starts a capture session unless one is already running. `delay_ms` lets menus fade out first.
pub fn trigger(app: &AppHandle, delay_ms: u64) {
    if !cfg!(target_os = "windows") {
        return;
    }
    if app.state::<ScreenshotState>().busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = begin(&handle, delay_ms).await {
            eprintln!("[screenshot] {error}");
            end_session(&handle, None);
        }
    });
}

async fn begin(app: &AppHandle, delay_ms: u64) -> Result<(), String> {
    let started = Instant::now();
    let hide_windows = app.state::<AppState>().settings.lock().screenshot_hide_windows;
    let restore_hidden = app.state::<ScreenshotState>().restore_hidden.swap(false, Ordering::SeqCst);
    let hide_windows = hide_windows || restore_hidden;
    selection::set_capture_active(true);
    let mut hidden = Vec::new();
    if hide_windows {
        for (label, window) in app.webview_windows() {
            if label == OVERLAY_LABEL || label == "toolbar" || label.starts_with(PIN_PREFIX) {
                continue;
            }
            if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) && window.hide().is_ok() {
                hidden.push(label);
            }
        }
    }
    // Give the compositor time to remove hidden windows before reading the screen.
    let wait = if hidden.is_empty() { delay_ms } else { delay_ms.max(180) };
    *app.state::<ScreenshotState>().hidden.lock() = hidden;
    let (captured, overlay) = tokio::join!(
        async {
            if wait > 0 { tokio::time::sleep(Duration::from_millis(wait)).await; }
            tauri::async_runtime::spawn_blocking(move || {
                let capture_started = Instant::now();
                let cursor = capture::cursor_position();
                let image = capture::capture_screen()?;
                let capture_ms = capture_started.elapsed().as_millis();
                let windows = capture::window_rects(!hide_windows);
                eprintln!("[screenshot] capture_ms={capture_ms} geometry_ms={}", capture_started.elapsed().as_millis() - capture_ms);
                Ok::<_, String>((image, windows, cursor))
            }).await.map_err(|error| error.to_string())?
        },
        crate::window_lifecycle::overlay(app, OVERLAY_LABEL),
    );
    let (image, windows, cursor) = captured?;
    let overlay = overlay?;
    let monitors = app
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|monitor| Rect {
            x: monitor.position().x - image.x,
            y: monitor.position().y - image.y,
            width: monitor.size().width,
            height: monitor.size().height,
        })
        .collect();
    let windows = windows.into_iter().map(|(x, y, width, height)| Rect {
            x: x - image.x, y: y - image.y, width: width as u32, height: height as u32,
        }).collect();
    let state = app.state::<ScreenshotState>();
    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let cursor = cursor.and_then(|(x, y)| {
        let x = x - image.x; let y = y - image.y;
        (x >= 0 && y >= 0 && x < image.width as i32 && y < image.height as i32).then_some((x, y))
    });
    let select_hovered_window = !hide_windows;
    let info = SessionInfo { id, width: image.width, height: image.height, monitors, windows, initial: None, scale_factor: None, cursor, select_hovered_window };
    let origin = (image.x, image.y);
    *state.session.lock() = Some(Session { info: info.clone(), origin, rgba: Arc::new(image.rgba), shown: false, finishing: false, edit_view: None, started });
    place_window(&overlay, origin, info.width, info.height);
    app.emit_to(OVERLAY_LABEL, "screenshot:start", info).map_err(|error| error.to_string())?;
    eprintln!("[screenshot] dispatched_ms={}", started.elapsed().as_millis());
    arm_ready_timeout(app, id);
    Ok(())
}

fn arm_ready_timeout(app: &AppHandle, id: u64) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(READY_TIMEOUT).await;
        let stalled = handle
            .state::<ScreenshotState>()
            .session
            .lock()
            .as_ref()
            .is_some_and(|session| session.info.id == id && !session.shown);
        if stalled {
            eprintln!("[screenshot] overlay did not become ready");
            end_session(&handle, Some(id));
        }
    });
}

/// Applies physical geometry twice: crossing a DPI boundary can make the first move rescale the window.
fn place_window(window: &WebviewWindow, origin: (i32, i32), width: u32, height: u32) {
    for _ in 0..2 {
        let _ = window.set_position(PhysicalPosition::new(origin.0, origin.1));
        let _ = window.set_size(PhysicalSize::new(width, height));
    }
}

/// Ends the session (only if `id` matches when given), hides the overlay and restores hidden windows.
pub fn end_session(app: &AppHandle, id: Option<u64>) {
    let state = app.state::<ScreenshotState>();
    let ended = {
        let mut session = state.session.lock();
        if let Some(id) = id {
            if session.as_ref().map(|session| session.info.id) != Some(id) {
                return;
            }
        }
        session.take().map(|session| session.info.id)
    };
    if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        let _ = overlay.hide();
        if let Some(id) = ended { let _ = app.emit_to(OVERLAY_LABEL, "screenshot:end", id); }
        let _ = overlay.set_size(PhysicalSize::new(400, 300));
    }
    let hidden = std::mem::take(&mut *state.hidden.lock());
    for label in hidden {
        if let Some(window) = app.get_webview_window(&label) {
            let _ = window.show();
        }
    }
    selection::set_capture_active(false);
    state.busy.store(false, Ordering::SeqCst);
}

pub fn configure_overlay(app: &AppHandle, window: &WebviewWindow) {
    selection::configure_floating_window(window, false);
    let handle = app.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            end_session(&handle, None);
        }
    });
}

#[tauri::command]
pub fn get_screenshot_session(state: State<'_, ScreenshotState>) -> Option<SessionInfo> {
    state.session.lock().as_ref().filter(|session| !session.shown).map(|session| session.info.clone())
}

#[tauri::command]
pub async fn get_screenshot_image(state: State<'_, ScreenshotState>, id: u64) -> Result<Response, String> {
    let rgba = state
        .session
        .lock()
        .as_ref()
        .filter(|session| session.info.id == id && !session.rgba.is_empty())
        .map(|session| session.rgba.clone())
        .ok_or("截图已结束")?;
    Ok(Response::new(rgba.as_ref().clone()))
}

#[tauri::command]
pub fn screenshot_ready(app: AppHandle, state: State<'_, ScreenshotState>, id: u64) -> Result<(), String> {
    let (origin, width, height) = {
        let mut guard = state.session.lock();
        let session = guard.as_mut().filter(|session| session.info.id == id).ok_or("截图已结束")?;
        session.shown = true;
        eprintln!("[screenshot] interactive_ms={}", session.started.elapsed().as_millis());
        match session.edit_view {
            Some(view) => ((view.x, view.y), view.width, view.height),
            None => (session.origin, session.info.width, session.info.height),
        }
    };
    let overlay = app.get_webview_window(OVERLAY_LABEL).ok_or("找不到截图窗口")?;
    place_window(&overlay, origin, width, height);
    let _ = overlay.set_always_on_top(true);
    selection::activate_and_focus_window(&overlay, true);
    place_window(&overlay, origin, width, height);
    crate::prepare_action_window(&app);
    Ok(())
}

#[tauri::command]
pub fn cancel_screenshot(app: AppHandle, id: u64) {
    end_session(&app, Some(id));
}

#[tauri::command]
pub async fn detect_screenshot_qr(app: AppHandle, id: u64, rect: crate::region::InputRect) -> Result<Vec<QrCode>, String> {
    let (width, height, source_width, source) = {
        let state = app.state::<ScreenshotState>();
        let guard = state.session.lock();
        let session = guard.as_ref().filter(|session| session.info.id == id).ok_or("截图已结束")?;
        if rect.x < 0 || rect.y < 0 || rect.width == 0 || rect.height == 0
            || rect.x as u64 + rect.width as u64 > session.info.width as u64
            || rect.y as u64 + rect.height as u64 > session.info.height as u64 { return Err("二维码选区无效".to_string()); }
        (rect.width as usize, rect.height as usize, session.info.width, session.rgba.clone())
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut pixels = Vec::with_capacity(width * height);
        for row in rect.y as u32..rect.y as u32 + rect.height {
            for column in rect.x as u32..rect.x as u32 + rect.width {
                let offset = (row as usize * source_width as usize + column as usize) * 4;
                let pixel = &source[offset..offset + 3];
                pixels.push(((pixel[0] as u32 * 299 + pixel[1] as u32 * 587 + pixel[2] as u32 * 114) / 1000) as u8);
            }
        }
        decode_qr(width, height, &pixels)
    }).await.map_err(|error| error.to_string())
}

fn decode_qr(width: usize, height: usize, pixels: &[u8]) -> Vec<QrCode> {
    let mut decoder = quircs::Quirc::default();
    decoder.identify(width, height, pixels).filter_map(|code| {
        let code = code.ok()?;
        let decoded = code.decode().ok()?;
        let content = String::from_utf8(decoded.payload).ok()?;
        if content.is_empty() { return None; }
        let left = code.corners.iter().map(|point| point.x).min()?;
        let top = code.corners.iter().map(|point| point.y).min()?;
        let right = code.corners.iter().map(|point| point.x).max()?;
        let bottom = code.corners.iter().map(|point| point.y).max()?;
        Some(QrCode { x: left, y: top, width: (right - left) as u32, height: (bottom - top) as u32, content })
    }).collect()
}

#[tauri::command]
pub async fn open_qr_result(app: AppHandle, codes: Vec<QrCode>) -> Result<(), String> {
    if codes.is_empty() { return Err("没有二维码结果".to_string()); }
    let label = format!("qr-{}", Uuid::new_v4());
    app.state::<ScreenshotState>().qr_results.lock().insert(label.clone(), codes);
    let result = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html#/qrcode".into()))
        .title("二维码").inner_size(460.0, 360.0).min_inner_size(320.0, 200.0)
        .decorations(false).center().always_on_top(true).build();
    match result {
        Ok(window) => {
            let handle = app.clone();
            window.on_window_event(move |event| { if matches!(event, WindowEvent::Destroyed) { handle.state::<ScreenshotState>().qr_results.lock().remove(&label); } });
            Ok(())
        }
        Err(error) => { app.state::<ScreenshotState>().qr_results.lock().remove(&label); Err(error.to_string()) }
    }
}

#[tauri::command]
pub fn get_qr_result(app: AppHandle, window: WebviewWindow) -> Vec<QrCode> {
    app.state::<ScreenshotState>().qr_results.lock().get(window.label()).cloned().unwrap_or_default()
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| format!("缺少截图参数：{name}"))
}

fn number<T: std::str::FromStr>(request: &Request<'_>, name: &str) -> Result<T, String> {
    header(request, name)?.parse().map_err(|_| format!("截图参数无效：{name}"))
}

pub fn validate_rgba(length: usize, width: u32, height: u32) -> Result<(), String> {
    let expected = (width as usize).checked_mul(height as usize).and_then(|pixels| pixels.checked_mul(4));
    if width == 0 || height == 0 || expected != Some(length) {
        return Err("截图数据尺寸不一致".to_string());
    }
    Ok(())
}

fn crop_pixels(source: &[u8], source_width: u32, source_height: u32, rect: Rect) -> Result<Vec<u8>, String> {
    validate_rgba(source.len(), source_width, source_height)?;
    if rect.x < 0 || rect.y < 0 || rect.width == 0 || rect.height == 0
        || rect.x as u64 + rect.width as u64 > source_width as u64
        || rect.y as u64 + rect.height as u64 > source_height as u64 {
        return Err("截图选区超出图片范围".into());
    }
    let row_bytes = rect.width as usize * 4;
    let mut pixels = Vec::with_capacity(row_bytes * rect.height as usize);
    for row in rect.y as usize..rect.y as usize + rect.height as usize {
        let offset = (row * source_width as usize + rect.x as usize) * 4;
        pixels.extend_from_slice(&source[offset..offset + row_bytes]);
    }
    Ok(pixels)
}

/// Receives the composited selection (raw RGBA body) and copies, saves or pins it.
#[tauri::command]
pub async fn finish_screenshot(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let started = Instant::now();
    let id: u64 = number(&request, "x-screenshot-session")?;
    let action = header(&request, "x-screenshot-action")?.to_string();
    let width: u32 = number(&request, "x-screenshot-width")?;
    let height: u32 = number(&request, "x-screenshot-height")?;
    let left: i32 = number(&request, "x-screenshot-left")?;
    let top: i32 = number(&request, "x-screenshot-top")?;
    let original = request.headers().get("x-screenshot-original").is_some_and(|value| value == "true");
    let render_ms = number::<u64>(&request, "x-screenshot-render-ms").unwrap_or(0);
    let InvokeBody::Raw(rgba) = request.body() else {
        return Err("截图数据格式错误".to_string());
    };
    if !original { validate_rgba(rgba.len(), width, height)?; }
    let state = app.state::<ScreenshotState>();
    let (origin, original_pixels) = {
        let mut guard = state.session.lock();
        let session = guard.as_mut().filter(|session| session.info.id == id).ok_or("截图已结束")?;
        if session.finishing {
            return Err("正在处理截图".to_string());
        }
        if left < 0 || top < 0 || width == 0 || height == 0
            || left as u64 + width as u64 > session.info.width as u64
            || top as u64 + height as u64 > session.info.height as u64 {
            return Err("截图选区超出图片范围".into());
        }
        session.finishing = true;
        (session.origin, original.then(|| (session.rgba.clone(), session.info.width, session.info.height)))
    };
    let owned_pixels = if original { Vec::new() } else { rgba.clone() };
    let pixels = move || match original_pixels {
        Some((source, source_width, source_height)) => crop_pixels(&source, source_width, source_height, Rect { x: left, y: top, width, height }),
        None => Ok(owned_pixels),
    };
    let result = async { match action.as_str() {
        "explain" | "translate" => {
            let settings = app.state::<AppState>().settings.lock().clone();
            let (encoded, receiver) = tokio::sync::watch::channel(None);
            crate::open_action_context(&app, crate::action_windows::ActionOpenPayload {
                action: action.clone(), text: "截图".to_string(), target_lang: settings.translate_target_lang,
                reasoning_effort: if action == "translate" { settings.translate_reasoning_effort } else { settings.explain_reasoning_effort },
                pinned: settings.auto_pin, has_image: true, image: Some(crate::action_windows::ActionImage(receiver)),
            }, Some(id)).await?;
            end_session(&app, Some(id));
            eprintln!("[screenshot-ai] render_ms={render_ms} received_to_window_ms={} pixels={} original={original}", started.elapsed().as_millis(), width as u64 * height as u64);
            tauri::async_runtime::spawn_blocking(move || {
                let encoding = Instant::now();
                let result = pixels().and_then(|rgba| encode_png(&rgba, width, height))
                    .map(|png| Arc::new(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))));
                eprintln!("[screenshot-ai] encode_ms={}", encoding.elapsed().as_millis());
                encoded.send_replace(Some(result));
            });
            Ok(None)
        }
        "copy" | "save" | "pin" => {
            let rgba = tauri::async_runtime::spawn_blocking(pixels).await.map_err(|error| error.to_string())??;
            let path = match action.as_str() {
                "copy" => copy_image(&app, &rgba, width, height).map(|_| None)?,
                "save" => Some(save_image(&app, &rgba, width, height)?),
                _ => { auto_save_image(&app, &rgba, width, height)?; None },
            };
            end_session(&app, Some(id));
            if action == "pin" { open_pin(&app, rgba, width, height, origin.0 + left, origin.1 + top)?; }
            Ok(path)
        }
        _ => Err("未知的截图操作".to_string()),
    } }.await;
    match result {
        Ok(path) => {
            end_session(&app, Some(id));
            Ok(path)
        }
        Err(error) => {
            if let Some(session) = state.session.lock().as_mut().filter(|session| session.info.id == id) {
                session.finishing = false;
            }
            Err(error)
        }
    }
}

pub fn copy_image(app: &AppHandle, rgba: &[u8], width: u32, height: u32) -> Result<(), String> {
    copy_to_clipboard(app, rgba, width, height)?;
    auto_save_image(app, rgba, width, height).map_err(|error| format!("图片已复制，但自动保存失败：{error}"))?;
    Ok(())
}

pub fn copy_to_clipboard(app: &AppHandle, rgba: &[u8], width: u32, height: u32) -> Result<(), String> {
    app.clipboard()
        .write_image(&Image::new(rgba, width, height))
        .map_err(|error| format!("复制图片失败：{error}"))
}

/// Leaves the screenshot and, about 100ms later, opens long screenshot (`scroll`, keeping the
/// current selection given in image pixels) or the device-frame chooser (`wrap`).
#[tauri::command]
pub async fn screenshot_handoff(app: AppHandle, id: u64, target: String, rect: Option<crate::region::InputRect>) -> Result<(), String> {
    let origin = app
        .state::<ScreenshotState>()
        .session
        .lock()
        .as_ref()
        .filter(|session| session.info.id == id)
        .map(|session| session.origin)
        .ok_or("截图已结束")?;
    if target != "scroll" && target != "wrap" {
        return Err("未知的截图操作".to_string());
    }
    end_session(&app, Some(id));
    tokio::time::sleep(Duration::from_millis(100)).await;
    if target == "scroll" {
        let initial = rect
            .filter(|rect| rect.width >= 20 && rect.height >= 20)
            .map(|rect| (origin.0 + rect.x, origin.1 + rect.y, rect.width as i32, rect.height as i32));
        crate::region::trigger(&app, initial, 0);
    } else {
        crate::wrap::open_chooser(&app, 0);
    }
    Ok(())
}

pub fn default_dir() -> PathBuf {
    dirs::picture_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("划词助手")
}

pub fn screenshot_dir(settings: &AppSettings) -> Result<PathBuf, String> {
    let custom = settings.screenshot_save_dir.trim();
    if custom.is_empty() {
        return Ok(default_dir());
    }
    let path = PathBuf::from(custom);
    if !path.is_absolute() {
        return Err("保存位置必须是完整的文件夹路径".to_string());
    }
    Ok(path)
}

pub fn unique_png_path(dir: &Path, stamp: &str) -> PathBuf {
    let base = format!("划词助手_{stamp}");
    let mut path = dir.join(format!("{base}.png"));
    let mut index = 1;
    while path.exists() {
        path = dir.join(format!("{base}_{index}.png"));
        index += 1;
    }
    path
}

pub fn encode_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let rgb: Vec<u8> = rgba.chunks_exact(4).flat_map(|pixel| [pixel[0], pixel[1], pixel[2]]).collect();
    let mut output = Vec::new();
    let mut encoder = png::Encoder::new(&mut output, width, height);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().map_err(|error| format!("图片编码失败：{error}"))?;
    writer.write_image_data(&rgb).map_err(|error| format!("图片编码失败：{error}"))?;
    writer.finish().map_err(|error| format!("图片编码失败：{error}"))?;
    Ok(output)
}

pub fn save_image(app: &AppHandle, rgba: &[u8], width: u32, height: u32) -> Result<String, String> {
    save_png_dialog(app, encode_png_rgba(rgba, width, height)?)
}

fn library_index() -> PathBuf {
    crate::config::settings_path().with_file_name("screenshot-history.json")
}

pub fn cleanup_library(app: &AppHandle) -> Result<usize, String> {
    let days = app.state::<AppState>().settings.lock().screenshot_retention_days;
    if days == 0 { return Ok(0); }
    let state = app.state::<ScreenshotState>();
    let _guard = state.library.lock();
    let index = library_index();
    crate::screenshot_library::Library::load(&index)?.cleanup(&index, days, crate::screenshot_library::timestamp())
}

pub fn schedule_cleanup(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let app = handle.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || {
                if let Err(error) = cleanup_library(&app) { eprintln!("[screenshot-library] {error}"); }
            }).await;
            tokio::time::sleep(Duration::from_secs(6 * 3600)).await;
        }
    });
}

fn auto_save_image(app: &AppHandle, rgba: &[u8], width: u32, height: u32) -> Result<Option<String>, String> {
    let settings = app.state::<AppState>().settings.lock().clone();
    if !settings.screenshot_auto_save { return Ok(None); }
    write_png(app, encode_png_rgba(rgba, width, height)?).map(Some)
}

fn remember_save_dir(app: &AppHandle, dir: &Path) -> Result<(), String> {
    let state = app.state::<AppState>();
    let mut settings = state.settings.lock();
    let mut next = settings.clone();
    next.screenshot_manual_save_dir = dir.display().to_string();
    crate::config::save_settings(&next)?;
    *settings = next.clone();
    drop(settings);
    let _ = app.emit("settings:updated", next);
    Ok(())
}

pub fn save_png_dialog(app: &AppHandle, bytes: Vec<u8>) -> Result<String, String> {
    let settings = app.state::<AppState>().settings.lock().clone();
    let dir = manual_save_dir(&settings)?;
    if !settings.screenshot_save_choose_path {
        fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        let path = unique_png_path(&dir, &capture::local_timestamp());
        crate::screenshot_library::write_atomic(&path, &bytes)?;
        if settings.screenshot_auto_save { write_png(app, bytes)?; }
        return Ok(path.display().to_string());
    }
    let mut dialog = app.dialog().file()
        .set_title("保存截图")
        .set_directory(&dir)
        .set_file_name(format!("划词助手_{}.png", capture::local_timestamp()))
        .add_filter("PNG 图片", &["png"]);
    if let Some(window) = app.webview_windows().values().find(|window| window.is_focused().unwrap_or(false)) { dialog = dialog.set_parent(window); }
    let Some(chosen) = dialog.blocking_save_file() else { return Ok(String::new()); };
    let path = chosen.into_path().map_err(|error| error.to_string())?;
    crate::screenshot_library::write_atomic(&path, &bytes)?;
    if let Some(parent) = path.parent() { remember_save_dir(app, parent)?; }
    if settings.screenshot_auto_save { write_png(app, bytes)?; }
    Ok(path.display().to_string())
}

#[tauri::command]
pub async fn choose_screenshot_folder(app: AppHandle, window: WebviewWindow, manual: Option<bool>) -> Result<Option<String>, String> {
    let settings = app.state::<AppState>().settings.lock().clone();
    let dir = if manual.unwrap_or(false) { manual_save_dir(&settings)? } else { screenshot_dir(&settings)? };
    let chosen = app.dialog().file().set_parent(&window).set_title("选择截图保存文件夹").set_directory(dir).blocking_pick_folder();
    chosen.map(|path| path.into_path().map(|path| path.display().to_string()).map_err(|error| error.to_string())).transpose()
}

pub fn manual_save_dir(settings: &AppSettings) -> Result<PathBuf, String> {
    if settings.screenshot_manual_save_dir.is_empty() { return screenshot_dir(settings); }
    let path = PathBuf::from(&settings.screenshot_manual_save_dir);
    if !path.is_absolute() { return Err("手动保存位置必须是完整的文件夹路径".to_string()); }
    Ok(path)
}

/// Encodes RGBA keeping transparency (device frames have transparent surroundings).
pub fn encode_png_rgba(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let mut output = Vec::new();
    let mut encoder = png::Encoder::new(&mut output, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    let mut writer = encoder.write_header().map_err(|error| format!("图片编码失败：{error}"))?;
    writer.write_image_data(rgba).map_err(|error| format!("图片编码失败：{error}"))?;
    writer.finish().map_err(|error| format!("图片编码失败：{error}"))?;
    Ok(output)
}

/// Writes encoded PNG bytes to a new file in the screenshot folder and returns its path.
pub fn write_png(app: &AppHandle, bytes: Vec<u8>) -> Result<String, String> {
    let settings = app.state::<AppState>().settings.lock().clone();
    let dir = screenshot_dir(&settings)?;
    let state = app.state::<ScreenshotState>();
    let _guard = state.library.lock();
    let index = library_index();
    let mut library = crate::screenshot_library::Library::load(&index)?;
    let path = library.save(&index, &dir, &capture::local_timestamp(), &bytes)?;
    if let Err(error) = library.cleanup(&index, settings.screenshot_retention_days, crate::screenshot_library::timestamp()) { eprintln!("[screenshot-library] {error}"); }
    let _ = app.emit("screenshot:library-updated", ());
    Ok(path.display().to_string())
}

fn open_pin(app: &AppHandle, rgba: Vec<u8>, width: u32, height: u32, x: i32, y: i32) -> Result<(), String> {
    let label = format!("{PIN_PREFIX}{}", Uuid::new_v4().simple());
    let state = app.state::<ScreenshotState>();
    state.pins.lock().insert(label.clone(), PinImage { width, height, x, y, rgba });
    let built = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html#/pin".into()))
        .title("划词助手 贴图")
        .decorations(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .shadow(true)
        .visible(false)
        .focused(false)
        .build();
    let window = match built {
        Ok(window) => window,
        Err(error) => {
            state.pins.lock().remove(&label);
            return Err(format!("无法创建贴图窗口：{error}"));
        }
    };
    selection::configure_floating_window(&window, false);
    let handle = app.clone();
    let pin_label = label.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            handle.state::<ScreenshotState>().pins.lock().remove(&pin_label);
        }
    });
    place_window(&window, (x, y), width, height);
    Ok(())
}

fn pin_pixels(state: &ScreenshotState, label: &str) -> Result<(Vec<u8>, u32, u32), String> {
    state
        .pins
        .lock()
        .get(label)
        .map(|pin| (pin.rgba.clone(), pin.width, pin.height))
        .ok_or_else(|| "贴图已关闭".to_string())
}

#[tauri::command]
pub fn get_pin_info(window: WebviewWindow, state: State<'_, ScreenshotState>) -> Result<PinInfo, String> {
    state
        .pins
        .lock()
        .get(window.label())
        .map(|pin| PinInfo { width: pin.width, height: pin.height })
        .ok_or_else(|| "贴图已关闭".to_string())
}

#[tauri::command]
pub async fn get_pin_image(window: WebviewWindow, state: State<'_, ScreenshotState>) -> Result<Response, String> {
    Ok(Response::new(pin_pixels(&state, window.label())?.0))
}

#[tauri::command]
pub fn pin_ready(window: WebviewWindow, state: State<'_, ScreenshotState>) -> Result<(), String> {
    let (x, y, width, height) = state
        .pins
        .lock()
        .get(window.label())
        .map(|pin| (pin.x, pin.y, pin.width, pin.height))
        .ok_or("贴图已关闭")?;
    place_window(&window, (x, y), width, height);
    window.show().map_err(|error| error.to_string())?;
    let _ = window.set_always_on_top(true);
    place_window(&window, (x, y), width, height);
    Ok(())
}

#[tauri::command]
pub async fn copy_pin(app: AppHandle, window: WebviewWindow, state: State<'_, ScreenshotState>) -> Result<(), String> {
    let (rgba, width, height) = pin_pixels(&state, window.label())?;
    copy_image(&app, &rgba, width, height)
}

#[tauri::command]
pub async fn save_pin(app: AppHandle, window: WebviewWindow, state: State<'_, ScreenshotState>) -> Result<String, String> {
    let (rgba, width, height) = pin_pixels(&state, window.label())?;
    save_image(&app, &rgba, width, height)
}

#[tauri::command]
pub fn get_screenshot_default_dir() -> String {
    default_dir().display().to_string()
}

#[tauri::command]
pub fn open_screenshot_folder(app: AppHandle, manual: Option<bool>) -> Result<(), String> {
    let settings = app.state::<AppState>().settings.lock().clone();
    let dir = if manual.unwrap_or(false) { manual_save_dir(&settings)? } else { screenshot_dir(&settings)? };
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建保存文件夹：{error}"))?;
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer.exe").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(&dir).spawn();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(&dir).spawn();
    result.map(|_| ()).map_err(|error| format!("无法打开文件夹：{error}"))
}

#[tauri::command]
pub fn start_screenshot(app: AppHandle, kind: String) -> Result<(), String> {
    match kind.as_str() {
        "screenshot" => trigger(&app, 150),
        "scroll" => crate::region::trigger(&app, None, 150),
        "wrap" => crate::wrap::open_chooser(&app, 0),
        _ => return Err("未知的截图类型".to_string()),
    }
    Ok(())
}

#[tauri::command]
pub async fn open_screenshot_library(app: AppHandle) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("screenshot-library") {
        window.unminimize().map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        return window.set_focus().map_err(|error| error.to_string());
    }
    WebviewWindowBuilder::new(&app, "screenshot-library", WebviewUrl::App("index.html#/screenshots".into()))
        .title("划词助手 我的图片").decorations(!cfg!(target_os = "windows")).inner_size(1100.0, 740.0).min_inner_size(640.0, 420.0).center().build().map(|_| ()).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn list_screenshot_library(app: AppHandle) -> Result<Vec<crate::screenshot_library::LibraryItem>, String> {
    let state = app.state::<ScreenshotState>();
    let _guard = state.library.lock();
    crate::screenshot_library::Library::load(&library_index()).map(|library| library.list())
}

fn managed_image(app: &AppHandle, path: &str) -> Result<Vec<u8>, String> {
    let state = app.state::<ScreenshotState>();
    let _guard = state.library.lock();
    crate::screenshot_library::Library::load(&library_index())?.read(Path::new(path))
}

fn decode_png(bytes: &[u8]) -> Result<(Vec<u8>, u32, u32), String> {
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().map_err(|error| error.to_string())?;
    let size = reader.output_buffer_size().filter(|size| *size <= 512 * 1024 * 1024).ok_or("图片尺寸过大")?;
    let mut buffer = vec![0; size];
    let frame = reader.next_frame(&mut buffer).map_err(|error| error.to_string())?;
    buffer.truncate(frame.buffer_size());
    let pixels = match frame.color_type {
        png::ColorType::Rgba => buffer,
        png::ColorType::Rgb => buffer.chunks_exact(3).flat_map(|pixel| [pixel[0], pixel[1], pixel[2], 255]).collect(),
        png::ColorType::GrayscaleAlpha => buffer.chunks_exact(2).flat_map(|pixel| [pixel[0], pixel[0], pixel[0], pixel[1]]).collect(),
        png::ColorType::Grayscale => buffer.iter().flat_map(|pixel| [*pixel, *pixel, *pixel, 255]).collect(),
        png::ColorType::Indexed => return Err("图片格式不受支持".to_string()),
    };
    Ok((pixels, frame.width, frame.height))
}

#[tauri::command]
pub async fn get_screenshot_thumbnail(app: AppHandle, path: String, full: Option<bool>) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = managed_image(&app, &path)?;
        if full.unwrap_or(false) { return Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))); }
        let (pixels, width, height) = decode_png(&bytes)?;
        let scale = (360.0 / width as f64).min(240.0 / height as f64).min(1.0);
        let target_width = (width as f64 * scale).round().max(1.0) as u32;
        let target_height = (height as f64 * scale).round().max(1.0) as u32;
        let mut thumbnail = Vec::with_capacity(target_width as usize * target_height as usize * 4);
        for row in 0..target_height {
            for column in 0..target_width {
                let source = (((row as f64 / scale) as u32).min(height - 1) as usize * width as usize + ((column as f64 / scale) as u32).min(width - 1) as usize) * 4;
                thumbnail.extend_from_slice(&pixels[source..source + 4]);
            }
        }
        Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(encode_png_rgba(&thumbnail, target_width, target_height)?)))
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn delete_screenshot_library_item(app: AppHandle, path: String) -> Result<(), String> {
    let state = app.state::<ScreenshotState>();
    let _guard = state.library.lock();
    let index = library_index();
    crate::screenshot_library::Library::load(&index)?.remove(&index, Some(Path::new(&path)))?;
    let _ = app.emit("screenshot:library-updated", ());
    Ok(())
}

#[tauri::command]
pub fn clear_screenshot_library(app: AppHandle) -> Result<(), String> {
    let state = app.state::<ScreenshotState>();
    let _guard = state.library.lock();
    let index = library_index();
    crate::screenshot_library::Library::load(&index)?.remove(&index, None)?;
    let _ = app.emit("screenshot:library-updated", ());
    Ok(())
}

#[tauri::command]
pub async fn open_library_image(app: AppHandle, path: String, action: String, rotation: Option<u32>, flip_x: Option<bool>, flip_y: Option<bool>) -> Result<(), String> {
    let image = tauri::async_runtime::spawn_blocking({ let app = app.clone(); move || {
        let (pixels, width, height) = decode_png(&managed_image(&app, &path)?)?;
        Ok::<_, String>(transform_pixels(&pixels, width, height, rotation.unwrap_or(0) % 4, flip_x.unwrap_or(false), flip_y.unwrap_or(false)))
    } }).await.map_err(|error| error.to_string())??;
    if action == "pin" { return open_pin(&app, image.0, image.1, image.2, 120, 120); }
    if action == "copy" { return copy_to_clipboard(&app, &image.0, image.1, image.2); }
    if action == "save" { return save_image(&app, &image.0, image.1, image.2).map(|_| ()); }
    if action != "edit" { return Err("未知的图片操作".to_string()); }
    begin_image_edit(&app, image.0, image.1, image.2).await
}

fn transform_pixels(pixels: &[u8], width: u32, height: u32, rotation: u32, flip_x: bool, flip_y: bool) -> (Vec<u8>, u32, u32) {
    let (target_width, target_height) = if rotation % 2 == 1 { (height, width) } else { (width, height) };
    let mut output = vec![0; pixels.len()];
    for row in 0..height {
        for column in 0..width {
            let horizontal = if flip_x { width - column - 1 } else { column };
            let vertical = if flip_y { height - row - 1 } else { row };
            let (left, top) = match rotation % 4 { 1 => (height - vertical - 1, horizontal), 2 => (width - horizontal - 1, height - vertical - 1), 3 => (vertical, width - horizontal - 1), _ => (horizontal, vertical) };
            let source = (row as usize * width as usize + column as usize) * 4;
            let target = (top as usize * target_width as usize + left as usize) * 4;
            output[target..target + 4].copy_from_slice(&pixels[source..source + 4]);
        }
    }
    (output, target_width, target_height)
}

async fn begin_image_edit(app: &AppHandle, pixels: Vec<u8>, width: u32, height: u32) -> Result<(), String> {
    validate_rgba(pixels.len(), width, height)?;
    let state = app.state::<ScreenshotState>();
    if crate::region::is_active(app) || state.busy.swap(true, Ordering::SeqCst) { return Err("请先结束当前截图".to_string()); }
    let result = async {
        let monitor = app.primary_monitor().map_err(|error| error.to_string())?.ok_or("找不到显示器")?;
        let monitor_scale = monitor.scale_factor();
        let available_width = (monitor.size().width as f64 / monitor_scale - 80.0).max(320.0);
        let available_height = (monitor.size().height as f64 / monitor_scale - 100.0).max(240.0);
        let scale = (width as f64 / (available_width - 64.0)).max(height as f64 / (available_height - 144.0).max(100.0)).max(monitor_scale);
        let view_width = (width as f64 / scale + 64.0).max(980.0_f64.min(available_width));
        let view_height = (height as f64 / scale + 144.0).max(280.0).min(available_height);
        let view = Rect { x: monitor.position().x + ((monitor.size().width as f64 - view_width * monitor_scale) / 2.0) as i32,
            y: monitor.position().y + ((monitor.size().height as f64 - view_height * monitor_scale) / 2.0) as i32,
            width: (view_width * monitor_scale).round() as u32, height: (view_height * monitor_scale).round() as u32 };
        let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
        let rect = Rect { x: 0, y: 0, width, height };
        let info = SessionInfo { id, width, height, monitors: vec![rect], windows: vec![], initial: Some(rect), scale_factor: Some(scale), cursor: None, select_hovered_window: false };
        *state.session.lock() = Some(Session { info: info.clone(), origin: (view.x, view.y), rgba: Arc::new(pixels), shown: false, finishing: false, edit_view: Some(view), started: Instant::now() });
        selection::set_capture_active(true);
        let overlay = crate::window_lifecycle::overlay(app, OVERLAY_LABEL).await?;
        place_window(&overlay, (view.x, view.y), view.width, view.height);
        app.emit_to(OVERLAY_LABEL, "screenshot:start", info).map_err(|error| error.to_string())?;
        arm_ready_timeout(app, id);
        Ok(())
    }.await;
    if result.is_err() { end_session(app, None); }
    result
}

#[tauri::command]
pub async fn edit_pin(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    let (pixels, width, height) = pin_pixels(&app.state::<ScreenshotState>(), window.label())?;
    begin_image_edit(&app, pixels, width, height).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unannotated_region_crops_exact_pixels_and_rejects_out_of_bounds() {
        let pixels: Vec<u8> = (1..=12).flat_map(|value| [value, 9, 8, 255]).collect();
        let rect = Rect { x: 1, y: 1, width: 2, height: 2 };
        let cropped = crop_pixels(&pixels, 4, 3, rect).unwrap();
        assert_eq!(cropped.chunks_exact(4).map(|pixel| pixel[0]).collect::<Vec<_>>(), [6, 7, 10, 11]);
        assert!(crop_pixels(&pixels, 4, 3, Rect { x: -1, ..rect }).is_err());
        assert!(crop_pixels(&pixels, 4, 3, Rect { width: u32::MAX, ..rect }).is_err());
        assert!(crop_pixels(&pixels, 4, 3, Rect { y: 3, ..rect }).is_err());
        assert!(crop_pixels(&pixels, 4, 3, Rect { width: 0, ..rect }).is_err());
    }

    #[test]
    fn qr_decodes_original_pixels_and_multiple_codes() {
        let code = qrcodegen::QrCode::encode_text("https://example.org/", qrcodegen::QrCodeEcc::Medium).unwrap();
        let side = (code.size() as usize + 8) * 5;
        let mut pixels = vec![255; side * side * 2];
        for copy in 0..2 {
            for row in 0..code.size() {
                for column in 0..code.size() {
                    if !code.get_module(column, row) { continue; }
                    for vertical in 0..5 { for horizontal in 0..5 {
                        let left = copy * side + (column as usize + 4) * 5 + horizontal;
                        let top = (row as usize + 4) * 5 + vertical;
                        pixels[top * side * 2 + left] = 0;
                    } }
                }
            }
        }
        let result = decode_qr(side * 2, side, &pixels);
        assert_eq!(result.len(), 2);
        assert!(result.iter().all(|code| code.content == "https://example.org/" && code.width > 50));
        assert!(decode_qr(20, 20, &[255; 400]).is_empty());
    }

    #[test]
    fn image_preview_transform_is_applied_to_exported_pixels() {
        let pixels: Vec<u8> = (1..=6).flat_map(|value| [value, 0, 0, 255]).collect();
        let (rotated, width, height) = transform_pixels(&pixels, 2, 3, 1, false, false);
        assert_eq!((width, height), (3, 2));
        assert_eq!(rotated.chunks_exact(4).map(|pixel| pixel[0]).collect::<Vec<_>>(), vec![5, 3, 1, 6, 4, 2]);
        assert_eq!(transform_pixels(&rotated, width, height, 3, false, false).0, pixels);
        let (flipped, _, _) = transform_pixels(&pixels, 2, 3, 0, true, false);
        assert_eq!(flipped.chunks_exact(4).map(|pixel| pixel[0]).collect::<Vec<_>>(), vec![2, 1, 4, 3, 6, 5]);
    }

    #[test]
    fn rgba_payload_must_match_dimensions() {
        assert!(validate_rgba(16, 2, 2).is_ok());
        assert!(validate_rgba(15, 2, 2).is_err());
        assert!(validate_rgba(0, 0, 0).is_err());
        assert!(validate_rgba(4, u32::MAX, u32::MAX).is_err());
    }

    #[test]
    fn png_round_trips_pixels_without_alpha() {
        let rgba = vec![255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 8, 7, 255];
        let bytes = encode_png(&rgba, 2, 2).unwrap();
        let decoder = png::Decoder::new(std::io::Cursor::new(bytes));
        let mut reader = decoder.read_info().unwrap();
        let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
        let frame = reader.next_frame(&mut pixels).unwrap();
        assert_eq!((frame.width, frame.height, frame.color_type), (2, 2, png::ColorType::Rgb));
        assert_eq!(&pixels[..frame.buffer_size()], &[255, 0, 0, 0, 255, 0, 0, 0, 255, 9, 8, 7]);
    }

    #[test]
    fn saved_names_do_not_overwrite_existing_files() {
        let dir = std::env::temp_dir().join(format!("ha-shot-test-{}", Uuid::new_v4().simple()));
        fs::create_dir_all(&dir).unwrap();
        let first = unique_png_path(&dir, "20261201_090000");
        assert!(first.ends_with("划词助手_20261201_090000.png"));
        fs::write(&first, b"x").unwrap();
        let second = unique_png_path(&dir, "20261201_090000");
        assert!(second.ends_with("划词助手_20261201_090000_1.png"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn custom_save_folder_must_be_absolute() {
        let mut settings = AppSettings::default();
        assert_eq!(screenshot_dir(&settings).unwrap(), default_dir());
        settings.screenshot_save_dir = "relative\\folder".into();
        assert!(screenshot_dir(&settings).is_err());
    }
}
