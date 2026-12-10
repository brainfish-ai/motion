//! Ambient occlusion (`post.occlusion`): measured from the opaque depth
//! between the opaque and the see-through draws, then multiplied into the
//! scene colour, so glows, rain and glass stay untouched. Film builds.

use glam::Mat4;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct AoParams {
    /// x / z and y / z at the frame edge, depth terms A and B.
    pub a: [f32; 4],
    /// Radius, strength, fade-out distance, on.
    pub b: [f32; 4],
}

impl AoParams {
    pub fn new(o: &motion_sdk_spec::Occlusion, proj: Mat4, perspective: bool) -> Self {
        Self {
            a: [
                1.0 / proj.x_axis.x,
                1.0 / proj.y_axis.y,
                proj.z_axis.z,
                proj.w_axis.z,
            ],
            b: [
                o.radius.clamp(0.02, 10.0),
                o.strength.clamp(0.0, 1.0),
                o.distance.max(1.0),
                if perspective { 1.0 } else { 0.0 },
            ],
        }
    }
}

const AO_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::R8Unorm;

/// Pipelines for one depth layout and sample count, built on first use.
pub(crate) struct AoPass {
    measure_layout: wgpu::BindGroupLayout,
    apply_layout: wgpu::BindGroupLayout,
    measure: wgpu::RenderPipeline,
    apply: wgpu::RenderPipeline,
    pub params: wgpu::Buffer,
    samples: u32,
}

pub(crate) struct AoTargets {
    ao: wgpu::TextureView,
    measure: wgpu::BindGroup,
    apply: wgpu::BindGroup,
}

impl AoPass {
    pub fn new(device: &wgpu::Device, samples: u32) -> Self {
        let mut src = crate::shader!("ao.wgsl").to_owned();
        if samples > 1 {
            src = src.replace("texture_depth_2d", "texture_depth_multisampled_2d");
        }
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("ao"),
            source: wgpu::ShaderSource::Wgsl(src.into()),
        });
        let frag = wgpu::ShaderStages::FRAGMENT;
        let uniform = wgpu::BindGroupLayoutEntry {
            binding: 0,
            visibility: frag,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let depth = wgpu::BindGroupLayoutEntry {
            binding: 1,
            visibility: frag,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Depth,
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: samples > 1,
            },
            count: None,
        };
        let ao = wgpu::BindGroupLayoutEntry {
            binding: 2,
            visibility: frag,
            ty: wgpu::BindingType::Texture {
                sample_type: wgpu::TextureSampleType::Float { filterable: false },
                view_dimension: wgpu::TextureViewDimension::D2,
                multisampled: false,
            },
            count: None,
        };
        let measure_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("ao-measure"),
            entries: &[uniform, depth],
        });
        let apply_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("ao-apply"),
            entries: &[uniform, depth, ao],
        });
        let pipeline = |label, layout: &wgpu::BindGroupLayout, entry, target, samples| {
            let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some(label),
                bind_group_layouts: &[Some(layout)],
                immediate_size: 0,
            });
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&pl),
                vertex: wgpu::VertexState {
                    module: &module,
                    entry_point: Some("vs_fullscreen"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                primitive: Default::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState {
                    count: samples,
                    ..Default::default()
                },
                fragment: Some(wgpu::FragmentState {
                    module: &module,
                    entry_point: Some(entry),
                    compilation_options: Default::default(),
                    targets: &[Some(target)],
                }),
                multiview_mask: None,
                cache: None,
            })
        };
        let measure = pipeline("ao-measure", &measure_layout, "fs_ao", AO_FORMAT.into(), 1);
        // Scene colour times occlusion; alpha kept.
        let multiply = wgpu::ColorTargetState {
            format: crate::HDR_FORMAT,
            blend: Some(wgpu::BlendState {
                color: wgpu::BlendComponent {
                    src_factor: wgpu::BlendFactor::Zero,
                    dst_factor: wgpu::BlendFactor::Src,
                    operation: wgpu::BlendOperation::Add,
                },
                alpha: wgpu::BlendComponent {
                    src_factor: wgpu::BlendFactor::Zero,
                    dst_factor: wgpu::BlendFactor::One,
                    operation: wgpu::BlendOperation::Add,
                },
            }),
            write_mask: wgpu::ColorWrites::ALL,
        };
        let apply = pipeline("ao-apply", &apply_layout, "fs_apply", multiply, samples);
        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("ao-params"),
            size: std::mem::size_of::<AoParams>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            measure_layout,
            apply_layout,
            measure,
            apply,
            params,
            samples,
        }
    }

    pub fn samples(&self) -> u32 {
        self.samples
    }

    pub fn targets(
        &self,
        device: &wgpu::Device,
        depth: &wgpu::TextureView,
        width: u32,
        height: u32,
    ) -> AoTargets {
        let ao = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("ao"),
                size: wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: AO_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        let entry = |binding, resource| wgpu::BindGroupEntry { binding, resource };
        let measure = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("ao-measure"),
            layout: &self.measure_layout,
            entries: &[
                entry(0, self.params.as_entire_binding()),
                entry(1, wgpu::BindingResource::TextureView(depth)),
            ],
        });
        let apply = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("ao-apply"),
            layout: &self.apply_layout,
            entries: &[
                entry(0, self.params.as_entire_binding()),
                entry(1, wgpu::BindingResource::TextureView(depth)),
                entry(2, wgpu::BindingResource::TextureView(&ao)),
            ],
        });
        AoTargets { ao, measure, apply }
    }

    /// Measure into the occlusion target, then darken `color` (the scene's
    /// colour attachment, multisampled like the depth) by it.
    pub fn encode(&self, enc: &mut wgpu::CommandEncoder, t: &AoTargets, color: &wgpu::TextureView) {
        let mut run = |label, view, load, pipeline, group| {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some(label),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load,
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
        };
        run(
            "ao-measure",
            &t.ao,
            wgpu::LoadOp::Clear(wgpu::Color::WHITE),
            &self.measure,
            &t.measure,
        );
        run("ao-apply", color, wgpu::LoadOp::Load, &self.apply, &t.apply);
    }
}
