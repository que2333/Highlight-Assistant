//! Long (scrolling) screenshots: auto-scrolls the page under the selection, matches the overlap
//! between consecutive frames and stitches the new rows below the previous ones.

use crate::{capture, region::{self, InputRect}, screenshot};
use parking_lot::Mutex;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;
use tauri::{ipc::Response, AppHandle, Emitter, Manager, State};

/// Captures stay this far inside the visible frame so the selection border is never recorded.
const INSET: i32 = 3;
const MAX_HEIGHT: u32 = 30_000;
const MIN_OVERLAP: usize = 8;
pub const STITCH_ERROR: &str = "拼接失败，请回到拼接点缓慢滚动页面";

#[derive(Default)]
pub struct ScrollState {
    job: Mutex<Option<Job>>,
}

struct Job {
    id: u64,
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    image: Arc<Mutex<Option<LongImage>>>,
    worker: Option<JoinHandle<()>>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdatePayload {
    id: u64,
    width: u32,
    height: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct StatePayload {
    id: u64,
    paused: bool,
    reason: &'static str,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorPayload {
    id: u64,
    message: String,
}

/// Stitched image: `body` holds all rows above a fixed footer; the footer comes from the last frame.
pub struct LongImage {
    width: u32,
    frame_height: u32,
    body: Vec<u8>,
    footer: Option<u32>,
    last: Vec<u8>,
}

impl LongImage {
    pub fn new(width: u32, frame_height: u32, first: Vec<u8>) -> Self {
        Self { width, frame_height, body: first.clone(), footer: None, last: first }
    }

    fn stride(&self) -> usize {
        self.width as usize * 4
    }

    fn body_rows(&self) -> usize {
        self.body.len() / self.stride()
    }

    /// Appends the rows a frame revealed after the content moved up by `dy` rows.
    pub fn append(&mut self, frame: &[u8], dy: u32, bottom: u32) {
        let stride = self.stride();
        let height = self.frame_height as usize;
        if self.footer.is_none() {
            let footer = bottom.min(self.frame_height.saturating_sub(1));
            self.footer = Some(footer);
            self.body.truncate((height - footer as usize) * stride);
        }
        let end = height - self.footer.unwrap_or(0) as usize;
        let start = end.saturating_sub(dy as usize);
        self.body.extend_from_slice(&frame[start * stride..end * stride]);
        self.last = frame.to_vec();
    }

    pub fn height(&self) -> u32 {
        self.body_rows() as u32 + self.footer.unwrap_or(0)
    }

    fn row(&self, index: usize) -> &[u8] {
        let stride = self.stride();
        let body_rows = self.body_rows();
        if index < body_rows {
            &self.body[index * stride..(index + 1) * stride]
        } else {
            let footer = self.footer.unwrap_or(0) as usize;
            let source = self.frame_height as usize - footer + (index - body_rows);
            &self.last[source * stride..(source + 1) * stride]
        }
    }

    pub fn compose(&self) -> (Vec<u8>, u32, u32) {
        let mut pixels = self.body.clone();
        if let Some(footer) = self.footer.filter(|footer| *footer > 0) {
            let start = (self.frame_height - footer) as usize * self.stride();
            pixels.extend_from_slice(&self.last[start..]);
        }
        (pixels, self.width, self.height())
    }

    /// Nearest-neighbour preview scaled to `max_width`, keeping the newest rows when taller than `max_height`.
    pub fn preview(&self, max_width: u32, max_height: u32) -> (Vec<u8>, u32, u32) {
        let total = self.height().max(1);
        let scale = (max_width.max(1) as f64 / self.width as f64).min(1.0);
        let width = ((self.width as f64 * scale).round() as u32).max(1);
        let full = ((total as f64 * scale).round() as u32).max(1);
        let height = full.min(max_height.max(1));
        let skip = full - height;
        let mut pixels = Vec::with_capacity(width as usize * height as usize * 4);
        for row in 0..height {
            let source_row = (((skip + row) as f64 + 0.5) / scale) as usize;
            let source = self.row(source_row.min(total as usize - 1));
            for column in 0..width {
                let source_column = ((((column as f64) + 0.5) / scale) as usize).min(self.width as usize - 1) * 4;
                pixels.extend_from_slice(&source[source_column..source_column + 4]);
            }
        }
        (pixels, width, height)
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Offset {
    Same,
    Shift { dy: u32, bottom: u32 },
    Unknown,
}

fn row_signature(row: &[u8]) -> (u64, bool) {
    let first = &row[..4];
    let uniform = row.chunks_exact(4).all(|pixel| pixel == first);
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    let mut chunks = row.chunks_exact(8);
    for chunk in &mut chunks {
        let value = u64::from_le_bytes(chunk.try_into().unwrap_or([0; 8]));
        hash = (hash.rotate_left(5) ^ value).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    for byte in chunks.remainder() {
        hash = (hash.rotate_left(5) ^ *byte as u64).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    (hash, uniform)
}

fn signatures(frame: &[u8], width: u32, height: u32) -> Vec<(u64, bool)> {
    let stride = width as usize * 4;
    (0..height as usize).map(|row| row_signature(&frame[row * stride..(row + 1) * stride])).collect()
}

/// Finds how far the content moved up between two frames of the same region.
/// Rows that stay put at the top (sticky headers) and bottom (sticky footers) are excluded.
pub fn find_offset(previous: &[u8], current: &[u8], width: u32, height: u32, hint: Option<u32>) -> Offset {
    let before = signatures(previous, width, height);
    let after = signatures(current, width, height);
    let rows = height as usize;
    let mut top = 0;
    while top < rows && before[top].0 == after[top].0 {
        top += 1;
    }
    if top == rows {
        return Offset::Same;
    }
    let mut bottom = 0;
    while bottom < rows - top && before[rows - 1 - bottom].0 == after[rows - 1 - bottom].0 {
        bottom += 1;
    }
    // A run of identical blank rows is page background, not a sticky footer.
    let footer = if (rows - bottom..rows).all(|row| after[row].1) { 0 } else { bottom };
    let span = rows - top - bottom;
    let mut best: Option<(u32, usize, usize)> = None;
    for dy in 1..span.saturating_sub(MIN_OVERLAP) + 1 {
        let mut matched = 0;
        let mut considered = 0;
        for k in 0..span - dy {
            let current_row = after[top + k];
            let previous_row = before[top + k + dy];
            if current_row.1 && current_row.0 == previous_row.0 {
                continue;
            }
            considered += 1;
            if current_row.0 == previous_row.0 {
                matched += 1;
            }
        }
        if matched < 3 || matched * 100 < considered * 85 {
            continue;
        }
        let ratio = matched * 100 / considered;
        let distance = hint.map(|hint| (dy as i64 - hint as i64).unsigned_abs() as usize).unwrap_or(0);
        let better = match best {
            None => true,
            Some((best_dy, best_ratio, best_matched)) => {
                let best_distance = hint.map(|hint| (best_dy as i64 - hint as i64).unsigned_abs() as usize).unwrap_or(0);
                (ratio, usize::MAX - distance, matched) > (best_ratio, usize::MAX - best_distance, best_matched)
            }
        };
        if better {
            best = Some((dy as u32, ratio, matched));
        }
    }
    match best {
        Some((dy, _, _)) => Offset::Shift { dy, bottom: footer as u32 },
        None => Offset::Unknown,
    }
}

#[cfg(target_os = "windows")]
fn send_wheel(delta: i32) {
    use windows::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_WHEEL, MOUSEINPUT};
    let input = INPUT {
        r#type: INPUT_MOUSE,
        Anonymous: INPUT_0 { mi: MOUSEINPUT { dx: 0, dy: 0, mouseData: delta as u32, dwFlags: MOUSEEVENTF_WHEEL, time: 0, dwExtraInfo: 0 } },
    };
    unsafe {
        SendInput(&[input], std::mem::size_of::<INPUT>() as i32);
    }
}

#[cfg(not(target_os = "windows"))]
fn send_wheel(_delta: i32) {}

fn grab_stable(grabber: &mut capture::RegionGrabber) -> Result<Vec<u8>, String> {
    let mut last = grabber.grab_rgba()?;
    for _ in 0..4 {
        std::thread::sleep(Duration::from_millis(45));
        let next = grabber.grab_rgba()?;
        if next == last {
            return Ok(next);
        }
        last = next;
    }
    Ok(last)
}

struct Worker {
    app: AppHandle,
    id: u64,
    rect: (i32, i32, i32, i32),
    stop: Arc<AtomicBool>,
    paused: Arc<AtomicBool>,
    image: Arc<Mutex<Option<LongImage>>>,
}

impl Worker {
    fn cursor_inside(&self) -> bool {
        let (x, y, width, height) = self.rect;
        capture::cursor_position().is_some_and(|(px, py)| px >= x && py >= y && px < x + width && py < y + height)
    }

    fn emit_state(&self, paused: bool, reason: &'static str) {
        let _ = self.app.emit_to(region::LABEL, "scroll:state", StatePayload { id: self.id, paused, reason });
    }

    fn emit_update(&self, width: u32, height: u32) {
        let _ = self.app.emit_to(region::LABEL, "scroll:update", UpdatePayload { id: self.id, width, height });
    }

    fn emit_error(&self, message: &str) {
        let _ = self.app.emit_to(region::LABEL, "scroll:error", ErrorPayload { id: self.id, message: message.to_string() });
    }

    fn sleep(&self, ms: u64) -> bool {
        std::thread::sleep(Duration::from_millis(ms));
        !self.stop.load(Ordering::SeqCst)
    }

    fn run(&self) -> Result<(), String> {
        let (x, y, width, height) = self.rect;
        let mut grabber = capture::RegionGrabber::new(x, y, width, height)?;
        let (width, height) = (grabber.width(), grabber.height());
        loop {
            if self.stop.load(Ordering::SeqCst) {
                return Ok(());
            }
            if !self.paused.load(Ordering::SeqCst) && self.cursor_inside() {
                break;
            }
            std::thread::sleep(Duration::from_millis(80));
        }
        let first = grab_stable(&mut grabber)?;
        *self.image.lock() = Some(LongImage::new(width, height, first.clone()));
        self.emit_update(width, height);
        let wheel = if height < 400 { -60 } else { -120 };
        let mut previous = first;
        let mut unchanged = 0;
        let mut manual = false;
        let mut hint = None;
        while !self.stop.load(Ordering::SeqCst) {
            if self.paused.load(Ordering::SeqCst) {
                unchanged = 0;
                if !self.sleep(80) { break; }
                continue;
            }
            if manual {
                if !self.sleep(200) { break; }
            } else {
                if !self.cursor_inside() {
                    if !self.sleep(80) { break; }
                    continue;
                }
                send_wheel(wheel);
                if !self.sleep(170) { break; }
            }
            let frame = grab_stable(&mut grabber)?;
            match find_offset(&previous, &frame, width, height, hint) {
                Offset::Same => {
                    if !manual {
                        unchanged += 1;
                        if unchanged >= 3 {
                            unchanged = 0;
                            self.paused.store(true, Ordering::SeqCst);
                            self.emit_state(true, "bottom");
                        }
                    }
                }
                Offset::Shift { dy, bottom } => {
                    unchanged = 0;
                    if manual {
                        manual = false;
                        self.emit_state(false, "resumed");
                    }
                    let total = {
                        let mut guard = self.image.lock();
                        let Some(image) = guard.as_mut() else { break };
                        image.append(&frame, dy, bottom);
                        image.height()
                    };
                    hint = Some(dy);
                    previous = frame;
                    self.emit_update(width, total);
                    if total >= MAX_HEIGHT {
                        self.paused.store(true, Ordering::SeqCst);
                        self.emit_state(true, "limit");
                    }
                }
                Offset::Unknown => {
                    if !manual {
                        manual = true;
                        self.emit_error(STITCH_ERROR);
                    }
                }
            }
        }
        Ok(())
    }
}

/// Stops the job of session `id` without waiting for its worker.
pub fn abort(app: &AppHandle, id: u64) {
    let state = app.state::<ScrollState>();
    let mut job = state.job.lock();
    if job.as_ref().is_some_and(|job| job.id == id) {
        if let Some(job) = job.take() {
            job.stop.store(true, Ordering::SeqCst);
        }
    }
}

#[tauri::command]
pub fn start_scroll_capture(app: AppHandle, state: State<'_, ScrollState>, id: u64, rect: InputRect) -> Result<(), String> {
    let (x, y, width, height) = region::to_absolute(&app, id, rect)?;
    let rect = (x + INSET, y + INSET, width - INSET * 2, height - INSET * 2);
    if rect.2 < 20 || rect.3 < 20 {
        return Err("选区太小，无法长截图".to_string());
    }
    let mut job = state.job.lock();
    if job.is_some() {
        return Err("长截图正在进行".to_string());
    }
    let stop = Arc::new(AtomicBool::new(false));
    let paused = Arc::new(AtomicBool::new(false));
    let image = Arc::new(Mutex::new(None));
    let worker = Worker { app: app.clone(), id, rect, stop: stop.clone(), paused: paused.clone(), image: image.clone() };
    let handle = std::thread::spawn(move || {
        if let Err(error) = worker.run() {
            worker.emit_error(&error);
        }
    });
    *job = Some(Job { id, stop, paused, image, worker: Some(handle) });
    Ok(())
}

#[tauri::command]
pub fn set_scroll_paused(state: State<'_, ScrollState>, id: u64, paused: bool) -> Result<(), String> {
    let job = state.job.lock();
    let job = job.as_ref().filter(|job| job.id == id).ok_or("长截图已结束")?;
    job.paused.store(paused, Ordering::SeqCst);
    Ok(())
}

/// Preview pixels: 8-byte header (width, height as little-endian u32) followed by RGBA.
#[tauri::command]
pub async fn get_scroll_preview(state: State<'_, ScrollState>, id: u64, max_width: u32, max_height: u32) -> Result<Response, String> {
    let image = state.job.lock().as_ref().filter(|job| job.id == id).map(|job| job.image.clone()).ok_or("长截图已结束")?;
    let guard = image.lock();
    let image = guard.as_ref().ok_or("长截图还没有内容")?;
    let (pixels, width, height) = image.preview(max_width.clamp(1, 2000), max_height.clamp(1, 4000));
    let mut body = Vec::with_capacity(8 + pixels.len());
    body.extend_from_slice(&width.to_le_bytes());
    body.extend_from_slice(&height.to_le_bytes());
    body.extend_from_slice(&pixels);
    Ok(Response::new(body))
}

/// Copies (`copy`) or saves (`save`) the long screenshot and closes the overlay.
/// Before scrolling starts this outputs the plain selection.
#[tauri::command]
pub async fn finish_scroll_capture(app: AppHandle, id: u64, action: String, rect: InputRect) -> Result<Option<String>, String> {
    if action != "copy" && action != "save" {
        return Err("未知的长截图操作".to_string());
    }
    let absolute = region::to_absolute(&app, id, rect)?;
    let job = {
        let state = app.state::<ScrollState>();
        let mut job = state.job.lock();
        if job.as_ref().is_some_and(|job| job.id == id) { job.take() } else { None }
    };
    let mut stitched = None;
    if let Some(mut job) = job {
        job.stop.store(true, Ordering::SeqCst);
        if let Some(worker) = job.worker.take() {
            let _ = tauri::async_runtime::spawn_blocking(move || worker.join()).await;
        }
        stitched = job.image.lock().take().map(|image| image.compose());
    }
    let (pixels, width, height) = match stitched {
        Some(result) => result,
        None => {
            region::hide_overlay(&app);
            tokio::time::sleep(Duration::from_millis(150)).await;
            let (x, y, width, height) = absolute;
            let image = tauri::async_runtime::spawn_blocking(move || capture::capture_rect(x, y, width, height))
                .await
                .map_err(|error| error.to_string())??;
            (image.rgba, image.width, image.height)
        }
    };
    let result = if action == "copy" {
        screenshot::copy_image(&app, &pixels, width, height).map(|_| None)
    } else {
        screenshot::save_image(&app, &pixels, width, height).map(Some)
    };
    region::end_session(&app, Some(id));
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Builds a `width`×`height` frame from rows of a tall synthetic page starting at `offset`.
    fn page_frame(page: &[u8], width: u32, height: u32, offset: usize, header: usize) -> Vec<u8> {
        let stride = width as usize * 4;
        let mut frame = Vec::new();
        for row in 0..height as usize {
            let source = if row < header { row } else { row + offset };
            frame.extend_from_slice(&page[source * stride..(source + 1) * stride]);
        }
        frame
    }

    fn synthetic_page(width: u32, rows: usize) -> Vec<u8> {
        let mut page = Vec::new();
        for row in 0..rows {
            for column in 0..width as usize {
                let value = ((row * 31 + column * 7) ^ (row * row)) as u8;
                page.extend_from_slice(&[value, (row % 251) as u8, (column % 13) as u8, 255]);
            }
        }
        page
    }

    #[test]
    fn detects_scroll_distance_and_stitches_rows() {
        let (width, height) = (24, 60);
        let page = synthetic_page(width, 400);
        let first = page_frame(&page, width, height, 0, 0);
        let second = page_frame(&page, width, height, 17, 0);
        assert_eq!(find_offset(&first, &second, width, height, None), Offset::Shift { dy: 17, bottom: 0 });
        let mut image = LongImage::new(width, height, first);
        image.append(&second, 17, 0);
        let (pixels, w, h) = image.compose();
        assert_eq!((w, h), (width, height + 17));
        assert_eq!(pixels, page[..(height as usize + 17) * width as usize * 4].to_vec());
    }

    #[test]
    fn sticky_header_is_kept_once() {
        let (width, height) = (16, 50);
        let page = synthetic_page(width, 300);
        let first = page_frame(&page, width, height, 0, 10);
        let second = page_frame(&page, width, height, 12, 10);
        assert_eq!(find_offset(&first, &second, width, height, None), Offset::Shift { dy: 12, bottom: 0 });
    }

    #[test]
    fn identical_frames_mean_the_page_stopped() {
        let page = synthetic_page(8, 40);
        let frame = page_frame(&page, 8, 30, 0, 0);
        assert_eq!(find_offset(&frame, &frame, 8, 30, None), Offset::Same);
    }

    #[test]
    fn unrelated_frames_cannot_be_stitched() {
        let page = synthetic_page(8, 200);
        let first = page_frame(&page, 8, 30, 0, 0);
        let other: Vec<u8> = first.iter().map(|value| value.wrapping_mul(3).wrapping_add(91)).collect();
        assert_eq!(find_offset(&first, &other, 8, 30, None), Offset::Unknown);
    }

    #[test]
    fn preview_keeps_newest_rows() {
        let page = synthetic_page(4, 100);
        let image = LongImage::new(4, 100, page.clone());
        let (pixels, width, height) = image.preview(4, 10);
        assert_eq!((width, height), (4, 10));
        assert_eq!(pixels, page[90 * 16..].to_vec());
    }
}
