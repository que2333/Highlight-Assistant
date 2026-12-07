use crate::{selection, AppState};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const IDLE_DELAY: Duration = Duration::from_secs(15);

#[derive(Debug, PartialEq, Eq)]
enum OpenRequest { Create, Present, Wait }

#[derive(Default)]
struct Entry {
    built: bool,
    ready: bool,
    pending: bool,
    closing: bool,
    close_requested: bool,
    hidden_since: Option<Instant>,
    suspended: bool,
    opened_at: Option<Instant>,
}

#[derive(Default)]
struct Registry { entries: HashMap<String, Entry> }

impl Registry {
    fn prepare(&mut self, label: &str) -> bool {
        if self.entries.contains_key(label) { return false; }
        self.entries.insert(label.into(), Entry { opened_at: Some(Instant::now()), ..Entry::default() });
        true
    }

    fn request(&mut self, label: &str) -> OpenRequest {
        if let Some(entry) = self.entries.get_mut(label) {
            entry.pending = true;
            entry.hidden_since = None;
            entry.suspended = false;
            if !entry.closing && entry.built && entry.ready {
                entry.pending = false;
                OpenRequest::Present
            } else { OpenRequest::Wait }
        } else {
            self.entries.insert(label.into(), Entry { pending: true, opened_at: Some(Instant::now()), ..Entry::default() });
            OpenRequest::Create
        }
    }

    fn complete(&mut self, label: &str, built: bool) -> bool {
        let Some(entry) = self.entries.get_mut(label) else { return false; };
        if built { entry.built = true; } else { entry.ready = true; }
        if entry.built && entry.ready && entry.pending && !entry.closing {
            entry.pending = false;
            true
        } else { false }
    }

    fn closing(&mut self, label: &str) {
        if let Some(entry) = self.entries.get_mut(label) { entry.closing = true; }
    }

    fn close_failed(&mut self, label: &str) {
        if let Some(entry) = self.entries.get_mut(label) {
            entry.closing = false;
            entry.close_requested = false;
        }
    }

    fn remove(&mut self, label: &str) -> bool {
        self.entries.remove(label).is_some_and(|entry| entry.closing && entry.pending)
    }

    fn should_suspend(&mut self, label: &str, now: Instant, visible: bool, streaming: bool) -> bool {
        let Some(entry) = self.entries.get_mut(label) else { return false; };
        if visible || streaming || entry.pending || entry.closing || !entry.built || !entry.ready {
            entry.hidden_since = None;
            return false;
        }
        let hidden_since = *entry.hidden_since.get_or_insert(now);
        if !entry.suspended && now.duration_since(hidden_since) >= IDLE_DELAY {
            entry.suspended = true;
            true
        } else { false }
    }

    fn should_release_menu(&mut self, now: Instant, visible: bool) -> bool {
        let Some(entry) = self.entries.get_mut(crate::tray_menu::LABEL) else { return false; };
        if visible || entry.pending || entry.closing || !entry.built || !entry.ready { entry.hidden_since = None; return false; }
        let hidden = *entry.hidden_since.get_or_insert(now);
        if now.duration_since(hidden) < IDLE_DELAY { return false; }
        entry.closing = true;
        true
    }
}

#[derive(Default)]
pub struct WindowLifecycle {
    registry: Mutex<Registry>,
    overlay_creation: tokio::sync::Mutex<()>,
    pub quick_ask_seed: Mutex<Option<String>>,
    pub open_quick_ask_settings: Mutex<bool>,
}

pub async fn overlay(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    let lifecycle = app.state::<WindowLifecycle>();
    let _creation = lifecycle.overlay_creation.lock().await;
    if let Some(window) = app.get_webview_window(label) {
        if let Some(entry) = lifecycle.registry.lock().entries.get_mut(label) {
            entry.suspended = false;
            entry.hidden_since = None;
        }
        resume(&window);
        return Ok(window);
    }
    lifecycle.registry.lock().prepare(label);
    let handle = app.clone();
    let label = label.to_string();
    let create_label = label.clone();
    let result = tauri::async_runtime::spawn_blocking(move || create(&handle, &create_label))
        .await.map_err(|error| error.to_string()).and_then(|result| result);
    if result.is_ok() { lifecycle.registry.lock().complete(&label, true); }
    else { lifecycle.registry.lock().remove(&label); }
    result
}

pub fn request(app: &AppHandle, label: &str) {
    let operation = app.state::<WindowLifecycle>().registry.lock().request(label);
    match operation {
        OpenRequest::Present => present(app, label),
        OpenRequest::Wait => {},
        OpenRequest::Create => spawn_create(app, label),
    }
}

