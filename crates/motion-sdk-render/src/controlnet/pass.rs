// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

//! GPU MRT pass, 4× MSAA nearest-depth resolve (native/WebGPU), single-sample
//! WebGL2 fallback, and canvas presenter for synchronized ControlNet output.

use super::{ActorPose, ClayMood, ControlNetOptions, ControlNetView, DepthBounds, DepthMode};
use crate::geometry::Vertex;
use crate::gpu::Gpu;
use crate::image::Image;
use crate::mesh_pass::{InstanceRaw, MeshPass};
use bytemuck::{Pod, Zeroable};
use glam::{Mat4, Vec3};

const VERTEX_ATTRS: [wgpu::VertexAttribute; 2] = wgpu::vertex_attr_array![
    0 => Float32x3,
    1 => Float32x3,
];

const RESOLVE_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8Unorm;
const CLAY_HDR_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct ControlNetUniform {
    view: [[f32; 4]; 4],
    proj: [[f32; 4]; 4],
    inv_vp: [[f32; 4]; 4],
    shadow_vp: [[f32; 4]; 4],
    cam_pos: [f32; 4],
    key_dir: [f32; 4],
    depth_params: [f32; 4],
    scene_depth: [f32; 4],
    shadow_tile: [f32; 4],
    stage: [f32; 4],
    viewport: [f32; 4],
    feet: [[f32; 4]; MAX_FEET],
    bodies: [[f32; 4]; MAX_BODIES],
}

const MAX_FEET: usize = 8;
const MAX_BODIES: usize = 4;
const FOOT_CONTACT_RADIUS: f32 = 0.15;
const BODY_OCCLUSION_RADIUS: f32 = 0.42;

