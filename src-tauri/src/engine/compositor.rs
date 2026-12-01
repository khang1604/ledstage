use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::Arc;
use std::thread::{self, JoinHandle};

use tauri::Window;

use crate::media::decoder::{DecodedFrame, PixelFormatData};
use crate::media::overlay::OverlayBitmap;
use crate::show::model::{FitMode, TransitionKind};

#[repr(C)]
#[derive(Clone, Copy, Debug, bytemuck::Pod, bytemuck::Zeroable)]
pub struct CompositorUniforms {
    pub output_size: [f32; 2],
    pub slot_a_size: [f32; 2],
    pub slot_b_size: [f32; 2],
    pub transition_progress: f32,
    pub transition_kind: u32,
    pub fit_mode_a: u32,
    pub fit_mode_b: u32,
    pub format_a: u32,
    pub format_b: u32,
    pub overlay_opacity: f32,
    pub blackout_gain: f32,
    pub _pad: [f32; 2],
}

#[derive(Clone)]
pub struct CompositorFramePacket {
    pub slot_a: DecodedFrame,
    pub slot_b: Option<DecodedFrame>,
    pub overlay: Option<Arc<OverlayBitmap>>,
    pub fit_a: FitMode,
    pub fit_b: FitMode,
    pub transition_kind: TransitionKind,
    pub transition_progress: f32,
    pub overlay_opacity: f32,
    pub blackout_gain: f32,
}

pub enum CompositorCommand {
    Present(Box<CompositorFramePacket>),
    Resize { width: u32, height: u32 },
    Shutdown,
}

pub struct CompositorThreadHandle {
    sender: SyncSender<CompositorCommand>,
    join_handle: Option<JoinHandle<()>>,
}

impl CompositorThreadHandle {
    pub fn spawn(window: Arc<Window>, width: u32, height: u32) -> Result<Self, String> {
        let (tx, rx) = mpsc::sync_channel::<CompositorCommand>(2);
        let (init_tx, init_rx) = mpsc::sync_channel::<Result<(), String>>(1);

        let handle = thread::Builder::new()
            .name("ledstage-wgpu-compositor".to_string())
            .spawn(move || match GpuRenderer::new(window, width, height) {
                Ok(mut renderer) => {
                    let _ = init_tx.send(Ok(()));
                    renderer.run_loop(rx);
                }
                Err(err) => {
                    let _ = init_tx.send(Err(err));
                }
            })
            .map_err(|e| format!("Không thể tạo luồng kết xuất GPU: {e}"))?;

        match init_rx.recv() {
            Ok(Ok(())) => Ok(Self {
                sender: tx,
                join_handle: Some(handle),
            }),
            Ok(Err(err)) => {
                let _ = handle.join();
                Err(err)
            }
            Err(_) => Err("Luồng GPU kết thúc sớm khi khởi tạo".to_string()),
        }
    }

    pub fn send_frame(&self, packet: CompositorFramePacket) {
        let _ = self.sender.try_send(CompositorCommand::Present(Box::new(packet)));
    }

    pub fn resize(&self, width: u32, height: u32) {
        let _ = self.sender.try_send(CompositorCommand::Resize { width, height });
    }

