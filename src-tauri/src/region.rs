//! Transparent region overlay used by long screenshots.
//!
//! The overlay covers the virtual desktop. Before a job starts it is interactive (choose and
//! adjust the region). While a job runs it ignores the mouse except over the control bar, so the
//! page under the selection keeps receiving clicks and wheel input.

use crate::{capture, screenshot, scroll, selection};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow, WindowEvent};

pub use screenshot::Rect;

pub const LABEL: &str = "capture";
const READY_TIMEOUT: Duration = Duration::from_secs(6);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InputRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureInfo {
    pub id: u64,
    pub width: u32,
    pub height: u32,
    /// Monitor and window bounds in overlay pixels (physical, relative to the overlay origin).
    pub monitors: Vec<Rect>,
    pub windows: Vec<Rect>,
    pub initial: Option<Rect>,
}

struct Session {
    info: CaptureInfo,
    origin: (i32, i32),
    shown: bool,
}

#[derive(Default)]
pub struct RegionState {
    busy: AtomicBool,
    next_id: AtomicU64,
    session: Mutex<Option<Session>>,
    /// Interactive areas (absolute physical) while the overlay passes the mouse through.
    hit_regions: Arc<Mutex<Option<Vec<Rect>>>>,
    poller: Mutex<Option<Arc<AtomicBool>>>,
}

pub fn is_active(app: &AppHandle) -> bool {
    app.state::<RegionState>().busy.load(Ordering::SeqCst)
}

/// Converts an overlay-relative rect to absolute physical desktop coordinates.
pub fn to_absolute(app: &AppHandle, id: u64, rect: InputRect) -> Result<(i32, i32, i32, i32), String> {
    let origin = app
        .state::<RegionState>()
        .session
        .lock()
        .as_ref()
        .filter(|session| session.info.id == id)
        .map(|session| session.origin)
        .ok_or("选区已结束")?;
    if rect.width == 0 || rect.height == 0 {
        return Err("选区尺寸无效".to_string());
    }
    Ok((origin.0 + rect.x, origin.1 + rect.y, rect.width as i32, rect.height as i32))
}

/// Opens the region overlay. `initial` is an absolute physical rect (e.g. handed over from a screenshot).
pub fn trigger(app: &AppHandle, initial: Option<(i32, i32, i32, i32)>, delay_ms: u64) {
    if !cfg!(target_os = "windows") {
        return;
    }
    if screenshot::is_active(app) || app.state::<RegionState>().busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = begin(&handle, initial, delay_ms).await {
            eprintln!("[capture] {error}");
            end_session(&handle, None);
        }
    });
}

async fn begin(app: &AppHandle, initial: Option<(i32, i32, i32, i32)>, delay_ms: u64) -> Result<(), String> {
    selection::set_capture_active(true);
    if delay_ms > 0 {
        tokio::time::sleep(Duration::from_millis(delay_ms)).await;
    }
    let (x, y, width, height) = capture::virtual_bounds();
    if width <= 0 || height <= 0 {
        return Err("无法读取屏幕尺寸".to_string());
    }
    let relative = |(left, top, w, h): (i32, i32, i32, i32)| Rect { x: left - x, y: top - y, width: w.max(0) as u32, height: h.max(0) as u32 };
    let monitors = app
        .available_monitors()
        .unwrap_or_default()
        .into_iter()
        .map(|monitor| relative((monitor.position().x, monitor.position().y, monitor.size().width as i32, monitor.size().height as i32)))
        .collect();
    let windows = tauri::async_runtime::spawn_blocking(|| capture::window_rects(false)).await.map_err(|error| error.to_string())?;
    let windows = windows.into_iter().map(relative).collect();
    let state = app.state::<RegionState>();
    let id = state.next_id.fetch_add(1, Ordering::SeqCst) + 1;
    let info = CaptureInfo { id, width: width as u32, height: height as u32, monitors, windows, initial: initial.map(relative) };
    *state.session.lock() = Some(Session { info: info.clone(), origin: (x, y), shown: false });
    let overlay = crate::window_lifecycle::overlay(app, LABEL).await?;
    let _ = overlay.set_ignore_cursor_events(false);
    place_window(&overlay, (x, y), width as u32, height as u32);
    app.emit_to(LABEL, "capture:start", info).map_err(|error| error.to_string())?;
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(READY_TIMEOUT).await;
        let stalled = handle
            .state::<RegionState>()
            .session
            .lock()
            .as_ref()
            .is_some_and(|session| session.info.id == id && !session.shown);
        if stalled {
            eprintln!("[capture] overlay did not become ready");
            end_session(&handle, Some(id));
        }
    });
    Ok(())
}

