use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdout, Command, Stdio};
use std::sync::Arc;

use crate::media::capture_card::CaptureCardSource;
use crate::media::ndi::NdiReceiverSource;
use crate::media::screen_capture::ScreenCaptureSource;
use crate::media::web_source::WebOverlaySource;
use crate::show::model::CueSource;
use crate::show::packer::validate_no_path_traversal;

const PIPE_PROXY_WIDTH: u32 = 1280;
const PIPE_PROXY_HEIGHT: u32 = 720;
const RGBA_CHANNELS: usize = 4;

#[derive(Debug, Clone)]
pub enum PixelFormatData {
    Rgba8(Arc<Vec<u8>>),
    Nv12 {
        y_plane: Arc<Vec<u8>>,
        uv_plane: Arc<Vec<u8>>,
    },
}

#[derive(Debug, Clone)]
pub struct DecodedFrame {
    pub width: u32,
    pub height: u32,
    pub pts_ms: u64,
    pub pixels: PixelFormatData,
}

pub trait MediaDecoder: Send {
    fn decode_next_frame(&mut self, target_pts_ms: u64) -> Result<Option<DecodedFrame>, String>;
    fn seek_ms(&mut self, position_ms: u64) -> Result<(), String>;
    fn duration_ms(&self) -> Option<u64>;
    fn backend_name(&self) -> &'static str;
}

pub fn parse_hex_rgba(hex: &str) -> [u8; 4] {
    let clean = hex.trim().trim_start_matches('#');
    match clean.len() {
        3 => {
            let r = u8::from_str_radix(&clean[0..1], 16).unwrap_or(0) * 17;
            let g = u8::from_str_radix(&clean[1..2], 16).unwrap_or(0) * 17;
            let b = u8::from_str_radix(&clean[2..3], 16).unwrap_or(0) * 17;
            [r, g, b, 255]
        }
        6 => {
            let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(13);
            let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(14);
            let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(18);
            [r, g, b, 255]
        }
        8 => {
            let r = u8::from_str_radix(&clean[0..2], 16).unwrap_or(13);
            let g = u8::from_str_radix(&clean[2..4], 16).unwrap_or(14);
            let b = u8::from_str_radix(&clean[4..6], 16).unwrap_or(18);
            let a = u8::from_str_radix(&clean[6..8], 16).unwrap_or(255);
            [r, g, b, a]
        }
        _ => [13, 14, 18, 255],
    }
}

pub struct SolidColorDecoder {
    cached_frame: DecodedFrame,
}

impl SolidColorDecoder {
    pub fn new(hex: &str) -> Self {
        let rgba = parse_hex_rgba(hex);
        let buf = rgba.repeat(64 * 64);
        Self {
            cached_frame: DecodedFrame {
                width: 64,
                height: 64,
                pts_ms: 0,
                pixels: PixelFormatData::Rgba8(Arc::new(buf)),
            },
        }
    }
}

impl MediaDecoder for SolidColorDecoder {
    fn decode_next_frame(&mut self, target_pts_ms: u64) -> Result<Option<DecodedFrame>, String> {
        let mut frame = self.cached_frame.clone();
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
        "solid-color-rgba"
    }
}

pub struct StaticImageDecoder {
    cached_frame: DecodedFrame,
}

impl StaticImageDecoder {
    pub fn open(raw_path: &str, base_dir: Option<&Path>) -> Result<Self, String> {
        validate_no_path_traversal(raw_path)?;
        let resolved = resolve_asset_path(raw_path, base_dir);
        let decoded = image::open(&resolved)
            .map_err(|e| format!("Không thể giải mã ảnh '{}': {e}", resolved.display()))?
            .to_rgba8();
        let (width, height) = decoded.dimensions();
        Ok(Self {
            cached_frame: DecodedFrame {
                width,
                height,
                pts_ms: 0,
                pixels: PixelFormatData::Rgba8(Arc::new(decoded.into_raw())),
            },
        })
    }
}

impl MediaDecoder for StaticImageDecoder {
    fn decode_next_frame(&mut self, target_pts_ms: u64) -> Result<Option<DecodedFrame>, String> {
        let mut frame = self.cached_frame.clone();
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
        "pure-rust-image"
    }
}

pub struct FfmpegCliPipeDecoder {
    file_path: PathBuf,
    declared_duration_ms: Option<u64>,
    child: Option<Child>,
    stdout: Option<ChildStdout>,
    fallback_frame: DecodedFrame,
    pipe_failed: bool,
}

impl FfmpegCliPipeDecoder {
    pub fn open(
        raw_path: &str,
        duration_ms: Option<u64>,
        base_dir: Option<&Path>,
    ) -> Result<Self, String> {
        validate_no_path_traversal(raw_path)?;
        let file_path = resolve_asset_path(raw_path, base_dir);
        let fallback_rgba = [13_u8, 18_u8, 28_u8, 255_u8].repeat(64 * 64);
        let mut decoder = Self {
            file_path,
            declared_duration_ms: duration_ms,
            child: None,
            stdout: None,
            fallback_frame: DecodedFrame {
                width: 64,
                height: 64,
                pts_ms: 0,
                pixels: PixelFormatData::Rgba8(Arc::new(fallback_rgba)),
            },
            pipe_failed: false,
        };
        let _ = decoder.spawn_pipe(0);
        Ok(decoder)
    }

