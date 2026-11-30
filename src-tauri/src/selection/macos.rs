use std::ffi::{c_char, c_void, CStr};
use std::process::Command;
use tauri::WebviewWindow;

type SelectionCallback = extern "C" fn(*const c_char, f64, f64, *const c_char);
type DismissCallback = extern "C" fn(f64, f64, bool);
type FilterCallback = extern "C" fn(*const c_char) -> bool;
type ReopenCallback = extern "C" fn();

extern "C" {
    fn liteask_mac_is_accessibility_trusted(prompt: bool) -> bool;
    fn liteask_mac_open_accessibility_settings();
    fn liteask_mac_set_selection_enabled(enabled: bool);
    fn liteask_mac_set_automatic(automatic: bool);
    fn liteask_mac_capture_selection();
    fn liteask_mac_configure_floating_panel(ns_window: *mut c_void, non_activating: bool);
    fn liteask_mac_show_inactive(ns_window: *mut c_void);
    fn liteask_mac_activate_and_focus(ns_window: *mut c_void, floating: bool);
    fn liteask_mac_install_reopen_handler(on_reopen: ReopenCallback);
    fn liteask_mac_start_selection_monitor(
        on_selection: SelectionCallback,
        on_dismiss: DismissCallback,
        is_blocked_app: FilterCallback,
    ) -> bool;
}

extern "C" fn on_selection_trampoline(
    text: *const c_char,
    x: f64,
    y: f64,
    app_id: *const c_char,
) {
    if text.is_null() {
        return;
    }
    let text_str = unsafe { CStr::from_ptr(text) }
        .to_string_lossy()
        .into_owned();
    let app_str = if app_id.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(app_id) }
            .to_string_lossy()
            .into_owned()
    };

    super::handle_text_selected(text_str, x, y, app_str);
}

extern "C" fn on_dismiss_trampoline(x: f64, y: f64, is_click: bool) {
    super::handle_dismiss_signal(x, y, is_click);
}

extern "C" fn is_blocked_trampoline(app_id: *const c_char) -> bool {
    if app_id.is_null() {
        return false;
    }
    let app_str = unsafe { CStr::from_ptr(app_id) }.to_string_lossy();
    super::is_app_filtered(&app_str)
}

pub fn is_accessibility_trusted(prompt: bool) -> bool {
    unsafe { liteask_mac_is_accessibility_trusted(prompt) }
}

pub fn open_accessibility_settings() {
    unsafe { liteask_mac_open_accessibility_settings() }
}

/// Resets stale macOS TCC Accessibility entries (e.g. after ad-hoc signed upgrade),
/// triggers the native accessibility prompt so the current bundle is registered,
/// and opens System Settings -> Privacy & Security -> Accessibility.
pub fn reset_accessibility_permission() -> Result<(), String> {
    let output = Command::new("/usr/bin/tccutil")
        .args(["reset", "Accessibility", "com.liteask.desktop"])
        .output()
        .map_err(|e| format!("无法调用 tccutil 重置授权记录: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("重置辅助功能记录失败: {}", stderr.trim()));
    }

    // Trigger macOS prompt so the new binary hash appears in the Accessibility list
    let _ = is_accessibility_trusted(true);
    open_accessibility_settings();
    Ok(())
}

pub fn install_reopen_handler(cb: ReopenCallback) {
    unsafe { liteask_mac_install_reopen_handler(cb) }
}

pub fn set_enabled(enabled: bool) {
    unsafe { liteask_mac_set_selection_enabled(enabled) }
}

pub fn set_automatic(automatic: bool) { unsafe { liteask_mac_set_automatic(automatic) } }
pub fn capture_selection() { unsafe { liteask_mac_capture_selection() } }

pub fn start_monitor() -> bool {
    unsafe {
        liteask_mac_start_selection_monitor(
            on_selection_trampoline,
            on_dismiss_trampoline,
            is_blocked_trampoline,
        )
    }
}

pub fn configure_floating_panel(window: &WebviewWindow, non_activating: bool) {
    if let Ok(ns_win) = window.ns_window() {
        unsafe { liteask_mac_configure_floating_panel(ns_win, non_activating) };
    }
}

pub fn show_inactive(window: &WebviewWindow) {
    if let Ok(ns_win) = window.ns_window() {
        unsafe { liteask_mac_show_inactive(ns_win) };
    } else {
        let _ = window.show();
    }
}

pub fn activate_and_focus(window: &WebviewWindow, floating: bool) {
    if let Ok(ns_win) = window.ns_window() {
        unsafe { liteask_mac_activate_and_focus(ns_win, floating) };
    } else {
        let _ = window.show();
        let _ = window.set_focus();
    }
}
