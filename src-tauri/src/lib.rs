mod ai;
mod action_windows;
mod capture;
mod config;
mod region;
mod screenshot;
mod screenshot_library;
mod scroll;
mod shortcuts;
mod selection;
mod wrap;
mod updates;
mod window_lifecycle;
mod tray_menu;

use ai::{AiManager, ChatMessage};
use action_windows::{ActionOpenPayload, ActionWindows};
use config::{load_settings, read_opencode_go_api_key, save_settings, AppSettings};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as AutostartManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use uuid::Uuid;

pub struct AppState {
    pub settings: Mutex<AppSettings>,
    pub ai: AiManager,
    pub action_windows: Mutex<ActionWindows>,
    pub quick_ask_pinned: AtomicBool,
    pub shortcut_recording: AtomicBool,
    pub quick_ask_session_id: Mutex<String>,
    pub startup_warning: Mutex<Option<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickAskSeedPayload {
    text: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickAskFocusPayload {
    read_clipboard: bool,
}

#[tauri::command]
fn get_platform() -> &'static str {
    std::env::consts::OS
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state.settings.lock().clone()
}

#[tauri::command]
fn get_startup_warning(state: State<'_, AppState>) -> Option<String> { state.startup_warning.lock().clone() }

#[tauri::command]
fn import_opencode_key() -> Result<String, String> {
    read_opencode_go_api_key().ok_or_else(|| {
        "未在本机找到 OpenCode Go 凭证（~/.local/share/opencode/auth.json），请手动粘贴 API Key。"
            .to_string()
    })
}

#[tauri::command]
fn save_app_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    mut new_settings: AppSettings,
) -> Result<AppSettings, String> {
    let old_settings = state.settings.lock().clone();
    new_settings.quick_ask_pinned = old_settings.quick_ask_pinned;
    new_settings.quick_ask_target_lang = old_settings.quick_ask_target_lang.clone();
    new_settings.blacklist_presets_removed = old_settings.blacklist_presets_removed;
    new_settings.normalize_providers();
    let old_bindings = shortcuts::bindings(&old_settings, cfg!(target_os = "windows"));
    let new_bindings = shortcuts::bindings(&new_settings, cfg!(target_os = "windows"));
    let (removed, added) = shortcuts::changes(&old_bindings, &new_bindings);
    if !removed.is_empty() || !added.is_empty() { shortcuts::validate(&new_bindings)?; }
    if (new_settings.selection_enabled != old_settings.selection_enabled || new_settings.selection_trigger_mode != old_settings.selection_trigger_mode || new_settings.selection_shortcut != old_settings.selection_shortcut)
        && new_settings.selection_enabled && new_settings.selection_trigger_mode == "shortcut" && new_settings.selection_shortcut.trim().is_empty() {
        return Err("请先设置取词快捷键，再启用快捷键取词。".into());
    }
    screenshot::screenshot_dir(&new_settings)?;
    screenshot::manual_save_dir(&new_settings)?;
    let was_paused = state.shortcut_recording.load(Ordering::SeqCst);
    new_settings.action_window_size = old_settings.action_window_size;
    for binding in &removed { let _ = app.global_shortcut().unregister(binding.key.as_str()); }
    let mut registered = Vec::new();
    for binding in &added {
        if let Err(error) = register_binding(&app, binding, &new_settings) {
            rollback_shortcuts(&app, &registered, &removed, &old_settings, was_paused);
            return Err(error);
        }
        registered.push(binding.clone());
    }
    if let Err(error) = save_settings(&new_settings) {
        rollback_shortcuts(&app, &registered, &removed, &old_settings, was_paused);
        return Err(error);
    }

    // Sync autostart preference (best effort; may fail in dev mode)
    let autostart = app.autolaunch();
    if new_settings.launch_at_login {
        let _ = autostart.enable();
    } else {
        let _ = autostart.disable();
    }

    selection::set_enabled(
        new_settings.selection_enabled,
        new_settings.auto_popup_on_select,
    );
    selection::update_blacklist(new_settings.blacklist.clone());
    selection::update_whitelist(new_settings.whitelist.clone());
    selection::update_filter_mode(&new_settings.selection_filter_mode);
    selection::update_trigger_mode(&new_settings.selection_trigger_mode);
    if new_settings.auto_pin != old_settings.auto_pin {
        let labels = state.action_windows.lock().labels();
        for label in labels {
            let _ = state.action_windows.lock().set_pinned(&label, new_settings.auto_pin);
            if let Some(window) = app.get_webview_window(&label) { let _ = window.set_always_on_top(new_settings.auto_pin); }
        }
        let pinned = new_settings.quick_ask_is_pinned();
        state.quick_ask_pinned.store(pinned, Ordering::SeqCst);
        if let Some(window) = app.get_webview_window("quick-ask") {
            let _ = window.set_always_on_top(pinned);
        }
    }
    if !was_paused { refresh_shortcut_warning(&app, &new_settings); }

    *state.settings.lock() = new_settings.clone();

    if old_settings.quick_ask_enabled && !new_settings.quick_ask_enabled {
        state.ai.cancel_for_window("quick-ask");
        if let Some(window) = app.get_webview_window("quick-ask") { let _ = window.hide(); }
    }

    if new_settings.screenshot_retention_days != old_settings.screenshot_retention_days {
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            if let Err(error) = screenshot::cleanup_library(&handle) { let _ = handle.emit("screenshot:cleanup-error", error); }
        });
    }

    let _ = app.emit("settings:updated", &new_settings);
    Ok(new_settings)
}

