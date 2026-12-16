//! Real-time motion blur: a velocity buffer drawn from each mesh's current
//! and previous transform (camera and node motion), a tile-max pass and a
//! jittered, depth-aware gather along the strongest nearby motion.

use crate::{Gpu, DEPTH_FORMAT, HDR_FORMAT};

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct MotionBlurParams {
    /// (shutter, max taps, 1/width, 1/height).
    pub a: [f32; 4],
    pub view_proj: [[f32; 4]; 4],
    /// The camera [`SHUTTER_DT`] earlier.
    pub prev_view_proj: [[f32; 4]; 4],
}

/// The frame interval motion is measured over: `shutter` 1 smears a pixel
/// across everything it covers in this time. A fixed step, not the time
/// since the last frame, so a frame at `t` always looks the same.
pub(crate) const SHUTTER_DT: f64 = 1.0 / 60.0;

/// Screen velocity in pixels and view depth.
const VELOCITY_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
const TILE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rg16Float;
/// Matches `TILE` in `motion_blur.wgsl`.
const TILE_SIZE: u32 = 32;
/// View depth of pixels no mesh covers.
const FAR: f64 = 6.0e4;

/// Most taps a blurred pixel gathers: `samples` up to 40, but at most 12 on
/// WebGL2, where the gather runs on slower fragment hardware.
fn max_taps(backend: wgpu::Backend) -> f32 {
    if backend == wgpu::Backend::Gl {
        12.0
    } else {
        40.0
    }
}

/// Pipelines for the velocity, tile-max and blur passes, built on first use.
// Tile-max is a fragment pass: rg16float is not a portable storage format
// (lavapipe and WebGL2 reject it) and WebGL2 has no compute.
pub(crate) struct MotionBlurPass {
    tile_layout: wgpu::BindGroupLayout,
    blur_layout: wgpu::BindGroupLayout,
    params: wgpu::Buffer,
    params_group: wgpu::BindGroup,
    taps: f32,
    velocity: wgpu::RenderPipeline,
    tile_max: wgpu::RenderPipeline,
    blur: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
}

pub(crate) struct MotionBlurTargets {
    velocity: wgpu::TextureView,
    depth: wgpu::TextureView,
    tile: wgpu::TextureView,
    pub blurred: wgpu::TextureView,
    tile_group: wgpu::BindGroup,
    blur_group: wgpu::BindGroup,
}

fn fullscreen(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    layout: &wgpu::BindGroupLayout,
    label: &str,
    entry: &str,
    format: wgpu::TextureFormat,
) -> wgpu::RenderPipeline {
    let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(label),
        bind_group_layouts: &[Some(layout)],
        immediate_size: 0,
    });
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(label),
        layout: Some(&pl),
        vertex: wgpu::VertexState {
            module,
            entry_point: Some("vs_fullscreen"),
            compilation_options: Default::default(),
            buffers: &[],
        },
        primitive: Default::default(),
        depth_stencil: None,
        multisample: Default::default(),
        fragment: Some(wgpu::FragmentState {
            module,
            entry_point: Some(entry),
            compilation_options: Default::default(),
            targets: &[Some(format.into())],
        }),
        multiview_mask: None,
        cache: None,
    })
}

fn texture_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: false },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn uniform_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

