struct CompositorUniforms {
    output_size: vec2<f32>,
    slot_a_size: vec2<f32>,
    slot_b_size: vec2<f32>,
    transition_progress: f32,
    transition_kind: u32,
    fit_mode_a: u32,
    fit_mode_b: u32,
    format_a: u32,
    format_b: u32,
    overlay_opacity: f32,
    blackout_gain: f32,
    _pad: vec2<f32>,
};

@group(0) @binding(0) var<uniform> u: CompositorUniforms;
@group(0) @binding(1) var linear_sampler: sampler;
@group(0) @binding(2) var slot_a_rgba: texture_2d<f32>;
@group(0) @binding(3) var slot_a_y: texture_2d<f32>;
@group(0) @binding(4) var slot_a_uv: texture_2d<f32>;
@group(0) @binding(5) var slot_b_rgba: texture_2d<f32>;
@group(0) @binding(6) var slot_b_y: texture_2d<f32>;
@group(0) @binding(7) var slot_b_uv: texture_2d<f32>;
@group(0) @binding(8) var overlay_tex: texture_2d<f32>;

struct VertexOutput {
    @builtin(position) clip_pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vertex_index: u32) -> VertexOutput {
    var positions = array<vec2<f32>, 3>(
        vec2<f32>(-1.0, -3.0),
        vec2<f32>(3.0, 1.0),
        vec2<f32>(-1.0, 1.0)
    );
    let pos = positions[vertex_index];
    var out: VertexOutput;
    out.clip_pos = vec4<f32>(pos, 0.0, 1.0);
    out.uv = vec2<f32>((pos.x + 1.0) * 0.5, (1.0 - pos.y) * 0.5);
    return out;
}

fn map_fit_uv(screen_uv: vec2<f32>, src_size: vec2<f32>, dst_size: vec2<f32>, fit_mode: u32) -> vec2<f32> {
    if (fit_mode == 2u || src_size.x <= 1.0 || src_size.y <= 1.0 || dst_size.x <= 1.0 || dst_size.y <= 1.0) {
        return screen_uv;
    }
    if (fit_mode == 3u) {
        let px = screen_uv * dst_size;
        let offset = (dst_size - src_size) * 0.5;
        return (px - offset) / src_size;
    }

    let src_aspect = src_size.x / src_size.y;
    let dst_aspect = dst_size.x / dst_size.y;
    var scale = vec2<f32>(1.0, 1.0);

    if (fit_mode == 0u) {
        // Contain (letterbox / pillarbox)
        if (dst_aspect > src_aspect) {
            scale.x = dst_aspect / src_aspect;
        } else {
            scale.y = src_aspect / dst_aspect;
        }
    } else {
        // Cover (center crop)
        if (dst_aspect > src_aspect) {
            scale.y = src_aspect / dst_aspect;
        } else {
            scale.x = dst_aspect / src_aspect;
        }
    }
    return (screen_uv - vec2<f32>(0.5, 0.5)) * scale + vec2<f32>(0.5, 0.5);
}

fn nv12_bt709_to_rgba(y_val: f32, uv_val: vec2<f32>) -> vec4<f32> {
    let y = max(1.1643836 * (y_val - 0.0627451), 0.0);
    let cb = uv_val.x - 0.5;
    let cr = uv_val.y - 0.5;
    let r = clamp(y + 1.7927411 * cr, 0.0, 1.0);
    let g = clamp(y - 0.2132486 * cb - 0.5329093 * cr, 0.0, 1.0);
    let b = clamp(y + 2.1124018 * cb, 0.0, 1.0);
    return vec4<f32>(r, g, b, 1.0);
}

fn sample_slot_a(screen_uv: vec2<f32>) -> vec4<f32> {
    let uv = map_fit_uv(screen_uv, u.slot_a_size, u.output_size, u.fit_mode_a);
    let clamped = clamp(uv, vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 1.0));
    let rgba = textureSample(slot_a_rgba, linear_sampler, clamped);
    let y_s = textureSample(slot_a_y, linear_sampler, clamped).r;
    let uv_s = textureSample(slot_a_uv, linear_sampler, clamped).rg;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        return vec4<f32>(0.0, 0.0, 0.0, 1.0);
    }
    if (u.format_a == 1u) {
        return nv12_bt709_to_rgba(y_s, uv_s);
    }
    return rgba;
}

fn sample_slot_b(screen_uv: vec2<f32>) -> vec4<f32> {
    let uv = map_fit_uv(screen_uv, u.slot_b_size, u.output_size, u.fit_mode_b);
    let clamped = clamp(uv, vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 1.0));
    let rgba = textureSample(slot_b_rgba, linear_sampler, clamped);
    let y_s = textureSample(slot_b_y, linear_sampler, clamped).r;
    let uv_s = textureSample(slot_b_uv, linear_sampler, clamped).rg;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        return vec4<f32>(0.0, 0.0, 0.0, 1.0);
    }
    if (u.format_b == 1u) {
        return nv12_bt709_to_rgba(y_s, uv_s);
    }
    return rgba;
}

@fragment
fn fs_main(in: VertexOutput) -> @location(0) vec4<f32> {
    let t = clamp(u.transition_progress, 0.0, 1.0);
    var base_color = sample_slot_a(in.uv);

    if (t > 0.0001) {
        if (u.transition_kind == 0u) {
            if (t >= 0.5) {
                base_color = sample_slot_b(in.uv);
            }
        } else if (u.transition_kind == 2u) {
            // SlideLeft
            if (in.uv.x < 1.0 - t) {
                base_color = sample_slot_a(vec2<f32>(in.uv.x + t, in.uv.y));
            } else {
                base_color = sample_slot_b(vec2<f32>(in.uv.x - (1.0 - t), in.uv.y));
            }
        } else if (u.transition_kind == 3u) {
            // SlideUp
            if (in.uv.y < 1.0 - t) {
                base_color = sample_slot_a(vec2<f32>(in.uv.x, in.uv.y + t));
            } else {
                base_color = sample_slot_b(vec2<f32>(in.uv.x, in.uv.y - (1.0 - t)));
            }
        } else {
            // Fade & Stinger smooth cross-dissolve
            let next_color = sample_slot_b(in.uv);
            base_color = mix(base_color, next_color, t);
        }
    }

    let ov_sample = textureSample(overlay_tex, linear_sampler, in.uv);
    let ov_gain = clamp(u.overlay_opacity, 0.0, 1.0);
    let ov_rgb = ov_sample.rgb * ov_gain;
    let ov_alpha = ov_sample.a * ov_gain;
    let composited_rgb = ov_rgb + base_color.rgb * (1.0 - ov_alpha);
    let final_rgb = composited_rgb * clamp(u.blackout_gain, 0.0, 1.0);

    return vec4<f32>(final_rgb, 1.0);
}