pub fn prepare(app: &AppHandle, label: &str) {
    if app.state::<WindowLifecycle>().registry.lock().prepare(label) { spawn_create(app, label); }
}

fn spawn_create(app: &AppHandle, label: &str) {
    let handle = app.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let result = create(&handle, &label);
        match result {
            Ok(_) => {
                let show = handle.state::<WindowLifecycle>().registry.lock().complete(&label, true);
                if show { present(&handle, &label); }
            }
            Err(error) => {
                handle.state::<WindowLifecycle>().registry.lock().remove(&label);
                eprintln!("[window] {label}: {error}");
            }
        }
    });
}

fn create(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    let mut config = app.config().app.windows.iter().find(|window| window.label == label)
        .cloned().ok_or("找不到窗口配置")?;
    config.create = true;
    config.visible = false;
    let window = WebviewWindowBuilder::from_config(app, &config).and_then(|builder| builder.build())
        .map_err(|error| format!("无法打开窗口：{error}"))?;
    if label == crate::region::LABEL { crate::region::configure_overlay(app, &window); }
    if label == crate::screenshot::OVERLAY_LABEL { crate::screenshot::configure_overlay(app, &window); }
    if label == "toolbar" || label == "quick-ask" || label == crate::tray_menu::LABEL {
        selection::configure_floating_window(&window, label == "toolbar");
    }
    if label == "settings" {
        #[cfg(target_os = "windows")]
        let _ = window.set_decorations(false);
    }
    let handle = app.clone();
    let label = label.to_string();
    window.on_window_event(move |event| match event {
        WindowEvent::Focused(false) if label == crate::tray_menu::LABEL => crate::tray_menu::dismiss(&handle),
        WindowEvent::CloseRequested { api, .. } if label == crate::tray_menu::LABEL => {
            api.prevent_close(); crate::tray_menu::dismiss(&handle);
        }
        WindowEvent::Moved(_) | WindowEvent::Resized(_) if label == "toolbar" => {
            if let Some(window) = handle.get_webview_window(&label) { selection::refresh_toolbar_bounds(&window); }
        }
        WindowEvent::Focused(false) if label == "quick-ask" => {
            let state = handle.state::<AppState>();
            if state.settings.lock().auto_close && !state.quick_ask_pinned.load(Ordering::Relaxed) {
                if let Some(window) = handle.get_webview_window(&label) { let _ = window.hide(); }
            }
        }
        WindowEvent::CloseRequested { api, .. } if label == "quick-ask" => {
            api.prevent_close();
            if let Some(window) = handle.get_webview_window(&label) { let _ = window.hide(); }
        }
        WindowEvent::CloseRequested { .. } if label == "screenshot" || label == "capture" => {},
        WindowEvent::CloseRequested { api, .. } => {
            let lifecycle = handle.state::<WindowLifecycle>();
            let mut registry = lifecycle.registry.lock();
            let Some(entry) = registry.entries.get_mut(&label) else { return; };
            if label == "settings" && !entry.closing && entry.ready {
                api.prevent_close();
                if !entry.close_requested {
                    entry.close_requested = true;
                    drop(registry);
                    if handle.emit_to(&label, "settings:close-request", ()).is_err() {
                        lifecycle.registry.lock().close_failed(&label);
                    }
                }
                return;
            }
            entry.closing = true;
            drop(registry);
            if label == "settings" {
                let state = handle.state::<AppState>();
                if state.shortcut_recording.swap(false, Ordering::SeqCst) {
                    let settings = state.settings.lock().clone();
                    crate::resume_shortcuts(&handle, &settings);
                }
            }
        }
        WindowEvent::Destroyed => {
            let reopen = handle.state::<WindowLifecycle>().registry.lock().remove(&label);
            if reopen { request(&handle, &label); }
        }
        _ => {},
    });
    Ok(window)
}

#[tauri::command]
pub fn lazy_window_ready(app: AppHandle, window: WebviewWindow) {
    let label = window.label();
    let lifecycle = app.state::<WindowLifecycle>();
    let mut registry = lifecycle.registry.lock();
    let show = registry.complete(label, false);
    if let Some(started) = registry.entries.get_mut(label).and_then(|entry| entry.opened_at.take()) {
        eprintln!("[window] {label} ready_ms={}", started.elapsed().as_millis());
    }
    drop(registry);
    if show { present(&app, label); }
}