    fn terminate_child(&mut self) {
        self.stdout = None;
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }

    fn spawn_pipe(&mut self, start_ms: u64) -> Result<(), String> {
        self.terminate_child();
        if !self.file_path.is_file() {
            self.pipe_failed = true;
            return Err("Tệp video chưa tồn tại trên đĩa".to_string());
        }
        let start_sec = format!("{:.3}", start_ms as f64 / 1000.0);
        let scale_arg = format!("scale={PIPE_PROXY_WIDTH}:{PIPE_PROXY_HEIGHT}");

        let mut child = Command::new("ffmpeg")
            .args([
                "-v",
                "error",
                "-nostdin",
                "-ss",
                &start_sec,
                "-i",
            ])
            .arg(&self.file_path)
            .args([
                "-f",
                "rawvideo",
                "-pix_fmt",
                "rgba",
                "-vf",
                &scale_arg,
                "-r",
                "30",
                "-",
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| {
                self.pipe_failed = true;
                format!("Không tìm thấy tiến trình ffmpeg CLI: {e}")
            })?;

        self.stdout = child.stdout.take();
        self.child = Some(child);
        self.pipe_failed = false;
        Ok(())
    }
}

impl Drop for FfmpegCliPipeDecoder {
    fn drop(&mut self) {
        self.terminate_child();
    }
}

impl MediaDecoder for FfmpegCliPipeDecoder {
    fn decode_next_frame(&mut self, target_pts_ms: u64) -> Result<Option<DecodedFrame>, String> {
        if !self.pipe_failed {
            if let Some(ref mut out) = self.stdout {
                let frame_bytes =
                    (PIPE_PROXY_WIDTH as usize) * (PIPE_PROXY_HEIGHT as usize) * RGBA_CHANNELS;
                let mut raw = vec![0_u8; frame_bytes];
                match out.read_exact(&mut raw) {
                    Ok(()) => {
                        return Ok(Some(DecodedFrame {
                            width: PIPE_PROXY_WIDTH,
                            height: PIPE_PROXY_HEIGHT,
                            pts_ms: target_pts_ms,
                            pixels: PixelFormatData::Rgba8(Arc::new(raw)),
                        }));
                    }
                    Err(_) => {
                        self.terminate_child();
                        self.pipe_failed = true;
                    }
                }
            }
        }
        let mut fallback = self.fallback_frame.clone();
        fallback.pts_ms = target_pts_ms;
        Ok(Some(fallback))
    }

    fn seek_ms(&mut self, position_ms: u64) -> Result<(), String> {
        let _ = self.spawn_pipe(position_ms);
        Ok(())
    }

    fn duration_ms(&self) -> Option<u64> {
        self.declared_duration_ms
    }

    fn backend_name(&self) -> &'static str {
        #[cfg(feature = "ffmpeg-hw")]
        {
            "ffmpeg-hw-d3d11va-vaapi"
        }
        #[cfg(not(feature = "ffmpeg-hw"))]
        {
            "ffmpeg-cli-pipe-fallback"
        }
    }
}

fn resolve_asset_path(raw_path: &str, base_dir: Option<&Path>) -> PathBuf {
    let p = Path::new(raw_path.trim());
    if p.is_absolute() {
        p.to_path_buf()
    } else if let Some(base) = base_dir {
        base.join(p)
    } else {
        p.to_path_buf()
    }
}

pub fn open_decoder_for_source(
    source: &CueSource,
    base_dir: Option<&Path>,
) -> Result<Box<dyn MediaDecoder>, String> {
    match source {
        CueSource::Color { hex, .. } => Ok(Box::new(SolidColorDecoder::new(hex))),
        CueSource::Image { path, .. } => match StaticImageDecoder::open(path, base_dir) {
            Ok(dec) => Ok(Box::new(dec)),
            Err(_) => Ok(Box::new(SolidColorDecoder::new("#0d0e12"))),
        },
        CueSource::Video {
            path, duration_ms, ..
        } => Ok(Box::new(FfmpegCliPipeDecoder::open(
            path,
            *duration_ms,
            base_dir,
        )?)),
        CueSource::CaptureCard { device_id, .. } => {
            Ok(Box::new(CaptureCardSource::open(device_id)?))
        }
        CueSource::Screen { target_id, .. } => Ok(Box::new(ScreenCaptureSource::open(target_id)?)),
        CueSource::Ndi { source_name } => Ok(Box::new(NdiReceiverSource::open(source_name)?)),
        CueSource::Web { url, fps } => Ok(Box::new(WebOverlaySource::open(url, *fps)?)),
    }
}
