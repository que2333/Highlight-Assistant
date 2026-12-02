//! Device-frame (带壳) screenshots. PC models frame a full-screen capture of the monitor under the
//! cursor; mobile models open a draggable phone/tablet frame window and capture what lies under its
//! screen area. Frame artwork comes from oursky/mockuphone (Apache-2.0, see NOTICE).

use crate::{capture, screenshot, selection};
use parking_lot::Mutex;
use serde::Serialize;
use std::collections::HashMap;
use std::time::Duration;
use tauri::{ipc::Response, AppHandle, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use uuid::Uuid;

pub const CHOOSER_LABEL: &str = "choose_wrap_window";
pub const MOBILE_PREFIX: &str = "mobile_wrap_window_";
/// Logical height of a freshly opened mobile frame window.
const MOBILE_HEIGHT: f64 = 640.0;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Pc,
    Mobile,
}

pub struct Model {
    pub id: &'static str,
    pub name: &'static str,
    pub kind: Kind,
    /// The frame is drawn over the screenshot (screen hole is transparent).
    pub front: bool,
    pub width: u32,
    pub height: u32,
    pub screen: [u32; 4],
    png: &'static [u8],
}

macro_rules! frame {
    ($file:literal) => {
        include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/assets/wrappers/", $file))
    };
}

pub static MODELS: &[Model] = &[
    Model { id: "macbookpro16", name: "MacBook Pro 16\"", kind: Kind::Pc, front: true, width: 2000, height: 1221, screen: [181, 26, 1638, 1059], png: frame!("macbookpro16.png") },
    Model { id: "macbookpro14", name: "MacBook Pro 14\"", kind: Kind::Pc, front: true, width: 2000, height: 1207, screen: [205, 28, 1590, 1033], png: frame!("macbookpro14.png") },
    Model { id: "macbookair13", name: "MacBook Air 13\"", kind: Kind::Pc, front: true, width: 2000, height: 1211, screen: [202, 41, 1597, 1038], png: frame!("macbookair13.png") },
    Model { id: "imac", name: "iMac Retina", kind: Kind::Pc, front: false, width: 1841, height: 1522, screen: [75, 79, 1691, 952], png: frame!("imac.png") },
    Model { id: "dellxps13", name: "Dell XPS 13\"", kind: Kind::Pc, front: false, width: 2000, height: 1151, screen: [160, 28, 1680, 940], png: frame!("dellxps13.png") },
    Model { id: "dellxps15", name: "Dell XPS 15\"", kind: Kind::Pc, front: false, width: 2000, height: 1019, screen: [255, 17, 1487, 839], png: frame!("dellxps15.png") },
    Model { id: "surfacebook", name: "Surface Book", kind: Kind::Pc, front: false, width: 1978, height: 1158, screen: [260, 72, 1456, 973], png: frame!("surfacebook.png") },
    Model { id: "surfacepro4", name: "Surface Pro 4", kind: Kind::Pc, front: false, width: 1906, height: 1316, screen: [97, 83, 1708, 1144], png: frame!("surfacepro4.png") },
    Model { id: "iphone14promax", name: "iPhone 14 Pro Max", kind: Kind::Mobile, front: true, width: 977, height: 2000, screen: [45, 38, 889, 1924], png: frame!("iphone14promax.png") },
    Model { id: "iphone13promax", name: "iPhone 13 Pro Max", kind: Kind::Mobile, front: true, width: 986, height: 2000, screen: [50, 46, 884, 1913], png: frame!("iphone13promax.png") },
    Model { id: "ipadpro11", name: "iPad Pro 11\"", kind: Kind::Mobile, front: true, width: 1445, height: 2000, screen: [73, 74, 1294, 1853], png: frame!("ipadpro11.png") },
    Model { id: "ipadpro13", name: "iPad Pro 12.9\"", kind: Kind::Mobile, front: true, width: 1533, height: 2000, screen: [65, 68, 1399, 1866], png: frame!("ipadpro13.png") },
    Model { id: "huaweip40", name: "华为 P40 Pro+", kind: Kind::Mobile, front: true, width: 926, height: 2000, screen: [22, 19, 883, 1958], png: frame!("huaweip40.png") },
];