#[tauri::command]
pub fn finish_settings_close(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    if window.label() != "settings" { return Err("只能关闭设置窗口".into()); }
    app.state::<WindowLifecycle>().registry.lock().closing("settings");
    window.close().map_err(|error| {
        app.state::<WindowLifecycle>().registry.lock().close_failed("settings");
        error.to_string()
    })
}

fn present(app: &AppHandle, label: &str) {
    let Some(window) = app.get_webview_window(label) else { return; };
    resume(&window);
    match label {
        "toolbar" => selection::present_toolbar(app),
        "quick-ask" => crate::present_quick_ask_window(app, &window),
        crate::tray_menu::LABEL => crate::tray_menu::present(app, &window),
        "settings" => {
            let _ = window.unminimize();
            selection::activate_and_focus_window(&window, false);
            if std::mem::take(&mut *app.state::<WindowLifecycle>().open_quick_ask_settings.lock()) {
                let _ = app.emit_to("settings", "settings:quick-assistant", ());
            }
        }
        _ => {},
    }
}

pub fn start_idle_maintenance(app: &AppHandle) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(350)).await;
        if handle.state::<AppState>().settings.lock().selection_enabled { prepare(&handle, "toolbar"); }
        if cfg!(target_os = "windows") {
            tokio::time::sleep(Duration::from_millis(650)).await;
            if let Err(error) = overlay(&handle, "screenshot").await { eprintln!("[screenshot] prepare: {error}"); }
        }
        loop {
            tokio::time::sleep(Duration::from_secs(5)).await;
            if let Some(window) = handle.get_webview_window(crate::tray_menu::LABEL) {
                let release = handle.state::<WindowLifecycle>().registry.lock().should_release_menu(Instant::now(), window.is_visible().unwrap_or(true));
                if release && window.destroy().is_err() { handle.state::<WindowLifecycle>().registry.lock().close_failed(crate::tray_menu::LABEL); }
            }
            for label in ["toolbar", "quick-ask", "screenshot"] {
                let Some(window) = handle.get_webview_window(label) else { continue; };
                let visible = window.is_visible().unwrap_or(true);
                let streaming = handle.state::<AppState>().ai.is_running_for(label)
                    || label == "screenshot" && crate::screenshot::is_active(&handle);
                let suspend = handle.state::<WindowLifecycle>().registry.lock()
                    .should_suspend(label, Instant::now(), visible, streaming);
                if suspend { suspend_hidden(&handle, &window); }
            }
            let selecting = ["toolbar", "screenshot"].iter()
                .any(|label| handle.get_webview_window(label).is_some_and(|window| window.is_visible().unwrap_or(false)));
            let expired = handle.state::<AppState>().action_windows.lock().expire_prepared(Instant::now(), selecting);
            if let Some(label) = expired {
                if let Some(window) = handle.get_webview_window(&label) { let _ = window.destroy(); }
            }
        }
    });
}

fn resume(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    let _ = window.with_webview(|webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_3, ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL};
        use windows_core::Interface;
        if let Ok(core) = webview.controller().CoreWebView2() {
            if let Ok(memory) = core.cast::<ICoreWebView2_19>() { let _ = memory.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL); }
            if let Ok(suspend) = core.cast::<ICoreWebView2_3>() { let _ = suspend.Resume(); }
        }
    });
    #[cfg(not(target_os = "windows"))]
    let _ = window;
}