#[tauri::command]
fn set_shortcut_recording(app: AppHandle, state: State<'_, AppState>, recording: bool) {
    if recording {
        if !state.shortcut_recording.swap(true, Ordering::SeqCst) {
            let settings = state.settings.lock().clone();
            for binding in shortcuts::bindings(&settings, cfg!(target_os = "windows")) {
                let _ = app.global_shortcut().unregister(binding.key.as_str());
            }
        }
    } else if state.shortcut_recording.swap(false, Ordering::SeqCst) {
        let settings = state.settings.lock().clone();
        resume_shortcuts(&app, &settings);
    }
}

#[tauri::command]
fn update_quick_ask_shortcut(
    app: AppHandle,
    state: State<'_, AppState>,
    shortcut: String,
) -> Result<AppSettings, String> {
    let trimmed = shortcut.trim().to_string();
    if trimmed.is_empty() {
        return Err("快捷键不能为空".to_string());
    }

    let mut s = state.settings.lock().clone();
    s.quick_ask_shortcut = trimmed;
    save_app_settings(app, state, s)
}

#[tauri::command]
fn set_selection_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<AppSettings, String> {
    let mut s = state.settings.lock().clone();
    s.selection_enabled = enabled;
    s.auto_popup_on_select = enabled;
    let _ = app.global_shortcut().unregister(s.selection_shortcut.as_str());
    register_selection_shortcut(&app, &s)?;
    selection::set_enabled(enabled, enabled);
    save_settings(&s)?;
    *state.settings.lock() = s.clone();
    let _ = app.emit("settings:updated", &s);
    Ok(s)
}

#[tauri::command]
async fn fetch_available_models(
    state: State<'_, AppState>,
    base_url: String,
    api_key: String,
) -> Result<Vec<String>, String> {
    state.ai.fetch_models(&base_url, &api_key).await
}

#[tauri::command]
async fn test_ai_connection(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<String, String> {
    state.ai.test_connection(&settings).await
}

#[tauri::command]
fn check_accessibility(prompt: bool) -> bool {
    let trusted = selection::check_accessibility(prompt);
    if trusted {
        let _ = selection::ensure_monitor_started();
    }
    trusted
}

#[cfg(target_os = "macos")]
static AX_POLLING: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
fn spawn_accessibility_poller(app: AppHandle) {
    if AX_POLLING.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            if selection::check_accessibility(false) && selection::ensure_monitor_started() {
                AX_POLLING.store(false, Ordering::SeqCst);
                let _ = app.emit("accessibility:granted", true);
                break;
            }
        }
    });
}