/// Floor-contact inputs for the clay set shading: the actors' centre on the
/// ground with a key-pool radius, ankles and pelvises.
fn stage_contacts(
    actors: &[ActorPose],
) -> ([f32; 4], [[f32; 4]; MAX_FEET], [[f32; 4]; MAX_BODIES]) {
    use crate::mocap::HumanoidBone as B;
    let mut feet = [[0.0; 4]; MAX_FEET];
    let mut bodies = [[0.0; 4]; MAX_BODIES];
    let (mut nf, mut nb) = (0, 0);
    let (mut sum, mut cnt, mut ground) = (Vec3::ZERO, 0.0f32, f32::INFINITY);
    let mut lo = Vec3::splat(f32::INFINITY);
    let mut hi = Vec3::splat(f32::NEG_INFINITY);
    for a in actors {
        for foot in [B::LFoot, B::RFoot] {
            if let Some(p) = a.joints[foot as usize] {
                ground = ground.min(p.y);
                if nf < MAX_FEET {
                    feet[nf] = [p.x, p.y, p.z, FOOT_CONTACT_RADIUS];
                    nf += 1;
                }
            }
        }
        if let Some(p) = a.joints[B::Pelvis as usize] {
            sum += p;
            cnt += 1.0;
            lo = lo.min(p);
            hi = hi.max(p);
            if nb < MAX_BODIES {
                bodies[nb] = [p.x, p.y, p.z, BODY_OCCLUSION_RADIUS];
                nb += 1;
            }
        }
    }
    let stage = if cnt > 0.0 {
        let c = sum / cnt;
        let spread = Vec3::new(hi.x - lo.x, 0.0, hi.z - lo.z).length();
        let ground = if ground.is_finite() {
            ground - 0.08
        } else {
            0.0
        };
        [c.x, ground, c.z, 2.6 + spread * 0.6]
    } else {
        [0.0, 0.0, 0.0, 3.0]
    };
    (stage, feet, bodies)
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct PresentUniform {
    params: [f32; 4],
}

struct Targets {
    width: u32,
    height: u32,
    // Resolved 8-bit outputs (always single-sample Rgba8Unorm).
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    clay_tex: wgpu::Texture,
    clay_view: wgpu::TextureView,
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    depth_tex: wgpu::Texture,
    depth_view: wgpu::TextureView,
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    normal_tex: wgpu::Texture,
    normal_view: wgpu::TextureView,
    // Uploaded OpenPose RGBA8 texture (for browser presentation).
    pose_tex: wgpu::Texture,
    // Hardware depth attachment (4x on native/WebGPU, 1x on WebGL2).
    hw_depth_view: wgpu::TextureView,
    // 4x MSAA MRT attachments (None on WebGL2 single-sample fallback).
    msaa: Option<MsaaTargets>,
    present_bg: wgpu::BindGroup,
}

struct MsaaTargets {
    clay_view: wgpu::TextureView,
    depth_view: wgpu::TextureView,
    normal_view: wgpu::TextureView,
    resolve_bg: wgpu::BindGroup,
}

pub(crate) struct ControlNetPass {
    /// True on native/WebGPU where 4x MSAA + `texture_multisampled_2d` resolve is supported;
    /// false on WebGL2 (`wgpu::Backend::Gl`) where we run single-sample MRT directly.
    use_msaa: bool,
    mrt_bgl: wgpu::BindGroupLayout,
    backdrop_pipe: wgpu::RenderPipeline,
    actor_pipe: wgpu::RenderPipeline,
    set_pipe: wgpu::RenderPipeline,
    resolve_bgl: Option<wgpu::BindGroupLayout>,
    resolve_pipe: Option<wgpu::RenderPipeline>,
    present_bgl: wgpu::BindGroupLayout,
    present_shader: wgpu::ShaderModule,
    present_pipe: Option<(wgpu::TextureFormat, wgpu::RenderPipeline)>,
    uniform_buf: wgpu::Buffer,
    present_buf: wgpu::Buffer,
    lin_sampler: wgpu::Sampler,
    targets: Option<Targets>,
}

impl ControlNetPass {
    pub(crate) fn new(gpu: &Gpu) -> Self {
        let device = &gpu.device;
        // WebGL2 cannot read `texture_multisampled_2d` or `texture_depth_multisampled_2d`
        // in a custom resolve shader; fall back cleanly to 1x MRT with inline tonemap.
        let use_msaa = gpu.adapter.get_info().backend != wgpu::Backend::Gl;
        let sample_count = if use_msaa { 4 } else { 1 };
        let clay_fmt = if use_msaa {
            CLAY_HDR_FORMAT
        } else {
            RESOLVE_FORMAT
        };

        let mrt_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("controlnet mrt bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
            ],
        });

        let mrt_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("controlnet mrt layout"),
            bind_group_layouts: &[Some(&mrt_bgl)],
            immediate_size: 0,
        });

        let mrt_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("controlnet.wgsl"),
            source: wgpu::ShaderSource::Wgsl(shader!("controlnet.wgsl").into()),
        });

        let mrt_targets = [
            Some(wgpu::ColorTargetState {
                format: clay_fmt,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            }),
            Some(wgpu::ColorTargetState {
                format: RESOLVE_FORMAT,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            }),
            Some(wgpu::ColorTargetState {
                format: RESOLVE_FORMAT,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            }),
        ];

        let backdrop_pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("controlnet backdrop"),
            layout: Some(&mrt_layout),
            vertex: wgpu::VertexState {
                module: &mrt_shader,
                entry_point: Some("vs_backdrop"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &mrt_shader,
                entry_point: Some("fs_backdrop"),
                compilation_options: Default::default(),
                targets: &mrt_targets,
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: Some(wgpu::DepthStencilState {
                format: crate::DEPTH_FORMAT,
                depth_write_enabled: Some(false),
                depth_compare: Some(wgpu::CompareFunction::Always),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: wgpu::MultisampleState {
                count: sample_count,
                mask: !0,
                alpha_to_coverage_enabled: false,
            },
            multiview_mask: None,
            cache: None,
        });

        let mesh_pipe = |label: &str, fs: &str| {
            device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some(label),
                layout: Some(&mrt_layout),
                vertex: wgpu::VertexState {
                    module: &mrt_shader,
                    entry_point: Some("vs_mesh"),
                    compilation_options: Default::default(),
                    buffers: &[
                        Some(wgpu::VertexBufferLayout {
                            array_stride: std::mem::size_of::<Vertex>() as u64,
                            step_mode: wgpu::VertexStepMode::Vertex,
                            attributes: &VERTEX_ATTRS,
                        }),
                        Some(wgpu::VertexBufferLayout {
                            array_stride: std::mem::size_of::<InstanceRaw>() as u64,
                            step_mode: wgpu::VertexStepMode::Instance,
                            attributes: &InstanceRaw::ATTRS,
                        }),
                    ],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &mrt_shader,
                    entry_point: Some(fs),
                    compilation_options: Default::default(),
                    targets: &mrt_targets,
                }),
                primitive: wgpu::PrimitiveState {
                    cull_mode: None,
                    ..Default::default()
                },
                depth_stencil: Some(wgpu::DepthStencilState {
                    format: crate::DEPTH_FORMAT,
                    depth_write_enabled: Some(true),
                    depth_compare: Some(wgpu::CompareFunction::LessEqual),
                    stencil: Default::default(),
                    bias: Default::default(),
                }),
                multisample: wgpu::MultisampleState {
                    count: sample_count,
                    mask: !0,
                    alpha_to_coverage_enabled: false,
                },
                multiview_mask: None,
                cache: None,
            })
        };
        let actor_pipe = mesh_pipe("controlnet actor mesh", "fs_mesh_actor");
        let set_pipe = mesh_pipe("controlnet set mesh", "fs_mesh_set");

        // Custom 4x MSAA resolve pipeline (never compiled on WebGL2).
        let (resolve_bgl, resolve_pipe) = if use_msaa {
            let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("controlnet resolve bgl"),
                entries: &[
                    msaa_tex_entry(0, wgpu::TextureSampleType::Float { filterable: false }),
                    msaa_tex_entry(1, wgpu::TextureSampleType::Float { filterable: false }),
                    msaa_tex_entry(2, wgpu::TextureSampleType::Float { filterable: false }),
                    msaa_tex_entry(3, wgpu::TextureSampleType::Depth),
                ],
            });
            let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("controlnet resolve layout"),
                bind_group_layouts: &[Some(&bgl)],
                immediate_size: 0,
            });
            let shader_mod = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("controlnet_resolve.wgsl"),
                source: wgpu::ShaderSource::Wgsl(shader!("controlnet_resolve.wgsl").into()),
            });
            let resolve_targets = [
                Some(wgpu::ColorTargetState {
                    format: RESOLVE_FORMAT,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                }),
                Some(wgpu::ColorTargetState {
                    format: RESOLVE_FORMAT,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                }),
                Some(wgpu::ColorTargetState {
                    format: RESOLVE_FORMAT,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                }),
            ];
            let pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("controlnet resolve"),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader_mod,
                    entry_point: Some("vs_resolve"),
                    compilation_options: Default::default(),
                    buffers: &[],
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader_mod,
                    entry_point: Some("fs_resolve"),
                    compilation_options: Default::default(),
                    targets: &resolve_targets,
                }),
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                multiview_mask: None,
                cache: None,
            });
            (Some(bgl), Some(pipe))
        } else {
            (None, None)
        };

        let present_bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("controlnet present bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                tex2d_entry(1),
                tex2d_entry(2),
                tex2d_entry(3),
                tex2d_entry(4),
                wgpu::BindGroupLayoutEntry {
                    binding: 5,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });

        let present_shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("controlnet_present.wgsl"),
            source: wgpu::ShaderSource::Wgsl(shader!("controlnet_present.wgsl").into()),
        });

        let uniform_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("controlnet uniform"),
            size: std::mem::size_of::<ControlNetUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let present_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("controlnet present uniform"),
            size: std::mem::size_of::<PresentUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });

        let lin_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("controlnet lin sampler"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });

        Self {
            use_msaa,
            mrt_bgl,
            backdrop_pipe,
            actor_pipe,
            set_pipe,
            resolve_bgl,
            resolve_pipe,
            present_bgl,
            present_shader,
            present_pipe: None,
            uniform_buf,
            present_buf,
            lin_sampler,
            targets: None,
        }
    }

    fn ensure_targets(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let w = width.max(1);
        let h = height.max(1);
        if self
            .targets
            .as_ref()
            .is_some_and(|t| t.width == w && t.height == h)
        {
            return;
        }

        let size = wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        };
        let out_usage = wgpu::TextureUsages::RENDER_ATTACHMENT
            | wgpu::TextureUsages::TEXTURE_BINDING
            | wgpu::TextureUsages::COPY_SRC;

        let make_out = |label: &str| {
            let tex = device.create_texture(&wgpu::TextureDescriptor {
                label: Some(label),
                size,
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: RESOLVE_FORMAT,
                usage: out_usage,
                view_formats: &[],
            });
            let view = tex.create_view(&Default::default());
            (tex, view)
        };

        let (clay_tex, clay_view) = make_out("controlnet clay");
        let (depth_tex, depth_view) = make_out("controlnet depth");
        let (normal_tex, normal_view) = make_out("controlnet normal");

        let pose_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("controlnet pose"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: RESOLVE_FORMAT,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        let pose_view = pose_tex.create_view(&Default::default());

        let sample_count = if self.use_msaa { 4 } else { 1 };
        let depth_usage = if self.use_msaa {
            wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING
        } else {
            wgpu::TextureUsages::RENDER_ATTACHMENT
        };
        let hw_depth_tex = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("controlnet hw depth"),
            size,
            mip_level_count: 1,
            sample_count,
            dimension: wgpu::TextureDimension::D2,
            format: crate::DEPTH_FORMAT,
            usage: depth_usage,
            view_formats: &[],
        });
        let hw_depth_view = hw_depth_tex.create_view(&Default::default());

        let msaa = if self.use_msaa {
            let make_ms = |label: &str, format: wgpu::TextureFormat| {
                let tex = device.create_texture(&wgpu::TextureDescriptor {
                    label: Some(label),
                    size,
                    mip_level_count: 1,
                    sample_count: 4,
                    dimension: wgpu::TextureDimension::D2,
                    format,
                    usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                        | wgpu::TextureUsages::TEXTURE_BINDING,
                    view_formats: &[],
                });
                tex.create_view(&Default::default())
            };
            let clay_ms = make_ms("controlnet clay msaa", CLAY_HDR_FORMAT);
            let depth_ms = make_ms("controlnet depth msaa", RESOLVE_FORMAT);
            let normal_ms = make_ms("controlnet normal msaa", RESOLVE_FORMAT);
            let resolve_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("controlnet resolve bg"),
                layout: self.resolve_bgl.as_ref().expect("msaa resolve bgl"),
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: wgpu::BindingResource::TextureView(&clay_ms),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::TextureView(&depth_ms),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(&normal_ms),
                    },
                    wgpu::BindGroupEntry {
                        binding: 3,
                        resource: wgpu::BindingResource::TextureView(&hw_depth_view),
                    },
                ],
            });
            Some(MsaaTargets {
                clay_view: clay_ms,
                depth_view: depth_ms,
                normal_view: normal_ms,
                resolve_bg,
            })
        } else {
            None
        };

        let present_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("controlnet present bg"),
            layout: &self.present_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.present_buf.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(&clay_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(&depth_view),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::TextureView(&normal_view),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(&pose_view),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::Sampler(&self.lin_sampler),
                },
            ],
        });

        self.targets = Some(Targets {
            width: w,
            height: h,
            clay_tex,
            clay_view,
            depth_tex,
            depth_view,
            normal_tex,
            normal_view,
            pose_tex,
            hw_depth_view,
            msaa,
            present_bg,
        });
    }

    fn ensure_present_pipe(&mut self, device: &wgpu::Device, format: wgpu::TextureFormat) {
        if self
            .present_pipe
            .as_ref()
            .is_some_and(|(f, _)| *f == format)
        {
            return;
        }
        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("controlnet present layout"),
            bind_group_layouts: &[Some(&self.present_bgl)],
            immediate_size: 0,
        });
        let pipe = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("controlnet present"),
            layout: Some(&layout),
            vertex: wgpu::VertexState {
                module: &self.present_shader,
                entry_point: Some("vs_present"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            fragment: Some(wgpu::FragmentState {
                module: &self.present_shader,
                entry_point: Some("fs_present"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            multiview_mask: None,
            cache: None,
        });
        self.present_pipe = Some((format, pipe));
    }

    /// Encode the synchronized clay + depth + normal MRT pass (and 4x MSAA
    /// nearest-depth resolve on non-WebGL2 backends).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn encode_mrt(
        &mut self,
        gpu: &Gpu,
        enc: &mut wgpu::CommandEncoder,
        width: u32,
        height: u32,
        view: Mat4,
        proj: Mat4,
        cam_pos: Vec3,
        depth: &DepthBounds,
        actors: &[ActorPose],
        meshes: &MeshPass,
        opts: &ControlNetOptions,
    ) {
        self.ensure_targets(&gpu.device, width, height);
        let t = self.targets.as_ref().expect("targets allocated");
        let focus: Vec<Vec3> = actors
            .iter()
            .flat_map(|a| a.joints.iter().flatten().copied())
            .collect();
        let (
            shadow_view,
            shadow_sampler,
            shadow_vp,
            shadow_tile,
            key_dir,
            shadow_enabled,
            shadow_texel,
        ) = meshes.shadow_info(&focus);

        let inv_vp = (proj * view).inverse();
        let mood_id = match opts.mood {
            ClayMood::Studio => 0.0,
            ClayMood::Void => 1.0,
            ClayMood::Rembrandt => 2.0,
            ClayMood::Noir => 3.0,
            ClayMood::Overhead => 4.0,
        };
        let inline_tonemap = if self.use_msaa { 0.0 } else { 1.0 };
        let (stage, feet, bodies) = stage_contacts(actors);
        let raw = if opts.depth_mode == DepthMode::Raw {
            1.0
        } else {
            0.0
        };

        let uniform = ControlNetUniform {
            view: view.to_cols_array_2d(),
            proj: proj.to_cols_array_2d(),
            inv_vp: inv_vp.to_cols_array_2d(),
            shadow_vp: shadow_vp.to_cols_array_2d(),
            cam_pos: [cam_pos.x, cam_pos.y, cam_pos.z, mood_id],
            key_dir: [key_dir.x, key_dir.y, key_dir.z, inline_tonemap],
            depth_params: [
                depth.actor_near,
                depth.actor_span.max(0.1),
                if shadow_enabled { 1.0 } else { 0.0 },
                shadow_texel,
            ],
            scene_depth: [depth.scene_near, depth.scene_span.max(0.1), raw, 0.0],
            shadow_tile,
            stage,
            viewport: [
                t.width as f32,
                t.height as f32,
                1.0 / t.width as f32,
                1.0 / t.height as f32,
            ],
            feet,
            bodies,
        };
        gpu.queue
            .write_buffer(&self.uniform_buf, 0, bytemuck::bytes_of(&uniform));

        let mrt_bg = gpu.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("controlnet mrt bg"),
            layout: &self.mrt_bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.uniform_buf.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(shadow_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::Sampler(shadow_sampler),
                },
            ],
        });

        let (clay_target, depth_target, normal_target) = match &t.msaa {
            Some(ms) => (&ms.clay_view, &ms.depth_view, &ms.normal_view),
            None => (&t.clay_view, &t.depth_view, &t.normal_view),
        };

        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("controlnet mrt"),
                color_attachments: &[
                    Some(wgpu::RenderPassColorAttachment {
                        view: clay_target,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                    Some(wgpu::RenderPassColorAttachment {
                        view: depth_target,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                    Some(wgpu::RenderPassColorAttachment {
                        view: normal_target,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color {
                                r: 0.5,
                                g: 0.5,
                                b: 1.0,
                                a: 1.0,
                            }),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                ],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &t.hw_depth_view,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        store: wgpu::StoreOp::Store,
                    }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });

            // 1. Studio cyclorama cove backdrop.
            pass.set_pipeline(&self.backdrop_pipe);
            pass.set_bind_group(0, &mrt_bg, &[]);
            pass.draw(0..3, 0..1);

            // 2. Opaque set, then actors (clay + depth matte + camera-space normal).
            pass.set_pipeline(&self.set_pipe);
            pass.set_bind_group(0, &mrt_bg, &[]);
            meshes.draw_opaque_geometry(&mut pass, false);
            pass.set_pipeline(&self.actor_pipe);
            meshes.draw_opaque_geometry(&mut pass, true);
        }

        // 3. Custom 4x MSAA resolve pass (non-WebGL2 only).
        if let (Some(ms), Some(resolve_pipe)) = (&t.msaa, &self.resolve_pipe) {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("controlnet msaa resolve"),
                color_attachments: &[
                    Some(wgpu::RenderPassColorAttachment {
                        view: &t.clay_view,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                    Some(wgpu::RenderPassColorAttachment {
                        view: &t.depth_view,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                    Some(wgpu::RenderPassColorAttachment {
                        view: &t.normal_view,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                ],
                depth_stencil_attachment: None,
                ..Default::default()
            });
            pass.set_pipeline(resolve_pipe);
            pass.set_bind_group(0, &ms.resolve_bg, &[]);
            pass.draw(0..3, 0..1);
        }
    }

    /// Upload the CPU-rendered OpenPose image to the GPU pose texture (for
    /// browser canvas presentation).
    pub(crate) fn upload_pose(&self, queue: &wgpu::Queue, pose: &Image) {
        let Some(t) = &self.targets else {
            return;
        };
        if pose.width != t.width || pose.height != t.height {
            return;
        }
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &t.pose_tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &pose.data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(t.width * 4),
                rows_per_image: Some(t.height),
            },
            wgpu::Extent3d {
                width: t.width,
                height: t.height,
                depth_or_array_layers: 1,
            },
        );
    }

    /// Present the selected ControlNet view (`Quad`, `Clay`, `Depth`, `Normal`,
    /// `Pose`) onto `target_view`.
    pub(crate) fn encode_present(
        &mut self,
        gpu: &Gpu,
        enc: &mut wgpu::CommandEncoder,
        target_view: &wgpu::TextureView,
        target_format: wgpu::TextureFormat,
        view_mode: ControlNetView,
    ) {
        self.ensure_present_pipe(&gpu.device, target_format);
        let Some(t) = &self.targets else {
            return;
        };
        let mode = match view_mode {
            ControlNetView::Off | ControlNetView::Quad => 0.0,
            ControlNetView::Clay => 1.0,
            ControlNetView::Depth => 2.0,
            ControlNetView::Normal => 3.0,
            ControlNetView::Pose => 4.0,
        };
        let is_srgb = if target_format.is_srgb() { 1.0 } else { 0.0 };
        let pu = PresentUniform {
            params: [mode, is_srgb, t.width as f32, t.height as f32],
        };
        gpu.queue
            .write_buffer(&self.present_buf, 0, bytemuck::bytes_of(&pu));

        let (_, pipe) = self.present_pipe.as_ref().expect("present pipe");
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("controlnet present"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: target_view,
                depth_slice: None,
                resolve_target: None,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: None,
            ..Default::default()
        });
        pass.set_pipeline(pipe);
        pass.set_bind_group(0, &t.present_bg, &[]);
        pass.draw(0..3, 0..1);
    }

    /// Headless readback of the three GPU ControlNet passes (`clay`, `depth`, `normal`).
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn readback_mrt(&self, gpu: &Gpu) -> (Image, Image, Image) {
        let t = self.targets.as_ref().expect("targets rendered");
        let clay = readback_rgba8(gpu, &t.clay_tex, t.width, t.height);
        let depth = readback_rgba8(gpu, &t.depth_tex, t.width, t.height);
        let normal = readback_rgba8(gpu, &t.normal_tex, t.width, t.height);
        (clay, depth, normal)
    }
}

