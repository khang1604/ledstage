use std::sync::Arc;

use tiny_skia::{FillRule, Paint, PathBuilder, Pixmap, Transform};

use crate::media::decoder::parse_hex_rgba;
use crate::media::overlay_font::{
    draw_styled_text_line, format_countdown_text, measure_text_line_px, FontRegistry,
};
use crate::show::model::{OverlayPosition, OverlaySpec, OverlayTemplate};

const MIN_SAFE_MARGIN_PCT: f32 = 1.0;
const MAX_SAFE_MARGIN_PCT: f32 = 20.0;

#[derive(Debug, Clone)]
pub struct OverlayBitmap {
    pub width: u32,
    pub height: u32,
    pub premultiplied_rgba: Arc<Vec<u8>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct OverlayCacheKey {
    width: u32,
    height: u32,
    template: u8,
    primary_text: String,
    secondary_text: String,
    font_family: crate::show::model::OverlayFontFamily,
    font_scale_milli: i32,
    text_color: String,
    stroke_color: String,
    stroke_milli: i32,
    shadow_enabled: bool,
    bg_color: String,
    bg_opacity_milli: i32,
    position: u8,
    display_seconds: u32,
    format_tag: u8,
    safe_margin_milli: i32,
}

impl OverlayCacheKey {
    fn from_spec(width: u32, height: u32, spec: &OverlaySpec, remaining_seconds: u32) -> Self {
        let effective_secs = match spec.template {
            OverlayTemplate::Countdown => remaining_seconds,
            OverlayTemplate::CenterTitle | OverlayTemplate::LowerThird => 0,
        };
        Self {
            width,
            height,
            template: spec.template as u8,
            primary_text: spec.primary_text.clone(),
            secondary_text: spec.secondary_text.clone(),
            font_family: spec.font_family,
            font_scale_milli: (spec.font_size_scale * 1000.0).round() as i32,
            text_color: spec.text_color.clone(),
            stroke_color: spec.stroke_color.clone(),
            stroke_milli: (spec.stroke_width * 1000.0).round() as i32,
            shadow_enabled: spec.shadow_enabled,
            bg_color: spec.bg_color.clone(),
            bg_opacity_milli: (spec.bg_opacity * 1000.0).round() as i32,
            position: spec.position as u8,
            display_seconds: effective_secs,
            format_tag: spec.countdown_format as u8,
            safe_margin_milli: (spec.safe_margin_pct * 1000.0).round() as i32,
        }
    }
}

pub struct OverlayRasterizer {
    fonts: FontRegistry,
    cached_key: Option<OverlayCacheKey>,
    cached_bitmap: Option<Arc<OverlayBitmap>>,
    rasterize_count: u64,
}

impl Default for OverlayRasterizer {
    fn default() -> Self {
        Self::new()
    }
}

impl OverlayRasterizer {
    pub fn new() -> Self {
        Self {
            fonts: FontRegistry::new(),
            cached_key: None,
            cached_bitmap: None,
            rasterize_count: 0,
        }
    }

    pub fn rasterize_count(&self) -> u64 {
        self.rasterize_count
    }

    pub fn render_cached(
        &mut self,
        width: u32,
        height: u32,
        spec: &OverlaySpec,
        remaining_seconds: u32,
    ) -> Result<Arc<OverlayBitmap>, String> {
        let safe_w = width.max(64);
        let safe_h = height.max(64);
        let next_key = OverlayCacheKey::from_spec(safe_w, safe_h, spec, remaining_seconds);

        if self.cached_key.as_ref() == Some(&next_key) {
            if let Some(ref existing) = self.cached_bitmap {
                return Ok(Arc::clone(existing));
            }
        }

        let bitmap = Arc::new(self.rasterize_fresh(safe_w, safe_h, spec, remaining_seconds)?);
        self.cached_key = Some(next_key);
        self.cached_bitmap = Some(Arc::clone(&bitmap));
        self.rasterize_count += 1;
        Ok(bitmap)
    }