impl MotionBlurPass {
    pub fn new(gpu: &Gpu) -> Self {
        let device = &gpu.device;
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("motion-blur"),
            source: wgpu::ShaderSource::Wgsl(crate::shader!("motion_blur.wgsl").into()),
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("motion-blur"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let params_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("motion-blur-velocity"),
            entries: &[uniform_entry(0)],
        });
        let tile_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("motion-blur-tile"),
            entries: &[texture_entry(0)],
        });
        let blur_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("motion-blur-blur"),
            entries: &[
                uniform_entry(0),
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                texture_entry(3),
                texture_entry(4),
            ],
        });

        let velocity_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("motion-blur-velocity"),
            bind_group_layouts: &[Some(&params_layout)],
            immediate_size: 0,
        });
        let velocity = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("motion-blur-velocity"),
            layout: Some(&velocity_pl),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs_velocity"),
                compilation_options: Default::default(),
                buffers: &crate::mesh_pass::VELOCITY_BUFFERS,
            },
            primitive: Default::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(true),
                depth_compare: Some(wgpu::CompareFunction::Less),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_velocity"),
                compilation_options: Default::default(),
                targets: &[Some(VELOCITY_FORMAT.into())],
            }),
            multiview_mask: None,
            cache: None,
        });
        let tile_max = fullscreen(
            device,
            &module,
            &tile_layout,
            "motion-blur-tile",
            "fs_tile_max",
            TILE_FORMAT,
        );
        let blur = fullscreen(
            device,
            &module,
            &blur_layout,
            "motion-blur-blur",
            "fs_blur",
            HDR_FORMAT,
        );

        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("motion-blur-params"),
            size: std::mem::size_of::<MotionBlurParams>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let params_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("motion-blur-velocity"),
            layout: &params_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: params.as_entire_binding(),
            }],
        });

        Self {
            tile_layout,
            blur_layout,
            params,
            params_group,
            taps: max_taps(gpu.adapter.get_info().backend),
            velocity,
            tile_max,
            blur,
            sampler,
        }
    }

    pub fn write_params(&self, queue: &wgpu::Queue, params: &MotionBlurParams) {
        let mut p = *params;
        p.a[1] = p.a[1].min(self.taps);
        queue.write_buffer(&self.params, 0, bytemuck::bytes_of(&p));
    }

    pub fn targets(
        &self,
        device: &wgpu::Device,
        hdr: &wgpu::TextureView,
        width: u32,
        height: u32,
    ) -> MotionBlurTargets {
        let make = |label, (w, h), format| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: w,
                        height: h,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };
        let size = (width, height);
        let velocity = make("motion-blur-velocity", size, VELOCITY_FORMAT);
        let depth = make("motion-blur-depth", size, DEPTH_FORMAT);
        let tile = make("motion-blur-tile", tile_count(width, height), TILE_FORMAT);
        let blurred = make("motion-blur-out", size, HDR_FORMAT);
        let tile_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("motion-blur-tile"),
            layout: &self.tile_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(&velocity),
            }],
        });
        let blur_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("motion-blur-blur"),
            layout: &self.blur_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.params.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(hdr),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&velocity),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&tile),
                },
            ],
        });
        MotionBlurTargets {
            velocity,
            depth,
            tile,
            blurred,
            tile_group,
            blur_group,
        }
    }

    /// The velocity pass, ready for the mesh pass's opaque draws.
    pub fn begin_velocity<'a>(
        &'a self,
        enc: &'a mut wgpu::CommandEncoder,
        t: &'a MotionBlurTargets,
    ) -> wgpu::RenderPass<'a> {
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("motion-blur-velocity"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &t.velocity,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color {
                        r: 0.0,
                        g: 0.0,
                        b: FAR,
                        a: 0.0,
                    }),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &t.depth,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.0),
                    store: wgpu::StoreOp::Discard,
                }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.velocity);
        pass.set_bind_group(0, &self.params_group, &[]);
        pass
    }

    /// Tile-max and blur, after [`MotionBlurPass::begin_velocity`].
    pub fn encode(&self, enc: &mut wgpu::CommandEncoder, t: &MotionBlurTargets) {
        for (label, view, pipeline, group) in [
            ("motion-blur-tile", &t.tile, &self.tile_max, &t.tile_group),
            ("motion-blur-blur", &t.blurred, &self.blur, &t.blur_group),
        ] {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some(label),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, group, &[]);
            pass.draw(0..3, 0..1);
        }
    }
}

const fn tile_count(width: u32, height: u32) -> (u32, u32) {
    (width.div_ceil(TILE_SIZE), height.div_ceil(TILE_SIZE))
}
