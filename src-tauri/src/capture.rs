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
    use std::ffi::c_void;
    use windows::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject,
        BITMAPINFO, BITMAPINFOHEADER, BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, HGDIOBJ, SRCCOPY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
    };

    unsafe {
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height = GetSystemMetrics(SM_CYVIRTUALSCREEN);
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