fn model(id: &str) -> Result<&'static Model, String> {
    MODELS.iter().find(|model| model.id == id).ok_or_else(|| "未知的设备型号".to_string())
}

#[derive(Default)]
pub struct WrapState {
    mobile: Mutex<HashMap<String, &'static str>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    id: &'static str,
    name: &'static str,
    kind: Kind,
    width: u32,
    height: u32,
    screen: [u32; 4],
}

impl From<&Model> for ModelInfo {
    fn from(model: &Model) -> Self {
        Self { id: model.id, name: model.name, kind: model.kind, width: model.width, height: model.height, screen: model.screen }
    }
}

/// Shows the model chooser, reusing it when already open.
pub fn open_chooser(app: &AppHandle, delay_ms: u64) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        if delay_ms > 0 {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
        }
        if let Some(window) = handle.get_webview_window(CHOOSER_LABEL) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            return;
        }
        let built = WebviewWindowBuilder::new(&handle, CHOOSER_LABEL, WebviewUrl::App("index.html#/chooseWrap".into()))
            .title("点击选择模型")
            .inner_size(720.0, 600.0)
            .resizable(false)
            .decorations(false)
            .transparent(true)
            .shadow(false)
            .always_on_top(true)
            .center()
            .visible(false)
            .build();
        if let Err(error) = built {
            eprintln!("[wrap] chooser creation failed: {error}");
        }
    });
}

/// Straight-alpha RGBA pixels.
pub struct Raster {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u8>,
}

impl Raster {
    fn new(width: u32, height: u32) -> Self {
        Self { width, height, data: vec![0; width as usize * height as usize * 4] }
    }

    fn decode(png_bytes: &[u8]) -> Result<Self, String> {
        let fail = |error: png::DecodingError| format!("读取设备外壳失败：{error}");
        let mut decoder = png::Decoder::new(std::io::Cursor::new(png_bytes));
        decoder.set_transformations(png::Transformations::normalize_to_color8());
        let mut reader = decoder.read_info().map_err(fail)?;
        let mut buffer = vec![0; reader.output_buffer_size().ok_or("设备外壳尺寸无效")?];
        let info = reader.next_frame(&mut buffer).map_err(fail)?;
        buffer.truncate(info.buffer_size());
        let data = match info.color_type {
            png::ColorType::Rgba => buffer,
            png::ColorType::Rgb => buffer.chunks_exact(3).flat_map(|pixel| [pixel[0], pixel[1], pixel[2], 255]).collect(),
            png::ColorType::GrayscaleAlpha => buffer.chunks_exact(2).flat_map(|pixel| [pixel[0], pixel[0], pixel[0], pixel[1]]).collect(),
            png::ColorType::Grayscale => buffer.iter().flat_map(|value| [*value, *value, *value, 255]).collect(),
            png::ColorType::Indexed => return Err("设备外壳格式不受支持".to_string()),
        };
        Ok(Self { width: info.width, height: info.height, data })
    }

    /// Copies `source` (opaque) to `(left, top)`.
    fn replace(&mut self, source: &Raster, left: u32, top: u32) {
        let rows = source.height.min(self.height.saturating_sub(top)) as usize;
        let columns = source.width.min(self.width.saturating_sub(left)) as usize;
        for row in 0..rows {
            let from = row * source.width as usize * 4;
            let to = ((top as usize + row) * self.width as usize + left as usize) * 4;
            self.data[to..to + columns * 4].copy_from_slice(&source.data[from..from + columns * 4]);
        }
    }

    /// Alpha-blends a same-sized `source` over this raster.
    fn overlay(&mut self, source: &Raster) {
        for (target, pixel) in self.data.chunks_exact_mut(4).zip(source.data.chunks_exact(4)) {
            let alpha = pixel[3] as u32;
            if alpha == 255 {
                target.copy_from_slice(pixel);
            } else if alpha > 0 {
                let below = target[3] as u32 * (255 - alpha) / 255;
                let out = alpha + below;
                for channel in 0..3 {
                    target[channel] = ((pixel[channel] as u32 * alpha + target[channel] as u32 * below) / out) as u8;
                }
                target[3] = out as u8;
            }
        }
    }
}