fn overlay_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(LABEL).ok_or_else(|| "找不到选区窗口".to_string())
}

fn place_window(window: &WebviewWindow, origin: (i32, i32), width: u32, height: u32) {
    for _ in 0..2 {
        let _ = window.set_position(PhysicalPosition::new(origin.0, origin.1));
        let _ = window.set_size(PhysicalSize::new(width, height));
    }
}

/// Ends the session (only if `id` matches when given), stops running jobs and hides the overlay.
pub fn end_session(app: &AppHandle, id: Option<u64>) {
    let state = app.state::<RegionState>();
    let ended = {
        let mut session = state.session.lock();
        if let Some(id) = id {
            if session.as_ref().map(|session| session.info.id) != Some(id) {
                return;
            }
        }
        session.take().map(|session| session.info.id)
    };
    if let Some(ended) = ended {
        scroll::abort(app, ended);
    }
    stop_poller(&state);
    if let Some(overlay) = app.get_webview_window(LABEL) {
        let _ = overlay.set_ignore_cursor_events(false);
        let _ = overlay.hide();
        let _ = app.emit_to(LABEL, "capture:end", ());
        let _ = overlay.destroy();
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

/// Hides the overlay so it cannot appear in a one-off capture.
pub fn hide_overlay(app: &AppHandle) {
    if let Some(overlay) = app.get_webview_window(LABEL) {
        let _ = overlay.hide();
    }
}

fn stop_poller(state: &RegionState) {
    if let Some(flag) = state.poller.lock().take() {
        flag.store(true, Ordering::SeqCst);
    }
    *state.hit_regions.lock() = None;
}

#[tauri::command]
pub fn get_capture_session(state: State<'_, RegionState>) -> Option<CaptureInfo> {
    state.session.lock().as_ref().filter(|session| !session.shown).map(|session| session.info.clone())
}

#[tauri::command]
pub fn capture_ready(app: AppHandle, state: State<'_, RegionState>, id: u64) -> Result<(), String> {
    let (origin, width, height) = {
        let mut guard = state.session.lock();
        let session = guard.as_mut().filter(|session| session.info.id == id).ok_or("选区已结束")?;
        session.shown = true;
        (session.origin, session.info.width, session.info.height)
    };
    let overlay = overlay_window(&app)?;
    place_window(&overlay, origin, width, height);
    capture::exclude_from_capture(&overlay, true);
    let _ = overlay.set_always_on_top(true);
    selection::activate_and_focus_window(&overlay, true);
    place_window(&overlay, origin, width, height);
    Ok(())
}

#[tauri::command]
pub fn cancel_capture(app: AppHandle, id: u64) {
    end_session(&app, Some(id));
}

/// Switches mouse pass-through. `regions` (overlay pixels) stay clickable while passing through.
#[tauri::command]
pub fn set_capture_passthrough(app: AppHandle, state: State<'_, RegionState>, id: u64, passthrough: bool, regions: Vec<InputRect>) -> Result<(), String> {
    let origin = state
        .session
        .lock()
        .as_ref()
        .filter(|session| session.info.id == id)
        .map(|session| session.origin)
        .ok_or("选区已结束")?;
    let overlay = overlay_window(&app)?;
    if !passthrough {
        stop_poller(&state);
        let _ = overlay.set_ignore_cursor_events(false);
        return Ok(());
    }
    let absolute = regions
        .into_iter()
        .map(|rect| Rect { x: origin.0 + rect.x, y: origin.1 + rect.y, width: rect.width, height: rect.height })
        .collect();
    *state.hit_regions.lock() = Some(absolute);
    let mut poller = state.poller.lock();
    if poller.is_some() {
        return Ok(());
    }
    let stop = Arc::new(AtomicBool::new(false));
    *poller = Some(stop.clone());
    let regions = state.hit_regions.clone();
    std::thread::spawn(move || {
        let mut ignoring: Option<bool> = None;
        while !stop.load(Ordering::SeqCst) {
            let inside = match (capture::cursor_position(), regions.lock().as_ref()) {
                (Some((x, y)), Some(list)) => list.iter().any(|rect| {
                    x >= rect.x && y >= rect.y && x < rect.x + rect.width as i32 && y < rect.y + rect.height as i32
                }),
                _ => false,
            };
            let ignore = !inside;
            if ignoring != Some(ignore) && overlay.set_ignore_cursor_events(ignore).is_ok() {
                ignoring = Some(ignore);
            }
            std::thread::sleep(Duration::from_millis(30));
        }
    });
    Ok(())
}
