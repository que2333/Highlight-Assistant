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

use ai::{AiManager, ChatMessage};
use action_windows::{ActionOpenPayload, ActionWindows};
use config::{load_settings, read_opencode_go_api_key, save_settings, AppSettings};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{IsMenuItem, Menu, MenuItem},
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
    pub tray_toggle_item: Mutex<Option<MenuItem<tauri::Wry>>>,
    pub startup_warning: Mutex<Option<String>>,
}

fn tray_selection_label(enabled: bool) -> &'static str {
    if enabled {
        "✓ 划词悬浮条：已开启（点击关闭）"
    } else {
        "○ 划词悬浮条：已关闭（点击开启）"
    }
}

fn sync_tray_selection_label(state: &AppState, enabled: bool) {
    if let Some(item) = state.tray_toggle_item.lock().as_ref() {
        let _ = item.set_text(tray_selection_label(enabled));
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct QuickAskSeedPayload {
    text: String,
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
    sync_tray_selection_label(&state, new_settings.selection_enabled);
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
    sync_tray_selection_label(&state, enabled);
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
    let window = app.get_webview_window("quick-ask").ok_or("找不到快捷问答窗口")?;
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
fn hide_window(app: AppHandle, label: String) {
    if label == "toolbar" {
        selection::hide_toolbar(&app);
        return;
    }
    if let Some(win) = app.get_webview_window(&label) {
        if label.starts_with("action-") { let _ = win.close(); }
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
fn open_settings(app: AppHandle) {
    show_settings_window(&app);
}

#[tauri::command]
fn set_translate_target(app: AppHandle, state: State<'_, AppState>, language: String) -> Result<(), String> {
    if !["zh-CN", "zh-TW", "en", "ja", "ko", "fr", "de", "es", "it", "pt", "ru"].contains(&language.as_str()) { return Err("不支持的目标语言".to_string()); }
    let mut settings = state.settings.lock();
    let mut next = settings.clone();
    next.translate_target_lang = language;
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

    let context = ActionOpenPayload { action, text, target_lang, reasoning_effort, pinned: settings.auto_pin, image: None };
    open_action_context(&app, context)
}

pub(crate) fn open_action_context(app: &AppHandle, context: ActionOpenPayload) -> Result<(), String> {
    let started = std::time::Instant::now();
    let settings = app.state::<AppState>().settings.lock().clone();
    let prepared_label = app.state::<AppState>().action_windows.lock().claim_prepared(context.clone());
    let prepared_window = prepared_label.and_then(|label| {
        let window = app.get_webview_window(&label);
        if window.is_none() { app.state::<AppState>().action_windows.lock().remove(&label); }
        window
    });
    let was_prepared = prepared_window.is_some();
    let action_win = if let Some(window) = prepared_window {
        window
    } else {
        // First click during startup (or failed preparation): retain the cold path.
        let label = format!("action-{}", Uuid::new_v4());
        app.state::<AppState>().action_windows.lock().insert(label.clone(), context.clone());
        match create_action_window(&app, &label, &settings) {
            Ok(window) => window,
            Err(error) => {
                app.state::<AppState>().action_windows.lock().remove(&label);
                return Err(error);
            }
        }
    };
    let (width, height) = action_window_size(&settings);
    let _ = action_win.set_size(tauri::LogicalSize::new(width, height));
    let _ = action_win.set_always_on_top(settings.auto_pin);
    if settings.follow_toolbar { selection::position_action_window_near_last_selection(&action_win); }
    else { let _ = action_win.center(); }
    if was_prepared {
        if let Err(error) = app.emit_to(action_win.label(), "action:open", context) {
            let _ = action_win.close();
            prepare_action_window(&app);
            return Err(format!("无法打开结果窗口：{error}"));
        }
    }
    selection::activate_and_focus_window(&action_win, true);
    let _ = action_win.set_always_on_top(settings.auto_pin);
    // Do not log selected text, model credentials or response content.
    eprintln!("[action-window] prepared={was_prepared} shown_ms={}", started.elapsed().as_millis());
    Ok(())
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

fn prepare_action_window(app: &AppHandle) {
    let label = format!("action-{}", Uuid::new_v4());
    if !app.state::<AppState>().action_windows.lock().reserve_prepared(label.clone()) { return; }
    let handle = app.clone();
    // Webview creation must not block the main thread on Windows.
    tauri::async_runtime::spawn_blocking(move || {
        let settings = handle.state::<AppState>().settings.lock().clone();
        if let Err(error) = create_action_window(&handle, &label, &settings) {
            handle.state::<AppState>().action_windows.lock().remove(&label);
            eprintln!("[action-window] preparation failed: {error}");
        }
    });
}

/// Creates the hidden screenshot overlay once so capture sessions only pay for drawing.
fn prepare_screenshot_window(app: &AppHandle) {
    if !cfg!(target_os = "windows") { return; }
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        for label in [screenshot::OVERLAY_LABEL, region::LABEL] {
            let Some(template) = handle.config().app.windows.iter().find(|window| window.label == label).cloned() else { continue; };
            let mut template = template;
            template.create = true;
            match WebviewWindowBuilder::from_config(&handle, &template).and_then(|builder| builder.build()) {
                Ok(window) if label == region::LABEL => region::configure_overlay(&handle, &window),
                Ok(window) => screenshot::configure_overlay(&handle, &window),
                Err(error) => eprintln!("[{label}] overlay creation failed: {error}"),
            }
        }
    });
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
fn run_selection_ai(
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

    let image = state.action_windows.lock().context(window.label())?.image;
    let mut messages = if image.is_some() {
        AiManager::build_image_messages(&action, &target_lang)
    } else {
        AiManager::build_selection_messages(&action, &text, &target_lang, &follow_ups)
    };
    let mut provider_id = if image.is_some() { settings.screenshot_provider_id.clone() }
        else if action == "translate" { settings.translate_provider_id.clone() } else { String::new() };
    if let Some(custom) = settings.custom_actions.iter().find(|item| item.id == action).filter(|_| image.is_none()) {
        messages[1].content = if custom.prompt.contains("{{text}}") { custom.prompt.replace("{{text}}", &text) } else { format!("{}\n\n{}", custom.prompt, text) };
        provider_id = custom.provider_id.clone();
    }
    if let Some(provider) = settings.providers.iter().find(|provider| provider.id == provider_id) {
        settings.base_url = provider.base_url.clone(); settings.api_key = provider.api_key.clone(); settings.model = provider.model.clone();
    }

    let mut action_windows = state.action_windows.lock();
    let (session_id, previous_request) = action_windows.start_request(window.label(), req_id.clone(), follow_ups.is_empty())?;
    if let Some(previous_request) = previous_request { state.ai.cancel(&previous_request); }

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
    // Refill only after this window has started its request, outside the click path.
    prepare_action_window(&app);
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
) -> Result<String, String> {
    let mut settings = state.settings.lock().clone();
    if let Some(id) = provider_id.filter(|id| !id.is_empty()) {
        let provider = settings.providers.iter().find(|provider| provider.id == id)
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
        if messages.len() <= 1 || guard.is_empty() {
            *guard = format!("ses_liteask_ask_{}", Uuid::new_v4());
        }
        guard.clone()
    };

    let mut full_messages = Vec::with_capacity(messages.len() + 1);
    full_messages.push(ChatMessage {
        role: "system".to_string(),
        content: "你是划词助手。请用清晰、准确、高效的中文（或用户提问所用语言）直接回答问题，善用简洁的 Markdown 列表和代码块。".to_string(),
    });
    full_messages.extend(messages);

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
    state.ai.cancel(&request_id);
}

fn show_settings_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        selection::activate_and_focus_window(&win, false);
    }
}

fn toggle_quick_ask_window(app: &AppHandle, seed_text: Option<String>) {
    let Some(win) = app.get_webview_window("quick-ask") else {
        return;
    };

    let visible = win.is_visible().unwrap_or(false);
    let focused = win.is_focused().unwrap_or(false);

    if seed_text.is_none() && visible && focused {
        let _ = win.hide();
        return;
    }

    if !visible {
        let _ = win.center();
    }
    let state = app.state::<AppState>();
    let settings = state.settings.lock().clone();
    let pinned = settings.quick_ask_is_pinned();
    state.quick_ask_pinned.store(pinned, Ordering::SeqCst);
    selection::activate_and_focus_window(&win, true);
    let _ = win.set_always_on_top(pinned);

    if let Some(text) = seed_text {
        let _ = app.emit_to("quick-ask", "quick-ask:seed", QuickAskSeedPayload { text });
    } else {
        let _ = app.emit_to("quick-ask", "quick-ask:focus", ());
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

fn setup_tray(app: &AppHandle, initial_selection_enabled: bool) -> tauri::Result<()> {
    let ask_item = MenuItem::with_id(app, "tray_quick_ask", "打开弹窗助手 (Quick Ask)", true, None::<&str>)?;
    let screenshot_item = MenuItem::with_id(app, "tray_screenshot", "截图", true, None::<&str>)?;
    let scroll_item = MenuItem::with_id(app, "tray_scroll_screenshot", "长截图", true, None::<&str>)?;
    let wrap_item = MenuItem::with_id(app, "tray_wrap_screenshot", "带壳截图", true, None::<&str>)?;
    let toggle_sel_item = MenuItem::with_id(
        app,
        "tray_toggle_selection",
        tray_selection_label(initial_selection_enabled),
        true,
        None::<&str>,
    )?;
    let settings_item = MenuItem::with_id(app, "tray_settings", "偏好设置...", true, None::<&str>)?;
    let update_item = MenuItem::with_id(app, "tray_check_update", "查看发布版本...", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "退出划词助手", true, None::<&str>)?;

    *app.state::<AppState>().tray_toggle_item.lock() = Some(toggle_sel_item.clone());

    let mut items: Vec<&dyn IsMenuItem<tauri::Wry>> = vec![&ask_item];
    if cfg!(target_os = "windows") {
        items.extend([&screenshot_item as &dyn IsMenuItem<tauri::Wry>, &scroll_item, &wrap_item]);
    }
    items.extend([&toggle_sel_item as &dyn IsMenuItem<tauri::Wry>, &settings_item, &update_item, &quit_item]);
    let menu = Menu::with_items(app, &items)?;

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("划词助手 — 轻量划词与桌面 AI 助手")
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "tray_quick_ask" => toggle_quick_ask_window(app, None),
            // Wait for the tray menu to fade out so it is not captured.
            "tray_screenshot" => screenshot::trigger(app, 250),
            "tray_scroll_screenshot" => region::trigger(app, None, 250),
            "tray_wrap_screenshot" => wrap::open_chooser(app, 0),
            "tray_toggle_selection" => {
                let state = app.state::<AppState>();
                let mut s = state.settings.lock().clone();
                s.selection_enabled = !s.selection_enabled;
                s.auto_popup_on_select = s.selection_enabled;
                let _ = app.global_shortcut().unregister(s.selection_shortcut.as_str());
                if let Err(error) = register_selection_shortcut(app, &s) { eprintln!("[划词助手] {error}"); }
                selection::set_enabled(s.selection_enabled, s.auto_popup_on_select);
                sync_tray_selection_label(&state, s.selection_enabled);
                let _ = save_settings(&s);
                *state.settings.lock() = s.clone();
                let _ = app.emit("settings:updated", &s);
            }
            "tray_settings" => show_settings_window(app),
            "tray_check_update" => {
                show_settings_window(app);
                let _ = app.emit_to("settings", "updater:check", ());
            }
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_quick_ask_window(tray.app_handle(), None);
            }
        });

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
            quick_ask_session_id: Mutex::new(format!("ses_liteask_ask_{}", Uuid::new_v4())),
            tray_toggle_item: Mutex::new(None),
            startup_warning: Mutex::new(None),
        })
        .manage(screenshot::ScreenshotState::default())
        .manage(region::RegionState::default())
        .manage(scroll::ScrollState::default())
        .manage(wrap::WrapState::default())
        .setup(move |app| {
            let handle = app.handle().clone();

            // Hide Dock icon on macOS so LiteAsk lives cleanly in the menu bar
            #[cfg(target_os = "macos")]
            {
                let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
            }

            // Configure native floating panel behaviors
            if let Some(toolbar) = app.get_webview_window("toolbar") {
                selection::configure_floating_window(&toolbar, true);
                let toolbar_app = handle.clone();
                toolbar.on_window_event(move |event| {
                    if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
                        if let Some(window) = toolbar_app.get_webview_window("toolbar") { selection::refresh_toolbar_bounds(&window); }
                    }
                });
            }
            if let Some(quick_ask) = app.get_webview_window("quick-ask") {
                selection::configure_floating_window(&quick_ask, false);
                let h = handle.clone();
                quick_ask.on_window_event(move |event| match event {
                    WindowEvent::Focused(false) => {
                        let state = h.state::<AppState>();
                        if state.settings.lock().auto_close && !state.quick_ask_pinned.load(Ordering::Relaxed) {
                            if let Some(w) = h.get_webview_window("quick-ask") {
                                let _ = w.hide();
                            }
                        }
                    }
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        if let Some(w) = h.get_webview_window("quick-ask") {
                            let _ = w.hide();
                        }
                    }
                    _ => {}
                });
            }
            if let Some(settings_win) = app.get_webview_window("settings") {
                #[cfg(target_os = "windows")]
                let _ = settings_win.set_decorations(false);
                let h = handle.clone();
                settings_win.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let state = h.state::<AppState>();
                        if state.shortcut_recording.swap(false, Ordering::SeqCst) {
                            let settings = state.settings.lock().clone();
                            resume_shortcuts(&h, &settings);
                        }
                        if let Some(w) = h.get_webview_window("settings") {
                            let _ = w.hide();
                        }
                    }
                });
            }

            setup_tray(&handle, initial_settings.selection_enabled)?;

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

            prepare_action_window(&handle);
            prepare_screenshot_window(&handle);
            screenshot::schedule_cleanup(&handle);

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_platform,
            updates::check_for_updates,
            get_settings,
            action_window_ready,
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
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                show_settings_window(app_handle);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app_handle, event);
        });
}
