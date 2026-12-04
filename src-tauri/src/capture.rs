//! Platform screen capture. Pixels are returned as top-down RGBA in physical pixels.

pub struct CapturedImage {
    /// Virtual-desktop origin in physical pixels; may be negative with monitors left of/above the primary one.
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

/// Converts BGRA pixels from GDI into opaque RGBA in place.
pub fn bgra_to_opaque_rgba(pixels: &mut [u8]) {
    for pixel in pixels.chunks_exact_mut(4) {
        pixel.swap(0, 2);
        pixel[3] = 255;
    }
}

#[cfg(target_os = "windows")]
pub fn capture_screen() -> Result<CapturedImage, String> {
    let (x, y, width, height) = virtual_bounds();
    capture_rect(x, y, width, height)
}

/// Virtual-desktop bounds in physical pixels: `(x, y, width, height)`.
#[cfg(target_os = "windows")]
pub fn virtual_bounds() -> (i32, i32, i32, i32) {
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };
    unsafe {
        (
            GetSystemMetrics(SM_XVIRTUALSCREEN),
            GetSystemMetrics(SM_YVIRTUALSCREEN),
            GetSystemMetrics(SM_CXVIRTUALSCREEN),
            GetSystemMetrics(SM_CYVIRTUALSCREEN),
        )
    }
}

