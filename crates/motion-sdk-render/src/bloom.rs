//! Bloom: a prefiltered pyramid from half resolution down to about 1/64,
//! then upsampled back with each level blended into the next (`radius`).

use crate::HDR_FORMAT;

/// Levels below half resolution stop once the short side would drop under
/// this many pixels.
const MIN_LEVEL: u32 = 8;
const MAX_LEVELS: usize = 6;

#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct BloomParams {
    /// Threshold, knee, bloom strength, mist.
    pub a: [f32; 4],
    /// Radius, exposure multiplier, _, _.
    pub b: [f32; 4],
}

pub(crate) struct BloomPass {
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    pub params: wgpu::Buffer,
    prefilter: wgpu::RenderPipeline,
    down: wgpu::RenderPipeline,
    up: wgpu::RenderPipeline,
}

/// Size-dependent bloom state.
pub(crate) struct BloomTargets {
    /// The result (half resolution), for the composite.
    pub out: wgpu::TextureView,
    /// (pipeline, bind group, target) in order.
    steps: Vec<(Step, wgpu::BindGroup, wgpu::TextureView)>,
}

#[derive(Clone, Copy)]
enum Step {
    Prefilter,
    Down,
    Up,
}

impl BloomPass {
    pub fn new(device: &wgpu::Device) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("bloom"),
            source: wgpu::ShaderSource::Wgsl(crate::shader!("bloom.wgsl").into()),
        });
        let tex = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::FRAGMENT,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: true },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("bloom"),
            entries: &[
                tex(0),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                tex(3),
            ],
        });
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("bloom"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = |entry: &str| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(entry),
                layout: Some(&pl),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs_fullscreen"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: Default::default(),
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &[Some(HDR_FORMAT.into())],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("bloom"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("bloom-params"),
            size: std::mem::size_of::<BloomParams>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            prefilter: pipeline("fs_prefilter"),
            down: pipeline("fs_down"),
            up: pipeline("fs_up"),
            layout,
            sampler,
            params,
        }
    }

    fn group(
        &self,
        device: &wgpu::Device,
        src: &wgpu::TextureView,
        base: &wgpu::TextureView,
    ) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("bloom"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(src),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.params.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(base),
                },
            ],
        })
    }

    pub fn targets(
        &self,
        device: &wgpu::Device,
        hdr: &wgpu::TextureView,
        width: u32,
        height: u32,
    ) -> BloomTargets {
        let make = |label, w: u32, h: u32| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: w.max(1),
                        height: h.max(1),
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format: HDR_FORMAT,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        // Down chain: half resolution, then halving.
        let mut sizes = vec![(width.div_ceil(2), height.div_ceil(2))];
        while sizes.len() < MAX_LEVELS {
            let (w, h) = *sizes.last().unwrap();
            if w.min(h) / 2 < MIN_LEVEL {
                break;
            }
            sizes.push((w.div_ceil(2), h.div_ceil(2)));
        }
        let down: Vec<_> = sizes
            .iter()
            .map(|&(w, h)| make("bloom-down", w, h))
            .collect();
        // Up chain: one per level except the smallest (which is its own).
        let up: Vec<_> = sizes[..sizes.len() - 1]
            .iter()
            .map(|&(w, h)| make("bloom-up", w, h))
            .collect();
        let mut steps = vec![(
            Step::Prefilter,
            self.group(device, hdr, hdr),
            down[0].clone(),
        )];
        for i in 1..down.len() {
            steps.push((
                Step::Down,
                self.group(device, &down[i - 1], &down[i - 1]),
                down[i].clone(),
            ));
        }
        for i in (0..up.len()).rev() {
            let smaller = up.get(i + 1).unwrap_or(&down[i + 1]);
            steps.push((
                Step::Up,
                self.group(device, smaller, &down[i]),
                up[i].clone(),
            ));
        }
        // The composite reads quarter resolution and up: the half-resolution
        // level only feeds the pyramid (a softer core, like a lens).
        let start = usize::from(up.len() > 1);
        steps.truncate(steps.len() - start);
        BloomTargets {
            out: up.get(start).unwrap_or(&down[0]).clone(),
            steps,
        }
    }

    pub fn encode(&self, enc: &mut wgpu::CommandEncoder, t: &BloomTargets) {
        for (step, group, target) in &t.steps {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("bloom"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(match step {
                Step::Prefilter => &self.prefilter,
                Step::Down => &self.down,
                Step::Up => &self.up,
            });
            pass.set_bind_group(0, group, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}