#[tauri::command]
fn open_accessibility_settings(app: AppHandle) {
    selection::open_accessibility_settings();
    #[cfg(target_os = "macos")]
    if !selection::check_accessibility(false) {
        spawn_accessibility_poller(app);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

#[tauri::command]
fn reset_accessibility_permission(app: AppHandle) -> Result<(), String> {
    selection::reset_accessibility_permission()?;
    #[cfg(target_os = "macos")]
    spawn_accessibility_poller(app);
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(())
}

#[tauri::command]
fn set_action_pinned(window: WebviewWindow, state: State<'_, AppState>, pinned: bool) -> Result<(), String> {
    let previous = state.action_windows.lock().set_pinned(window.label(), pinned)?;
    if let Err(error) = window.set_always_on_top(pinned) {
        let _ = state.action_windows.lock().set_pinned(window.label(), previous);
        return Err(error.to_string());
    }
    Ok(())
}

#[tauri::command]
fn set_quick_ask_pinned(app: AppHandle, state: State<'_, AppState>, pinned: bool) -> Result<(), String> {
    let window = app.get_webview_window("quick-ask").ok_or("找不到快捷助手窗口")?;
    let previous = state.quick_ask_pinned.swap(pinned, Ordering::SeqCst);
    if let Err(error) = window.set_always_on_top(pinned) {
        state.quick_ask_pinned.store(previous, Ordering::SeqCst);
        return Err(error.to_string());
    }
    let saved = {
        let mut settings = state.settings.lock();
        let mut next = settings.clone();
        next.quick_ask_pinned = Some(pinned);
        save_settings(&next).map(|_| *settings = next)
    };
    if let Err(error) = saved {
        state.quick_ask_pinned.store(previous, Ordering::SeqCst);
        let _ = window.set_always_on_top(previous);
        return Err(error);
    }
    Ok(())
}

#[tauri::command]
fn action_window_ready(window: WebviewWindow, state: State<'_, AppState>) -> Result<Option<ActionOpenPayload>, String> {
    state.action_windows.lock().ready(window.label())
}

#[tauri::command]
async fn get_action_image(window: WebviewWindow, state: State<'_, AppState>) -> Result<String, String> {
    let source = state.action_windows.lock().context(window.label())?.image.ok_or("当前窗口没有截图")?;
    Ok(source.resolve().await?.as_ref().clone())
}

#[tauri::command]
fn action_window_presented(window: WebviewWindow, state: State<'_, AppState>) {
    state.action_windows.lock().presented(window.label());
}

#[tauri::command]
fn prepare_selection_action(app: AppHandle, window: WebviewWindow, action: String) {
    if window.label() != "toolbar" { return; }
    if (action == "ask" || action == "quote") && app.state::<AppState>().settings.lock().quick_ask_enabled {
        window_lifecycle::prepare(&app, "quick-ask");
    }
}

#[tauri::command]
fn hide_window(app: AppHandle, label: String) {
    if label == "toolbar" {
        selection::hide_toolbar(&app);
        return;
    }
    if let Some(win) = app.get_webview_window(&label) {
        if label.starts_with("action-") || label == "settings" { let _ = win.close(); }
        else { let _ = win.hide(); }
    }
}

#[tauri::command]
fn minimize_window(app: AppHandle, label: String) -> Result<(), String> {
    let window = app.get_webview_window(&label).ok_or("找不到窗口")?;
    window.minimize().map_err(|error| error.to_string())
}

#[tauri::command]
fn resize_toolbar(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let window = app.get_webview_window("toolbar").ok_or("找不到工具栏")?;
    window.set_size(tauri::LogicalSize::new(width.clamp(48.0, 1600.0), height.clamp(36.0, 100.0))).map_err(|error| error.to_string())?;
    selection::refresh_toolbar_bounds(&window);
    Ok(())
}

fn open_external_url(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|error| error.to_string())?;
    if !["http", "https"].contains(&parsed.scheme()) { return Err("仅支持 HTTP(S) 地址".to_string()); }
    #[cfg(target_os = "windows")]
    let result = {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("rundll32.exe").args(["url.dll,FileProtocolHandler", parsed.as_str()]).creation_flags(0x08000000).spawn()
    };
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(parsed.as_str()).spawn();
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let result = std::process::Command::new("xdg-open").arg(parsed.as_str()).spawn();
    result.map(|_| ()).map_err(|error| format!("打开浏览器失败：{error}"))
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> { open_external_url(&url) }

#[tauri::command]
fn open_settings(app: AppHandle, quick_assistant: Option<bool>) {
    if quick_assistant.unwrap_or(false) {
        *app.state::<window_lifecycle::WindowLifecycle>().open_quick_ask_settings.lock() = true;
    }
    show_settings_window(&app);
}

#[tauri::command]
fn set_translate_target(app: AppHandle, state: State<'_, AppState>, language: String, quick_ask: Option<bool>) -> Result<(), String> {
    if !["zh-CN", "zh-TW", "en", "ja", "ko", "fr", "de", "es", "it", "pt", "ru"].contains(&language.as_str()) { return Err("不支持的目标语言".to_string()); }
    let mut settings = state.settings.lock();
    let mut next = settings.clone();
    if quick_ask.unwrap_or(false) {
        next.quick_ask_target_lang = Some(language);
    } else {
        next.translate_target_lang = language;
    }
    save_settings(&next)?;
    *settings = next.clone();
    drop(settings);
    let _ = app.emit("settings:updated", next);
    Ok(())
}

#[tauri::command]
fn toggle_quick_ask_cmd(app: AppHandle) {
    toggle_quick_ask_window(&app, None);
}

/// Called from the floating selection toolbar when user clicks 翻译 / 解释 / 问 AI
#[tauri::command]
async fn trigger_selection_action(
    app: AppHandle,
    action: String,
    text: String,
) -> Result<(), String> {
    selection::hide_toolbar(&app);

    if action == "ask" || action == "quote" {
        if !app.state::<AppState>().settings.lock().quick_ask_enabled {
            return Err("请先在设置中启用快捷助手。".into());
        }
        toggle_quick_ask_window(&app, Some(text));
        return Ok(());
    }

    let settings = app.state::<AppState>().settings.lock().clone();
    if action == "search" {
        let encoded: String = text.as_bytes().iter().map(|byte| if byte.is_ascii_alphanumeric() || b"-_.~".contains(byte) { (*byte as char).to_string() } else { format!("%{byte:02X}") }).collect();
        return open_external_url(&settings.search_url.replace("{{text}}", &encoded));
    }
    let target_lang = settings.translate_target_lang.clone();
    let reasoning_effort = if action == "translate" {
        settings.translate_reasoning_effort.clone()
    } else {
        settings.explain_reasoning_effort.clone()
    };

    let context = ActionOpenPayload { action, text, target_lang, reasoning_effort, pinned: settings.auto_pin, has_image: false, image: None };
    open_action_context(&app, context, None).await.map(|_| ())
}

pub(crate) fn prepare_action_window(app: &AppHandle) {
    let label = format!("action-{}", Uuid::new_v4());
    let Some(built) = app.state::<AppState>().action_windows.lock()
        .reserve_prepared(label.clone(), std::time::Instant::now()) else { return; };
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let settings = handle.state::<AppState>().settings.lock().clone();
        match create_action_window(&handle, &label, &settings) {
            Ok(window) => {
                if !handle.state::<AppState>().action_windows.lock().contains(&label) { let _ = window.destroy(); }
                built.send_replace(Some(Ok(())));
            }
            Err(error) => {
                built.send_replace(Some(Err(error.clone())));
                handle.state::<AppState>().action_windows.lock().remove(&label);
                eprintln!("[action-window] preparation failed: {error}");
            }
        }
    });
}

