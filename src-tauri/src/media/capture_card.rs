use std::sync::Arc;

use crate::media::decoder::{DecodedFrame, MediaDecoder, PixelFormatData};

pub struct CaptureCardSource {
    device_id: String,
    slate_frame: DecodedFrame,
}

impl CaptureCardSource {
    pub fn open(device_id: &str) -> Result<Self, String> {
        let id = if device_id.trim().is_empty() {
            "default-hdmi-0".to_string()
        } else {
            device_id.trim().to_string()
        };
        let rgba = Arc::new(vec![16_u8, 28_u8, 42_u8, 255_u8].repeat(64 * 64));
        Ok(Self {
            device_id: id,
            slate_frame: DecodedFrame {
                width: 64,
                height: 64,
                pts_ms: 0,
                pixels: PixelFormatData::Rgba8(rgba),
            },
        })
    }

    pub fn device_id(&self) -> &str {
        &self.device_id
    }
}

impl MediaDecoder for CaptureCardSource {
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
        "capture-card-phase2"
    }
}