/// Captures a rectangle of the virtual desktop (physical pixels) as opaque RGBA.
#[cfg(target_os = "windows")]
pub fn capture_rect(x: i32, y: i32, width: i32, height: i32) -> Result<CapturedImage, String> {
    use std::ffi::c_void;
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject,
        GdiFlush, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HGDIOBJ, SRCCOPY,
    };

    unsafe {
        if width <= 0 || height <= 0 {
            return Err("无法读取屏幕尺寸".to_string());
        }
        let screen = GetDC(None);
        if screen.is_invalid() {
            return Err("无法访问屏幕画面".to_string());
        }
        let memory = CreateCompatibleDC(Some(screen));
        if memory.is_invalid() {
            ReleaseDC(None, screen);
            return Err("无法创建截图缓冲区".to_string());
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut c_void = std::ptr::null_mut();
        let bitmap = match CreateDIBSection(Some(memory), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(bitmap) if !bits.is_null() => bitmap,
            _ => {
                let _ = DeleteDC(memory);
                ReleaseDC(None, screen);
                return Err("无法分配截图内存".to_string());
            }
        };
        let previous = SelectObject(memory, HGDIOBJ::from(bitmap));
        let copied = BitBlt(memory, 0, 0, width, height, Some(screen), x, y, SRCCOPY | CAPTUREBLT);
        let result = copied.map(|_| {
            let _ = GdiFlush();
            let length = width as usize * height as usize * 4;
            let mut rgba = std::slice::from_raw_parts(bits as *const u8, length).to_vec();
            bgra_to_opaque_rgba(&mut rgba);
            CapturedImage { x, y, width: width as u32, height: height as u32, rgba }
        });
        SelectObject(memory, previous);
        let _ = DeleteObject(HGDIOBJ::from(bitmap));
        let _ = DeleteDC(memory);
        ReleaseDC(None, screen);
        result.map_err(|error| format!("截取屏幕失败：{error}"))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn capture_screen() -> Result<CapturedImage, String> {
    Err("当前平台暂不支持截图".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn capture_rect(_x: i32, _y: i32, _width: i32, _height: i32) -> Result<CapturedImage, String> {
    Err("当前平台暂不支持截图".to_string())
}

#[cfg(not(target_os = "windows"))]
pub fn virtual_bounds() -> (i32, i32, i32, i32) {
    (0, 0, 0, 0)
}

/// Reusable GDI grabber for repeated captures of one region (long screenshots).
/// Not `Send`: create and use it on a single worker thread.
#[cfg(target_os = "windows")]
pub struct RegionGrabber {
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    screen: windows::Win32::Graphics::Gdi::HDC,
    memory: windows::Win32::Graphics::Gdi::HDC,
    bitmap: windows::Win32::Graphics::Gdi::HBITMAP,
    previous: windows::Win32::Graphics::Gdi::HGDIOBJ,
    bits: *mut std::ffi::c_void,
    cursor_cache: Option<(isize, i32, i32)>,
}

#[cfg(target_os = "windows")]
impl RegionGrabber {
    pub fn new(x: i32, y: i32, width: i32, height: i32) -> Result<Self, String> {
        use windows::Win32::Graphics::Gdi::{
            CreateCompatibleDC, CreateDIBSection, DeleteDC, GetDC, ReleaseDC, SelectObject, BITMAPINFO,
            BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HGDIOBJ,
        };
        if width <= 0 || height <= 0 {
            return Err("选区尺寸无效".to_string());
        }
        unsafe {
            let screen = GetDC(None);
            if screen.is_invalid() {
                return Err("无法访问屏幕画面".to_string());
            }
            let memory = CreateCompatibleDC(Some(screen));
            if memory.is_invalid() {
                ReleaseDC(None, screen);
                return Err("无法创建截图缓冲区".to_string());
            }
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: -height,
                    biPlanes: 1,
                    biBitCount: 32,
                    biCompression: BI_RGB.0,
                    ..Default::default()
                },
                ..Default::default()
            };
            let mut bits: *mut std::ffi::c_void = std::ptr::null_mut();
            let bitmap = match CreateDIBSection(Some(memory), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(bitmap) if !bits.is_null() => bitmap,
                _ => {
                    let _ = DeleteDC(memory);
                    ReleaseDC(None, screen);
                    return Err("无法分配截图内存".to_string());
                }
            };
            let previous = SelectObject(memory, HGDIOBJ::from(bitmap));
            Ok(Self { x, y, width, height, screen, memory, bitmap, previous, bits, cursor_cache: None })
        }
    }

    pub fn width(&self) -> u32 {
        self.width as u32
    }

    pub fn height(&self) -> u32 {
        self.height as u32
    }

    /// Copies the region into the internal buffer and returns it as top-down BGRA (alpha undefined).
    pub fn grab(&mut self, draw_cursor: bool) -> Result<&[u8], String> {
        use windows::Win32::Graphics::Gdi::{BitBlt, GdiFlush, CAPTUREBLT, SRCCOPY};
        unsafe {
            BitBlt(self.memory, 0, 0, self.width, self.height, Some(self.screen), self.x, self.y, SRCCOPY | CAPTUREBLT)
                .map_err(|error| format!("截取屏幕失败：{error}"))?;
            if draw_cursor {
                self.draw_cursor();
            }
            let _ = GdiFlush();
            let length = self.width as usize * self.height as usize * 4;
            Ok(std::slice::from_raw_parts(self.bits as *const u8, length))
        }
    }

    /// Grabs the region as opaque RGBA (owned copy).
    pub fn grab_rgba(&mut self) -> Result<Vec<u8>, String> {
        let mut pixels = self.grab(false)?.to_vec();
        bgra_to_opaque_rgba(&mut pixels);
        Ok(pixels)
    }

    unsafe fn draw_cursor(&mut self) {
        use windows::Win32::Graphics::Gdi::DeleteObject;
        use windows::Win32::Graphics::Gdi::HGDIOBJ;
        use windows::Win32::UI::WindowsAndMessaging::{
            DrawIconEx, GetCursorInfo, GetIconInfo, CURSORINFO, CURSOR_SHOWING, DI_NORMAL, HICON, ICONINFO,
        };
        let mut info = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
        if GetCursorInfo(&mut info).is_err() || (info.flags.0 & CURSOR_SHOWING.0) == 0 || info.hCursor.is_invalid() {
            return;
        }
        let key = info.hCursor.0 as isize;
        let (hot_x, hot_y) = match self.cursor_cache {
            Some((cached, hot_x, hot_y)) if cached == key => (hot_x, hot_y),
            _ => {
                let mut icon = ICONINFO::default();
                if GetIconInfo(HICON(info.hCursor.0), &mut icon).is_err() {
                    return;
                }
                if !icon.hbmMask.is_invalid() {
                    let _ = DeleteObject(HGDIOBJ::from(icon.hbmMask));
                }
                if !icon.hbmColor.is_invalid() {
                    let _ = DeleteObject(HGDIOBJ::from(icon.hbmColor));
                }
                let hot = (icon.xHotspot as i32, icon.yHotspot as i32);
                self.cursor_cache = Some((key, hot.0, hot.1));
                hot
            }
        };
        let left = info.ptScreenPos.x - self.x - hot_x;
        let top = info.ptScreenPos.y - self.y - hot_y;
        let _ = DrawIconEx(self.memory, left, top, HICON(info.hCursor.0), 0, 0, 0, None, DI_NORMAL);
    }
}

#[cfg(target_os = "windows")]
impl Drop for RegionGrabber {
    fn drop(&mut self) {
        use windows::Win32::Graphics::Gdi::{DeleteDC, DeleteObject, ReleaseDC, SelectObject, HGDIOBJ};
        unsafe {
            SelectObject(self.memory, self.previous);
            let _ = DeleteObject(HGDIOBJ::from(self.bitmap));
            let _ = DeleteDC(self.memory);
            ReleaseDC(None, self.screen);
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub struct RegionGrabber;

#[cfg(not(target_os = "windows"))]
impl RegionGrabber {
    pub fn new(_x: i32, _y: i32, _width: i32, _height: i32) -> Result<Self, String> {
        Err("当前系统暂不支持区域截取".to_string())
    }

    pub fn width(&self) -> u32 {
        0
    }

    pub fn height(&self) -> u32 {
        0
    }

    pub fn grab(&mut self, _draw_cursor: bool) -> Result<&[u8], String> {
        Err("当前系统暂不支持区域截取".to_string())
    }

    pub fn grab_rgba(&mut self) -> Result<Vec<u8>, String> {
        Err("当前系统暂不支持区域截取".to_string())
    }
}

/// Current cursor position in physical virtual-desktop pixels.
#[cfg(target_os = "windows")]
pub fn cursor_position() -> Option<(i32, i32)> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
    let mut point = POINT::default();
    unsafe { GetCursorPos(&mut point).ok().map(|_| (point.x, point.y)) }
}

#[cfg(not(target_os = "windows"))]
pub fn cursor_position() -> Option<(i32, i32)> {
    None
}

/// Visible top-level windows, top-most first, as physical `(x, y, width, height)`.
#[cfg(target_os = "windows")]
pub fn window_rects(include_current_process: bool) -> Vec<(i32, i32, i32, i32)> {
    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowLongPtrW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW};

    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> BOOL {
        let (include_current_process, list) = &mut *(data.0 as *mut (bool, Vec<(i32, i32, i32, i32)>));
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if !*include_current_process && pid == GetCurrentProcessId() {
            return BOOL(1);
        }
        if *include_current_process && pid == GetCurrentProcessId()
            && GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TOOLWINDOW.0 as isize != 0 {
            return BOOL(1);
        }
        let mut cloaked = 0u32;
        if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut u32 as *mut _, 4).is_ok() && cloaked != 0 {
            return BOOL(1);
        }
        let mut rect = RECT::default();
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut _,
            std::mem::size_of::<RECT>() as u32,
        )
        .is_err()
        {
            return BOOL(1);
        }
        let width = rect.right - rect.left;
        let height = rect.bottom - rect.top;
        if width > 1 && height > 1 {
            list.push((rect.left, rect.top, width, height));
        }
        BOOL(1)
    }

    let mut data = (include_current_process, Vec::<(i32, i32, i32, i32)>::new());
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut data as *mut _ as isize));
    }
    data.1
}

