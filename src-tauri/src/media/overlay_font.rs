use std::collections::HashMap;
use std::fs;
use std::path::Path;

use ab_glyph::{point, Font, FontArc, PxScale, ScaleFont};
use tiny_skia::{PixmapMut, PremultipliedColorU8};

use crate::media::decoder::parse_hex_rgba;
use crate::show::model::{CountdownFormat, OverlayFontFamily};

pub struct FontRegistry {
    loaded: HashMap<OverlayFontFamily, FontArc>,
    fallback: Option<FontArc>,
}

impl Default for FontRegistry {
    fn default() -> Self {
        Self::new()
    }
}

impl FontRegistry {
    pub fn new() -> Self {
        let mut registry = Self {
            loaded: HashMap::new(),
            fallback: load_system_unicode_fallback(),
        };
        for family in [
            OverlayFontFamily::BeVietnamPro,
            OverlayFontFamily::Montserrat,
            OverlayFontFamily::Oswald,
            OverlayFontFamily::Roboto,
        ] {
            if let Some(font) = load_family_font(family) {
                registry.loaded.insert(family, font);
            }
        }
        registry
    }

    pub fn resolve(&self, family: OverlayFontFamily) -> Option<&FontArc> {
        self.loaded.get(&family).or(self.fallback.as_ref())
    }
}

fn candidate_filenames(family: OverlayFontFamily) -> &'static [&'static str] {
    match family {
        OverlayFontFamily::BeVietnamPro => &[
            "BeVietnamPro-Bold.ttf",
            "BeVietnamPro-SemiBold.ttf",
            "BeVietnamPro-Regular.ttf",
        ],
        OverlayFontFamily::Montserrat => &[
            "Montserrat-Bold.ttf",
            "Montserrat-SemiBold.ttf",
            "Montserrat-Regular.ttf",
        ],
        OverlayFontFamily::Oswald => &["Oswald-Bold.ttf", "Oswald-Regular.ttf"],
        OverlayFontFamily::Roboto => &["Roboto-Bold.ttf", "Roboto-Regular.ttf"],
    }
}

fn load_family_font(family: OverlayFontFamily) -> Option<FontArc> {
    let search_roots = [
        "./assets/fonts",
        "../frontend/public/fonts",
        "../frontend/src/assets/fonts",
    ];
    for root in search_roots {
        for filename in candidate_filenames(family) {
            let candidate = Path::new(root).join(filename);
            if let Some(font) = try_read_font(&candidate) {
                return Some(font);
            }
        }
    }
    None
}

fn load_system_unicode_fallback() -> Option<FontArc> {
    let system_candidates = [
        "C:\\Windows\\Fonts\\segoeui.ttf",
        "C:\\Windows\\Fonts\\arialbd.ttf",
        "C:\\Windows\\Fonts\\arial.ttf",
        "C:\\Windows\\Fonts\\tahoma.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
        "/usr/share/fonts/opentype/noto/NotoSans-Bold.ttc",
    ];
    for raw in system_candidates {
        if let Some(font) = try_read_font(Path::new(raw)) {
            return Some(font);
        }
    }
    None
}