pub(crate) async fn open_action_context(app: &AppHandle, context: ActionOpenPayload, screenshot_id: Option<u64>) -> Result<String, String> {
    let started = std::time::Instant::now();
    let settings = app.state::<AppState>().settings.lock().clone();
    let prepared = app.state::<AppState>().action_windows.lock().claim_prepared(context.clone());
    if let Some((label, mut built)) = prepared {
        let result = loop {
            if let Some(result) = built.borrow().clone() { break result; }
            if built.changed().await.is_err() { break Err("结果窗口准备中断，请重试".into()); }
        };
        if let Err(error) = result {
            app.state::<AppState>().action_windows.lock().remove(&label);
            return Err(error);
        }
        let window = app.get_webview_window(&label).ok_or("结果窗口已关闭，请重试")?;
        present_action_window(app, &window, &settings, screenshot_id);
        eprintln!("[action-window] prepared=true shown_ms={}", started.elapsed().as_millis());
        return Ok(label);
    }
    let label = format!("action-{}", Uuid::new_v4());
    app.state::<AppState>().action_windows.lock().insert(label.clone(), context);
    let handle = app.clone();
    let create_label = label.clone();
    let create_settings = settings.clone();
    let result = tauri::async_runtime::spawn_blocking(move || create_action_window(&handle, &create_label, &create_settings))
        .await.map_err(|error| error.to_string()).and_then(|result| result);
    let action_win = match result {
        Ok(window) => window,
        Err(error) => {
            app.state::<AppState>().action_windows.lock().remove(&label);
            return Err(error);
        }
    };
    present_action_window(app, &action_win, &settings, screenshot_id);
    eprintln!("[action-window] prepared=false shown_ms={}", started.elapsed().as_millis());
    Ok(label)
}

fn present_action_window(app: &AppHandle, action_win: &WebviewWindow, settings: &AppSettings, screenshot_id: Option<u64>) {
    let context = app.state::<AppState>().action_windows.lock().context(action_win.label());
    if let Some(id) = screenshot_id {
        screenshot::end_session(app, Some(id));
    }
    let (width, height) = action_window_size(&settings);
    let _ = action_win.set_size(tauri::LogicalSize::new(width, height));
    let _ = action_win.set_always_on_top(settings.auto_pin);
    if settings.follow_toolbar { selection::position_action_window_near_last_selection(&action_win); }
    else { let _ = action_win.center(); }
    selection::activate_and_focus_window(&action_win, true);
    let _ = action_win.set_always_on_top(settings.auto_pin);
    if let Ok(context) = context {
        let _ = app.emit_to(action_win.label(), "action:open", context);
    }
}

fn action_window_size(settings: &AppSettings) -> (f64, f64) {
    let (width, height) = if settings.remember_window_size {
        settings.action_window_size.unwrap_or((selection::ACTION_WIDTH, selection::ACTION_HEIGHT))
    } else {
        (selection::ACTION_WIDTH, selection::ACTION_HEIGHT)
    };
    (width.clamp(340.0, 1600.0), height.clamp(240.0, 1400.0))
}

fn create_action_window(app: &AppHandle, label: &str, settings: &AppSettings) -> Result<WebviewWindow, String> {
    let mut template = app.config().app.windows.iter().find(|window| window.label == "action")
        .cloned().ok_or("找不到结果窗口配置")?;
    template.label = label.to_string();
    template.create = true;
    template.visible = false;
    template.focus = false;
    template.always_on_top = settings.auto_pin;
    (template.width, template.height) = action_window_size(settings);
    let window = WebviewWindowBuilder::from_config(app, &template).and_then(|builder| builder.build())
        .map_err(|error| format!("无法创建结果窗口：{error}"))?;
    configure_action_window(app, &window);
    Ok(window)
}

