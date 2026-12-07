use parking_lot::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

pub const LABEL: &str = "tray-menu";
const WIDTH: f64 = 208.0;
const HEIGHT: f64 = 220.0;

#[derive(Default)]
pub struct TrayMenuState { anchor: Mutex<PhysicalPosition<f64>> }

pub fn open(app: &AppHandle, position: PhysicalPosition<f64>) {
    *app.state::<TrayMenuState>().anchor.lock() = position;
    crate::window_lifecycle::request(app, LABEL);
}

fn menu_position(anchor: (f64, f64), bounds: (f64, f64, f64, f64), scale: f64) -> (f64, f64) {
    let (left, top, right, bottom) = bounds;
    let gap = 6.0 * scale;
    let width = WIDTH * scale;
    let height = HEIGHT * scale;
    let x = if anchor.0 + width + gap <= right { anchor.0 + gap } else { anchor.0 - width - gap };
    let y = if anchor.1 + height + gap <= bottom { anchor.1 + gap } else { anchor.1 - height - gap };
    (x.clamp(left, (right - width).max(left)), y.clamp(top, (bottom - height).max(top)))
}

pub fn present(app: &AppHandle, window: &WebviewWindow) {
    let point = *app.state::<TrayMenuState>().anchor.lock();
    if let Ok(Some(monitor)) = window.monitor_from_point(point.x, point.y) {
        let area = monitor.work_area();
        let bounds = (area.position.x as f64, area.position.y as f64,
            area.position.x as f64 + area.size.width as f64, area.position.y as f64 + area.size.height as f64);
        let (x, y) = menu_position((point.x, point.y), bounds, monitor.scale_factor());
        // Moving between monitors can change DPI; apply the logical size after moving.
        let _ = window.set_position(PhysicalPosition::new(x as i32, y as i32));
        let _ = window.set_size(tauri::LogicalSize::new(WIDTH, HEIGHT));
        let _ = window.set_position(PhysicalPosition::new(x as i32, y as i32));
    }
    crate::selection::activate_and_focus_window(window, true);
    let _ = app.emit_to(LABEL, "tray-menu:open", ());
}

pub fn dismiss(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) { let _ = window.hide(); }
}

pub async fn run(app: &AppHandle, action: &str) -> Result<(), String> {
    match action {
        "ask" => {
            if app.state::<crate::AppState>().settings.lock().quick_ask_enabled {
                if let Some(window) = app.get_webview_window("quick-ask") { let _ = window.unminimize(); }
                crate::window_lifecycle::request(app, "quick-ask");
            } else {
                crate::show_settings_window(app);
            }
        }
        "screenshot" => crate::screenshot::trigger(app, 180),
        "images" => crate::screenshot::open_screenshot_library(app.clone()).await?,
        "settings" => crate::show_settings_window(app),
        "quit" => app.exit(0),
        _ => return Err("找不到此菜单操作".into()),
    }
    Ok(())
}

#[tauri::command]
pub async fn tray_menu_action(app: AppHandle, window: WebviewWindow, action: String) -> Result<(), String> {
    if window.label() != LABEL { return Err("请从托盘菜单操作".into()); }
    dismiss(&app);
    run(&app, &action).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn popup_stays_in_work_area_at_each_edge_and_dpi() {
        for scale in [1.0, 1.25, 1.5, 2.0] {
            for bounds in [(0.0, 0.0, 1920.0, 1040.0), (-1920.0, -120.0, 0.0, 920.0)] {
                for anchor in [(bounds.0, bounds.1), (bounds.2, bounds.1), (bounds.0, bounds.3), (bounds.2, bounds.3)] {
                    let (x, y) = menu_position(anchor, bounds, scale);
                    assert!(x >= bounds.0 && x + WIDTH * scale <= bounds.2);
                    assert!(y >= bounds.1 && y + HEIGHT * scale <= bounds.3);
                }
            }
        }
        assert_eq!(menu_position((20.0, 20.0), (0.0, 0.0, 100.0, 100.0), 1.0), (0.0, 0.0));
    }
}