    fn rasterize_fresh(
        &self,
        width: u32,
        height: u32,
        spec: &OverlaySpec,
        remaining_seconds: u32,
    ) -> Result<OverlayBitmap, String> {
        let mut pixmap = Pixmap::new(width, height)
            .ok_or_else(|| "Không thể cấp phát bộ nhớ đệm lớp chữ LED".to_string())?;

        let margin_ratio =
            spec.safe_margin_pct.clamp(MIN_SAFE_MARGIN_PCT, MAX_SAFE_MARGIN_PCT) / 100.0;
        let margin_x = (width as f32) * margin_ratio;
        let margin_y = (height as f32) * margin_ratio;
        let safe_width = ((width as f32) - 2.0 * margin_x).max(48.0);
        let scale = spec.font_size_scale.clamp(0.4, 3.0);

        let (headline, subline, base_px) = match spec.template {
            OverlayTemplate::CenterTitle => (
                spec.primary_text.clone(),
                spec.secondary_text.clone(),
                ((height as f32) * 0.085 * scale).clamp(18.0, 180.0),
            ),
            OverlayTemplate::LowerThird => (
                spec.primary_text.clone(),
                spec.secondary_text.clone(),
                ((height as f32) * 0.052 * scale).clamp(16.0, 110.0),
            ),
            OverlayTemplate::Countdown => (
                format_countdown_text(remaining_seconds, spec.countdown_format),
                spec.primary_text.clone(),
                ((height as f32) * 0.14 * scale).clamp(24.0, 240.0),
            ),
        };

        let font_opt = self.fonts.resolve(spec.font_family);
        let mut primary_px = base_px;
        let mut primary_w = (safe_width * 0.6).min(primary_px * (headline.chars().count() as f32) * 0.55);

        if let Some(font) = font_opt {
            let measured = measure_text_line_px(font, &headline, primary_px);
            if measured > safe_width * 0.92 && measured > 1.0 {
                let shrink = (safe_width * 0.92) / measured;
                primary_px = (primary_px * shrink).max(14.0);
                primary_w = measure_text_line_px(font, &headline, primary_px);
            } else {
                primary_w = measured;
            }
        }

        let secondary_px = (primary_px * 0.52).max(12.0);
        let secondary_w = font_opt
            .map(|f| measure_text_line_px(f, &subline, secondary_px))
            .unwrap_or(0.0);

        let has_sub = !subline.trim().is_empty();
        let pad_x = (primary_px * 0.45).max(16.0);
        let pad_y = (primary_px * 0.35).max(12.0);
        let content_w = primary_w.max(secondary_w);
        let pill_w = (content_w + 2.0 * pad_x).min(safe_width);
        let pill_h = if has_sub {
            primary_px + secondary_px + pad_y * 2.4
        } else {
            primary_px + pad_y * 2.0
        };

        let (pill_x, pill_y) = compute_pill_origin(
            spec.template,
            spec.position,
            width as f32,
            height as f32,
            margin_x,
            margin_y,
            pill_w,
            pill_h,
        );

        draw_rounded_pill(&mut pixmap, pill_x, pill_y, pill_w, pill_h, &spec.bg_color, spec.bg_opacity);

        if let Some(font) = font_opt {
            let mut pmap_mut = pixmap.as_mut();
            if matches!(spec.template, OverlayTemplate::Countdown) && has_sub {
                let top_x = align_line_x(spec.position, spec.template, pill_x, pill_w, pad_x, secondary_w);
                let main_x = align_line_x(spec.position, spec.template, pill_x, pill_w, pad_x, primary_w);
                draw_styled_text_line(
                    &mut pmap_mut, font, &subline, top_x, pill_y + pad_y + secondary_px * 0.85,
                    secondary_px, &spec.text_color, &spec.stroke_color, spec.stroke_width * 0.6, spec.shadow_enabled,
                );
                draw_styled_text_line(
                    &mut pmap_mut, font, &headline, main_x, pill_y + pad_y + secondary_px + primary_px * 0.95,
                    primary_px, &spec.text_color, &spec.stroke_color, spec.stroke_width, spec.shadow_enabled,
                );
            } else {
                let main_x = align_line_x(spec.position, spec.template, pill_x, pill_w, pad_x, primary_w);
                draw_styled_text_line(
                    &mut pmap_mut, font, &headline, main_x, pill_y + pad_y + primary_px * 0.85,
                    primary_px, &spec.text_color, &spec.stroke_color, spec.stroke_width, spec.shadow_enabled,
                );
                if has_sub {
                    let sub_x = align_line_x(spec.position, spec.template, pill_x, pill_w, pad_x, secondary_w);
                    draw_styled_text_line(
                        &mut pmap_mut, font, &subline, sub_x, pill_y + pad_y + primary_px + secondary_px * 1.05,
                        secondary_px, &spec.text_color, &spec.stroke_color, spec.stroke_width * 0.6, spec.shadow_enabled,
                    );
                }
            }
        }

        Ok(OverlayBitmap {
            width,
            height,
            premultiplied_rgba: Arc::new(pixmap.take()),
        })
    }
}

#[allow(clippy::too_many_arguments)]
fn compute_pill_origin(
    template: OverlayTemplate,
    position: OverlayPosition,
    canvas_w: f32,
    canvas_h: f32,
    margin_x: f32,
    margin_y: f32,
    pill_w: f32,
    pill_h: f32,
) -> (f32, f32) {
    match template {
        OverlayTemplate::LowerThird => {
            let y = (canvas_h - margin_y - pill_h).max(margin_y);
            let x = match position {
                OverlayPosition::BottomLeft => margin_x,
                OverlayPosition::Center | OverlayPosition::BottomCenter => (canvas_w - pill_w) * 0.5,
            };
            (x.max(margin_x), y)
        }
        OverlayTemplate::CenterTitle | OverlayTemplate::Countdown => match position {
            OverlayPosition::BottomLeft => (margin_x, (canvas_h - margin_y - pill_h).max(margin_y)),
            OverlayPosition::BottomCenter => (
                ((canvas_w - pill_w) * 0.5).max(margin_x),
                (canvas_h - margin_y - pill_h).max(margin_y),
            ),
            OverlayPosition::Center => (
                ((canvas_w - pill_w) * 0.5).max(margin_x),
                ((canvas_h - pill_h) * 0.5).max(margin_y),
            ),
        },
    }
}

fn align_line_x(
    position: OverlayPosition,
    template: OverlayTemplate,
    pill_x: f32,
    pill_w: f32,
    pad_x: f32,
    line_w: f32,
) -> f32 {
    if matches!(template, OverlayTemplate::LowerThird)
        && matches!(position, OverlayPosition::BottomLeft)
    {
        pill_x + pad_x
    } else {
        pill_x + ((pill_w - line_w) * 0.5).max(pad_x * 0.5)
    }
}

fn draw_rounded_pill(
    pixmap: &mut Pixmap,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    bg_hex: &str,
    bg_opacity: f32,
) {
    let opacity = bg_opacity.clamp(0.0, 1.0);
    if opacity <= 0.005 || w <= 2.0 || h <= 2.0 {
        return;
    }
    let rgba = parse_hex_rgba(bg_hex);
    let alpha = ((rgba[3] as f32) * opacity).round() as u8;
    let r = (h * 0.18).clamp(6.0, 24.0).min(w * 0.5);

    let mut pb = PathBuilder::new();
    pb.move_to(x + r, y);
    pb.line_to(x + w - r, y);
    pb.quad_to(x + w, y, x + w, y + r);
    pb.line_to(x + w, y + h - r);
    pb.quad_to(x + w, y + h, x + w - r, y + h);
    pb.line_to(x + r, y + h);
    pb.quad_to(x, y + h, x, y + h - r);
    pb.line_to(x, y + r);
    pb.quad_to(x, y, x + r, y);
    pb.close();

    if let Some(path) = pb.finish() {
        let mut paint = Paint::default();
        paint.set_color_rgba8(rgba[0], rgba[1], rgba[2], alpha);
        paint.anti_alias = true;
        pixmap.fill_path(&path, &paint, FillRule::Winding, Transform::identity(), None);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::show::model::CountdownFormat;

    #[test]
    fn caches_vietnamese_overlay_across_identical_frames_and_updates_at_1hz() {
        let mut rasterizer = OverlayRasterizer::new();
        let spec = OverlaySpec {
            enabled: true,
            template: OverlayTemplate::Countdown,
            primary_text: "Lễ Vinh Danh Xuất Sắc — Đặng Ngọc Ánh".to_string(),
            secondary_text: "Bộ phận Kỹ thuật Sân khấu".to_string(),
            countdown_format: CountdownFormat::MmSs,
            ..OverlaySpec::default()
        };

        let first = rasterizer.render_cached(1920, 1080, &spec, 125).expect("render 1");
        let second = rasterizer.render_cached(1920, 1080, &spec, 125).expect("render cached");
        assert_eq!(rasterizer.rasterize_count(), 1);
        assert!(Arc::ptr_eq(&first, &second));

        let _third = rasterizer.render_cached(1920, 1080, &spec, 124).expect("render next sec");
        assert_eq!(rasterizer.rasterize_count(), 2);
        assert_eq!(format_countdown_text(125, CountdownFormat::MmSs), "02:05");
        assert_eq!(format_countdown_text(3661, CountdownFormat::HhMmSs), "01:01:01");
    }
}