fn try_read_font(path: &Path) -> Option<FontArc> {
    if !path.is_file() {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    FontArc::try_from_vec(bytes).ok()
}

pub fn format_countdown_text(total_seconds: u32, format: CountdownFormat) -> String {
    let hours = total_seconds / 3600;
    let minutes = (total_seconds % 3600) / 60;
    let seconds = total_seconds % 60;
    match format {
        CountdownFormat::MmSs => {
            let total_mins = total_seconds / 60;
            format!("{total_mins:02}:{seconds:02}")
        }
        CountdownFormat::HhMmSs => format!("{hours:02}:{minutes:02}:{seconds:02}"),
    }
}

pub fn measure_text_line_px(font: &FontArc, text: &str, px_size: f32) -> f32 {
    let scaled = font.as_scaled(PxScale::from(px_size));
    let mut width = 0.0_f32;
    let mut prev = None;
    for ch in text.chars() {
        let gid = scaled.glyph_id(ch);
        if let Some(prev_gid) = prev {
            width += scaled.kern(prev_gid, gid);
        }
        width += scaled.h_advance(gid);
        prev = Some(gid);
    }
    width
}

#[allow(clippy::too_many_arguments)]
pub fn draw_styled_text_line(
    pixmap: &mut PixmapMut<'_>,
    font: &FontArc,
    text: &str,
    start_x: f32,
    baseline_y: f32,
    px_size: f32,
    text_hex: &str,
    stroke_hex: &str,
    stroke_width: f32,
    shadow_enabled: bool,
) {
    let fg_rgba = parse_hex_rgba(text_hex);
    let st_rgba = parse_hex_rgba(stroke_hex);
    let stroke_radius = stroke_width.clamp(0.0, 8.0).round() as i32;

    if shadow_enabled {
        rasterize_pass(
            pixmap,
            font,
            text,
            start_x + 3.0,
            baseline_y + 3.0,
            px_size,
            [0, 0, 0, 185],
        );
    }

    if stroke_radius > 0 {
        for dy in -stroke_radius..=stroke_radius {
            for dx in -stroke_radius..=stroke_radius {
                if dx * dx + dy * dy <= stroke_radius * stroke_radius && (dx != 0 || dy != 0) {
                    rasterize_pass(
                        pixmap,
                        font,
                        text,
                        start_x + dx as f32,
                        baseline_y + dy as f32,
                        px_size,
                        st_rgba,
                    );
                }
            }
        }
    }

    rasterize_pass(pixmap, font, text, start_x, baseline_y, px_size, fg_rgba);
}

fn rasterize_pass(
    pixmap: &mut PixmapMut<'_>,
    font: &FontArc,
    text: &str,
    start_x: f32,
    baseline_y: f32,
    px_size: f32,
    rgba: [u8; 4],
) {
    let scale = PxScale::from(px_size);
    let scaled = font.as_scaled(scale);
    let canvas_w = pixmap.width() as i32;
    let canvas_h = pixmap.height() as i32;
    let pixels = pixmap.pixels_mut();

    let mut pen_x = start_x;
    let mut prev = None;
    for ch in text.chars() {
        let gid = scaled.glyph_id(ch);
        if let Some(prev_gid) = prev {
            pen_x += scaled.kern(prev_gid, gid);
        }
        let glyph = gid.with_scale_and_position(scale, point(pen_x, baseline_y));
        if let Some(outlined) = font.outline_glyph(glyph) {
            let bounds = outlined.px_bounds();
            outlined.draw(|gx, gy, coverage| {
                let px = bounds.min.x as i32 + gx as i32;
                let py = bounds.min.y as i32 + gy as i32;
                if px >= 0 && px < canvas_w && py >= 0 && py < canvas_h {
                    let alpha = ((rgba[3] as f32) * coverage.clamp(0.0, 1.0)).round() as u8;
                    if alpha > 0 {
                        blend_pixel(&mut pixels[(py * canvas_w + px) as usize], rgba[0], rgba[1], rgba[2], alpha);
                    }
                }
            });
        }
        pen_x += scaled.h_advance(gid);
        prev = Some(gid);
    }
}

fn blend_pixel(dst: &mut PremultipliedColorU8, sr: u8, sg: u8, sb: u8, sa: u8) {
    let inv = (255_u16.saturating_sub(sa as u16)) as u32;
    let premul_r = ((sr as u32) * (sa as u32)) / 255;
    let premul_g = ((sg as u32) * (sa as u32)) / 255;
    let premul_b = ((sb as u32) * (sa as u32)) / 255;

    let out_r = (premul_r + ((dst.red() as u32) * inv) / 255).min(255) as u8;
    let out_g = (premul_g + ((dst.green() as u32) * inv) / 255).min(255) as u8;
    let out_b = (premul_b + ((dst.blue() as u32) * inv) / 255).min(255) as u8;
    let out_a = ((sa as u32) + ((dst.alpha() as u32) * inv) / 255).min(255) as u8;

    if let Some(color) = PremultipliedColorU8::from_rgba(out_r, out_g, out_b, out_a) {
        *dst = color;
    }
}