/// Per-output-pixel source taps: area averaging when shrinking, linear interpolation when enlarging.
fn taps(source_start: f64, source_length: f64, source_size: u32, output: u32) -> Vec<(usize, Vec<f32>)> {
    let ratio = source_length / output as f64;
    let last = source_size as usize - 1;
    (0..output)
        .map(|index| {
            if ratio > 1.0 {
                let start = source_start + index as f64 * ratio;
                let end = start + ratio;
                let first = start.floor() as usize;
                let weights = (first..end.ceil() as usize)
                    .map(|pixel| ((end.min(pixel as f64 + 1.0) - start.max(pixel as f64)) / ratio) as f32)
                    .collect::<Vec<_>>();
                (first.min(last), weights)
            } else {
                let center = (source_start + (index as f64 + 0.5) * ratio - 0.5).max(0.0);
                let first = (center.floor() as usize).min(last);
                let fraction = (center - first as f64).clamp(0.0, 1.0) as f32;
                (first, vec![1.0 - fraction, fraction])
            }
        })
        .collect()
}

fn sample(data: &[u8], stride: usize, offset: usize, count: usize, (first, weights): &(usize, Vec<f32>), out: &mut [f32; 4]) {
    *out = [0.0; 4];
    for (step, weight) in weights.iter().enumerate() {
        let position = (first + step).min(count - 1);
        let index = offset + position * stride;
        for channel in 0..4 {
            out[channel] += data[index + channel] as f32 * weight;
        }
    }
}