    pub fn shutdown(&mut self) {
        let _ = self.sender.send(CompositorCommand::Shutdown);
        if let Some(handle) = self.join_handle.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for CompositorThreadHandle {
    fn drop(&mut self) {
        self.shutdown();
    }
}

struct PlaneTexture {
    texture: wgpu::Texture,
    view: wgpu::TextureView,
    width: u32,
    height: u32,
    format: wgpu::TextureFormat,
}

impl PlaneTexture {
    fn new(device: &wgpu::Device, width: u32, height: u32, format: wgpu::TextureFormat) -> Self {
        let w = width.max(2);
        let h = height.max(2);
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("ledstage-plane"),
            size: wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        Self { texture, view, width: w, height: h, format }
    }

    fn upload(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, w: u32, h: u32, bpp: u32, data: &[u8]) -> bool {
        let safe_w = w.max(2);
        let safe_h = h.max(2);
        let expected = (safe_w as usize) * (safe_h as usize) * (bpp as usize);
        if data.len() < expected {
            return false;
        }
        let recreated = if self.width != safe_w || self.height != safe_h {
            *self = Self::new(device, safe_w, safe_h, self.format);
            true
        } else {
            false
        };
        queue.write_texture(
            wgpu::ImageCopyTexture {
                texture: &self.texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &data[..expected],
            wgpu::ImageDataLayout {
                offset: 0,
                bytes_per_row: Some(safe_w * bpp),
                rows_per_image: Some(safe_h),
            },
            wgpu::Extent3d { width: safe_w, height: safe_h, depth_or_array_layers: 1 },
        );
        recreated
    }
}

struct GpuRenderer {
    surface: wgpu::Surface<'static>,
    device: wgpu::Device,
    queue: wgpu::Queue,
    config: wgpu::SurfaceConfiguration,
    pipeline: wgpu::RenderPipeline,
    bind_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniform_buf: wgpu::Buffer,
    slot_a_rgba: PlaneTexture,
    slot_a_y: PlaneTexture,
    slot_a_uv: PlaneTexture,
    slot_b_rgba: PlaneTexture,
    slot_b_y: PlaneTexture,
    slot_b_uv: PlaneTexture,
    overlay_tex: PlaneTexture,
    bind_group: wgpu::BindGroup,
}

impl GpuRenderer {
    fn new(window: Arc<Window>, width: u32, height: u32) -> Result<Self, String> {
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::default());
        let surface = instance
            .create_surface(window)
            .map_err(|e| format!("Không tạo được wgpu::Surface cho màn LED: {e}"))?;

        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: Some(&surface),
            force_fallback_adapter: false,
        }))
        .ok_or_else(|| "Không tìm thấy card đồ họa tương thích wgpu".to_string())?;

        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                label: Some("ledstage-gpu"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::default(),
                memory_hints: wgpu::MemoryHints::Performance,
            },
            None,
        ))
        .map_err(|e| format!("Không khởi tạo được thiết bị GPU: {e}"))?;

        let caps = surface.get_capabilities(&adapter);
        let surface_format = caps.formats.first().copied().unwrap_or(wgpu::TextureFormat::Bgra8Unorm);
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format: surface_format,
            width: width.max(64),
            height: height.max(64),
            present_mode: wgpu::PresentMode::Fifo,
            alpha_mode: caps.alpha_modes.first().copied().unwrap_or(wgpu::CompositeAlphaMode::Opaque),
            view_formats: vec![],
            desired_maximum_frame_latency: 2,
        };
        surface.configure(&device, &config);

        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("ledstage-compositor-wgsl"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shaders.wgsl").into()),
        });

        let bind_layout = create_compositor_bind_layout(&device);
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("ledstage-pipeline-layout"),
            bind_group_layouts: &[&bind_layout],
            push_constant_ranges: &[],
        });

        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("ledstage-render-pipeline"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState { module: &shader, entry_point: Some("vs_main"), compilation_options: Default::default(), buffers: &[] },
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format: surface_format, blend: None, write_mask: wgpu::ColorWrites::ALL })],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview: None,
            cache: None,
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let uniform_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("ledstage-uniforms"),
            size: std::mem::size_of::<CompositorUniforms>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let slot_a_rgba = PlaneTexture::new(&device, 64, 64, wgpu::TextureFormat::Rgba8Unorm);
        let slot_a_y = PlaneTexture::new(&device, 64, 64, wgpu::TextureFormat::R8Unorm);
        let slot_a_uv = PlaneTexture::new(&device, 32, 32, wgpu::TextureFormat::Rg8Unorm);
        let slot_b_rgba = PlaneTexture::new(&device, 64, 64, wgpu::TextureFormat::Rgba8Unorm);
        let slot_b_y = PlaneTexture::new(&device, 64, 64, wgpu::TextureFormat::R8Unorm);
        let slot_b_uv = PlaneTexture::new(&device, 32, 32, wgpu::TextureFormat::Rg8Unorm);
        let overlay_tex = PlaneTexture::new(&device, 64, 64, wgpu::TextureFormat::Rgba8Unorm);

        let bind_group = build_bind_group(
            &device, &bind_layout, &uniform_buf, &sampler,
            &slot_a_rgba, &slot_a_y, &slot_a_uv, &slot_b_rgba, &slot_b_y, &slot_b_uv, &overlay_tex,
        );

        Ok(Self {
            surface, device, queue, config, pipeline, bind_layout, sampler, uniform_buf,
            slot_a_rgba, slot_a_y, slot_a_uv, slot_b_rgba, slot_b_y, slot_b_uv, overlay_tex, bind_group,
        })
    }

    fn run_loop(&mut self, rx: Receiver<CompositorCommand>) {
        while let Ok(cmd) = rx.recv() {
            match cmd {
                CompositorCommand::Shutdown => break,
                CompositorCommand::Resize { width, height } => {
                    self.config.width = width.max(64);
                    self.config.height = height.max(64);
                    self.surface.configure(&self.device, &self.config);
                }
                CompositorCommand::Present(packet) => self.render_packet(&packet),
            }
        }
    }

    fn render_packet(&mut self, pkt: &CompositorFramePacket) {
        let (fmt_a, dirty_a) = upload_decoded_frame(&self.device, &self.queue, &pkt.slot_a, &mut self.slot_a_rgba, &mut self.slot_a_y, &mut self.slot_a_uv);
        let (fmt_b, b_size, dirty_b) = if let Some(ref fb) = pkt.slot_b {
            let (f, d) = upload_decoded_frame(&self.device, &self.queue, fb, &mut self.slot_b_rgba, &mut self.slot_b_y, &mut self.slot_b_uv);
            (f, [fb.width as f32, fb.height as f32], d)
        } else {
            (0, [pkt.slot_a.width as f32, pkt.slot_a.height as f32], false)
        };
        let dirty_ov = if let Some(ref ov) = pkt.overlay {
            self.overlay_tex.upload(&self.device, &self.queue, ov.width, ov.height, 4, &ov.premultiplied_rgba)
        } else {
            false
        };

        if dirty_a || dirty_b || dirty_ov {
            self.bind_group = build_bind_group(
                &self.device, &self.bind_layout, &self.uniform_buf, &self.sampler,
                &self.slot_a_rgba, &self.slot_a_y, &self.slot_a_uv,
                &self.slot_b_rgba, &self.slot_b_y, &self.slot_b_uv, &self.overlay_tex,
            );
        }

        let uniforms = CompositorUniforms {
            output_size: [self.config.width as f32, self.config.height as f32],
            slot_a_size: [pkt.slot_a.width as f32, pkt.slot_a.height as f32],
            slot_b_size: b_size,
            transition_progress: pkt.transition_progress,
            transition_kind: pkt.transition_kind as u32,
            fit_mode_a: pkt.fit_a as u32,
            fit_mode_b: pkt.fit_b as u32,
            format_a: fmt_a,
            format_b: fmt_b,
            overlay_opacity: if pkt.overlay.is_some() { pkt.overlay_opacity } else { 0.0 },
            blackout_gain: pkt.blackout_gain,
            _pad: [0.0, 0.0],
        };
        self.queue.write_buffer(&self.uniform_buf, 0, bytemuck::bytes_of(&uniforms));

        if let Ok(frame) = self.surface.get_current_texture() {
            let view = frame.texture.create_view(&wgpu::TextureViewDescriptor::default());
            let mut encoder = self.device.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: Some("ledstage-enc") });
            {
                let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                    label: Some("ledstage-pass"),
                    color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                        view: &view,
                        resolve_target: None,
                        ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::BLACK), store: wgpu::StoreOp::Store },
                    })],
                    depth_stencil_attachment: None,
                    timestamp_writes: None,
                    occlusion_query_set: None,
                });
                pass.set_pipeline(&self.pipeline);
                pass.set_bind_group(0, &self.bind_group, &[]);
                pass.draw(0..3, 0..1);
            }
            self.queue.submit(std::iter::once(encoder.finish()));
            frame.present();
        }
    }
}