#[cfg(not(target_os = "windows"))]
pub fn window_rects(_include_current_process: bool) -> Vec<(i32, i32, i32, i32)> {
    Vec::new()
}

/// Keeps a window out of screen captures (our own BitBlt included). Requires Windows 10 2004+; best effort.
#[cfg(target_os = "windows")]
pub fn exclude_from_capture(window: &tauri::WebviewWindow, exclude: bool) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};
    if let Ok(raw) = window.hwnd() {
        unsafe {
            let _ = SetWindowDisplayAffinity(HWND(raw.0), if exclude { WDA_EXCLUDEFROMCAPTURE } else { WDA_NONE });
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn exclude_from_capture(_window: &tauri::WebviewWindow, _exclude: bool) {}

/// Local time formatted for file names, e.g. `20261201_093015`.
#[cfg(target_os = "windows")]
pub fn local_timestamp() -> String {
    let time = unsafe { windows::Win32::System::SystemInformation::GetLocalTime() };
    format!(
        "{:04}{:02}{:02}_{:02}{:02}{:02}",
        time.wYear, time.wMonth, time.wDay, time.wHour, time.wMinute, time.wSecond
    )
}

#[cfg(not(target_os = "windows"))]
pub fn local_timestamp() -> String {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gdi_pixels_become_opaque_rgba() {
        let mut pixels = vec![10, 20, 30, 0, 1, 2, 3, 7];
        bgra_to_opaque_rgba(&mut pixels);
        assert_eq!(pixels, vec![30, 20, 10, 255, 3, 2, 1, 255]);
    }
}