/// Scales `source` to cover `width`×`height`, cropping the centre so nothing is distorted.
fn cover(source: &Raster, width: u32, height: u32) -> Raster {
    let scale = (width as f64 / source.width as f64).max(height as f64 / source.height as f64);
    let crop_width = (width as f64 / scale).min(source.width as f64);
    let crop_height = (height as f64 / scale).min(source.height as f64);
    let columns = taps((source.width as f64 - crop_width) / 2.0, crop_width, source.width, width);
    let rows = taps((source.height as f64 - crop_height) / 2.0, crop_height, source.height, height);
    let source_stride = source.width as usize * 4;
    let mut horizontal = vec![0f32; width as usize * source.height as usize * 4];
    let mut pixel = [0f32; 4];
    for row in 0..source.height as usize {
        for (column, tap) in columns.iter().enumerate() {
            sample(&source.data, 4, row * source_stride, source.width as usize, tap, &mut pixel);
            horizontal[(row * width as usize + column) * 4..][..4].copy_from_slice(&pixel);
        }
    }
    let mut output = Raster::new(width, height);
    for (row, (first, weights)) in rows.iter().enumerate() {
        for column in 0..width as usize {
            let mut sum = [0f32; 4];
            for (step, weight) in weights.iter().enumerate() {
                let source_row = (first + step).min(source.height as usize - 1);
                let index = (source_row * width as usize + column) * 4;
                for channel in 0..4 {
                    sum[channel] += horizontal[index + channel] * weight;
                }
            }
            let index = (row * width as usize + column) * 4;
            for channel in 0..4 {
                output.data[index + channel] = sum[channel].round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    output
}

/// Places `shot` into the model's screen area and returns the framed RGBA image.
pub fn compose(model: &Model, shot: &Raster) -> Result<Raster, String> {
    let frame = Raster::decode(model.png)?;
    let [x, y, width, height] = model.screen;
    let screen = cover(shot, width, height);
    let mut output = Raster::new(frame.width, frame.height);
    if model.front {
        output.replace(&screen, x, y);
        output.overlay(&frame);
    } else {
        output.data.copy_from_slice(&frame.data);
        output.replace(&screen, x, y);
    }
    Ok(output)
}

fn output(app: &AppHandle, image: &Raster, action: &str) -> Result<Option<String>, String> {
    match action {
        "copy" => screenshot::copy_image(app, &image.data, image.width, image.height).map(|_| None),
        "save" => screenshot::save_png_dialog(app, screenshot::encode_png_rgba(&image.data, image.width, image.height)?).map(Some),
        _ => Err("未知的带壳截图操作".to_string()),
    }
}

fn grab(x: i32, y: i32, width: i32, height: i32) -> Result<Raster, String> {
    let shot = capture::capture_rect(x, y, width, height)?;
    if shot.rgba.len() != shot.width as usize * shot.height as usize * 4 {
        return Err("截图数据不完整".to_string());
    }
    Ok(Raster { width: shot.width, height: shot.height, data: shot.rgba })
}

#[tauri::command]
pub fn list_wrap_models() -> Vec<ModelInfo> {
    MODELS.iter().map(ModelInfo::from).collect()
}

#[tauri::command]
pub fn get_wrap_frame(id: String) -> Result<Response, String> {
    Ok(Response::new(model(&id)?.png.to_vec()))
}

#[tauri::command]
pub fn wrap_chooser_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

/// PC model: hides the chooser, captures the monitor under the cursor, frames it, then saves and
/// copies it. Returns the saved path; the chooser shows the result toast.
#[tauri::command]
pub async fn wrap_fullscreen(app: AppHandle, window: WebviewWindow, id: String) -> Result<String, String> {
    let model = model(&id)?;
    let _ = window.hide();
    tokio::time::sleep(Duration::from_millis(220)).await;
    let monitors = app.available_monitors().unwrap_or_default();
    let cursor = capture::cursor_position();
    let monitor = monitors
        .iter()
        .find(|monitor| {
            let (position, size) = (monitor.position(), monitor.size());
            cursor.is_some_and(|(x, y)| x >= position.x && y >= position.y && x < position.x + size.width as i32 && y < position.y + size.height as i32)
        })
        .or(monitors.first())
        .ok_or("找不到显示器")?;
    let (position, size) = (*monitor.position(), *monitor.size());
    let framed = tauri::async_runtime::spawn_blocking(move || {
        let shot = grab(position.x, position.y, size.width as i32, size.height as i32)?;
        compose(model, &shot)
    })
    .await
    .map_err(|error| error.to_string())??;
    let path = screenshot::write_png(&app, screenshot::encode_png_rgba(&framed.data, framed.width, framed.height)?)?;
    screenshot::copy_to_clipboard(&app, &framed.data, framed.width, framed.height)?;
    Ok(path)
}

/// Mobile model: closes the chooser and opens a draggable frame window.
#[tauri::command]
pub async fn open_mobile_wrap(app: AppHandle, window: WebviewWindow, id: String) -> Result<(), String> {
    let model = model(&id)?;
    let state = app.state::<WrapState>();
    let label = format!("{MOBILE_PREFIX}{}", Uuid::new_v4().simple());
    state.mobile.lock().insert(label.clone(), model.id);
    let height = MOBILE_HEIGHT;
    let width = (height * model.width as f64 / model.height as f64).round();
    let built = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html#/mobileWrap".into()))
        .title(format!("划词助手 带壳截图 {}", model.name))
        .inner_size(width, height)
        .resizable(false)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .visible(false)
        .build();
    let mobile = match built {
        Ok(mobile) => mobile,
        Err(error) => {
            state.mobile.lock().remove(&label);
            return Err(format!("无法创建带壳窗口：{error}"));
        }
    };
    selection::configure_floating_window(&mobile, false);
    capture::exclude_from_capture(&mobile, true);
    let handle = app.clone();
    let closed = label.clone();
    mobile.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            handle.state::<WrapState>().mobile.lock().remove(&closed);
        }
    });
    let _ = window.close();
    Ok(())
}

#[tauri::command]
pub fn get_mobile_wrap_info(window: WebviewWindow, state: State<'_, WrapState>) -> Result<ModelInfo, String> {
    let id = *state.mobile.lock().get(window.label()).ok_or("带壳窗口已关闭")?;
    Ok(model(id)?.into())
}