fn msaa_tex_entry(
    binding: u32,
    sample_type: wgpu::TextureSampleType,
) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type,
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: true,
        },
        count: None,
    }
}

fn tex2d_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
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

#[cfg(not(target_arch = "wasm32"))]
fn readback_rgba8(gpu: &Gpu, texture: &wgpu::Texture, width: u32, height: u32) -> Image {
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let unpadded = width * 4;
    let padded = unpadded.div_ceil(align) * align;
    let buf = gpu.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("controlnet readback"),
        size: (padded * height) as u64,
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });

    let mut enc = gpu.device.create_command_encoder(&Default::default());
    enc.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buf,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(height),
            },
        },
        wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
    );
    gpu.queue.submit([enc.finish()]);

    let slice = buf.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    let _ = gpu.device.poll(wgpu::PollType::wait_indefinitely());
    rx.recv().expect("readback channel").expect("readback map");

    let mapped = slice.get_mapped_range().expect("mapped readback range");
    let mut data = Vec::with_capacity((unpadded * height) as usize);
    for row in 0..height as usize {
        let start = row * padded as usize;
        data.extend_from_slice(&mapped[start..start + unpadded as usize]);
    }
    drop(mapped);
    buf.unmap();
    Image {
        width,
        height,
        data,
    }
}