fn configure_action_window(app: &AppHandle, window: &WebviewWindow) {
    selection::configure_floating_window(window, false);
    let handle = app.clone();
    let label = window.label().to_string();
    window.on_window_event(move |event| {
        let state = handle.state::<AppState>();
        match event {
            WindowEvent::Focused(false) => {
                let auto_close = state.settings.lock().auto_close;
                let pinned = state.action_windows.lock().context(&label).map(|context| context.pinned).unwrap_or(true);
                if auto_close && !pinned {
                    if let Some(window) = handle.get_webview_window(&label) { let _ = window.close(); }
                }
            }
            WindowEvent::Resized(size) => {
                if let Some(window) = handle.get_webview_window(&label) {
                    // Hidden preparation/resizing must not overwrite the user's saved size.
                    if !window.is_visible().unwrap_or(false) { return; }
                    let scale = window.scale_factor().unwrap_or(1.0);
                    let mut settings = state.settings.lock();
                    if settings.remember_window_size {
                        let mut next = settings.clone();
                        next.action_window_size = Some((size.width as f64 / scale, size.height as f64 / scale));
                        if save_settings(&next).is_ok() { *settings = next; }
                    }
                }
            }
            WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                let request_id = state.action_windows.lock().remove(&label);
                if let Some(request_id) = request_id { state.ai.cancel(&request_id); }
            }
            _ => {}
        }
    });
}

/// Run or re-run translate/explain or send follow-up question in the Action window
#[tauri::command]
async fn run_selection_ai(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    request_id: String,
    action: String,
    text: String,
    target_lang: String,
    reasoning_effort: Option<String>,
    follow_ups: Vec<ChatMessage>,
) -> Result<String, String> {
    let mut settings = state.settings.lock().clone();
    let req_id = if request_id.trim().is_empty() {
        Uuid::new_v4().to_string()
    } else {
        request_id
    };
    let effort = reasoning_effort.unwrap_or_else(|| {
        if action == "translate" {
            settings.translate_reasoning_effort.clone()
        } else {
            settings.explain_reasoning_effort.clone()
        }
    });

    let image_source = state.action_windows.lock().context(window.label())?.image;
    let mut messages = if image_source.is_some() {
        AiManager::build_image_messages(&action, &target_lang)
    } else {
        AiManager::build_selection_messages(&action, &text, &target_lang, &follow_ups)
    };
    let mut provider_id = if image_source.is_some() { settings.screenshot_provider_id.clone() }
        else if action == "translate" { settings.translate_provider_id.clone() } else { String::new() };
    if let Some(custom) = settings.custom_actions.iter().find(|item| item.id == action).filter(|_| image_source.is_none()) {
        messages[1].content = if custom.prompt.contains("{{text}}") { custom.prompt.replace("{{text}}", &text) } else { format!("{}\n\n{}", custom.prompt, text) };
        provider_id = custom.provider_id.clone();
    }
    if let Some(provider) = settings.providers.iter().find(|provider| provider.id == provider_id) {
        settings.base_url = provider.base_url.clone(); settings.api_key = provider.api_key.clone(); settings.model = provider.model.clone();
    }

    let (session_id, previous_request) = state.action_windows.lock().start_request(window.label(), req_id.clone(), follow_ups.is_empty())?;
    if let Some(previous_request) = previous_request { state.ai.cancel(&previous_request); }
    let image = match image_source {
        Some(source) => Some(source.resolve().await?.as_ref().clone()),
        None => None,
    };
    let action_windows = state.action_windows.lock();
    if !action_windows.request_is_current(window.label(), &req_id) { return Ok(req_id); }
    state.ai.start_stream(
        app.clone(),
        window.label().to_string(),
        req_id.clone(),
        session_id,
        settings,
        messages,
        effort,
        image,
    );
    drop(action_windows);
    Ok(req_id)
}

/// Stream a multi-turn chat in the Quick Ask popup
#[tauri::command]
fn run_quick_ask_ai(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
    messages: Vec<ChatMessage>,
    reasoning_effort: Option<String>,
    provider_id: Option<String>,
    action: Option<String>,
    target_lang: Option<String>,
) -> Result<String, String> {
    let mut settings = state.settings.lock().clone();
    if !settings.quick_ask_enabled { return Err("请先在设置中启用快捷助手。".into()); }
    let action = action.as_deref().unwrap_or("ask");
    let target_lang = target_lang.as_deref()
        .or(settings.quick_ask_target_lang.as_deref())
        .unwrap_or(&settings.translate_target_lang);
    let new_session = messages.len() <= 1;
    let full_messages = AiManager::build_quick_ask_messages(action, target_lang, messages)?;
    let default_provider = if action == "translate" && !settings.translate_provider_id.is_empty() {
        settings.translate_provider_id.clone()
    } else {
        settings.quick_ask_provider_id.clone()
    };
    let provider_id = provider_id.filter(|id| !id.is_empty()).unwrap_or(default_provider);
    if !provider_id.is_empty() {
        let provider = settings.providers.iter().find(|provider| provider.id == provider_id)
            .ok_or("所选模型已被删除，请重新选择模型。")?;
        settings.base_url = provider.base_url.clone();
        settings.api_key = provider.api_key.clone();
        settings.model = provider.model.clone();
    }
    let req_id = if request_id.trim().is_empty() {
        Uuid::new_v4().to_string()
    } else {
        request_id
    };
    let effort = reasoning_effort.unwrap_or_else(|| settings.quick_ask_reasoning_effort.clone());

    let session_id = {
        let mut guard = state.quick_ask_session_id.lock();
        if new_session || guard.is_empty() {
            *guard = format!("ses_highlight_ask_{}", Uuid::new_v4());
        }
        guard.clone()
    };

    state.ai.start_stream(
        app,
        "quick-ask".to_string(),
        req_id.clone(),
        session_id,
        settings,
        full_messages,
        effort,
        None,
    );

    Ok(req_id)
}