#[tauri::command]
pub fn mobile_wrap_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

/// Resizes the mobile frame window to `height` physical pixels keeping its centre.
#[tauri::command]
pub fn resize_mobile_wrap(window: WebviewWindow, state: State<'_, WrapState>, height: u32) -> Result<(), String> {
    let id = *state.mobile.lock().get(window.label()).ok_or("带壳窗口已关闭")?;
    let model = model(id)?;
    let height = height.clamp(240, 4000);
    let width = ((height as f64) * model.width as f64 / model.height as f64).round() as u32;
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let size = window.outer_size().map_err(|error| error.to_string())?;
    let x = position.x + size.width as i32 / 2 - width as i32 / 2;
    let y = position.y + size.height as i32 / 2 - height as i32 / 2;
    let _ = window.set_size(PhysicalSize::new(width, height));
    let _ = window.set_position(PhysicalPosition::new(x, y));
    Ok(())
}

/// Captures what lies under the frame's screen area (the window itself is excluded from capture),
/// frames it and copies (`copy`) or saves (`save`) the result.
#[tauri::command]
pub async fn capture_mobile_wrap(app: AppHandle, window: WebviewWindow, action: String) -> Result<Option<String>, String> {
    let id = *app.state::<WrapState>().mobile.lock().get(window.label()).ok_or("带壳窗口已关闭")?;
    let model = model(id)?;
    let position = window.inner_position().map_err(|error| error.to_string())?;
    let size = window.inner_size().map_err(|error| error.to_string())?;
    let scale = size.width as f64 / model.width as f64;
    let [sx, sy, sw, sh] = model.screen;
    let x = position.x + (sx as f64 * scale).round() as i32;
    let y = position.y + (sy as f64 * scale).round() as i32;
    let width = ((sw as f64 * scale).round() as i32).max(1);
    let height = ((sh as f64 * scale).round() as i32).max(1);
    let framed = tauri::async_runtime::spawn_blocking(move || {
        let shot = grab(x, y, width, height)?;
        compose(model, &shot)
    })
    .await
    .map_err(|error| error.to_string())??;
    output(&app, &framed, &action)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_frame_decodes_and_screen_fits() {
        for model in MODELS {
            let frame = Raster::decode(model.png).unwrap();
            assert_eq!((frame.width, frame.height), (model.width, model.height), "{}", model.id);
            let [x, y, width, height] = model.screen;
            assert!(x + width <= model.width && y + height <= model.height, "{}", model.id);
        }
    }

    fn solid(width: u32, height: u32, pixel: [u8; 4]) -> Raster {
        Raster { width, height, data: pixel.repeat(width as usize * height as usize) }
    }

    #[test]
    fn cover_fills_target_without_distortion() {
        for (width, height) in [(100, 100), (400, 120), (7, 300)] {
            let result = cover(&solid(160, 90, [10, 20, 30, 255]), width, height);
            assert_eq!((result.width, result.height), (width, height));
            assert!(result.data.chunks_exact(4).all(|pixel| pixel == [10, 20, 30, 255]));
        }
    }

    #[test]
    fn cover_crops_the_centre() {
        let mut source = solid(30, 10, [0, 0, 0, 255]);
        for row in 0..10 {
            for column in 10..20 {
                source.data[(row * 30 + column) * 4..][..3].copy_from_slice(&[255, 255, 255]);
            }
        }
        let result = cover(&source, 5, 5);
        assert!(result.data.chunks_exact(4).all(|pixel| pixel == [255, 255, 255, 255]));
    }

    #[test]
    fn front_frames_keep_the_screenshot_visible_in_the_screen_hole() {
        let model = model("iphone14promax").unwrap();
        let framed = compose(model, &solid(400, 860, [200, 10, 10, 255])).unwrap();
        let [x, y, width, height] = model.screen;
        let index = (((y + height / 2) * framed.width + x + width / 2) * 4) as usize;
        assert_eq!(framed.data[index..index + 4], [200, 10, 10, 255]);
    }
}