fn upload_decoded_frame(
    device: &wgpu::Device, queue: &wgpu::Queue, frame: &DecodedFrame,
    rgba_tex: &mut PlaneTexture, y_tex: &mut PlaneTexture, uv_tex: &mut PlaneTexture,
) -> (u32, bool) {
    match &frame.pixels {
        PixelFormatData::Rgba8(bytes) => (0, rgba_tex.upload(device, queue, frame.width, frame.height, 4, bytes)),
        PixelFormatData::Nv12 { y_plane, uv_plane } => {
            let d1 = y_tex.upload(device, queue, frame.width, frame.height, 1, y_plane);
            let d2 = uv_tex.upload(device, queue, (frame.width / 2).max(1), (frame.height / 2).max(1), 2, uv_plane);
            (1, d1 || d2)
        }
    }
}

fn tex_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn create_compositor_bind_layout(device: &wgpu::Device) -> wgpu::BindGroupLayout {
    device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
        label: Some("ledstage-bind-layout"),
        entries: &[
            wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Buffer { ty: wgpu::BufferBindingType::Uniform, has_dynamic_offset: false, min_binding_size: None },
                count: None,
            },
            wgpu::BindGroupLayoutEntry {
                binding: 1,
                visibility: wgpu::ShaderStages::FRAGMENT,
                ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                count: None,
            },
            tex_entry(2), tex_entry(3), tex_entry(4), tex_entry(5), tex_entry(6), tex_entry(7), tex_entry(8),
        ],
    })
}

#[allow(clippy::too_many_arguments)]
fn build_bind_group(
    device: &wgpu::Device, layout: &wgpu::BindGroupLayout, uniform_buf: &wgpu::Buffer, sampler: &wgpu::Sampler,
    a_rgba: &PlaneTexture, a_y: &PlaneTexture, a_uv: &PlaneTexture,
    b_rgba: &PlaneTexture, b_y: &PlaneTexture, b_uv: &PlaneTexture, ov: &PlaneTexture,
) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("ledstage-bind-group"),
        layout,
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: uniform_buf.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::Sampler(sampler) },
            wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&a_rgba.view) },
            wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&a_y.view) },
            wgpu::BindGroupEntry { binding: 4, resource: wgpu::BindingResource::TextureView(&a_uv.view) },
            wgpu::BindGroupEntry { binding: 5, resource: wgpu::BindingResource::TextureView(&b_rgba.view) },
            wgpu::BindGroupEntry { binding: 6, resource: wgpu::BindingResource::TextureView(&b_y.view) },
            wgpu::BindGroupEntry { binding: 7, resource: wgpu::BindingResource::TextureView(&b_uv.view) },
            wgpu::BindGroupEntry { binding: 8, resource: wgpu::BindingResource::TextureView(&ov.view) },
        ],
    })
}
