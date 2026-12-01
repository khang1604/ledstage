use std::io::Cursor;
use std::time::{Duration, Instant};

use base64::Engine as _;
use image::{ImageFormat, RgbaImage};
use serde::{Deserialize, Serialize};

use crate::media::decoder::{DecodedFrame, PixelFormatData};
use crate::media::overlay::OverlayBitmap;

pub const PREVIEW_PROXY_WIDTH: u32 = 480;
pub const PREVIEW_PROXY_HEIGHT: u32 = 270;
const MIN_PROXY_INTERVAL: Duration = Duration::from_millis(41); // ~24 fps

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewProxyPayload {
    pub slot: String,
    pub width: u32,
    pub height: u32,
    pub data_url: String,
}

pub struct PreviewBridge {
    last_live_emit: Option<Instant>,
    last_next_emit: Option<Instant>,
}

impl Default for PreviewBridge {
    fn default() -> Self {
        Self::new()
    }
}

impl PreviewBridge {
    pub fn new() -> Self {
        Self {
            last_live_emit: None,
            last_next_emit: None,
        }
    }

    pub fn maybe_encode_proxy(
        &mut self,
        is_live_slot: bool,
        frame: &DecodedFrame,
        overlay: Option<(&OverlayBitmap, f32)>,
        blackout_gain: f32,
    ) -> Option<PreviewProxyPayload> {
        let now = Instant::now();
        let last_ref = if is_live_slot {
            &mut self.last_live_emit
        } else {
            &mut self.last_next_emit
        };

        if let Some(prev) = *last_ref {
            if now.duration_since(prev) < MIN_PROXY_INTERVAL {
                return None;
            }
        }
        *last_ref = Some(now);

        let rgba_buf = downscale_frame_to_proxy(frame, overlay, blackout_gain);
        let img = RgbaImage::from_raw(PREVIEW_PROXY_WIDTH, PREVIEW_PROXY_HEIGHT, rgba_buf)?;
        let mut png_bytes = Cursor::new(Vec::with_capacity(16_384));
        img.write_to(&mut png_bytes, ImageFormat::Png).ok()?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(png_bytes.into_inner());

        Some(PreviewProxyPayload {
            slot: if is_live_slot {
                "live".to_string()
            } else {
                "next".to_string()
            },
            width: PREVIEW_PROXY_WIDTH,
            height: PREVIEW_PROXY_HEIGHT,
            data_url: format!("data:image/png;base64,{encoded}"),
        })
    }
}

pub fn downscale_frame_to_proxy(
    frame: &DecodedFrame,
    overlay: Option<(&OverlayBitmap, f32)>,
    blackout_gain: f32,
) -> Vec<u8> {
    let dst_w = PREVIEW_PROXY_WIDTH as usize;
    let dst_h = PREVIEW_PROXY_HEIGHT as usize;
    let src_w = frame.width.max(1) as usize;
    let src_h = frame.height.max(1) as usize;
    let gain = blackout_gain.clamp(0.0, 1.0);
    let mut out = vec![0_u8; dst_w * dst_h * 4];

    for py in 0..dst_h {
        let sy = (py * src_h) / dst_h;
        for px in 0..dst_w {
            let sx = (px * src_w) / dst_w;
            let mut rgb = sample_frame_rgb(frame, sx, sy, src_w);

            if let Some((ov, opacity)) = overlay {
                let ov_op = opacity.clamp(0.0, 1.0);
                if ov_op > 0.005 && ov.width > 0 && ov.height > 0 {
                    let ox = (px * (ov.width as usize)) / dst_w;
                    let oy = (py * (ov.height as usize)) / dst_h;
                    let oidx = (oy * (ov.width as usize) + ox) * 4;
                    if oidx + 3 < ov.premultiplied_rgba.len() {
                        let or_p = (ov.premultiplied_rgba[oidx] as f32) * ov_op;
                        let og_p = (ov.premultiplied_rgba[oidx + 1] as f32) * ov_op;
                        let ob_p = (ov.premultiplied_rgba[oidx + 2] as f32) * ov_op;
                        let oa = ((ov.premultiplied_rgba[oidx + 3] as f32) / 255.0) * ov_op;
                        rgb[0] = (or_p + (rgb[0] as f32) * (1.0 - oa)).clamp(0.0, 255.0) as u8;
                        rgb[1] = (og_p + (rgb[1] as f32) * (1.0 - oa)).clamp(0.0, 255.0) as u8;
                        rgb[2] = (ob_p + (rgb[2] as f32) * (1.0 - oa)).clamp(0.0, 255.0) as u8;
                    }
                }
            }

            let didx = (py * dst_w + px) * 4;
            out[didx] = ((rgb[0] as f32) * gain).round() as u8;
            out[didx + 1] = ((rgb[1] as f32) * gain).round() as u8;
            out[didx + 2] = ((rgb[2] as f32) * gain).round() as u8;
            out[didx + 3] = 255;
        }
    }
    out
}

fn sample_frame_rgb(frame: &DecodedFrame, sx: usize, sy: usize, src_w: usize) -> [u8; 3] {
    match &frame.pixels {
        PixelFormatData::Rgba8(bytes) => {
            let idx = (sy * src_w + sx) * 4;
            if idx + 2 < bytes.len() {
                [bytes[idx], bytes[idx + 1], bytes[idx + 2]]
            } else {
                [13, 14, 18]
            }
        }
        PixelFormatData::Nv12 { y_plane, uv_plane } => {
            let y_idx = sy * src_w + sx;
            let uv_idx = (sy / 2) * src_w + (sx & !1);
            if y_idx < y_plane.len() && uv_idx + 1 < uv_plane.len() {
                let y = 1.1643836 * ((y_plane[y_idx] as f32) - 16.0).max(0.0);
                let cb = (uv_plane[uv_idx] as f32) - 128.0;
                let cr = (uv_plane[uv_idx + 1] as f32) - 128.0;
                let r = (y + 1.7927411 * cr).clamp(0.0, 255.0) as u8;
                let g = (y - 0.2132486 * cb - 0.5329093 * cr).clamp(0.0, 255.0) as u8;
                let b = (y + 2.1124018 * cb).clamp(0.0, 255.0) as u8;
                [r, g, b]
            } else {
                [13, 14, 18]
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    #[test]
    fn downscales_frame_to_480x270_and_throttles_proxy_emission() {
        let frame = DecodedFrame {
            width: 64,
            height: 64,
            pts_ms: 0,
            pixels: PixelFormatData::Rgba8(Arc::new([200_u8, 100, 50, 255].repeat(64 * 64))),
        };
        let mut bridge = PreviewBridge::new();
        let first = bridge.maybe_encode_proxy(true, &frame, None, 1.0).expect("first proxy");
        assert_eq!(first.width, PREVIEW_PROXY_WIDTH);
        assert_eq!(first.height, PREVIEW_PROXY_HEIGHT);
        assert!(first.data_url.starts_with("data:image/png;base64,"));
        // Immediate second call within 41ms is throttled
        assert!(bridge.maybe_encode_proxy(true, &frame, None, 1.0).is_none());
    }
}
