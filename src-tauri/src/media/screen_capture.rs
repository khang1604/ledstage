use std::sync::Arc;

use crate::media::decoder::{DecodedFrame, MediaDecoder, PixelFormatData};

pub struct ScreenCaptureSource {
    target_id: String,
    slate_frame: DecodedFrame,
}

impl ScreenCaptureSource {
    pub fn open(target_id: &str) -> Result<Self, String> {
        let normalized = if target_id.trim().is_empty() {
            "monitor-0".to_string()
        } else {
            target_id.trim().to_string()
        };
        let rgba = Arc::new(vec![20_u8, 24_u8, 38_u8, 255_u8].repeat(64 * 64));
        Ok(Self {
            target_id: normalized,
            slate_frame: DecodedFrame {
                width: 64,
                height: 64,
                pts_ms: 0,
                pixels: PixelFormatData::Rgba8(rgba),
            },
        })
    }

    pub fn target_id(&self) -> &str {
        &self.target_id
    }
}

impl MediaDecoder for ScreenCaptureSource {
    fn decode_next_frame(&mut self, target_pts_ms: u64) -> Result<Option<DecodedFrame>, String> {
        let mut frame = self.slate_frame.clone();
        frame.pts_ms = target_pts_ms;
        Ok(Some(frame))
    }

    fn seek_ms(&mut self, _position_ms: u64) -> Result<(), String> {
        Ok(())
    }

    fn duration_ms(&self) -> Option<u64> {
        None
    }

    fn backend_name(&self) -> &'static str {
        "screen-capture-phase2"
    }
}