fn suspend_hidden(app: &AppHandle, window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        let handle = app.clone();
        let label = window.label().to_string();
        let queued = window.with_webview(move |webview| unsafe {
            use webview2_com::{TrySuspendCompletedHandler, Microsoft::Web::WebView2::Win32::{ICoreWebView2_3, ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW}};
            use windows_core::Interface;
            let idle = handle.state::<WindowLifecycle>().registry.lock().entries.get(&label)
                .is_some_and(|entry| entry.suspended && !entry.pending);
            if !idle || handle.state::<AppState>().ai.is_running_for(&label) { return; }
            if handle.get_webview_window(&label).is_none_or(|window| window.is_visible().unwrap_or(true)) { return; }
            if let Ok(core) = webview.controller().CoreWebView2() {
                if let Ok(memory) = core.cast::<ICoreWebView2_19>() { let _ = memory.SetMemoryUsageTargetLevel(COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW); }
                if let Ok(suspend) = core.cast::<ICoreWebView2_3>() {
                    let callback_handle = handle.clone();
                    let callback_label = label.clone();
                    let handler = TrySuspendCompletedHandler::create(Box::new(move |result, success| {
                        if result.is_err() || !success {
                            if let Some(entry) = callback_handle.state::<WindowLifecycle>().registry.lock().entries.get_mut(&callback_label) { entry.suspended = false; }
                        }
                        Ok(())
                    }));
                    if suspend.TrySuspend(&handler).is_ok() { return; }
                }
            }
            if let Some(entry) = handle.state::<WindowLifecycle>().registry.lock().entries.get_mut(&label) { entry.suspended = false; }
        });
        if queued.is_err() {
            if let Some(entry) = app.state::<WindowLifecycle>().registry.lock().entries.get_mut(window.label()) { entry.suspended = false; }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (app, window);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn background_preparation_never_shows_a_window_without_a_request() {
        let mut registry = Registry::default();
        assert!(registry.prepare("toolbar"));
        assert!(!registry.prepare("toolbar"));
        assert!(!registry.complete("toolbar", true));
        assert!(!registry.complete("toolbar", false));
        assert_eq!(registry.request("toolbar"), OpenRequest::Present);
        assert!(registry.prepare("quick-ask"));
        assert_eq!(registry.request("quick-ask"), OpenRequest::Wait);
        assert!(!registry.complete("quick-ask", false));
        assert!(registry.complete("quick-ask", true));
    }

    #[test]
    fn concurrent_opens_create_once_and_wait_for_both_native_and_frontend() {
        let mut registry = Registry::default();
        assert_eq!(registry.request("toolbar"), OpenRequest::Create);
        assert_eq!(registry.request("toolbar"), OpenRequest::Wait);
        assert!(!registry.complete("toolbar", false));
        assert!(registry.complete("toolbar", true));
        assert!(!registry.complete("toolbar", false));
        assert_eq!(registry.request("toolbar"), OpenRequest::Present);
    }

    #[test]
    fn reopening_a_closing_window_waits_for_destruction() {
        let mut registry = Registry::default();
        registry.request("settings");
        registry.complete("settings", true);
        registry.complete("settings", false);
        registry.closing("settings");
        assert_eq!(registry.request("settings"), OpenRequest::Wait);
        assert!(registry.remove("settings"));
        assert_eq!(registry.request("settings"), OpenRequest::Create);
    }

    #[test]
    fn failed_settings_close_can_be_retried_or_reopened() {
        let mut registry = Registry::default();
        registry.request("settings");
        registry.complete("settings", true);
        registry.complete("settings", false);
        registry.entries.get_mut("settings").unwrap().close_requested = true;
        registry.closing("settings");
        registry.close_failed("settings");
        assert!(!registry.entries["settings"].close_requested);
        assert_eq!(registry.request("settings"), OpenRequest::Present);
    }

    #[test]
    fn tray_menu_releases_only_when_idle_and_can_reopen_during_release() {
        let mut registry = Registry::default();
        let now = Instant::now();
        let label = crate::tray_menu::LABEL;
        assert_eq!(registry.request(label), OpenRequest::Create);
        assert!(!registry.should_release_menu(now, false));
        registry.complete(label, true);
        registry.complete(label, false);
        assert!(!registry.should_release_menu(now, false));
        assert!(!registry.should_release_menu(now + IDLE_DELAY, true));
        assert!(!registry.should_release_menu(now + IDLE_DELAY, false));
        assert!(registry.should_release_menu(now + IDLE_DELAY * 2, false));
        assert_eq!(registry.request(label), OpenRequest::Wait);
        assert!(registry.remove(label));
        assert_eq!(registry.request(label), OpenRequest::Create);
    }

    #[test]
    fn visible_loading_and_streaming_windows_are_never_suspended() {
        let mut registry = Registry::default();
        let now = Instant::now();
        registry.request("quick-ask");
        assert!(!registry.should_suspend("quick-ask", now, false, false));
        registry.complete("quick-ask", true);
        registry.complete("quick-ask", false);
        assert!(!registry.should_suspend("quick-ask", now, false, true));
        assert!(!registry.should_suspend("quick-ask", now + IDLE_DELAY, true, false));
        assert!(!registry.should_suspend("quick-ask", now + IDLE_DELAY, false, false));
        assert!(registry.should_suspend("quick-ask", now + IDLE_DELAY * 2, false, false));
        assert!(!registry.should_suspend("quick-ask", now + IDLE_DELAY * 3, false, false));
        assert_eq!(registry.request("quick-ask"), OpenRequest::Present);
        assert!(!registry.should_suspend("quick-ask", now + IDLE_DELAY * 3, false, false));
    }
}
