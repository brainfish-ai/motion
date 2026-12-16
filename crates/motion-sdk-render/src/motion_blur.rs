//! Real-time motion blur: a velocity buffer from camera and object motion,
//! tile-max optimization, and a reconstruction filter.

use crate::HDR_FORMAT;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct MotionBlurParams {
    /// (shutter scale, max samples, 1/width, 1/height).
    pub a: [f32; 4],
    /// Columns of `prev_view_proj * inv(view_proj)` (current NDC → previous).
    pub prev_vp: [[f32; 4]; 4],
}

const VELOCITY_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rg16Float;
const TILE_SIZE: u32 = 20;

/// Pipeline for velocity and blur passes, built on first use.
pub(crate) struct MotionBlurPass {
    velocity_layout: wgpu::BindGroupLayout,
    tile_layout: wgpu::BindGroupLayout,
    blur_layout: wgpu::BindGroupLayout,
    pub params: wgpu::Buffer,
    velocity: wgpu::RenderPipeline,
    tile_max_compute: Option<wgpu::ComputePipeline>,
    tile_max_fragment: Option<wgpu::RenderPipeline>,
    blur: wgpu::RenderPipeline,
    sampler: wgpu::Sampler,
    use_compute: bool,
    multisampled: bool,
}

pub(crate) struct MotionBlurTargets {
    pub velocity: wgpu::TextureView,
    pub tile: wgpu::TextureView,
    pub blurred: wgpu::TextureView,
    velocity_group: wgpu::BindGroup,
    tile_group: wgpu::BindGroup,
    blur_group: wgpu::BindGroup,
    pub(crate) needs_velocity_pass: bool,
}

