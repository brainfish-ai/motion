//! Depth of field: a half-resolution gather over the resolved HDR colour
//! and the scene depth, mixed in by the composite.

use crate::HDR_FORMAT;

#[repr(C)]
#[derive(Debug, Clone, Copy, Default, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct DofParams {
    /// Near, far, perspective flag, CoC pixels per `|z - s| / z`.
    pub a: [f32; 4],
    /// Focus distance, max CoC pixels, sharp range, tilt mode (0 off, 1 screen, 2 plane).
    pub b: [f32; 4],
    /// Tilt-shift screen gradient `[tx, ty]` and focus center `[cx, cy]`.
    #[cfg(feature = "print")]
    pub c: [f32; 4],
    /// World-space Scheimpflug focus plane unit normal `[nx, ny, nz, _]`.
    #[cfg(feature = "print")]
    pub d: [f32; 4],
    /// World-space focus anchor `[fx, fy, fz, _]`.
    #[cfg(feature = "print")]
    pub focus_world: [f32; 4],
    /// Inverse view-projection matrix for world-plane tilt-shift reconstruction.
    #[cfg(feature = "print")]
    pub inv_vp: [[f32; 4]; 4],
}

const BLEND_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::R8Unorm;

/// Pipeline for one depth layout (single or multisampled), built on first use.
pub(crate) struct DofPass {
    layout: wgpu::BindGroupLayout,
    pipeline: wgpu::RenderPipeline,
    pub params: wgpu::Buffer,
    multisampled: bool,
}

pub(crate) struct DofTargets {
    pub color: wgpu::TextureView,
    pub blend: wgpu::TextureView,
    group: wgpu::BindGroup,
}

impl DofPass {
    pub fn new(device: &wgpu::Device, multisampled: bool) -> Self {
        let mut src = crate::shader!("dof.wgsl").to_owned();
        if multisampled {
            src = src.replace("texture_depth_2d", "texture_depth_multisampled_2d");
        }
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("dof"),
            source: wgpu::ShaderSource::Wgsl(src.into()),
        });
        let frag = wgpu::ShaderStages::FRAGMENT;
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("dof"),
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
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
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
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("dof"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("dof"),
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
                entry_point: Some("fs_dof"),
                compilation_options: Default::default(),
                targets: &[Some(HDR_FORMAT.into()), Some(BLEND_FORMAT.into())],
            }),
            multiview_mask: None,
            cache: None,
        });
        let params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("dof-params"),
            size: std::mem::size_of::<DofParams>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        Self {
            layout,
            pipeline,
            params,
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
        width: u32,
        height: u32,
    ) -> DofTargets {
        let make = |label, format| {
            device
                .create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size: wgpu::Extent3d {
                        width: width.div_ceil(2),
                        height: height.div_ceil(2),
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
        let color = make("dof-color", HDR_FORMAT);
        let blend = make("dof-blend", BLEND_FORMAT);
        let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("dof"),
            layout: &self.layout,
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
                    resource: wgpu::BindingResource::TextureView(depth),
                },
            ],
        });
        DofTargets {
            color,
            blend,
            group,
        }
    }

    pub fn encode(&self, enc: &mut wgpu::CommandEncoder, t: &DofTargets) {
        let attach = |view| {
            Some(wgpu::RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })
        };
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("dof"),
            color_attachments: &[attach(&t.color), attach(&t.blend)],
            depth_stencil_attachment: None,
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, &t.group, &[]);
        pass.draw(0..3, 0..1);
    }
}

/// CoC scale in full-resolution pixels per unit of `|z - s| / z`, for a
/// 36x24 mm sensor: `f² / (N (s - f))` on the sensor, scaled to pixels.
pub(crate) fn coc_scale(fov_deg: f32, aperture: f32, focus: f32, height_px: f32) -> f32 {
    const SENSOR_H: f32 = 0.024;
    let f = 0.5 * SENSOR_H / (fov_deg.to_radians() * 0.5).tan().max(1e-4);
    let s = focus.max(f * 1.01);
    f * f / (aperture.max(0.1) * (s - f)) / SENSOR_H * height_px
}

#[cfg(test)]
mod tests {
    #[test]
    fn coc_matches_a_real_lens() {
        // 50 mm (fov ~27 deg) at f/2 focused at 2 m: a 25 mm aperture blurs
        // infinity to A f / (s - f) = 0.64 mm of a 24 mm sensor, ~29 px of
        // a 1080 px frame.
        let k = super::coc_scale(27.0, 2.0, 2.0, 1080.0);
        assert!((k - 28.8).abs() < 1.0, "{k}");
    }
}
