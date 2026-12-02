use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Position, Size, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::show::model::{OutputConfig, OutputMode};

pub const LED_OUTPUT_WINDOW_LABEL: &str = "led-output";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    pub index: usize,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
}

pub fn list_monitors_info(app: &AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let primary_pos = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| (m.position().x, m.position().y));

    let monitors = app
        .available_monitors()
        .map_err(|e| format!("Không đọc được danh sách màn hình: {e}"))?;

    let mut items = Vec::with_capacity(monitors.len());
    for (index, monitor) in monitors.into_iter().enumerate() {
        let pos = monitor.position();
        let size = monitor.size();
        let is_primary = primary_pos == Some((pos.x, pos.y));
        let raw_name = monitor
            .name()
            .cloned()
            .unwrap_or_else(|| format!("Màn hình #{}", index + 1));
        items.push(MonitorInfo {
            index,
            name: raw_name,
            width: size.width,
            height: size.height,
            x: pos.x,
            y: pos.y,
            scale_factor: monitor.scale_factor(),
            is_primary,
        });
    }
    Ok(items)
}

/// Ensures the borderless fullscreen LED output `WebviewWindow` (`?mode=projector`)
/// is positioned on the selected monitor/custom rect, supporting hardware-decoded Video,
/// Images, Screen/Window Capture, Camera/HDMI Capture, and Web/YouTube embeds.
pub fn ensure_projector_webview_window(
    app: &AppHandle,
    config: &OutputConfig,
) -> Result<Option<(u32, u32)>, String> {
    if !config.active {
        if let Some(existing) = app.get_webview_window(LED_OUTPUT_WINDOW_LABEL) {
            let _ = existing.hide();
        }
        return Ok(None);
    }

    let window = match app.get_webview_window(LED_OUTPUT_WINDOW_LABEL) {
        Some(existing) => existing,
        None => WebviewWindowBuilder::new(
            app,
            LED_OUTPUT_WINDOW_LABEL,
            WebviewUrl::App("index.html?mode=projector".into()),
        )
        .title("LEDStage — Đầu Ra Màn Hình LED")
        .decorations(false)
        .always_on_top(config.always_on_top)
        .resizable(!config.lock_window)
        .skip_taskbar(true)
        .focused(false)
        .visible(false)
        .build()
        .map_err(|e| format!("Không thể khởi tạo cửa sổ màn LED: {e}"))?,
    };

    let _ = window.set_decorations(false);
    let _ = window.set_always_on_top(config.always_on_top);
    let _ = window.set_cursor_visible(!config.hide_cursor);
    let _ = window.set_resizable(!config.lock_window);

    let (target_w, target_h) = apply_output_geometry(app, &window, &config.target)?;
    let _ = window.show();

    Ok(Some((target_w.max(64), target_h.max(64))))
}

fn apply_output_geometry(
    app: &AppHandle,
    window: &WebviewWindow,
    target: &OutputMode,
) -> Result<(u32, u32), String> {
    match target {
        OutputMode::MonitorFullscreen { monitor_index } => {
            let monitors = app
                .available_monitors()
                .map_err(|e| format!("Không thể truy vấn màn hình đích: {e}"))?;
            let chosen = monitors
                .get(*monitor_index)
                .or_else(|| monitors.first())
                .ok_or_else(|| "Không phát hiện màn hình hiển thị nào".to_string())?;

            let pos = chosen.position();
            let size = chosen.size();
            let _ = window.set_fullscreen(false);
            let _ = window.set_position(Position::Physical(PhysicalPosition::new(pos.x, pos.y)));
            let _ = window.set_size(Size::Physical(PhysicalSize::new(size.width, size.height)));
            let _ = window.set_fullscreen(true);
            Ok((size.width, size.height))
        }
        OutputMode::CustomRect {
            x,
            y,
            width,
            height,
        } => {
            if *width == 0 || *height == 0 {
                return Err("Chiều rộng và chiều cao vùng LED phải lớn hơn 0".to_string());
            }
            let _ = window.set_fullscreen(false);
            let _ = window.set_position(Position::Physical(PhysicalPosition::new(*x, *y)));
            let _ = window.set_size(Size::Physical(PhysicalSize::new(*width, *height)));
            Ok((*width, *height))
        }
    }
}