impl MotionBlurPass {
    pub fn new(device: &wgpu::Device, backend: wgpu::Backend, multisampled: bool) -> Self {
        let mut src = crate::shader!("motion_blur.wgsl").to_owned();
        if multisampled {
            src = src.replace("texture_depth_2d", "texture_depth_multisampled_2d");
        }
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("motion-blur"),
            source: wgpu::ShaderSource::Wgsl(src.into()),
        });

        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("motion-blur-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        // Tile-max via fragment pass: rg16float is not a portable storage
        // format (lavapipe and WebGL2 reject STORAGE_WRITE_ONLY), and WebGL2
        // has no compute shaders. A fragment write into the tile target works
        // everywhere the rest of the renderer does.
        let use_compute = false;
        let _ = backend;
        let frag = wgpu::ShaderStages::FRAGMENT;
        let comp = wgpu::ShaderStages::COMPUTE;

        // Velocity pass layout
        let velocity_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("motion-blur-velocity"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: frag,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: frag,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled,
                    },
                    count: None,
                },
            ],
        });

        // Tile max layout (compute or fragment)
        let tile_layout = if use_compute {
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("motion-blur-tile"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: comp,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: false },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: comp,
                        ty: wgpu::BindingType::StorageTexture {
                            access: wgpu::StorageTextureAccess::WriteOnly,
                            format: VELOCITY_FORMAT,
                            view_dimension: wgpu::TextureViewDimension::D2,
                        },
                        count: None,
                    },
                ],
            })
        } else {
            device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("motion-blur-tile"),
                entries: &[wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: frag,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                }],
            })
        };

        // Blur pass layout
        let blur_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("motion-blur-blur"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: frag,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: frag,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: frag,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: frag,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 4,
                    visibility: frag,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
            ],
        });

        // Velocity pipeline
        let velocity_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("motion-blur-velocity"),
            bind_group_layouts: &[Some(&velocity_layout)],
            immediate_size: 0,
        });
        let velocity = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("motion-blur-velocity"),
            layout: Some(&velocity_pl),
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
                entry_point: Some("fs_velocity"),
                compilation_options: Default::default(),
                targets: &[Some(VELOCITY_FORMAT.into())],
            }),
            multiview_mask: None,
            cache: None,
        });

        // Tile max pipeline (compute or fragment)
        let tile_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("motion-blur-tile"),
            bind_group_layouts: &[Some(&tile_layout)],
            immediate_size: 0,
        });
        let (tile_max_compute, tile_max_fragment) = if use_compute {
            let pipe = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("motion-blur-tile"),
                layout: Some(&tile_pl),
                module: &module,
                entry_point: Some("cs_tile_max"),
                compilation_options: Default::default(),
                cache: None,
            });
            (Some(pipe), None)
        } else {
            let pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("motion-blur-tile"),
                layout: Some(&tile_pl),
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
                    entry_point: Some("fs_tile_max"),
                    compilation_options: Default::default(),
                    targets: &[Some(VELOCITY_FORMAT.into())],
                }),
                multiview_mask: None,
                cache: None,
            });
            (None, Some(pipe))
        };

        // Blur pipeline
        let blur_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("motion-blur-blur"),
            bind_group_layouts: &[Some(&blur_layout)],
            immediate_size: 0,
        });
        let blur = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("motion-blur-blur"),
            layout: Some(&blur_pl),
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
                entry_point: Some("fs_blur"),
                compilation_options: Default::default(),
                targets: &[Some(HDR_FORMAT.into())],
            }),
            multiview_mask: None,
            cache: None,
        });

        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("motion-blur-params"),
            size: std::mem::size_of::<MotionBlurParams>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        Self {
            velocity_layout,
            tile_layout,
            blur_layout,
            params,
            velocity,
            tile_max_compute,
            tile_max_fragment,
            blur,
            sampler,
            use_compute,
            multisampled,
        }
    }

    pub fn multisampled(&self) -> bool {
        self.multisampled
    }

    pub fn targets(
        &self,
        device: &wgpu::Device,
        hdr: &wgpu::TextureView,
        depth: &wgpu::TextureView,
        velocity_in: Option<&wgpu::TextureView>,
        width: u32,
        height: u32,
    ) -> MotionBlurTargets {
        let make_tex = |label, format, usage| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width,
                        height,
                        depth_or_array_layers: 1,
                    },
                    mip_level_count: 1,
                    sample_count: 1,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage,
                    view_formats: &[],
                })
                .create_view(&Default::default())
        };

        // Use velocity from mesh pass if available, otherwise reconstruct from depth.
        let velocity = match velocity_in {
            Some(v) => v.clone(),
            None => make_tex(
                "motion-blur-velocity",
                VELOCITY_FORMAT,
                wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            ),
        };

        let tile_w = width.div_ceil(TILE_SIZE);
        let tile_h = height.div_ceil(TILE_SIZE);
        let tile_usage = if self.use_compute {
            wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::TEXTURE_BINDING
        } else {
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING
        };
        let tile = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("motion-blur-tile"),
                size: wgpu::Extent3d {
                    width: tile_w,
                    height: tile_h,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: VELOCITY_FORMAT,
                usage: tile_usage,
                view_formats: &[],
            })
            .create_view(&Default::default());

        let blurred = make_tex(
            "motion-blur-out",
            HDR_FORMAT,
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        );

        let velocity_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("motion-blur-velocity"),
            layout: &self.velocity_layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.params.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(depth),
                },
            ],
        });

        let tile_group = if self.use_compute {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("motion-blur-tile"),
                layout: &self.tile_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&velocity),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&tile),
                    },
                ],
            })
        } else {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("motion-blur-tile"),
                layout: &self.tile_layout,
                entries: &[wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(&velocity),
                }],
            })
        };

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

        // If we're using per-object velocity from mesh pass, no need for velocity reconstruction.
        let needs_velocity_pass = velocity_in.is_none();

        MotionBlurTargets {
            velocity,
            tile,
            blurred,
            velocity_group,
            tile_group,
            blur_group,
            needs_velocity_pass,
        }
    }

    pub fn encode(
        &self,
        enc: &mut wgpu::CommandEncoder,
        t: &MotionBlurTargets,
        tile_w: u32,
        tile_h: u32,
    ) {
        // Velocity pass: reconstruct camera motion from depth (only if mesh pass didn't write it).
        if t.needs_velocity_pass {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("motion-blur-velocity"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &t.velocity,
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
            pass.set_pipeline(&self.velocity);
            pass.set_bind_group(0, &t.velocity_group, &[]);
            pass.draw(0..3, 0..1);
        }

        // Tile max pass (compute or fragment)
        if let Some(compute) = &self.tile_max_compute {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("motion-blur-tile"),
                timestamp_writes: None,
            });
            pass.set_pipeline(compute);
            pass.set_bind_group(0, &t.tile_group, &[]);
            pass.dispatch_workgroups(tile_w.div_ceil(8), tile_h.div_ceil(8), 1);
        } else if let Some(fragment) = &self.tile_max_fragment {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("motion-blur-tile"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &t.tile,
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
            pass.set_pipeline(fragment);
            pass.set_bind_group(0, &t.tile_group, &[]);
            pass.draw(0..3, 0..1);
        }

        // Blur pass
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("motion-blur-blur"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &t.blurred,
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
        pass.set_pipeline(&self.blur);
        pass.set_bind_group(0, &t.blur_group, &[]);
        pass.draw(0..3, 0..1);
    }
}

pub(crate) const fn tile_count(width: u32, height: u32) -> (u32, u32) {
    (width.div_ceil(TILE_SIZE), height.div_ceil(TILE_SIZE))
}