#[tauri::command]
fn cancel_ai(state: State<'_, AppState>, request_id: String) {
    state.action_windows.lock().cancel_request(&request_id);
    state.ai.cancel(&request_id);
}

fn show_settings_window(app: &AppHandle) {
    window_lifecycle::request(app, "settings");
}

fn toggle_quick_ask_window(app: &AppHandle, seed_text: Option<String>) {
    if !app.state::<AppState>().settings.lock().quick_ask_enabled { return; }
    if seed_text.is_none() {
        if let Some(window) = app.get_webview_window("quick-ask") {
            if window.is_visible().unwrap_or(false) && window.is_focused().unwrap_or(false) {
                let _ = window.hide();
                return;
            }
        }
    } else {
        *app.state::<window_lifecycle::WindowLifecycle>().quick_ask_seed.lock() = seed_text;
    }
    window_lifecycle::request(app, "quick-ask");
}

fn present_quick_ask_window(app: &AppHandle, win: &WebviewWindow) {
    let state = app.state::<AppState>();
    let settings = state.settings.lock().clone();
    let seed = app.state::<window_lifecycle::WindowLifecycle>().quick_ask_seed.lock().take();
    if !settings.quick_ask_enabled { return; }
    let opening = !win.is_visible().unwrap_or(false);
    if opening { let _ = win.center(); }
    let pinned = settings.quick_ask_is_pinned();
    state.quick_ask_pinned.store(pinned, Ordering::SeqCst);
    selection::activate_and_focus_window(&win, true);
    let _ = win.set_always_on_top(pinned);

    if let Some(text) = seed {
        let _ = app.emit_to("quick-ask", "quick-ask:seed", QuickAskSeedPayload { text });
    } else {
        let _ = app.emit_to("quick-ask", "quick-ask:focus", QuickAskFocusPayload {
            read_clipboard: opening && settings.quick_ask_read_clipboard,
        });
    }
}

fn shortcut_error(kind: shortcuts::Kind, shortcut: &str, error: impl std::fmt::Display) -> String {
    eprintln!("[划词助手] {}快捷键 {shortcut}: {error}", kind.label());
    format!("无法使用「{shortcut}」作为{}快捷键，可能已被其他应用占用或被系统保留。请换一个组合键。", kind.label())
}

fn register_binding(app: &AppHandle, binding: &shortcuts::Binding, settings: &AppSettings) -> Result<(), String> {
    match binding.kind {
        shortcuts::Kind::QuickAsk => register_shortcut(app, &binding.key),
        shortcuts::Kind::Selection => register_selection_shortcut(app, settings),
        shortcuts::Kind::Screenshot | shortcuts::Kind::Scroll => register_capture_binding(app, binding),
    }
}

fn rollback_shortcuts(app: &AppHandle, registered: &[shortcuts::Binding], removed: &[shortcuts::Binding], settings: &AppSettings, paused: bool) {
    for binding in registered { let _ = app.global_shortcut().unregister(binding.key.as_str()); }
    if !paused {
        for binding in removed { let _ = register_binding(app, binding, settings); }
    }
}

fn refresh_shortcut_warning(app: &AppHandle, settings: &AppSettings) {
    let missing: Vec<_> = shortcuts::bindings(settings, cfg!(target_os = "windows")).into_iter()
        .filter(|binding| !app.global_shortcut().is_registered(binding.key.as_str()))
        .map(|binding| binding.kind.label()).collect();
    *app.state::<AppState>().startup_warning.lock() = if missing.is_empty() { None } else {
        Some(format!("{}快捷键暂不可用，可能已被其他应用占用。请在设置中更换组合键，其他功能仍可正常使用。", missing.join("、")))
    };
}

fn resume_shortcuts(app: &AppHandle, settings: &AppSettings) {
    for binding in shortcuts::bindings(settings, cfg!(target_os = "windows")) {
        if !app.global_shortcut().is_registered(binding.key.as_str()) {
            let _ = register_binding(app, &binding, settings);
        }
    }
    refresh_shortcut_warning(app, settings);
}

