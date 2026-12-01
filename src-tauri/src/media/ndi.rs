use std::sync::Arc;

use crate::media::decoder::{DecodedFrame, MediaDecoder, PixelFormatData};

pub struct NdiReceiverSource {
    source_name: String,
    slate_frame: DecodedFrame,
}

impl NdiReceiverSource {
    pub fn open(source_name: &str) -> Result<Self, String> {
        if source_name.trim().is_empty() {
            return Err("Tên nguồn NDI không được để trống".to_string());
        }
        let rgba = Arc::new(vec![14_u8, 32_u8, 48_u8, 255_u8].repeat(64 * 64));
        Ok(Self {
            source_name: source_name.trim().to_string(),
            slate_frame: DecodedFrame {
                width: 64,
                height: 64,
                pts_ms: 0,
                pixels: PixelFormatData::Rgba8(rgba),
            },
        })
    }

    pub fn source_name(&self) -> &str {
        &self.source_name
    }
}

impl MediaDecoder for NdiReceiverSource {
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
        #[cfg(feature = "ndi")]
        {
            "ndi-sdk-receiver"
        }
        #[cfg(not(feature = "ndi"))]
        {
            "ndi-phase3-adapter"
        }
    }
}
