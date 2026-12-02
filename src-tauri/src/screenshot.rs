use crate::{capture, config::AppSettings, selection, AppState};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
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
}

struct Session {
    info: SessionInfo,
    origin: (i32, i32),
    rgba: Vec<u8>,
    shown: bool,
    finishing: bool,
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

#[derive(Default)]
pub struct ScreenshotState {
    busy: AtomicBool,
    next_id: AtomicU64,
    session: Mutex<Option<Session>>,
    hidden: Mutex<Vec<String>>,
    pins: Mutex<HashMap<String, PinImage>>,
    library: Mutex<()>,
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
    let hide_windows = app.state::<AppState>().settings.lock().screenshot_hide_windows;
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
    if wait > 0 {
        tokio::time::sleep(Duration::from_millis(wait)).await;
    }
    let image = tauri::async_runtime::spawn_blocking(capture::capture_screen)
        .await
        .map_err(|error| error.to_string())??;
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
    let windows = tauri::async_runtime::spawn_blocking(capture::window_rects)
        .await.map_err(|error| error.to_string())?
        .into_iter().map(|(x, y, width, height)| Rect {
            x: x - image.x, y: y - image.y, width: width as u32, height: height as u32,
        }).collect();
    let state = app.state::<ScreenshotState>();
    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let info = SessionInfo { id, width: image.width, height: image.height, monitors, windows };
    let origin = (image.x, image.y);
    *state.session.lock() = Some(Session { info: info.clone(), origin, rgba: image.rgba, shown: false, finishing: false });
    let overlay = app.get_webview_window(OVERLAY_LABEL).ok_or("找不到截图窗口")?;
    place_window(&overlay, origin, info.width, info.height);
    app.emit_to(OVERLAY_LABEL, "screenshot:start", info).map_err(|error| error.to_string())?;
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
    Ok(())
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
    {
        let mut session = state.session.lock();
        if let Some(id) = id {
            if session.as_ref().map(|session| session.info.id) != Some(id) {
                return;
            }
        }
        *session = None;
    }
    if let Some(overlay) = app.get_webview_window(OVERLAY_LABEL) {
        let _ = overlay.hide();
        let _ = app.emit_to(OVERLAY_LABEL, "screenshot:end", ());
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
    Ok(Response::new(rgba))
}

#[tauri::command]
pub fn screenshot_ready(app: AppHandle, state: State<'_, ScreenshotState>, id: u64) -> Result<(), String> {
    let (origin, width, height) = {
        let mut guard = state.session.lock();
        let session = guard.as_mut().filter(|session| session.info.id == id).ok_or("截图已结束")?;
        session.shown = true;
        // The overlay now owns the pixels; keep only what the finish step sends back.
        session.rgba = Vec::new();
        (session.origin, session.info.width, session.info.height)
    };
    let overlay = app.get_webview_window(OVERLAY_LABEL).ok_or("找不到截图窗口")?;
    place_window(&overlay, origin, width, height);
    let _ = overlay.set_always_on_top(true);
    selection::activate_and_focus_window(&overlay, true);
    place_window(&overlay, origin, width, height);
    Ok(())
}

#[tauri::command]
pub fn cancel_screenshot(app: AppHandle, id: u64) {
    end_session(&app, Some(id));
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

/// Receives the composited selection (raw RGBA body) and copies, saves or pins it.
#[tauri::command]
pub async fn finish_screenshot(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let id: u64 = number(&request, "x-screenshot-session")?;
    let action = header(&request, "x-screenshot-action")?.to_string();
    let width: u32 = number(&request, "x-screenshot-width")?;
    let height: u32 = number(&request, "x-screenshot-height")?;
    let left: i32 = number(&request, "x-screenshot-left")?;
    let top: i32 = number(&request, "x-screenshot-top")?;
    let InvokeBody::Raw(rgba) = request.body() else {
        return Err("截图数据格式错误".to_string());
    };
    validate_rgba(rgba.len(), width, height)?;
    let state = app.state::<ScreenshotState>();
    let origin = {
        let mut guard = state.session.lock();
        let session = guard.as_mut().filter(|session| session.info.id == id).ok_or("截图已结束")?;
        if session.finishing {
            return Err("正在处理截图".to_string());
        }
        session.finishing = true;
        session.origin
    };
    let result = (|| match action.as_str() {
        "copy" => copy_image(&app, rgba, width, height).map(|_| None),
        "save" => save_image(&app, rgba, width, height).map(Some),
        "pin" => auto_save_image(&app, rgba, width, height).map(|_| None),
        "explain" | "translate" => {
            let settings = app.state::<AppState>().settings.lock().clone();
            let image = format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(encode_png(rgba, width, height)?));
            crate::open_action_context(&app, crate::action_windows::ActionOpenPayload {
                action: action.clone(), text: "截图".to_string(), target_lang: settings.translate_target_lang,
                reasoning_effort: if action == "translate" { settings.translate_reasoning_effort } else { settings.explain_reasoning_effort },
                pinned: settings.auto_pin, image: Some(image),
            }).map(|_| None)
        }
        _ => Err("未知的截图操作".to_string()),
    })();
    match result {
        Ok(path) => {
            end_session(&app, Some(id));
            if action == "pin" {
                open_pin(&app, rgba.clone(), width, height, origin.0 + left, origin.1 + top)?;
            }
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

#[cfg(test)]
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
    next.screenshot_save_dir = dir.display().to_string();
    crate::config::save_settings(&next)?;
    *settings = next.clone();
    drop(settings);
    let _ = app.emit("settings:updated", next);
    Ok(())
}

pub fn save_png_dialog(app: &AppHandle, bytes: Vec<u8>) -> Result<String, String> {
    let dir = screenshot_dir(&app.state::<AppState>().settings.lock())?;
    let mut dialog = app.dialog().file()
        .set_title("保存截图")
        .set_directory(&dir)
        .set_file_name(format!("划词助手_{}.png", capture::local_timestamp()))
        .add_filter("PNG 图片", &["png"]);
    if let Some(window) = app.webview_windows().values().find(|window| window.is_focused().unwrap_or(false)) { dialog = dialog.set_parent(window); }
    let path = dialog.blocking_save_file().ok_or("已取消保存，截图已保留")?
        .into_path().map_err(|error| error.to_string())?;
    crate::screenshot_library::write_atomic(&path, &bytes)?;
    if let Some(parent) = path.parent() { remember_save_dir(app, parent)?; }
    Ok(path.display().to_string())
}

#[tauri::command]
pub async fn choose_screenshot_folder(app: AppHandle, window: WebviewWindow) -> Result<Option<String>, String> {
    let dir = screenshot_dir(&app.state::<AppState>().settings.lock())?;
    let chosen = app.dialog().file().set_parent(&window).set_title("选择截图保存文件夹").set_directory(dir).blocking_pick_folder();
    chosen.map(|path| path.into_path().map(|path| path.display().to_string()).map_err(|error| error.to_string())).transpose()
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
pub fn open_screenshot_folder(app: AppHandle) -> Result<(), String> {
    let dir = screenshot_dir(&app.state::<AppState>().settings.lock())?;
    fs::create_dir_all(&dir).map_err(|error| format!("无法创建保存文件夹：{error}"))?;
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("explorer.exe").arg(&dir).spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(&dir).spawn();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(&dir).spawn();
    result.map(|_| ()).map_err(|error| format!("无法打开文件夹：{error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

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