fn register_shortcut(app: &AppHandle, shortcut: &str) -> Result<(), String> {
    if shortcut.trim().is_empty() {
        return Ok(());
    }
    let handle = app.clone();
    app.global_shortcut()
        .on_shortcut(shortcut, move |_app, _shortcut, event| {
            if event.state == ShortcutState::Pressed
                && !handle.state::<AppState>().shortcut_recording.load(Ordering::Relaxed)
                && !screenshot::is_active(&handle)
                && !region::is_active(&handle)
            {
                toggle_quick_ask_window(&handle, None);
            }
        })
        .map_err(|error| shortcut_error(shortcuts::Kind::QuickAsk, shortcut, error))
}

fn register_capture_binding(app: &AppHandle, binding: &shortcuts::Binding) -> Result<(), String> {
    let result = if binding.kind == shortcuts::Kind::Screenshot {
        app.global_shortcut().on_shortcut(binding.key.as_str(), |app, _, event| {
            if event.state == ShortcutState::Pressed && !app.state::<AppState>().shortcut_recording.load(Ordering::Relaxed) && !region::is_active(app) {
                screenshot::trigger(app, 0);
            }
        })
    } else {
        app.global_shortcut().on_shortcut(binding.key.as_str(), |app, _, event| {
            if event.state == ShortcutState::Pressed && !app.state::<AppState>().shortcut_recording.load(Ordering::Relaxed) {
                region::trigger(app, None, 0);
            }
        })
    };
    result.map_err(|error| shortcut_error(binding.kind, &binding.key, error))
}

fn register_selection_shortcut(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    if !settings.selection_enabled || settings.selection_trigger_mode != "shortcut" { return Ok(()); }
    let shortcut = settings.selection_shortcut.as_str();
    if shortcut.trim().is_empty() { return Err("取词快捷键不能为空".to_string()); }
    app.global_shortcut().on_shortcut(shortcut, move |app, _, event| {
        if event.state == ShortcutState::Pressed {
            let state = app.state::<AppState>();
            let settings = state.settings.lock();
            if !state.shortcut_recording.load(Ordering::Relaxed) && settings.selection_enabled && settings.selection_trigger_mode == "shortcut" {
                selection::capture_selection();
            }
        }
    }).map_err(|error| shortcut_error(shortcuts::Kind::Selection, shortcut, error))
}

fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .tooltip("划词助手")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            match event {
                TrayIconEvent::Enter { .. } if cfg!(target_os = "windows") => window_lifecycle::prepare(tray.app_handle(), tray_menu::LABEL),
                TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => {
                    tray_menu::dismiss(tray.app_handle());
                    let open_assistant = {
                        let state = tray.app_handle().state::<AppState>();
                        let settings = state.settings.lock();
                        settings.quick_ask_enabled && settings.quick_ask_tray_click
                    };
                    if open_assistant { toggle_quick_ask_window(tray.app_handle(), None); }
                    else { show_settings_window(tray.app_handle()); }
                }
                TrayIconEvent::Click { button: MouseButton::Right, button_state: MouseButtonState::Up, position, .. } if cfg!(target_os = "windows") => {
                    tray_menu::open(tray.app_handle(), position);
                }
                _ => {}
            }
        });
    // Platforms without custom tray event support retain the same five native actions.
    #[cfg(not(target_os = "windows"))]
    {
        use tauri::menu::{IsMenuItem, Menu, MenuItem};
        let entries = [("ask", "打开助手"), ("screenshot", "截图"), ("images", "我的图片"), ("settings", "设置"), ("quit", "退出")];
        let items = entries.iter().map(|(id, label)| MenuItem::with_id(app, *id, *label, *id != "screenshot", None::<&str>)).collect::<tauri::Result<Vec<_>>>()?;
        let refs: Vec<&dyn IsMenuItem<tauri::Wry>> = items.iter().map(|item| item as &dyn IsMenuItem<tauri::Wry>).collect();
        builder = builder.menu(&Menu::with_items(app, &refs)?).on_menu_event(|app, event| {
            let handle = app.clone(); let action = event.id.as_ref().to_string();
            tauri::async_runtime::spawn(async move { if let Err(error) = tray_menu::run(&handle, &action).await { eprintln!("[tray-menu] {error}"); } });
        });
    }

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_settings = load_settings();

    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState {
            settings: Mutex::new(initial_settings.clone()),
            ai: AiManager::new(),
            action_windows: Mutex::new(ActionWindows::default()),
            quick_ask_pinned: AtomicBool::new(initial_settings.quick_ask_is_pinned()),
            shortcut_recording: AtomicBool::new(false),
            quick_ask_session_id: Mutex::new(format!("ses_highlight_ask_{}", Uuid::new_v4())),
            startup_warning: Mutex::new(None),
        })
        .manage(screenshot::ScreenshotState::default())
        .manage(region::RegionState::default())
        .manage(scroll::ScrollState::default())
        .manage(wrap::WrapState::default())
        .manage(window_lifecycle::WindowLifecycle::default())
        .manage(tray_menu::TrayMenuState::default())
        .setup(move |app| {
            let handle = app.handle().clone();

            // Hide Dock icon on macOS so LiteAsk lives cleanly in the menu bar
            #[cfg(target_os = "macos")]
            {
                let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }

            setup_tray(&handle)?;

            let autostart = handle.autolaunch();
            if initial_settings.launch_at_login { let _ = autostart.enable(); }
            else { let _ = autostart.disable(); }

            resume_shortcuts(&handle, &initial_settings);

            // Initialize cross-platform selection monitor
            let monitor_ok = selection::init(
                handle.clone(),
                initial_settings.selection_enabled,
                initial_settings.auto_popup_on_select,
                initial_settings.blacklist.clone(),
                initial_settings.whitelist.clone(),
                initial_settings.selection_filter_mode.clone(),
                initial_settings.selection_trigger_mode.clone(),
            );

            // Install native macOS AppleEvent reopen handler (`rapp`/`oapp`) so reopening
            // LiteAsk from Finder/Spotlight/Applications works even with LSUIElement=true.
            selection::install_reopen_handler(show_settings_window);

            // On macOS, if Accessibility isn't granted yet, open Settings to guide user
            // and poll in background so the hook activates immediately once granted.
            #[cfg(target_os = "macos")]
            if !monitor_ok {
                show_settings_window(&handle);
                spawn_accessibility_poller(handle.clone());
            }

            #[cfg(not(target_os = "macos"))]
            let _ = monitor_ok;

            // If API key is empty on first launch, open Settings so user can configure/import it
            if initial_settings.api_key.trim().is_empty() || handle.state::<AppState>().startup_warning.lock().is_some() || std::env::args().any(|argument| argument == "--settings") {
                show_settings_window(&handle);
            }
            if std::env::args().any(|argument| argument == "--quick-ask") {
                toggle_quick_ask_window(&handle, None);
            }

            window_lifecycle::start_idle_maintenance(&handle);
            screenshot::schedule_cleanup(&handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            window_lifecycle::lazy_window_ready,
            window_lifecycle::finish_settings_close,
            get_platform,
            updates::check_for_updates,
            updates::install_update,
            get_settings,
            action_window_ready,
            get_action_image,
            action_window_presented,
            prepare_selection_action,
            get_startup_warning,
            save_app_settings,
            set_shortcut_recording,
            update_quick_ask_shortcut,
            set_selection_enabled,
            fetch_available_models,
            import_opencode_key,
            test_ai_connection,
            check_accessibility,
            open_accessibility_settings,
            reset_accessibility_permission,
            set_action_pinned,
            set_quick_ask_pinned,
            hide_window,
            minimize_window,
            resize_toolbar,
            open_external,
            open_settings,
            toggle_quick_ask_cmd,
            tray_menu::tray_menu_action,
            trigger_selection_action,
            run_selection_ai,
            set_translate_target,
            run_quick_ask_ai,
            cancel_ai,
            screenshot::get_screenshot_session,
            screenshot::get_screenshot_image,
            screenshot::screenshot_ready,
            screenshot::cancel_screenshot,
            screenshot::detect_screenshot_qr,
            screenshot::open_qr_result,
            screenshot::get_qr_result,
            screenshot::start_screenshot,
            screenshot::open_screenshot_library,
            screenshot::list_screenshot_library,
            screenshot::get_screenshot_thumbnail,
            screenshot::delete_screenshot_library_item,
            screenshot::clear_screenshot_library,
            screenshot::open_library_image,
            screenshot::edit_pin,
            screenshot::finish_screenshot,
            screenshot::get_pin_info,
            screenshot::get_pin_image,
            screenshot::pin_ready,
            screenshot::copy_pin,
            screenshot::save_pin,
            screenshot::get_screenshot_default_dir,
            screenshot::open_screenshot_folder,
            screenshot::choose_screenshot_folder,
            screenshot::screenshot_handoff,
            region::get_capture_session,
            region::capture_ready,
            region::cancel_capture,
            region::set_capture_passthrough,
            scroll::start_scroll_capture,
            scroll::set_scroll_paused,
            scroll::get_scroll_preview,
            scroll::finish_scroll_capture,
            wrap::list_wrap_models,
            wrap::get_wrap_frame,
            wrap::wrap_chooser_ready,
            wrap::wrap_fullscreen,
            wrap::open_mobile_wrap,
            wrap::get_mobile_wrap_info,
            wrap::mobile_wrap_ready,
            wrap::resize_mobile_wrap,
            wrap::capture_mobile_wrap,
        ])
        .build(tauri::generate_context!())
        .expect("error while building 划词助手")
        .run(|app_handle, event| {
            if let tauri::RunEvent::ExitRequested { api, code: None, .. } = &event {
                api.prevent_exit();
            }
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_settings_window(app_handle);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
}
