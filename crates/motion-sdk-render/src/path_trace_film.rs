#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Film-grade cross-platform GPU path tracer and native CPU fallback.
//!
//! Sampling, 7-blade thin-lens aperture bokeh, GGX VNDF microfacet BRDF,
//! analytical sky, height-fog volumetric scattering, and AgX tone mapping are
//! adapted from `mechanical-evolution` (MIT License, Copyright (c) 2026
//! pradeepxkapoor).
//!
//! The GPU path runs a portable WGSL compute shader (`path_trace_film.wgsl`)
//! over a stackless PLOC BVH (`motion-sdk-accel::FlatBvh`), so it works on
//! Metal, Vulkan, and DX12 without ray-query extensions. The CPU path runs the
//! exact same integrator over rows in parallel with `rayon` for headless VMs
//! without a GPU.

use std::f32::consts::{PI, TAU};
use std::str::FromStr;

use bytemuck::{Pod, Zeroable};
use glam::{Vec2, Vec3};
use motion_sdk_accel::{FlatBvh, FlatNode, Quality};
use rayon::prelude::*;
use wgpu::util::DeviceExt;

use crate::denoise::{self, AovBuffers, DenoiseConfig, DenoiserBackend};
use crate::gpu::Gpu;
use crate::path_trace_grade::{tone_map_and_grade, FilmGrade};
use crate::path_trace_noise::NoiseVolume3D;
use crate::path_trace_scene::{
    FilmCamera, FilmFog, FilmLight, FilmMaterial, FilmPuff, FilmScene, FilmSky, FilmSurfaceKind,
    FilmTriangle, FilmUnderwater,
};

const INV_PI: f32 = 1.0 / PI;
const INF: f32 = 1e30;
const EPS: f32 = 1e-4;
const WORKGROUP: u32 = 8;
const AOV_STRIDE: usize = 3; // beauty, albedo, normal

/// Filmic display tone-mapping curve for path-traced HDR output.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum FilmToneMapping {
    Neutral,
    Aces,
    #[default]
    Agx,
}

impl std::fmt::Display for FilmToneMapping {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::Neutral => "neutral",
            Self::Aces => "aces",
            Self::Agx => "agx",
        })
    }
}

impl FromStr for FilmToneMapping {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.trim().to_ascii_lowercase().as_str() {
            "neutral" => Ok(Self::Neutral),
            "aces" => Ok(Self::Aces),
            "agx" => Ok(Self::Agx),
            other => Err(format!(
                "unknown tone mapping '{other}' (expected neutral, aces, or agx)"
            )),
        }
    }
}

/// Parameters controlling film path tracing, denoising, and tone mapping.
#[derive(Debug, Clone)]
pub struct FilmRenderOptions {
    pub samples: u32,
    pub max_bounces: u32,
    pub denoise: bool,
    pub denoiser: DenoiserBackend,
    pub aperture: f32,
    pub focus_distance: Option<f32>,
    pub volumetrics: bool,
    pub fog_density: Option<f32>,
    pub exposure: f32,
    pub tone_mapping: FilmToneMapping,
    pub clamp: f32,
    pub seed: u32,
    pub batch_size: u32,
    pub grade: FilmGrade,
}

impl Default for FilmRenderOptions {
    fn default() -> Self {
        Self {
            samples: 64,
            max_bounces: 6,
            denoise: true,
            denoiser: DenoiserBackend::Auto,
            aperture: 0.0,
            focus_distance: None,
            volumetrics: true,
            fog_density: None,
            exposure: 0.0,
            tone_mapping: FilmToneMapping::Agx,
            clamp: 10.0,
            seed: 1,
            batch_size: 4,
            grade: FilmGrade::default(),
        }
    }
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FilmUniformsGpu {
    cam_pos_aperture: [f32; 4],
    cam_right_tanx: [f32; 4],
    cam_up_tany: [f32; 4],
    cam_fwd_focus: [f32; 4],
    sky_zenith_haze: [f32; 4],
    sky_horizon_hazeg: [f32; 4],
    sky_ground_env: [f32; 4],
    sun_dir_size: [f32; 4],
    sun_col_issky: [f32; 4],
    sky_cloud_params: [f32; 4],
    sky_cloud_col: [f32; 4],
    sky_cloud_shade: [f32; 4],
    fog_col_density: [f32; 4],
    fog_amb_aniso: [f32; 4],
    fog_params: [f32; 4],
    fog_noise_params: [f32; 4],
    uw_abs_enabled: [f32; 4],
    uw_scatter_density: [f32; 4],
    uw_params: [f32; 4],
    params0: [u32; 4],
    params1: [u32; 4],
    params2: [u32; 4],
    params3: [u32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FilmTriangleGpu {
    v0: [f32; 4],
    v1: [f32; 4],
    v2: [f32; 4],
    n0: [f32; 4],
    n1: [f32; 4],
    n2: [f32; 4],
    uv0: [f32; 2],
    uv1: [f32; 2],
    uv2: [f32; 2],
    material_idx: u32,
    _pad: u32,
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FilmMaterialGpu {
    base_rough: [f32; 4],
    pbr: [f32; 4],
    extra: [f32; 4],
    emissive_weather: [f32; 4],
    absorption: [f32; 4],
    proc_params: [f32; 4],
    tex_ids: [u32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FilmLightGpu {
    pos_radius: [f32; 4],
    color_range: [f32; 4],
    spot_cos: [f32; 4],
    meta: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FilmPuffGpu {
    center_falloff: [f32; 4],
    radii_density: [f32; 4],
    color_aniso: [f32; 4],
    emit_noise: [f32; 4],
    extra: [f32; 4],
}

fn build_ordered_bvh(tris: &[FilmTriangle]) -> (Vec<FlatNode>, Vec<FilmTriangle>) {
    let corners: Vec<[Vec3; 3]> = tris.iter().map(|t| [t.v0, t.v1, t.v2]).collect();
    let flat = FlatBvh::build(&corners, Quality::Balanced);
    let ordered = flat.leaf_order().map(|i| tris[i as usize]).collect();
    (flat.nodes, ordered)
}

#[allow(clippy::too_many_arguments)]
fn make_uniforms(
    scene: &FilmScene,
    width: u32,
    height: u32,
    batch_samples: u32,
    sample_offset: u32,
    num_bvh_nodes: u32,
    num_lights: u32,
    opts: &FilmRenderOptions,
) -> FilmUniformsGpu {
    let c = &scene.camera;
    let s = &scene.sky;
    let f = &scene.fog;
    let uw = &scene.underwater;
    let vol_on = opts.volumetrics && (f.enabled || !scene.puffs.is_empty());
    FilmUniformsGpu {
        cam_pos_aperture: [c.position.x, c.position.y, c.position.z, c.aperture],
        cam_right_tanx: [c.right.x, c.right.y, c.right.z, c.tan_half_x],
        cam_up_tany: [c.up.x, c.up.y, c.up.z, c.tan_half_y],
        cam_fwd_focus: [c.forward.x, c.forward.y, c.forward.z, c.focus_distance],
        sky_zenith_haze: [s.zenith[0], s.zenith[1], s.zenith[2], s.haze],
        sky_horizon_hazeg: [s.horizon[0], s.horizon[1], s.horizon[2], s.haze_g],
        sky_ground_env: [s.ground[0], s.ground[1], s.ground[2], s.env_intensity],
        sun_dir_size: [s.sun_dir[0], s.sun_dir[1], s.sun_dir[2], s.sun_size],
        sun_col_issky: [
            s.sun_color[0],
            s.sun_color[1],
            s.sun_color[2],
            if s.is_sky { 1.0 } else { 0.0 },
        ],
        sky_cloud_params: [
            s.cloud_coverage,
            s.cloud_scale,
            scene.time,
            if s.sun_from_light { 1.0 } else { 0.0 },
        ],
        sky_cloud_col: [s.cloud_color[0], s.cloud_color[1], s.cloud_color[2], 0.0],
        sky_cloud_shade: [s.cloud_shade[0], s.cloud_shade[1], s.cloud_shade[2], 0.0],
        fog_col_density: [f.color[0], f.color[1], f.color[2], f.density],
        fog_amb_aniso: [f.ambient[0], f.ambient[1], f.ambient[2], f.anisotropy],
        fog_params: [f.base_y, f.height_falloff, f.max_dist, opts.clamp.max(0.0)],
        fog_noise_params: [f.noise, f.noise_scale, 0.0, 0.0],
        uw_abs_enabled: [
            uw.water_abs[0],
            uw.water_abs[1],
            uw.water_abs[2],
            if uw.enabled { 1.0 } else { 0.0 },
        ],
        uw_scatter_density: [
            uw.scatter_color[0],
            uw.scatter_color[1],
            uw.scatter_color[2],
            uw.scatter_density,
        ],
        uw_params: [
            uw.water_y,
            uw.caustic_strength,
            uw.caustic_scale,
            uw.ior.max(1.01),
        ],
        params0: [width, height, batch_samples, opts.max_bounces.max(1)],
        params1: [num_bvh_nodes, num_lights, sample_offset, opts.seed],
        params2: [
            u32::from(vol_on),
            f.steps.max(4),
            opts.samples.max(1),
            scene.materials.len().max(1) as u32,
        ],
        params3: [scene.puffs.len() as u32, 0, 0, 0],
    }
}

/// Cross-platform GPU compute film path tracer.
pub struct FilmPathTracer {
    width: u32,
    height: u32,
    num_bvh_nodes: u32,
    num_lights: u32,
    pipeline: wgpu::ComputePipeline,
    bind_group: wgpu::BindGroup,
    uniform_buffer: wgpu::Buffer,
    aov_buffer: wgpu::Buffer,
}

impl FilmPathTracer {
    /// Upload `scene` and compile the portable WGSL compute pipeline on `gpu`.
    pub fn new(gpu: &Gpu, width: u32, height: u32, scene: &FilmScene) -> Self {
        let device = &gpu.device;
        let (bvh_nodes, ordered_tris) = build_ordered_bvh(&scene.triangles);
        let num_bvh_nodes = bvh_nodes.len() as u32;
        let num_lights = scene.lights.len() as u32;

        // Ensure every storage binding has at least one element (zero-sized
        // buffers are invalid in wgpu across backends).
        let bvh_slice: Vec<FlatNode> = if bvh_nodes.is_empty() {
            vec![FlatNode::zeroed()]
        } else {
            bvh_nodes
        };
        let tri_gpu: Vec<FilmTriangleGpu> = if ordered_tris.is_empty() {
            vec![FilmTriangleGpu::zeroed()]
        } else {
            ordered_tris
                .iter()
                .map(|t| FilmTriangleGpu {
                    v0: [t.v0.x, t.v0.y, t.v0.z, 1.0],
                    v1: [t.v1.x, t.v1.y, t.v1.z, 1.0],
                    v2: [t.v2.x, t.v2.y, t.v2.z, 1.0],
                    n0: [t.n0.x, t.n0.y, t.n0.z, 0.0],
                    n1: [t.n1.x, t.n1.y, t.n1.z, 0.0],
                    n2: [t.n2.x, t.n2.y, t.n2.z, 0.0],
                    uv0: t.uv0,
                    uv1: t.uv1,
                    uv2: t.uv2,
                    material_idx: t.material_index,
                    _pad: 0,
                })
                .collect()
        };
        let mat_gpu: Vec<FilmMaterialGpu> = if scene.materials.is_empty() {
            vec![FilmMaterialGpu::zeroed()]
        } else {
            scene
                .materials
                .iter()
                .map(|m| FilmMaterialGpu {
                    base_rough: [
                        m.base_color[0],
                        m.base_color[1],
                        m.base_color[2],
                        m.roughness,
                    ],
                    pbr: [m.metallic, m.transmission, m.ior, m.clearcoat],
                    extra: [m.clearcoat_roughness, m.sheen, m.specular, m.brushed],
                    emissive_weather: [m.emissive[0], m.emissive[1], m.emissive[2], m.weathering],
                    absorption: [m.absorption[0], m.absorption[1], m.absorption[2], 0.0],
                    proc_params: [
                        m.surface_kind as u32 as f32,
                        m.pattern_scale,
                        m.bump_strength,
                        m.waterline_y,
                    ],
                    tex_ids: [m.albedo_tex, m.normal_tex, m.roughness_tex, 0],
                })
                .collect()
        };
        let puff_gpu: Vec<FilmPuffGpu> = if scene.puffs.is_empty() {
            vec![FilmPuffGpu::zeroed()]
        } else {
            scene
                .puffs
                .iter()
                .map(|p| FilmPuffGpu {
                    center_falloff: [p.center[0], p.center[1], p.center[2], p.falloff],
                    radii_density: [p.radii[0], p.radii[1], p.radii[2], p.density],
                    color_aniso: [p.color[0], p.color[1], p.color[2], p.anisotropy],
                    emit_noise: [p.emission[0], p.emission[1], p.emission[2], p.noise],
                    extra: [p.noise_scale, 0.0, 0.0, 0.0],
                })
                .collect()
        };
        let noise_vol = NoiseVolume3D::bake(1337);
        let (_noise_tex, noise_view, noise_sampler) = noise_vol.upload_gpu(device, &gpu.queue);
        let light_gpu: Vec<FilmLightGpu> = if scene.lights.is_empty() {
            vec![FilmLightGpu::zeroed()]
        } else {
            scene
                .lights
                .iter()
                .map(|l| FilmLightGpu {
                    pos_radius: [l.pos_or_dir[0], l.pos_or_dir[1], l.pos_or_dir[2], l.radius],
                    color_range: [l.color[0], l.color[1], l.color[2], l.range],
                    spot_cos: [l.spot_dir[0], l.spot_dir[1], l.spot_dir[2], l.spot_cos],
                    meta: [l.kind as f32, l.penumbra, 0.0, 0.0],
                })
                .collect()
        };

        let bvh_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("film pt bvh"),
            contents: bytemuck::cast_slice(&bvh_slice),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let tri_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("film pt triangles"),
            contents: bytemuck::cast_slice(&tri_gpu),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let mat_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("film pt materials"),
            contents: bytemuck::cast_slice(&mat_gpu),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let light_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("film pt lights"),
            contents: bytemuck::cast_slice(&light_gpu),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let puff_buffer = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("film pt puffs"),
            contents: bytemuck::cast_slice(&puff_gpu),
            usage: wgpu::BufferUsages::STORAGE,
        });
        let uniform_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("film pt uniforms"),
            size: std::mem::size_of::<FilmUniformsGpu>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let aov_bytes = (width as u64) * (height as u64) * (AOV_STRIDE as u64) * 16;
        let aov_buffer = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("film pt aovs"),
            size: aov_bytes.max(16),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });

        let shader = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("film path trace shader"),
            source: wgpu::ShaderSource::Wgsl(
                include_str!(concat!(env!("OUT_DIR"), "/shaders/path_trace_film.wgsl")).into(),
            ),
        });

        let bgl = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("film pt bgl"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Uniform,
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
                storage_entry(1, true),
                storage_entry(2, true),
                storage_entry(3, true),
                storage_entry(4, true),
                storage_entry(5, false),
                wgpu::BindGroupLayoutEntry {
                    binding: 6,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D3,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 7,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                storage_entry(8, true),
            ],
        });

        let layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("film pt layout"),
            bind_group_layouts: &[Some(&bgl)],
            immediate_size: 0,
        });

        let pipeline = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("film pt pipeline"),
            layout: Some(&layout),
            module: &shader,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });

        let bind_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("film pt bg"),
            layout: &bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: uniform_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: bvh_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: tri_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: mat_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: light_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: aov_buffer.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 6,
                    resource: wgpu::BindingResource::TextureView(&noise_view),
                },
                wgpu::BindGroupEntry {
                    binding: 7,
                    resource: wgpu::BindingResource::Sampler(&noise_sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 8,
                    resource: puff_buffer.as_entire_binding(),
                },
            ],
        });

        Self {
            width,
            height,
            num_bvh_nodes,
            num_lights,
            pipeline,
            bind_group,
            uniform_buffer,
            aov_buffer,
        }
    }

    /// Dispatch progressive sample batches and read back averaged linear AOVs.
    pub fn render_aovs(
        &self,
        gpu: &Gpu,
        scene: &FilmScene,
        opts: &FilmRenderOptions,
    ) -> AovBuffers {
        let total = opts.samples.max(1);
        let batch_max = opts.batch_size.max(1);
        let wg_x = self.width.div_ceil(WORKGROUP);
        let wg_y = self.height.div_ceil(WORKGROUP);

        let mut offset = 0u32;
        while offset < total {
            let batch = (total - offset).min(batch_max);
            let uniforms = make_uniforms(
                scene,
                self.width,
                self.height,
                batch,
                offset,
                self.num_bvh_nodes,
                self.num_lights,
                opts,
            );
            gpu.queue
                .write_buffer(&self.uniform_buffer, 0, bytemuck::bytes_of(&uniforms));
            let mut enc = gpu
                .device
                .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                    label: Some("film pt batch"),
                });
            {
                let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor {
                    label: Some("film pt pass"),
                    timestamp_writes: None,
                });
                pass.set_pipeline(&self.pipeline);
                pass.set_bind_group(0, &self.bind_group, &[]);
                pass.dispatch_workgroups(wg_x, wg_y, 1);
            }
            gpu.queue.submit(Some(enc.finish()));
            offset += batch;
        }

        let px_count = (self.width as usize) * (self.height as usize);
        let byte_len = (px_count * AOV_STRIDE * 16) as u64;
        let readback = gpu.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("film pt readback"),
            size: byte_len,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut enc = gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("film pt readback enc"),
            });
        enc.copy_buffer_to_buffer(&self.aov_buffer, 0, &readback, 0, byte_len);
        gpu.queue.submit(Some(enc.finish()));

        let slice = readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |res| {
            let _ = tx.send(res);
        });
        let _ = gpu.device.poll(wgpu::PollType::Wait {
            submission_index: None,
            timeout: None,
        });
        rx.recv()
            .expect("film path trace readback channel closed")
            .expect("film path trace readback failed");

        let raw = slice
            .get_mapped_range()
            .expect("film path trace mapped range failed");
        let floats: &[f32] = bytemuck::cast_slice(&raw);
        let inv = 1.0 / (total as f32);

        let mut beauty = Vec::with_capacity(px_count);
        let mut albedo = Vec::with_capacity(px_count);
        let mut normal = Vec::with_capacity(px_count);
        let mut depth = Vec::with_capacity(px_count);
        let mut variance = Vec::with_capacity(px_count);
        for i in 0..px_count {
            let bc = i * 4;
            let ac = (px_count + i) * 4;
            let nc = (2 * px_count + i) * 4;
            let b = [floats[bc] * inv, floats[bc + 1] * inv, floats[bc + 2] * inv];
            let mean_l2 = floats[bc + 3] * inv;
            let mean_l = 0.2126 * b[0] + 0.7152 * b[1] + 0.0722 * b[2];
            beauty.push(b);
            albedo.push([floats[ac] * inv, floats[ac + 1] * inv, floats[ac + 2] * inv]);
            depth.push(floats[ac + 3] * inv);
            variance.push((mean_l2 - mean_l * mean_l).max(0.0));
            let nv = Vec3::new(floats[nc], floats[nc + 1], floats[nc + 2]);
            normal.push(if nv.length_squared() > 1e-8 {
                nv.normalize().into()
            } else {
                [0.0, 0.0, 0.0]
            });
        }
        drop(raw);
        readback.unmap();

        AovBuffers {
            width: self.width,
            height: self.height,
            beauty,
            albedo,
            normal,
            depth,
            variance,
        }
    }

    /// Render, optionally denoise, tone-map, and grade to tightly packed RGBA8 sRGB.
    pub fn render_rgba8(
        &self,
        gpu: &Gpu,
        scene: &FilmScene,
        opts: &FilmRenderOptions,
    ) -> Result<Vec<u8>, String> {
        let mut aovs = self.render_aovs(gpu, scene, opts);
        if opts.denoise {
            let cfg = DenoiseConfig {
                backend: opts.denoiser,
                ..DenoiseConfig::default()
            };
            let (denoised, _) = denoise::denoise(&aovs, &cfg)?;
            aovs.beauty = denoised;
        }
        Ok(tone_map_and_grade(
            &aovs,
            opts.exposure,
            opts.tone_mapping,
            &opts.grade,
        ))
    }
}

fn storage_entry(binding: u32, read_only: bool) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::COMPUTE,
        ty: wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Storage { read_only },
            has_dynamic_offset: false,
            min_binding_size: None,
        },
        count: None,
    }
}

/// Apply exposure + filmic tone mapping (Neutral, ACES, or AgX) + sRGB encode.
pub fn tone_map_aovs(aovs: &AovBuffers, exposure_stops: f32, mode: FilmToneMapping) -> Vec<u8> {
    tone_map_and_grade(aovs, exposure_stops, mode, &FilmGrade::default())
}

// ---------------------------------------------------------------------------
// Native CPU mirror of path_trace_film.wgsl (deterministic across threads)
// ---------------------------------------------------------------------------

#[derive(Clone, Copy)]
struct CpuHit {
    hit: bool,
    t: f32,
    tri: u32,
    bary: Vec2,
}

#[derive(Clone, Copy)]
struct CpuSurface {
    pos: Vec3,
    ffn: Vec3,
    front: bool,
    albedo: Vec3,
    rough: f32,
    metallic: f32,
    trans: f32,
    ior: f32,
    cc: f32,
    ccr: f32,
    sheen: f32,
    spec: f32,
    emissive: Vec3,
    absorption: Vec3,
}

fn hash3u(mut v: [u32; 3]) -> [u32; 3] {
    v[0] = v[0].wrapping_mul(1664525).wrapping_add(1013904223);
    v[1] = v[1].wrapping_mul(1664525).wrapping_add(1013904223);
    v[2] = v[2].wrapping_mul(1664525).wrapping_add(1013904223);
    v[0] = v[0].wrapping_add(v[1].wrapping_mul(v[2]));
    v[1] = v[1].wrapping_add(v[2].wrapping_mul(v[0]));
    v[2] = v[2].wrapping_add(v[0].wrapping_mul(v[1]));
    v[0] ^= v[0] >> 16;
    v[1] ^= v[1] >> 16;
    v[2] ^= v[2] >> 16;
    v[0] = v[0].wrapping_add(v[1].wrapping_mul(v[2]));
    v[1] = v[1].wrapping_add(v[2].wrapping_mul(v[0]));
    v[2] = v[2].wrapping_add(v[0].wrapping_mul(v[1]));
    v
}

fn pcg_next(state: &mut u32) -> f32 {
    let s = state.wrapping_mul(747796405).wrapping_add(2891336453);
    *state = s;
    let w = ((s >> ((s >> 28).wrapping_add(4))) ^ s).wrapping_mul(277803737);
    ((w >> 22) ^ w) as f32 * (1.0 / 4294967296.0)
}

fn rng_init(px: u32, py: u32, s: u32, seed: u32) -> u32 {
    let h = hash3u([px, py, s.wrapping_add(seed.wrapping_mul(1973))]);
    h[0] ^ h[1] ^ h[2] ^ 0x9e3779b9
}

fn r2_jitter(px: u32, py: u32, s: u32, seed: u32) -> [f32; 2] {
    let h = hash3u([px, py, seed]);
    let fx = h[0] as f32 * (1.0 / 4294967296.0) + 0.754_877_7 * (s + 1) as f32;
    let fy = h[1] as f32 * (1.0 / 4294967296.0) + 0.569_840_3 * (s + 1) as f32;
    [fx.fract(), fy.fract()]
}

fn safe_vec3(v: Vec3) -> Vec3 {
    Vec3::new(
        if v.x.is_finite() {
            v.x.clamp(0.0, 1e4)
        } else {
            0.0
        },
        if v.y.is_finite() {
            v.y.clamp(0.0, 1e4)
        } else {
            0.0
        },
        if v.z.is_finite() {
            v.z.clamp(0.0, 1e4)
        } else {
            0.0
        },
    )
}

fn build_basis(n: Vec3) -> (Vec3, Vec3) {
    let s = if n.z >= 0.0 { 1.0 } else { -1.0 };
    let a = -1.0 / (s + n.z);
    let b = n.x * n.y * a;
    (
        Vec3::new(1.0 + s * n.x * n.x * a, s * b, -s * n.x),
        Vec3::new(b, s + n.y * n.y * a, -n.y),
    )
}

fn cos_dir(n: Vec3, u1: f32, u2: f32) -> Vec3 {
    let r = u1.max(0.0).sqrt();
    let phi = TAU * u2;
    let (t, b) = build_basis(n);
    (t * (r * phi.cos()) + b * (r * phi.sin()) + n * (1.0 - u1).max(0.0).sqrt()).normalize()
}

fn cone_dir(axis: Vec3, cos_max: f32, u1: f32, u2: f32) -> Vec3 {
    let c = cos_max + (1.0 - cos_max) * u1;
    let s = (1.0 - c * c).max(0.0).sqrt();
    let phi = TAU * u2;
    let (t, b) = build_basis(axis);
    (t * (s * phi.cos()) + b * (s * phi.sin()) + axis * c).normalize()
}

/// 7-bladed polygonal aperture sampling for macro bokeh.
pub fn sample_iris(u1: f32, u2: f32) -> [f32; 2] {
    let blades = 7.0_f32;
    let r = u1.max(0.0).sqrt();
    let a = u2 * TAU;
    let sec = TAU / blades;
    let k = (a - (a / sec).floor() * sec) - sec * 0.5;
    let poly = (sec * 0.5).cos() / k.cos().max(0.1);
    let pr = r * poly;
    [a.cos() * pr, a.sin() * pr]
}

fn intersect_aabb(ro: Vec3, inv_d: Vec3, bmin: [f32; 3], bmax: [f32; 3], t_max: f32) -> bool {
    let mn = Vec3::from(bmin);
    let mx = Vec3::from(bmax);
    let t0 = (mn - ro) * inv_d;
    let t1 = (mx - ro) * inv_d;
    let tmin = t0.min(t1).max_element().max(0.0);
    let tmax = t0.max(t1).min_element().min(t_max);
    tmax >= tmin
}

fn intersect_tri(ro: Vec3, rd: Vec3, tri: &FilmTriangle, idx: u32, t_max: f32) -> CpuHit {
    let e1 = tri.v1 - tri.v0;
    let e2 = tri.v2 - tri.v0;
    let p = rd.cross(e2);
    let det = e1.dot(p);
    if det.abs() < 1e-8 {
        return CpuHit {
            hit: false,
            t: t_max,
            tri: idx,
            bary: Vec2::ZERO,
        };
    }
    let inv = 1.0 / det;
    let tv = ro - tri.v0;
    let bu = tv.dot(p) * inv;
    if !(0.0..=1.0).contains(&bu) {
        return CpuHit {
            hit: false,
            t: t_max,
            tri: idx,
            bary: Vec2::ZERO,
        };
    }
    let q = tv.cross(e1);
    let bv = rd.dot(q) * inv;
    if bv < 0.0 || bu + bv > 1.0 {
        return CpuHit {
            hit: false,
            t: t_max,
            tri: idx,
            bary: Vec2::ZERO,
        };
    }
    let t = e2.dot(q) * inv;
    if t > EPS && t < t_max {
        CpuHit {
            hit: true,
            t,
            tri: idx,
            bary: Vec2::new(bu, bv),
        }
    } else {
        CpuHit {
            hit: false,
            t: t_max,
            tri: idx,
            bary: Vec2::ZERO,
        }
    }
}

fn inv_dir(rd: Vec3) -> Vec3 {
    Vec3::new(
        if rd.x.abs() < 1e-8 { 1e30 } else { 1.0 / rd.x },
        if rd.y.abs() < 1e-8 { 1e30 } else { 1.0 / rd.y },
        if rd.z.abs() < 1e-8 { 1e30 } else { 1.0 / rd.z },
    )
}

fn trace_closest_cpu(
    nodes: &[FlatNode],
    tris: &[FilmTriangle],
    ro: Vec3,
    rd: Vec3,
    t_limit: f32,
) -> CpuHit {
    let mut best = CpuHit {
        hit: false,
        t: t_limit,
        tri: 0,
        bary: Vec2::ZERO,
    };
    if nodes.is_empty() {
        return best;
    }
    let inv_d = inv_dir(rd);
    let mut idx = 0usize;
    while idx < nodes.len() {
        let node = nodes[idx];
        if intersect_aabb(ro, inv_d, node.min, node.max, best.t) {
            if node.count > 0 {
                let start = node.link as usize;
                let end = start + node.count as usize;
                for (k, tri) in tris[start..end].iter().enumerate() {
                    let h = intersect_tri(ro, rd, tri, (start + k) as u32, best.t);
                    if h.hit {
                        best = h;
                    }
                }
            }
            idx += 1;
        } else if node.count > 0 {
            idx += 1;
        } else {
            idx = node.link as usize;
        }
    }
    best
}

fn trace_occluded_cpu(
    nodes: &[FlatNode],
    tris: &[FilmTriangle],
    mats: &[FilmMaterial],
    ro: Vec3,
    rd: Vec3,
    t_limit: f32,
) -> bool {
    if nodes.is_empty() {
        return false;
    }
    let inv_d = inv_dir(rd);
    let mut idx = 0usize;
    while idx < nodes.len() {
        let node = nodes[idx];
        if intersect_aabb(ro, inv_d, node.min, node.max, t_limit) {
            if node.count > 0 {
                let start = node.link as usize;
                let end = start + node.count as usize;
                for (k, tri) in tris[start..end].iter().enumerate() {
                    let h = intersect_tri(ro, rd, tri, (start + k) as u32, t_limit);
                    if h.hit && mats[tri.material_index as usize].transmission < 0.75 {
                        return true;
                    }
                }
            }
            idx += 1;
        } else if node.count > 0 {
            idx += 1;
        } else {
            idx = node.link as usize;
        }
    }
    false
}

/// Henyey-Greenstein scattering phase function.
pub fn hg_phase(cos_t: f32, g: f32) -> f32 {
    let g2 = g * g;
    let denom = (1.0 + g2 - 2.0 * g * cos_t).max(1e-3).powf(1.5);
    (1.0 - g2) / (4.0 * PI * denom)
}

fn smoothstep_f32(edge0: f32, edge1: f32, x: f32) -> f32 {
    let t = ((x - edge0) / (edge1 - edge0).max(1e-6)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

fn rayleigh_phase(cos_t: f32) -> f32 {
    (3.0 / (16.0 * PI)) * (1.0 + cos_t * cos_t)
}

fn water_wave_height_cpu(noise: &NoiseVolume3D, xz: Vec2, time: f32) -> f32 {
    let t = time * 0.45;
    let n0 = noise.sample(Vec3::new(
        xz.x * 0.08 + t * 0.04,
        t * 0.03,
        xz.y * 0.08 - t * 0.025,
    ));
    let n1 = noise.sample(Vec3::new(
        xz.x * 0.24 - t * 0.06,
        xz.y * 0.24 + t * 0.05,
        t * 0.08,
    ));
    let swell = (xz.x * 0.65 + xz.y * 0.35 + t * 1.1 + n0.x * 2.4).sin() * 0.45;
    let cross_w = (xz.x * -0.45 + xz.y * 0.92 - t * 0.85 + n0.w * 1.9).sin() * 0.30;
    let cap = (n1.y - 0.5) * 0.35 + (n1.x - 0.5) * 0.25;
    swell + cross_w + cap
}

fn water_surface_normal_cpu(noise: &NoiseVolume3D, xz: Vec2, time: f32, strength: f32) -> Vec3 {
    let e = 0.06;
    let h0 = water_wave_height_cpu(noise, xz, time);
    let hx = water_wave_height_cpu(noise, xz + Vec2::new(e, 0.0), time);
    let hz = water_wave_height_cpu(noise, xz + Vec2::new(0.0, e), time);
    Vec3::new(-(hx - h0) / e * strength, 1.0, -(hz - h0) / e * strength).normalize()
}

fn eval_caustics_cpu(
    noise: &NoiseVolume3D,
    pos: Vec3,
    water_y: f32,
    sun_dir: Vec3,
    scale: f32,
    time: f32,
) -> f32 {
    let depth = (water_y - pos.y).max(0.0);
    let proj_x = pos.x - sun_dir.x * (depth / sun_dir.y.max(0.25));
    let proj_z = pos.z - sun_dir.z * (depth / sun_dir.y.max(0.25));
    let t = time * 0.28;
    let c0 = noise
        .sample(Vec3::new(
            proj_x * scale * 0.22 + t * 0.08,
            t * 0.06,
            proj_z * scale * 0.22 - t * 0.05,
        ))
        .z;
    let c1 = noise
        .sample(Vec3::new(
            proj_x * scale * 0.34 - t * 0.06,
            proj_z * scale * 0.34 + t * 0.09,
            t * 0.11,
        ))
        .z;
    let ridge = (1.0 - (c0 - c1).abs() * 1.45).clamp(0.0, 1.0);
    let net = ridge.powf(4.0);
    let cell = (1.0 - c0.min(c1)).clamp(0.0, 1.0).powf(3.0) * 0.85;
    net + cell
}

fn submerged_length_cpu(ro: Vec3, rd: Vec3, dist: f32, water_y: f32) -> f32 {
    if dist <= 0.0 {
        return 0.0;
    }
    let y0 = ro.y;
    let y1 = y0 + rd.y * dist;
    if y0 >= water_y && y1 >= water_y {
        return 0.0;
    }
    if y0 <= water_y && y1 <= water_y {
        return dist;
    }
    let t_cross = (water_y - y0) / rd.y;
    if y0 < water_y {
        t_cross.clamp(0.0, dist)
    } else {
        (dist - t_cross).clamp(0.0, dist)
    }
}

#[allow(clippy::too_many_arguments)]
fn perturb_normal_cpu(
    n: Vec3,
    t_b: Vec3,
    b_b: Vec3,
    h0: f32,
    ht: f32,
    hb: f32,
    eps: f32,
    strength: f32,
) -> Vec3 {
    let dt = (ht - h0) / eps * strength;
    let db = (hb - h0) / eps * strength;
    let cand = n - t_b * dt - b_b * db;
    let len2 = cand.length_squared();
    if len2 < 1e-6 {
        return n;
    }
    let out = cand / len2.sqrt();
    if out.dot(n) < 0.15 {
        n.lerp(out, 0.5).normalize_or(n)
    } else {
        out
    }
}

fn rock_height_cpu(noise: &NoiseVolume3D, p: Vec3) -> f32 {
    let n0 = noise.sample(p * 0.18);
    let n1 = noise.sample(p * 0.72);
    let strata_coord = p.y * 2.6 + n0.x * 1.45 + n0.w * 0.65;
    let strata = (strata_coord * PI).sin() * 0.34 + (strata_coord * 7.2 + n0.y * 1.1).sin() * 0.16;
    let crack = 1.0 - smoothstep_f32(0.0, 0.18, 1.0 - n0.z);
    let grit = (n1.y - 0.5) * 0.32 + (n1.x - 0.5) * 0.18;
    strata - crack * 0.58 + grit
}

fn sand_height_cpu(noise: &NoiseVolume3D, p: Vec3) -> f32 {
    let n0 = noise.sample(p * 0.14);
    let n1 = noise.sample(p * 1.85);
    let phase = p.x * 9.5 + p.z * 3.2 + n0.x * 4.4;
    let primary = (0.5 + 0.5 * phase.sin()).max(0.0).powf(1.8) * 0.55;
    let secondary = (p.x * 23.0 + p.z * 7.8 + n0.w * 3.1).sin() * 0.14;
    let grain = (n1.y - 0.5) * 0.12;
    primary + secondary + grain
}

fn panel_height_cpu(p: Vec3) -> f32 {
    let qx = (p.x * 1.35).rem_euclid(1.0);
    let qy = (p.y * 1.35).rem_euclid(1.0);
    let qz = (p.z * 1.35).rem_euclid(1.0);
    let dx = qx.min(1.0 - qx);
    let dy = qy.min(1.0 - qy);
    let dz = qz.min(1.0 - qz);
    let d_edge = dx.min(dz).min(dy.max(dx.min(dz)));
    let seam = -(1.0 - smoothstep_f32(0.008, 0.024, d_edge));
    let step_dz = if dz >= 0.08 { 1.0 } else { 0.0 };
    let step_dx = if dx >= 0.08 { 1.0 } else { 0.0 };
    let edge_b1 = (1.0 - smoothstep_f32(0.045, 0.075, (dx - 0.055).abs())) * step_dz;
    let edge_b2 = (1.0 - smoothstep_f32(0.045, 0.075, (dz - 0.055).abs())) * step_dx;
    let rx = (p.x * 6.75).rem_euclid(1.0) - 0.5;
    let rz = (p.z * 6.75).rem_euclid(1.0) - 0.5;
    let rivet_z = 1.0 - smoothstep_f32(0.11, 0.18, rz.abs());
    let rivet_x = 1.0 - smoothstep_f32(0.11, 0.18, rx.abs());
    let rivet = (edge_b1 * rivet_z).max(edge_b2 * rivet_x) * 0.32;
    seam * 0.45 + rivet
}

fn eval_sky_cpu(
    sky: &FilmSky,
    noise: &NoiseVolume3D,
    time: f32,
    rd: Vec3,
    include_sun: bool,
) -> Vec3 {
    if !sky.is_sky {
        return Vec3::from(sky.horizon) * sky.env_intensity;
    }
    let y = rd.y.clamp(-1.0, 1.0);
    let sun_dir = Vec3::from(sky.sun_dir).normalize_or(Vec3::Y);
    let sun_col = Vec3::from(sky.sun_color);
    let haze = sky.haze.max(0.0);
    let mu = rd.dot(sun_dir);
    let zenith_col = Vec3::from(sky.zenith);
    let horizon_col = Vec3::from(sky.horizon);
    let ground_col = Vec3::from(sky.ground);

    let cos_z = y.max(0.025);
    let air_mass = 1.0 / (cos_z + 0.14 * (y * 90.0 + 3.8).max(0.1).powf(-1.253));
    let sun_elev = sun_dir.y.max(-0.05);
    let sun_mass = 1.0 / (sun_elev + 0.18).max(0.08);
    let beta_r = Vec3::new(0.16, 0.36, 0.85);
    let ray_ext = (-beta_r * (sun_mass * 0.14)).exp();
    let ray_scat = (Vec3::ONE - (-beta_r * (air_mass * 0.22)).exp()) * ray_ext;
    let ray_lum = ray_scat * (rayleigh_phase(mu) * 3.8);

    let up_mix = y.max(0.0).powf(0.52);
    let mut col = horizon_col.lerp(zenith_col, up_mix);
    let sun_power = sun_col.max_element();
    let sky_tint = (sun_col / sun_power.max(0.5)).clamp(Vec3::splat(0.35), Vec3::splat(1.2));
    col += ray_lum * sky_tint * (0.28 + 0.18 * (sun_power * 0.2).clamp(0.0, 1.5));

    let low_sun = (1.0 - sun_elev * 2.2).clamp(0.0, 1.0);
    let horiz_band = (-y.abs() * (5.5 - 2.0 * low_sun)).exp();
    col += sun_col * (horiz_band * (0.04 + 0.09 * low_sun) * (0.35 + 0.65 * mu.max(0.0)));

    if y < 0.0 {
        col = horizon_col.lerp(ground_col, (-y * 3.2).clamp(0.0, 1.0));
    }

    if haze > 0.0 && y > -0.15 {
        let mie_fade = smoothstep_f32(-0.15, 0.05, y);
        let mie_p = hg_phase(mu, sky.haze_g);
        let mie_soft = hg_phase(mu, (sky.haze_g * 0.55).min(0.62));
        col += sun_col * (haze * mie_fade * (mie_p * 0.14 + mie_soft * 0.22));
    }

    if sky.cloud_coverage > 0.01 && y > 0.02 {
        let c_scale = sky.cloud_scale.max(0.1) * 0.06;
        let t_drift = time * 0.008;
        let dx = rd.x / (y + 0.16);
        let dz = rd.z / (y + 0.16);
        let np0 = Vec3::new(dx * c_scale + t_drift, t_drift * 0.5, dz * c_scale);
        let np1 = Vec3::new(dx * c_scale * 2.3 - t_drift * 0.7, dz * c_scale * 2.3, 0.31);
        let c_macro = noise.sample(np0).x;
        let c_detail = noise.sample(np1).y;
        let thresh = 0.76 + (0.34 - 0.76) * sky.cloud_coverage;
        let d_raw = c_macro * 0.74 + c_detail * 0.26;
        let alpha =
            smoothstep_f32(thresh, thresh + 0.24, d_raw) * smoothstep_f32(0.02, 0.22, y) * 0.88;
        if alpha > 0.005 {
            let suv_x = sun_dir.x / (sun_dir.y + 0.25).max(0.25);
            let suv_z = sun_dir.z / (sun_dir.y + 0.25).max(0.25);
            let n_lit = noise.sample(np0 + Vec3::new(suv_x, 0.0, suv_z) * 0.055).x;
            let lit = (1.0 - (n_lit - thresh) * 2.2).clamp(0.18, 1.0);
            let silver = mu.max(0.0).powf(6.0) * 0.65;
            let c_top = Vec3::from(sky.cloud_color) * (Vec3::splat(0.9) + sun_col * 0.12);
            let c_base = Vec3::from(sky.cloud_shade);
            let cloud_rgb =
                c_base.lerp(c_top, lit) + sun_col * (silver * (1.0 - alpha * 0.5) * 0.08);
            col = col.lerp(cloud_rgb, alpha);
        }
    }

    if include_sun && sun_power > 0.0 {
        let half_ang = sky.sun_size.clamp(0.004, 0.35);
        let cos_disc = half_ang.cos();
        let solid_angle = (2.0 * PI * (1.0 - cos_disc)).max(1e-4);
        let edge = (half_ang * 0.18).max(0.0012);
        let cos_edge = (half_ang + edge).cos();
        if mu > cos_edge {
            let disc_mask = smoothstep_f32(cos_edge, cos_disc, mu);
            let r_norm = ((1.0 - mu) / (1.0 - cos_disc).max(1e-5)).clamp(0.0, 1.0);
            let limb = 0.72 + 0.28 * (1.0 - r_norm).max(0.0).sqrt();
            let radiance = sun_col / solid_angle;
            col += (radiance * (limb * disc_mask)).min(Vec3::splat(320.0));
        }
    }
    safe_vec3(col * sky.env_intensity)
}

fn fresnel_schlick(cos_t: f32, f0: Vec3) -> Vec3 {
    let x = (1.0 - cos_t).clamp(0.0, 1.0);
    let x2 = x * x;
    f0 + (Vec3::ONE - f0) * (x2 * x2 * x)
}

fn fresnel_dielectric(cos_i: f32, eta: f32) -> f32 {
    let sin_t2 = eta * eta * (1.0 - cos_i * cos_i).max(0.0);
    if sin_t2 >= 1.0 {
        return 1.0;
    }
    let cos_t = (1.0 - sin_t2).sqrt();
    let rs = (eta * cos_i - cos_t) / (eta * cos_i + cos_t);
    let rp = (cos_i - eta * cos_t) / (cos_i + eta * cos_t);
    0.5 * (rs * rs + rp * rp)
}

fn ggx_d(ndh: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = ndh * ndh * (a2 - 1.0) + 1.0;
    a2 / (PI * d * d).max(1e-6)
}

fn smith_g1(ndv: f32, a: f32) -> f32 {
    let a2 = a * a;
    (2.0 * ndv) / (ndv + (a2 + (1.0 - a2) * ndv * ndv).sqrt()).max(1e-6)
}

/// GGX visible-normal distribution sampling in tangent space.
pub fn sample_ggx_vndf(ve: Vec3, a: f32, u1: f32, u2: f32) -> Vec3 {
    let vh = Vec3::new(a * ve.x, a * ve.y, ve.z).normalize();
    let lensq = vh.x * vh.x + vh.y * vh.y;
    let t1 = if lensq > 1e-7 {
        Vec3::new(-vh.y, vh.x, 0.0) / lensq.sqrt()
    } else {
        Vec3::X
    };
    let t2 = vh.cross(t1);
    let r = u1.max(0.0).sqrt();
    let phi = TAU * u2;
    let p1 = r * phi.cos();
    let mut p2 = r * phi.sin();
    let s = 0.5 * (1.0 + vh.z);
    let root = (1.0 - p1 * p1).max(0.0).sqrt();
    p2 = root + (p2 - root) * s;
    let nh = p1 * t1 + p2 * t2 + (1.0 - p1 * p1 - p2 * p2).max(0.0).sqrt() * vh;
    Vec3::new(a * nh.x, a * nh.y, nh.z.max(1e-5)).normalize()
}

fn eval_brdf_cpu(s: &CpuSurface, v: Vec3, l: Vec3) -> Vec3 {
    let ndl = s.ffn.dot(l);
    let ndv = s.ffn.dot(v);
    if ndl <= 0.0 || ndv <= 0.0 {
        return Vec3::ZERO;
    }
    let h = (v + l).normalize();
    let ndh = s.ffn.dot(h).max(0.0);
    let vdh = v.dot(h).max(0.0);

    let f0 = Vec3::splat(0.04 * s.spec).lerp(s.albedo, s.metallic);
    let f = fresnel_schlick(vdh, f0);
    let a = (s.rough * s.rough).max(1e-3);
    let d = ggx_d(ndh, a);
    let g = smith_g1(ndv, a) * smith_g1(ndl, a);
    let spec_term = (f * d * g) / (4.0 * ndv * ndl).max(1e-4);

    let kd = (Vec3::ONE - f) * (1.0 - s.metallic) * (1.0 - s.trans);
    let mut out = kd * s.albedo * INV_PI + spec_term;
    if s.cc > 0.0 {
        let ca = (s.ccr * s.ccr).max(1e-3);
        let cd = ggx_d(ndh, ca);
        let cg = smith_g1(ndv, ca) * smith_g1(ndl, ca);
        let cf = fresnel_schlick(vdh, Vec3::splat(0.04)).x;
        out += Vec3::splat(s.cc * cf * cd * cg / (4.0 * ndv * ndl).max(1e-4));
    }
    if s.sheen > 0.0 {
        let rim = (1.0 - vdh).clamp(0.0, 1.0).powi(5);
        out += s.albedo * (s.sheen * rim * INV_PI);
    }
    out
}

fn eval_surface_cpu(
    ro: Vec3,
    rd: Vec3,
    hit: CpuHit,
    tris: &[FilmTriangle],
    mats: &[FilmMaterial],
    noise: &NoiseVolume3D,
    time: f32,
) -> CpuSurface {
    let tri = &tris[hit.tri as usize];
    let w = 1.0 - hit.bary.x - hit.bary.y;
    let pos = ro + rd * hit.t;
    let mut n = (tri.n0 * w + tri.n1 * hit.bary.x + tri.n2 * hit.bary.y).normalize_or(Vec3::Y);
    let mat = &mats[tri.material_index as usize];
    let mut albedo = Vec3::from(mat.base_color);
    let mut rough = mat.roughness.clamp(0.02, 1.0);
    let mut trans = mat.transmission.clamp(0.0, 1.0);
    let mut cc = mat.clearcoat.clamp(0.0, 1.0);
    let mut ccr = mat.clearcoat_roughness.clamp(0.02, 1.0);
    let mut sheen = mat.sheen.clamp(0.0, 1.0);
    let brushed = mat.brushed.clamp(0.0, 1.0);
    let weathering = mat.weathering.clamp(0.0, 1.0);
    let p_scale = mat.pattern_scale.max(0.05);
    let bump = mat.bump_strength.max(0.0);
    let waterline_y = mat.waterline_y;

    let (t_b, b_b) = build_basis(n);
    let sp = pos * p_scale;

    match mat.surface_kind {
        FilmSurfaceKind::Rock => {
            let n0 = noise.sample(sp * 0.18);
            let n1 = noise.sample(sp * 0.72);
            let strata_v = 0.5 + 0.5 * ((sp.y * 2.6 + n0.x * 1.45) * PI).sin();
            let warm = albedo * Vec3::new(1.24, 0.94, 0.72);
            let dark = albedo * Vec3::new(0.52, 0.44, 0.39);
            albedo = dark.lerp(warm, strata_v);
            let crack = 1.0 - smoothstep_f32(0.0, 0.18, 1.0 - n0.z);
            albedo *= 1.0 - crack * 0.58;
            let varnish = smoothstep_f32(0.56, 0.84, n0.w)
                * smoothstep_f32(0.15, 0.75, n.x.abs() + n.z.abs());
            albedo = albedo.lerp(albedo * Vec3::new(0.48, 0.36, 0.30), varnish * 0.45);
            let lichen_m = smoothstep_f32(0.50, 0.82, n.y)
                * smoothstep_f32(0.62, 0.82, n1.y * 0.65 + n0.w * 0.55);
            albedo = albedo.lerp(Vec3::new(0.36, 0.40, 0.25), lichen_m * 0.42);
            rough = (rough + (n1.y - 0.5) * 0.22 + crack * 0.14 - varnish * 0.18).clamp(0.38, 0.98);
            if bump > 0.01 {
                let e = 0.025;
                let h0 = rock_height_cpu(noise, sp);
                let ht = rock_height_cpu(noise, sp + t_b * e);
                let hb = rock_height_cpu(noise, sp + b_b * e);
                n = perturb_normal_cpu(n, t_b, b_b, h0, ht, hb, e, bump * 0.28);
            }
        }
        FilmSurfaceKind::Sand => {
            let n0 = noise.sample(sp * 0.14);
            let n1 = noise.sample(sp * 2.2);
            let phase = sp.x * 9.5 + sp.z * 3.2 + n0.x * 4.4;
            let ripple = 0.5 + 0.5 * phase.sin();
            let slip = smoothstep_f32(-0.3, 0.6, phase.cos());
            let grain_var = (n1.y - 0.5) * 0.16;
            albedo *= 0.86 + ripple * 0.24 - slip * 0.12 + grain_var;
            let glint = if n1.y * n1.w >= 0.86 { 1.0 } else { 0.0 };
            let r_base = rough + slip * 0.10 + (n1.x - 0.5) * 0.16;
            rough = (r_base + (0.24 - r_base) * (glint * 0.7)).clamp(0.22, 0.98);
            if bump > 0.01 {
                let e = 0.018;
                let h0 = sand_height_cpu(noise, sp);
                let ht = sand_height_cpu(noise, sp + t_b * e);
                let hb = sand_height_cpu(noise, sp + b_b * e);
                n = perturb_normal_cpu(n, t_b, b_b, h0, ht, hb, e, bump * 0.26);
            }
        }
        FilmSurfaceKind::WetBeach => {
            let n0 = noise.sample(sp * 0.18);
            let n1 = noise.sample(sp * 1.9);
            let wet = 1.0
                - smoothstep_f32(
                    waterline_y - 0.04,
                    waterline_y + 0.62,
                    pos.y + (n0.x - 0.5) * 0.26,
                );
            let dry_col =
                albedo * (0.88 + 0.18 * (0.5 + 0.5 * (sp.x * 9.0 + sp.z * 3.0 + n0.x * 4.0).sin()));
            albedo = dry_col.lerp(dry_col * Vec3::new(0.42, 0.40, 0.36), wet);
            let dry_r = (rough + (n1.y - 0.5) * 0.15).clamp(0.55, 0.96);
            rough = dry_r + (0.06 - dry_r) * wet;
            cc = cc.max(wet * 0.85);
            ccr = ccr + (0.04 - ccr) * wet;
            let sw_d = (pos.y - waterline_y - 0.04) / 0.16;
            let swash = (-(sw_d * sw_d)).exp();
            let lace = smoothstep_f32(0.42, 0.72, 1.0 - n1.z) * swash;
            albedo = albedo.lerp(Vec3::new(0.88, 0.92, 0.94), lace * 0.82);
            rough = rough + (0.62 - rough) * (lace * 0.8);
            if bump > 0.01 {
                let e = 0.02;
                let s = 1.0 - wet * 0.65;
                let h0 = sand_height_cpu(noise, sp) * s;
                let ht = sand_height_cpu(noise, sp + t_b * e) * s;
                let hb = sand_height_cpu(noise, sp + b_b * e) * s;
                n = perturb_normal_cpu(n, t_b, b_b, h0, ht, hb, e, bump * 0.24);
            }
        }
        FilmSurfaceKind::Metal => {
            let b_strength = brushed.max(0.35);
            let pt = sp.dot(t_b);
            let pb = sp.dot(b_b);
            let pn = sp.dot(n);
            let brush = noise.sample(Vec3::new(pt * 0.45, pb * 6.8, pn * 0.85)).y - 0.5;
            let scratch = smoothstep_f32(
                0.76,
                0.94,
                noise
                    .sample(Vec3::new(sp.x * 2.1, sp.y * 0.9, sp.z * 2.1))
                    .y,
            );
            let n_pat = noise.sample(sp * 0.55);
            let tarnish = smoothstep_f32(0.46, 0.78, n_pat.x * 0.7 + n_pat.w * 0.3) * weathering;
            let edge_wear = smoothstep_f32(0.68, 0.90, n_pat.z);
            albedo *= 1.0 + brush * 0.14 * b_strength + scratch * 0.12 + edge_wear * 0.12;
            albedo = albedo.lerp(albedo * Vec3::new(0.54, 0.48, 0.40), tarnish * 0.52);
            rough = (rough + brush * 0.14 * b_strength + scratch * 0.16 + tarnish * 0.38
                - edge_wear * 0.12)
                .clamp(0.03, 0.92);
            n = (n + b_b * ((brush * 0.08 * b_strength + scratch * 0.05) * bump.max(0.25)))
                .normalize_or(n);
        }
        FilmSurfaceKind::Ceramic => {
            let n0 = noise.sample(sp * 1.4);
            let n1 = noise.sample(sp * 0.5);
            let craq = 1.0 - smoothstep_f32(0.0, 0.09, 1.0 - n0.z);
            let grime = smoothstep_f32(0.55, 0.85, n1.w) * (0.25 + weathering * 0.6);
            albedo = albedo.lerp(
                albedo * Vec3::new(0.52, 0.48, 0.42),
                craq * 0.36 + grime * 0.24,
            );
            rough = (rough + craq * 0.28 + grime * 0.18 + (n0.y - 0.5) * 0.08).clamp(0.06, 0.95);
            cc = (cc * (1.0 - craq * 0.55 - grime * 0.35)).clamp(0.0, 1.0);
            ccr = (ccr + (n0.y - 0.5) * 0.08 + grime * 0.08).clamp(0.02, 0.5);
            if bump > 0.01 {
                let ht = -(1.0
                    - smoothstep_f32(0.0, 0.09, 1.0 - noise.sample((sp + t_b * 0.02) * 1.4).z))
                    * 0.4;
                let hb = -(1.0
                    - smoothstep_f32(0.0, 0.09, 1.0 - noise.sample((sp + b_b * 0.02) * 1.4).z))
                    * 0.4;
                n = perturb_normal_cpu(
                    n,
                    t_b,
                    b_b,
                    -craq * 0.4 + n0.y * 0.1,
                    ht,
                    hb,
                    0.02,
                    bump * 0.16,
                );
            }
        }
        FilmSurfaceKind::Panel => {
            let e = 0.012;
            let h0 = panel_height_cpu(sp);
            let seam_ao = (-h0 * 1.6).clamp(0.0, 0.65);
            let rivet_hi = (h0 * 2.2).clamp(0.0, 0.45);
            let n_pat = noise.sample(sp * 0.65);
            let grime = smoothstep_f32(0.45, 0.80, n_pat.x) * weathering;
            albedo *= 1.0 - seam_ao * 0.65 + rivet_hi * 0.22;
            albedo = albedo.lerp(albedo * Vec3::new(0.60, 0.54, 0.46), grime * 0.44);
            rough = (rough + seam_ao * 0.28 + grime * 0.34 - rivet_hi * 0.25).clamp(0.08, 0.96);
            if bump > 0.01 {
                let ht = panel_height_cpu(sp + t_b * e);
                let hb = panel_height_cpu(sp + b_b * e);
                n = perturb_normal_cpu(n, t_b, b_b, h0, ht, hb, e, bump * 0.22);
            }
        }
        FilmSurfaceKind::Coral => {
            let n0 = noise.sample(sp * 1.6);
            let n1 = noise.sample(sp * 0.45);
            let polyp = n0.z;
            albedo = (albedo * Vec3::new(0.72, 0.52, 0.48)).lerp(
                albedo * Vec3::new(1.28, 1.05, 0.85),
                n1.x * 0.6 + polyp * 0.4,
            );
            rough = (rough + (0.5 - polyp) * 0.26).clamp(0.35, 0.96);
            sheen = sheen.max(0.45);
            if bump > 0.01 {
                let e = 0.02;
                let ht = noise.sample((sp + t_b * e) * 1.6).z;
                let hb = noise.sample((sp + b_b * e) * 1.6).z;
                n = perturb_normal_cpu(n, t_b, b_b, polyp, ht, hb, e, bump * 0.28);
            }
        }
        FilmSurfaceKind::Kelp => {
            let n0 = noise.sample(Vec3::new(sp.x * 2.2, sp.y * 0.6, sp.z * 2.2));
            let vein = (sp.y * 14.0 + n0.x * 3.0).sin() * 0.5 + 0.5;
            albedo *= (0.76 + 0.48 * vein)
                * Vec3::new(0.8, 0.92, 0.62).lerp(Vec3::new(1.1, 0.98, 0.65), n0.w);
            rough = (rough * 0.55 + (1.0 - vein) * 0.14).clamp(0.14, 0.65);
            cc = cc.max(0.48);
            ccr = ccr.min(0.16);
            sheen = sheen.max(0.52);
            if bump > 0.01 {
                let e = 0.02;
                let vt = ((sp.y + t_b.y * e) * 14.0 + n0.x * 3.0).sin() * 0.5 + 0.5;
                let vb = ((sp.y + b_b.y * e) * 14.0 + n0.x * 3.0).sin() * 0.5 + 0.5;
                n = perturb_normal_cpu(n, t_b, b_b, vein, vt, vb, e, bump * 0.22);
            }
        }
        FilmSurfaceKind::Water => {
            let wh = water_wave_height_cpu(noise, Vec2::new(pos.x, pos.z) * p_scale, time);
            let wn = water_surface_normal_cpu(
                noise,
                Vec2::new(pos.x, pos.z) * p_scale,
                time,
                bump.max(0.35) * 0.24,
            );
            n = n.lerp(wn, 0.9).normalize_or(n);
            let foam_n = noise
                .sample(Vec3::new(
                    pos.x * 0.45 + time * 0.05,
                    0.1,
                    pos.z * 0.45 - time * 0.03,
                ))
                .y;
            let crest = smoothstep_f32(0.55, 0.92, wh + foam_n * 0.28);
            albedo = albedo.lerp(Vec3::new(0.92, 0.96, 0.98), crest * 0.72);
            rough = rough + (0.52 - rough) * (crest * 0.75);
            trans = trans + (0.08 - trans) * (crest * 0.88);
        }
        FilmSurfaceKind::Standard => {
            if brushed > 0.01 {
                let grain = noise
                    .sample(Vec3::new(sp.x * 0.35, sp.y * 4.2, sp.z * 4.2))
                    .y
                    - 0.5;
                rough = (rough + grain * 0.14 * brushed).clamp(0.04, 0.95);
                albedo *= 1.0 + grain * 0.08 * brushed;
                n = (n + t_b * (grain * 0.06 * brushed)).normalize_or(n);
            }
            if weathering > 0.01 {
                let pat = noise.sample(sp * 0.42).x;
                let mask = smoothstep_f32(0.42, 0.78, pat) * weathering;
                albedo = albedo.lerp(albedo * Vec3::new(0.62, 0.56, 0.48), mask * 0.48);
                rough = (rough + (0.82 - rough) * (mask * 0.42)).clamp(0.02, 1.0);
            }
        }
    }

    let front = n.dot(rd) < 0.0;
    let ffn = if front { n } else { -n };
    CpuSurface {
        pos,
        ffn,
        front,
        albedo: safe_vec3(albedo),
        rough,
        metallic: mat.metallic.clamp(0.0, 1.0),
        trans,
        ior: mat.ior.max(1.01),
        cc,
        ccr,
        sheen,
        spec: mat.specular.clamp(0.0, 1.0),
        emissive: safe_vec3(Vec3::from(mat.emissive)),
        absorption: Vec3::from(mat.absorption).max(Vec3::ZERO),
    }
}

fn puff_density_cpu(noise: &NoiseVolume3D, puff: &FilmPuff, p: Vec3) -> f32 {
    let rad = Vec3::from(puff.radii).max(Vec3::splat(0.01));
    let q = (p - Vec3::from(puff.center)) / rad;
    let r = q.length();
    if r >= 1.0 {
        return 0.0;
    }
    let fall = puff.falloff.max(0.5);
    let mut d = puff.density * (1.0 - r).powf(fall);
    if puff.noise > 0.01 {
        let nv = noise.sample(p * (puff.noise_scale.max(0.05) * 0.32)).x;
        let erode = smoothstep_f32(0.18, 0.85, nv + (1.0 - r) * 0.45);
        d *= 1.0 + (erode * 1.45 - 1.0) * puff.noise;
    }
    d.max(0.0)
}

fn intersect_ellipsoid_cpu(ro: Vec3, rd: Vec3, center: Vec3, radii: Vec3) -> Option<(f32, f32)> {
    let inv_r = Vec3::ONE / radii.max(Vec3::splat(0.01));
    let oc = (ro - center) * inv_r;
    let rds = rd * inv_r;
    let a = rds.dot(rds);
    let b = oc.dot(rds);
    let c = oc.dot(oc) - 1.0;
    let disc = b * b - a * c;
    if disc <= 0.0 {
        return None;
    }
    let sq = disc.sqrt();
    Some(((-b - sq) / a, (-b + sq) / a))
}

#[allow(clippy::too_many_arguments)]
fn march_puffs_cpu(
    puffs: &[FilmPuff],
    fog: &FilmFog,
    sky: &FilmSky,
    noise: &NoiseVolume3D,
    ro: Vec3,
    rd: Vec3,
    max_t: f32,
    rng: &mut u32,
    volumetrics: bool,
) -> (f32, Vec3) {
    if !volumetrics || puffs.is_empty() {
        return (1.0, Vec3::ZERO);
    }
    let sun_dir = Vec3::from(sky.sun_dir).normalize_or(Vec3::Y);
    let sun_col = Vec3::from(sky.sun_color);
    let has_sun = sky.is_sky && sun_col.length() > 0.0;
    let amb = Vec3::from(fog.ambient).max(Vec3::splat(0.08));
    let mut trans = 1.0_f32;
    let mut acc = Vec3::ZERO;
    let jitter = pcg_next(rng);

    for puff in puffs {
        let Some((seg_a, seg_b)) =
            intersect_ellipsoid_cpu(ro, rd, Vec3::from(puff.center), Vec3::from(puff.radii))
        else {
            continue;
        };
        let t0 = seg_a.max(0.0);
        let t1 = seg_b.min(max_t);
        if t1 <= t0 + 0.005 {
            continue;
        }
        let steps = 10u32;
        let dt = (t1 - t0) / steps as f32;
        let p_col = Vec3::from(puff.color);
        let p_emit = Vec3::from(puff.emission);
        let max_r = puff.radii[0].max(puff.radii[1]).max(puff.radii[2]);
        let sh_dt = (max_r * 1.1) / 4.0;

        for i in 0..steps {
            let t = t0 + (i as f32 + jitter) * dt;
            let p = ro + rd * t;
            let sigma = puff_density_cpu(noise, puff, p);
            if sigma > 1e-4 {
                let step_t = (-sigma * dt).exp();
                let mut lum = amb;
                if has_sun {
                    let mut tau_s = 0.0f32;
                    for si in 1..=4 {
                        tau_s += puff_density_cpu(noise, puff, p + sun_dir * (si as f32 * sh_dt))
                            * sh_dt;
                    }
                    let sh = (-tau_s * 1.15).exp();
                    lum += sun_col * (sh * hg_phase(rd.dot(sun_dir), puff.anisotropy) * 1.25);
                }
                let q =
                    (p - Vec3::from(puff.center)) / Vec3::from(puff.radii).max(Vec3::splat(0.01));
                let core = (1.0 - q.length()).max(0.0).powi(2);
                acc += (p_col * lum + p_emit * core) * (trans * (1.0 - step_t));
                trans *= step_t;
                if trans < 0.01 {
                    break;
                }
            }
        }
    }
    (trans, safe_vec3(acc))
}

#[allow(clippy::too_many_arguments)]
fn march_fog_cpu(
    fog: &FilmFog,
    puffs: &[FilmPuff],
    sky: &FilmSky,
    uw: &FilmUnderwater,
    lights: &[FilmLight],
    nodes: &[FlatNode],
    tris: &[FilmTriangle],
    mats: &[FilmMaterial],
    noise: &NoiseVolume3D,
    time: f32,
    ro: Vec3,
    rd: Vec3,
    max_t: f32,
    rng: &mut u32,
    volumetrics: bool,
) -> (f32, Vec3) {
    if !volumetrics {
        return (1.0, Vec3::ZERO);
    }
    let mut trans = 1.0_f32;
    let mut acc = Vec3::ZERO;

    if fog.enabled && fog.density > 0.0 {
        let dist = max_t.min(fog.max_dist);
        if dist > 0.01 {
            let steps = fog.steps.max(4);
            let dt = dist / steps as f32;
            let jitter = pcg_next(rng);
            let fog_col = Vec3::from(fog.color);
            let fog_amb = Vec3::from(fog.ambient);
            let has_sun = sky.is_sky && Vec3::from(sky.sun_color).length() > 0.0;
            let sun_dir = Vec3::from(sky.sun_dir).normalize_or(Vec3::Y);
            let falloff = fog.height_falloff.max(0.5);
            let n_scale = fog.noise_scale.max(0.02);
            let t_off = time * 0.012;

            for i in 0..steps {
                let t = (i as f32 + jitter) * dt;
                let p = ro + rd * t;
                let mut sigma = fog.density * (-(p.y - fog.base_y).max(0.0) / falloff).exp();
                if fog.noise > 0.01 && sigma > 1e-5 {
                    let nv = noise
                        .sample(Vec3::new(
                            p.x * n_scale + t_off,
                            p.y * n_scale * 0.6,
                            p.z * n_scale,
                        ))
                        .x;
                    sigma *= 1.0 + (0.25 + 1.55 * nv - 1.0) * fog.noise;
                }
                if sigma > 1e-5 {
                    let step_t = (-sigma * dt).exp();
                    let mut lum = fog_amb;
                    if has_sun && !trace_occluded_cpu(nodes, tris, mats, p, sun_dir, 140.0) {
                        let mut s_col = Vec3::from(sky.sun_color);
                        if uw.enabled && p.y < uw.water_y {
                            let d_surf = (uw.water_y - p.y) / sun_dir.y.max(0.12);
                            s_col *= (-Vec3::from(uw.water_abs) * d_surf).exp();
                        }
                        lum += s_col * (hg_phase(rd.dot(sun_dir), fog.anisotropy) * 0.9);
                    }
                    for lgt in lights {
                        if lgt.kind == 0 {
                            let ld = Vec3::from(lgt.pos_or_dir).normalize_or(Vec3::Y);
                            if !trace_occluded_cpu(nodes, tris, mats, p, ld, 140.0) {
                                lum += Vec3::from(lgt.color)
                                    * (hg_phase(rd.dot(ld), fog.anisotropy) * 1.4);
                            }
                        } else {
                            let to_l = Vec3::from(lgt.pos_or_dir) - p;
                            let d2 = to_l.length_squared();
                            let d = d2.max(1e-5).sqrt();
                            if lgt.range > 0.0 && d > lgt.range {
                                continue;
                            }
                            let ld = to_l / d;
                            let mut atten = 1.0 / d2.max(0.25);
                            if lgt.kind == 2 {
                                let c =
                                    (-ld).dot(Vec3::from(lgt.spot_dir).normalize_or(Vec3::NEG_Y));
                                if c < lgt.spot_cos {
                                    continue;
                                }
                                let edge = 1.0 + (lgt.spot_cos - 1.0) * lgt.penumbra.max(0.01);
                                atten *= ((c - lgt.spot_cos) / (edge - lgt.spot_cos).max(1e-3))
                                    .clamp(0.0, 1.0);
                            }
                            if !trace_occluded_cpu(nodes, tris, mats, p, ld, d - 0.02) {
                                lum += Vec3::from(lgt.color)
                                    * (atten * hg_phase(rd.dot(ld), fog.anisotropy) * 1.6);
                            }
                        }
                    }
                    acc += fog_col * lum * (trans * (1.0 - step_t));
                    trans *= step_t;
                    if trans < 0.01 {
                        break;
                    }
                }
            }
        }
    }

    let (puff_t, puff_in) =
        march_puffs_cpu(puffs, fog, sky, noise, ro, rd, max_t, rng, volumetrics);
    acc += puff_in * trans;
    trans *= puff_t;
    (trans, safe_vec3(acc))
}

#[allow(clippy::too_many_arguments)]
fn eval_nee_cpu(
    s: &CpuSurface,
    v: Vec3,
    sky: &FilmSky,
    uw: &FilmUnderwater,
    noise: &NoiseVolume3D,
    time: f32,
    lights: &[FilmLight],
    nodes: &[FlatNode],
    tris: &[FilmTriangle],
    mats: &[FilmMaterial],
    rng: &mut u32,
) -> Vec3 {
    if s.trans > 0.8 {
        return Vec3::ZERO;
    }
    let mut sum = Vec3::ZERO;
    let org = s.pos + s.ffn * (EPS * 2.0);
    for lgt in lights {
        if lgt.kind == 0 {
            let axis = Vec3::from(lgt.pos_or_dir).normalize_or(Vec3::Y);
            let cos_max = (1.0 - lgt.radius * lgt.radius).max(0.0).sqrt();
            let ld = cone_dir(axis, cos_max, pcg_next(rng), pcg_next(rng));
            let ndl = s.ffn.dot(ld);
            if ndl > 0.0 && !trace_occluded_cpu(nodes, tris, mats, org, ld, INF) {
                let mut lc = Vec3::from(lgt.color);
                if uw.enabled && s.pos.y < uw.water_y {
                    let d_surf = (uw.water_y - s.pos.y) / ld.y.max(0.12);
                    lc *= (-Vec3::from(uw.water_abs) * d_surf).exp();
                    if s.ffn.y > 0.05 && uw.caustic_strength > 0.0 {
                        let ca =
                            eval_caustics_cpu(noise, s.pos, uw.water_y, ld, uw.caustic_scale, time);
                        lc *= 1.0 + ca * uw.caustic_strength * s.ffn.y;
                    }
                }
                sum += eval_brdf_cpu(s, v, ld) * lc * ndl;
            }
        } else {
            let to_l = Vec3::from(lgt.pos_or_dir) - s.pos;
            let dist = to_l.length();
            if dist < 1e-4 || (lgt.range > 0.0 && dist > lgt.range) {
                continue;
            }
            let axis = to_l / dist;
            let sin_r = (lgt.radius / dist).clamp(0.0, 0.99);
            let cos_max = (1.0 - sin_r * sin_r).max(0.0).sqrt();
            let ld = cone_dir(axis, cos_max, pcg_next(rng), pcg_next(rng));
            let ndl = s.ffn.dot(ld);
            if ndl <= 0.0 {
                continue;
            }
            let mut atten = 1.0 / (dist * dist).max(0.05);
            if lgt.range > 0.0 {
                let r = (1.0 - (dist / lgt.range).powi(4)).clamp(0.0, 1.0);
                atten *= r * r;
            }
            if lgt.kind == 2 {
                let c = (-ld).dot(Vec3::from(lgt.spot_dir).normalize_or(Vec3::NEG_Y));
                if c < lgt.spot_cos {
                    continue;
                }
                let inner = 1.0 + (lgt.spot_cos - 1.0) * (1.0 - lgt.penumbra).max(0.01);
                atten *= ((c - lgt.spot_cos) / (inner - lgt.spot_cos).max(1e-3)).clamp(0.0, 1.0);
            }
            if !trace_occluded_cpu(
                nodes,
                tris,
                mats,
                org,
                ld,
                (dist - lgt.radius * 0.5).max(EPS),
            ) {
                sum += eval_brdf_cpu(s, v, ld) * Vec3::from(lgt.color) * (ndl * atten);
            }
        }
    }
    if !sky.sun_from_light && sky.is_sky && Vec3::from(sky.sun_color).length() > 0.0 {
        let axis = Vec3::from(sky.sun_dir).normalize_or(Vec3::Y);
        let ld = cone_dir(axis, sky.sun_size.cos(), pcg_next(rng), pcg_next(rng));
        let ndl = s.ffn.dot(ld);
        if ndl > 0.0 && !trace_occluded_cpu(nodes, tris, mats, org, ld, INF) {
            let mut lc = Vec3::from(sky.sun_color);
            if uw.enabled && s.pos.y < uw.water_y {
                let d_surf = (uw.water_y - s.pos.y) / ld.y.max(0.12);
                lc *= (-Vec3::from(uw.water_abs) * d_surf).exp();
                if s.ffn.y > 0.05 && uw.caustic_strength > 0.0 {
                    let ca =
                        eval_caustics_cpu(noise, s.pos, uw.water_y, ld, uw.caustic_scale, time);
                    lc *= 1.0 + ca * uw.caustic_strength * s.ffn.y;
                }
            }
            sum += eval_brdf_cpu(s, v, ld) * lc * ndl;
        }
    }
    safe_vec3(sum)
}

fn reflect_vec(i: Vec3, n: Vec3) -> Vec3 {
    i - 2.0 * n.dot(i) * n
}

fn refract_vec(i: Vec3, n: Vec3, eta: f32) -> Option<Vec3> {
    let ndoti = n.dot(i);
    let k = 1.0 - eta * eta * (1.0 - ndoti * ndoti);
    if k < 0.0 {
        None
    } else {
        Some((eta * i - (eta * ndoti + k.sqrt()) * n).normalize())
    }
}

/// Trace linear HDR AOVs (`beauty`, `albedo`, `normal`, `depth`, `variance`)
/// on the CPU using `rayon` across rows. Output is deterministic regardless of
/// thread count.
pub fn render_aovs_cpu(
    scene: &FilmScene,
    width: u32,
    height: u32,
    opts: &FilmRenderOptions,
) -> AovBuffers {
    let (nodes, tris) = build_ordered_bvh(&scene.triangles);
    let noise = NoiseVolume3D::bake(1337);
    let mats = &scene.materials;
    let lights = &scene.lights;
    let sky = &scene.sky;
    let fog = &scene.fog;
    let puffs = &scene.puffs;
    let uw = &scene.underwater;
    let uw_abs = Vec3::from(uw.water_abs);
    let uw_scatter = Vec3::from(uw.scatter_color);
    let uw_ior = uw.ior.max(1.01);
    let time = scene.time;
    let cam: &FilmCamera = &scene.camera;
    let spp = opts.samples.max(1);
    let max_bounces = opts.max_bounces.max(1);
    let clamp_max = opts.clamp.max(0.0);

    type AovRow = (
        Vec<[f32; 3]>,
        Vec<[f32; 3]>,
        Vec<[f32; 3]>,
        Vec<f32>,
        Vec<f32>,
    );
    let rows: Vec<AovRow> = (0..height)
        .into_par_iter()
        .map(|py| {
            let mut row_c = Vec::with_capacity(width as usize);
            let mut row_a = Vec::with_capacity(width as usize);
            let mut row_n = Vec::with_capacity(width as usize);
            let mut row_d = Vec::with_capacity(width as usize);
            let mut row_v = Vec::with_capacity(width as usize);
            for px in 0..width {
                let mut sum_c = Vec3::ZERO;
                let mut sum_a = Vec3::ZERO;
                let mut sum_n = Vec3::ZERO;
                let mut sum_d = 0.0f32;
                let mut sum_l2 = 0.0f32;
                for si in 0..spp {
                    let mut rng = rng_init(px, py, si, opts.seed);
                    let jit = r2_jitter(px, py, si, opts.seed);
                    let u_ndc = (px as f32 + jit[0]) / width as f32 * 2.0 - 1.0;
                    let v_ndc = 1.0 - (py as f32 + jit[1]) / height as f32 * 2.0;

                    let mut ro = cam.position;
                    let mut rd = (cam.forward
                        + cam.right * (u_ndc * cam.tan_half_x)
                        + cam.up * (v_ndc * cam.tan_half_y))
                        .normalize();
                    if cam.aperture > 0.0 {
                        let focus_p = ro + rd * (cam.focus_distance / rd.dot(cam.forward).max(0.1));
                        let disk = sample_iris(pcg_next(&mut rng), pcg_next(&mut rng));
                        ro += cam.right * (disk[0] * cam.aperture)
                            + cam.up * (disk[1] * cam.aperture);
                        rd = (focus_p - ro).normalize();
                    }

                    let mut throughput = Vec3::ONE;
                    let mut rad = Vec3::ZERO;
                    let mut aov_a = Vec3::ZERO;
                    let mut aov_n = Vec3::ZERO;
                    let mut aov_d = 1e5_f32;
                    let mut captured = false;
                    let mut specular_chain = true;

                    for depth in 0..max_bounces {
                        let hit = trace_closest_cpu(&nodes, &tris, ro, rd, INF);
                        if !hit.hit {
                            let (fog_t, fog_in) = march_fog_cpu(
                                fog,
                                puffs,
                                sky,
                                uw,
                                lights,
                                &nodes,
                                &tris,
                                mats,
                                &noise,
                                time,
                                ro,
                                rd,
                                fog.max_dist,
                                &mut rng,
                                opts.volumetrics,
                            );
                            let mut sky_col =
                                eval_sky_cpu(sky, &noise, time, rd, specular_chain || depth == 0);
                            if uw.enabled && ro.y < uw.water_y {
                                if rd.y > 0.002 {
                                    let t_surf = (uw.water_y - ro.y) / rd.y;
                                    let p_surf = ro + rd * t_surf;
                                    let wn_down = -water_surface_normal_cpu(
                                        &noise,
                                        Vec2::new(p_surf.x, p_surf.z),
                                        time,
                                        0.22,
                                    );
                                    let fr = fresnel_dielectric(
                                        wn_down.dot(-rd).clamp(0.0, 1.0),
                                        uw_ior,
                                    );
                                    let uw_t = (-uw_abs * t_surf).exp();
                                    let uw_in =
                                        uw_scatter * (1.0 - (-uw.scatter_density * t_surf).exp());
                                    if let Some(refr) = refract_vec(rd, wn_down, uw_ior) {
                                        if fr < 0.999 {
                                            let sky_above =
                                                eval_sky_cpu(sky, &noise, time, refr, true);
                                            sky_col = uw_in
                                                + uw_t * sky_above.lerp(uw_scatter * 0.55, fr);
                                        } else {
                                            sky_col = uw_in + uw_t * (uw_scatter * 0.5);
                                        }
                                    } else {
                                        sky_col = uw_in + uw_t * (uw_scatter * 0.5);
                                    }
                                } else {
                                    sky_col = uw_scatter * 0.55;
                                }
                            }
                            rad += throughput * (fog_in + fog_t * sky_col);
                            if !captured {
                                aov_a = sky_col.clamp(Vec3::ZERO, Vec3::ONE);
                                aov_n = Vec3::ZERO;
                                aov_d = 1e5;
                            }
                            break;
                        }
                        if depth == 0 {
                            let (fog_t, fog_in) = march_fog_cpu(
                                fog,
                                puffs,
                                sky,
                                uw,
                                lights,
                                &nodes,
                                &tris,
                                mats,
                                &noise,
                                time,
                                ro,
                                rd,
                                hit.t,
                                &mut rng,
                                opts.volumetrics,
                            );
                            rad += throughput * fog_in;
                            throughput *= fog_t;
                        }
                        if uw.enabled {
                            let sub = submerged_length_cpu(ro, rd, hit.t, uw.water_y);
                            if sub > 0.0 {
                                let uw_t = (-uw_abs * sub).exp();
                                let uw_in = uw_scatter * (1.0 - (-uw.scatter_density * sub).exp());
                                rad += throughput * uw_in;
                                throughput *= uw_t;
                            }
                        }
                        let s = eval_surface_cpu(ro, rd, hit, &tris, mats, &noise, time);
                        if !captured {
                            aov_a = s.albedo.clamp(Vec3::ZERO, Vec3::ONE);
                            aov_n = s.ffn;
                            aov_d = hit.t;
                            captured = true;
                        }
                        if !s.front && s.trans > 0.0 {
                            throughput *= (-s.absorption * hit.t).exp();
                        }
                        let v = -rd;
                        rad += throughput * s.emissive;
                        let mut direct = eval_nee_cpu(
                            &s, v, sky, uw, &noise, time, lights, &nodes, &tris, mats, &mut rng,
                        );
                        if depth > 0 && clamp_max > 0.0 {
                            direct = direct.min(Vec3::splat(clamp_max));
                        }
                        rad += throughput * direct;

                        if s.trans > 0.0 && pcg_next(&mut rng) < s.trans {
                            let eta = if s.front { 1.0 / s.ior } else { s.ior };
                            let ndv = s.ffn.dot(v).clamp(0.0, 1.0);
                            let fr = fresnel_dielectric(ndv, eta);
                            let mut n_jit = s.ffn;
                            if s.rough > 0.03 {
                                let (tb, bb) = build_basis(s.ffn);
                                let a = s.rough * s.rough;
                                let ve = Vec3::new(v.dot(tb), v.dot(bb), ndv.max(1e-4));
                                let hl =
                                    sample_ggx_vndf(ve, a, pcg_next(&mut rng), pcg_next(&mut rng));
                                n_jit = (tb * hl.x + bb * hl.y + s.ffn * hl.z).normalize();
                            }
                            if pcg_next(&mut rng) < fr {
                                rd = reflect_vec(rd, n_jit);
                                ro = s.pos + s.ffn * (EPS * 2.0);
                            } else if let Some(refr) = refract_vec(rd, n_jit, eta) {
                                rd = refr;
                                ro = s.pos - s.ffn * (EPS * 2.0);
                                throughput *= Vec3::ONE.lerp(s.albedo, 0.15);
                            } else {
                                rd = reflect_vec(rd, n_jit);
                                ro = s.pos + s.ffn * (EPS * 2.0);
                            }
                            specular_chain = true;
                        } else {
                            let f0 = Vec3::splat(0.04 * s.spec).lerp(s.albedo, s.metallic);
                            let f_est = fresnel_schlick(s.ffn.dot(v).max(0.0), f0);
                            let f_lum = f_est.dot(Vec3::new(0.2126, 0.7152, 0.0722));
                            let p_spec =
                                (f_lum + (1.0 - f_lum) * s.metallic * 0.85).clamp(0.08, 0.95);
                            if pcg_next(&mut rng) < p_spec {
                                let (tb, bb) = build_basis(s.ffn);
                                let ndv = s.ffn.dot(v).max(1e-4);
                                let ve = Vec3::new(v.dot(tb), v.dot(bb), ndv);
                                let a = (s.rough * s.rough).max(1e-3);
                                let hl =
                                    sample_ggx_vndf(ve, a, pcg_next(&mut rng), pcg_next(&mut rng));
                                let h = (tb * hl.x + bb * hl.y + s.ffn * hl.z).normalize();
                                let l = reflect_vec(-v, h);
                                let ndl = s.ffn.dot(l);
                                if ndl <= 0.0 {
                                    break;
                                }
                                let f = fresnel_schlick(v.dot(h).max(1e-4), f0);
                                throughput *= (f * smith_g1(ndl, a)) / p_spec.max(1e-3);
                                rd = l;
                                ro = s.pos + s.ffn * (EPS * 2.0);
                                specular_chain = s.rough < 0.2;
                            } else {
                                let l = cos_dir(s.ffn, pcg_next(&mut rng), pcg_next(&mut rng));
                                let kd = (Vec3::ONE - f_est) * (1.0 - s.metallic);
                                throughput *= (kd * s.albedo) / (1.0 - p_spec).max(1e-3);
                                rd = l;
                                ro = s.pos + s.ffn * (EPS * 2.0);
                                specular_chain = false;
                            }
                        }

                        if clamp_max > 0.0 {
                            let m = rad.max_element();
                            if m > clamp_max * 4.0 {
                                rad *= (clamp_max * 4.0) / m;
                            }
                        }
                        if depth >= 3 {
                            let surv = throughput.max_element().clamp(0.08, 0.95);
                            if pcg_next(&mut rng) > surv {
                                break;
                            }
                            throughput /= surv;
                        }
                    }

                    let final_rad = safe_vec3(rad);
                    let lum = final_rad.dot(Vec3::new(0.2126, 0.7152, 0.0722));
                    sum_c += final_rad;
                    sum_a += aov_a;
                    sum_n += aov_n;
                    sum_d += aov_d;
                    sum_l2 += lum * lum;
                }
                let inv = 1.0 / spp as f32;
                let mean_c = sum_c * inv;
                let mean_l = mean_c.dot(Vec3::new(0.2126, 0.7152, 0.0722));
                row_c.push(mean_c.into());
                row_a.push((sum_a * inv).into());
                row_n.push(sum_n.normalize_or_zero().into());
                row_d.push(sum_d * inv);
                row_v.push((sum_l2 * inv - mean_l * mean_l).max(0.0));
            }
            (row_c, row_a, row_n, row_d, row_v)
        })
        .collect();

    let count = (width as usize) * (height as usize);
    let mut beauty = Vec::with_capacity(count);
    let mut albedo = Vec::with_capacity(count);
    let mut normal = Vec::with_capacity(count);
    let mut depth = Vec::with_capacity(count);
    let mut variance = Vec::with_capacity(count);
    for (rc, ra, rn, rd, rv) in rows {
        beauty.extend(rc);
        albedo.extend(ra);
        normal.extend(rn);
        depth.extend(rd);
        variance.extend(rv);
    }
    AovBuffers {
        width,
        height,
        beauty,
        albedo,
        normal,
        depth,
        variance,
    }
}

/// Render, optionally denoise, tone-map, and grade on the CPU.
pub fn render_cpu(
    scene: &FilmScene,
    width: u32,
    height: u32,
    opts: &FilmRenderOptions,
) -> Result<Vec<u8>, String> {
    let mut aovs = render_aovs_cpu(scene, width, height, opts);
    if opts.denoise {
        let cfg = DenoiseConfig {
            backend: opts.denoiser,
            ..DenoiseConfig::default()
        };
        let (denoised, _) = denoise::denoise(&aovs, &cfg)?;
        aovs.beauty = denoised;
    }
    Ok(tone_map_and_grade(
        &aovs,
        opts.exposure,
        opts.tone_mapping,
        &opts.grade,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3, mat: u32) -> [FilmTriangle; 2] {
        [
            FilmTriangle {
                v0: a,
                v1: b,
                v2: c,
                n0: n,
                n1: n,
                n2: n,
                uv0: [0.0, 0.0],
                uv1: [1.0, 0.0],
                uv2: [1.0, 1.0],
                material_index: mat,
            },
            FilmTriangle {
                v0: a,
                v1: c,
                v2: d,
                n0: n,
                n1: n,
                n2: n,
                uv0: [0.0, 0.0],
                uv1: [1.0, 1.0],
                uv2: [0.0, 1.0],
                material_index: mat,
            },
        ]
    }

    fn sphere_tris(
        center: Vec3,
        radius: f32,
        segs: u32,
        rings: u32,
        mat: u32,
    ) -> Vec<FilmTriangle> {
        let mut tris = Vec::new();
        for r in 0..rings {
            let t0 = PI * r as f32 / rings as f32;
            let t1 = PI * (r + 1) as f32 / rings as f32;
            for s in 0..segs {
                let p0 = TAU * s as f32 / segs as f32;
                let p1 = TAU * (s + 1) as f32 / segs as f32;
                let pt = |th: f32, ph: f32| {
                    let n = Vec3::new(th.sin() * ph.cos(), th.cos(), th.sin() * ph.sin());
                    (center + n * radius, n)
                };
                let (v0, n0) = pt(t0, p0);
                let (v1, n1) = pt(t0, p1);
                let (v2, n2) = pt(t1, p1);
                let (v3, n3) = pt(t1, p0);
                tris.push(FilmTriangle {
                    v0,
                    v1,
                    v2,
                    n0,
                    n1,
                    n2,
                    uv0: [0.0, 0.0],
                    uv1: [1.0, 0.0],
                    uv2: [1.0, 1.0],
                    material_index: mat,
                });
                tris.push(FilmTriangle {
                    v0,
                    v1: v2,
                    v2: v3,
                    n0,
                    n1: n2,
                    n2: n3,
                    uv0: [0.0, 0.0],
                    uv1: [1.0, 1.0],
                    uv2: [0.0, 1.0],
                    material_index: mat,
                });
            }
        }
        tris
    }

    fn test_scene(aperture: f32, fog_on: bool) -> FilmScene {
        let mut triangles = Vec::new();
        triangles.extend(quad(
            Vec3::new(-8.0, 0.0, -8.0),
            Vec3::new(8.0, 0.0, -8.0),
            Vec3::new(8.0, 0.0, 8.0),
            Vec3::new(-8.0, 0.0, 8.0),
            Vec3::Y,
            0,
        ));
        triangles.extend(sphere_tris(Vec3::new(-1.1, 0.8, 0.0), 0.8, 24, 14, 1));
        triangles.extend(sphere_tris(Vec3::new(1.0, 0.75, 0.3), 0.75, 24, 14, 2));

        let materials = vec![
            FilmMaterial {
                base_color: [0.22, 0.21, 0.20],
                roughness: 0.82,
                weathering: 0.3,
                ..FilmMaterial::default()
            },
            FilmMaterial {
                base_color: [0.85, 0.62, 0.32],
                metallic: 1.0,
                roughness: 0.22,
                brushed: 0.7,
                weathering: 0.35,
                ..FilmMaterial::default()
            },
            FilmMaterial {
                base_color: [0.92, 0.98, 1.0],
                roughness: 0.03,
                transmission: 1.0,
                ior: 1.52,
                absorption: [0.22, 0.05, 0.02],
                ..FilmMaterial::default()
            },
        ];
        let lights = vec![FilmLight {
            kind: 0,
            pos_or_dir: Vec3::new(0.6, 0.5, -0.4).normalize().into(),
            radius: 0.03,
            color: [3.2, 2.6, 1.9],
            range: 0.0,
            spot_dir: [0.0, -1.0, 0.0],
            spot_cos: -1.0,
            penumbra: 0.0,
        }];
        let sky = FilmSky {
            zenith: [0.08, 0.16, 0.36],
            horizon: [0.68, 0.56, 0.42],
            ground: [0.08, 0.06, 0.05],
            sun_dir: Vec3::new(0.55, 0.32, -0.65).normalize().into(),
            sun_color: [3.5, 2.4, 1.4],
            sun_size: 0.04,
            haze: 0.22,
            haze_g: 0.84,
            is_sky: true,
            env_intensity: 1.0,
            ..FilmSky::default()
        };
        let fog = FilmFog {
            enabled: fog_on,
            color: [0.85, 0.72, 0.58],
            density: if fog_on { 0.08 } else { 0.0 },
            base_y: 0.0,
            height_falloff: 3.5,
            anisotropy: 0.72,
            ambient: [0.16, 0.16, 0.18],
            max_dist: 18.0,
            steps: 10,
            ..FilmFog::default()
        };
        let cam_pos = Vec3::new(0.0, 1.55, 4.6);
        let cam_tgt = Vec3::new(0.0, 0.75, 0.0);
        let forward = (cam_tgt - cam_pos).normalize();
        let right = forward.cross(Vec3::Y).normalize();
        let up = right.cross(forward).normalize();
        let camera = FilmCamera {
            position: cam_pos,
            right,
            up,
            forward,
            tan_half_x: 0.52 * (64.0 / 48.0),
            tan_half_y: 0.52,
            aperture,
            focus_distance: (cam_tgt - cam_pos).length(),
        };
        FilmScene {
            triangles,
            materials,
            lights,
            sky,
            fog,
            puffs: Vec::new(),
            underwater: FilmUnderwater::default(),
            camera,
            time: 0.0,
        }
    }

    #[test]
    fn iris_and_vndf_math_stays_bounded_and_normalized() {
        for i in 0..64 {
            let u1 = (i as f32 + 0.5) / 64.0;
            let u2 = ((i * 37) % 64) as f32 / 64.0;
            let d = sample_iris(u1, u2);
            let r = (d[0] * d[0] + d[1] * d[1]).sqrt();
            assert!(r.is_finite() && r <= 1.05, "iris radius {r}");
            let h = sample_ggx_vndf(Vec3::new(0.4, 0.2, 0.89).normalize(), 0.25, u1, u2);
            assert!((h.length() - 1.0).abs() < 1e-4);
            assert!(h.z > 0.0);
        }
    }

    #[test]
    fn volumetric_fog_increases_forward_haze_radiance() {
        let opts = FilmRenderOptions {
            samples: 4,
            max_bounces: 3,
            denoise: false,
            volumetrics: true,
            ..FilmRenderOptions::default()
        };
        let dry = render_aovs_cpu(&test_scene(0.0, false), 48, 36, &opts);
        let foggy = render_aovs_cpu(&test_scene(0.0, true), 48, 36, &opts);
        let diff: f32 = dry
            .beauty
            .iter()
            .zip(&foggy.beauty)
            .map(|(a, b)| (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs())
            .sum::<f32>()
            / dry.beauty.len() as f32;
        assert!(
            diff > 0.01,
            "expected fog to scatter light, got mean diff {diff}"
        );
    }

    #[test]
    fn aperture_dof_changes_off_focus_pixels() {
        let opts = FilmRenderOptions {
            samples: 8,
            max_bounces: 3,
            denoise: false,
            volumetrics: false,
            ..FilmRenderOptions::default()
        };
        let sharp = render_aovs_cpu(&test_scene(0.0, false), 48, 36, &opts);
        let shallow = render_aovs_cpu(&test_scene(0.28, false), 48, 36, &opts);
        let diff: f32 = sharp
            .beauty
            .iter()
            .zip(&shallow.beauty)
            .map(|(a, b)| (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs())
            .sum::<f32>()
            / sharp.beauty.len() as f32;
        assert!(
            diff > 0.02,
            "expected thin-lens DOF blur, got mean diff {diff}"
        );
    }

    #[test]
    fn end_to_end_cpu_hdr_and_denoised_frame_is_rich() {
        let opts = FilmRenderOptions {
            samples: 6,
            max_bounces: 5,
            denoise: true,
            denoiser: DenoiserBackend::Atrous,
            aperture: 0.04,
            volumetrics: true,
            tone_mapping: FilmToneMapping::Agx,
            ..FilmRenderOptions::default()
        };
        let scene = test_scene(0.04, true);
        let mut aovs = render_aovs_cpu(&scene, 64, 48, &opts);
        let max_hdr = aovs
            .beauty
            .iter()
            .flat_map(|p| p.iter().copied())
            .fold(0.0_f32, f32::max);
        assert!(max_hdr > 1.0, "expected HDR highlight > 1.0, got {max_hdr}");
        let (denoised, used) = denoise::denoise(
            &aovs,
            &DenoiseConfig {
                backend: DenoiserBackend::Atrous,
                ..DenoiseConfig::default()
            },
        )
        .unwrap();
        aovs.beauty = denoised;
        assert_eq!(used, DenoiserBackend::Atrous);
        let rgba = tone_map_aovs(&aovs, 0.0, FilmToneMapping::Agx);
        assert_eq!(rgba.len(), 64 * 48 * 4);
        let luma_min = rgba
            .chunks_exact(4)
            .map(|p| p[0] as u32 + p[1] as u32 + p[2] as u32)
            .min()
            .unwrap();
        let luma_max = rgba
            .chunks_exact(4)
            .map(|p| p[0] as u32 + p[1] as u32 + p[2] as u32)
            .max()
            .unwrap();
        assert!(
            luma_max > luma_min + 120,
            "frame looks flat: {luma_min}..{luma_max}"
        );
    }

    #[test]
    fn gpu_compute_matches_cpu_film_integrator() {
        let gpu = match Gpu::shared() {
            Ok(g) => g,
            Err(_) => {
                if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_some() {
                    panic!("MOTION_SDK_REQUIRE_GPU set but no GPU adapter found");
                }
                return;
            }
        };
        let scene = test_scene(0.03, true);
        let opts = FilmRenderOptions {
            samples: 4,
            max_bounces: 4,
            denoise: false,
            volumetrics: true,
            seed: 7,
            batch_size: 2,
            ..FilmRenderOptions::default()
        };
        let cpu = render_aovs_cpu(&scene, 64, 48, &opts);
        let gpu_pt = FilmPathTracer::new(&gpu, 64, 48, &scene);
        let gpu_aovs = gpu_pt.render_aovs(&gpu, &scene, &opts);

        let cpu_px = tone_map_aovs(&cpu, 0.0, FilmToneMapping::Agx);
        let gpu_px = tone_map_aovs(&gpu_aovs, 0.0, FilmToneMapping::Agx);
        let mean_diff: f32 = cpu_px
            .iter()
            .zip(&gpu_px)
            .map(|(a, b)| (*a as f32 - *b as f32).abs())
            .sum::<f32>()
            / cpu_px.len() as f32;
        assert!(
            mean_diff < 12.0,
            "GPU and CPU film path tracer diverged: mean 8-bit diff {mean_diff:.2}"
        );
    }

    #[test]
    fn volumetric_puffs_scatter_without_global_fog() {
        let mut scene = test_scene(0.0, false);
        let opts = FilmRenderOptions {
            samples: 4,
            max_bounces: 3,
            denoise: false,
            volumetrics: true,
            ..FilmRenderOptions::default()
        };
        let clean = render_aovs_cpu(&scene, 48, 36, &opts);
        scene.puffs.push(FilmPuff {
            center: [0.0, 0.9, 1.5],
            radii: [1.1, 0.7, 0.9],
            color: [0.95, 0.85, 0.7],
            density: 1.4,
            anisotropy: 0.65,
            emission: [0.0, 0.0, 0.0],
            noise: 0.7,
            noise_scale: 1.6,
            falloff: 1.6,
        });
        let smoky = render_aovs_cpu(&scene, 48, 36, &opts);
        let diff: f32 = clean
            .beauty
            .iter()
            .zip(&smoky.beauty)
            .map(|(a, b)| (a[0] - b[0]).abs() + (a[1] - b[1]).abs() + (a[2] - b[2]).abs())
            .sum::<f32>()
            / clean.beauty.len() as f32;
        assert!(
            diff > 0.02,
            "expected puff to scatter light without global fog, got {diff}"
        );
    }

    #[test]
    fn underwater_beer_lambert_absorbs_red_more_than_blue() {
        let mut scene = test_scene(0.0, false);
        scene.underwater = FilmUnderwater {
            enabled: true,
            water_y: 4.5,
            water_abs: [0.45, 0.10, 0.04],
            scatter_color: [0.02, 0.12, 0.22],
            scatter_density: 0.05,
            caustic_strength: 1.0,
            caustic_scale: 1.0,
            ior: 1.33,
        };
        let opts = FilmRenderOptions {
            samples: 4,
            max_bounces: 3,
            denoise: false,
            volumetrics: false,
            ..FilmRenderOptions::default()
        };
        let aovs = render_aovs_cpu(&scene, 48, 36, &opts);
        let (sum_r, sum_b) = aovs
            .beauty
            .iter()
            .fold((0.0f32, 0.0f32), |(r, b), p| (r + p[0], b + p[2]));
        assert!(
            sum_b > sum_r,
            "expected underwater frame to retain more blue than red: r={sum_r} b={sum_b}"
        );
        assert_eq!(aovs.depth.len(), 48 * 36);
        assert_eq!(aovs.variance.len(), 48 * 36);
    }

    #[test]
    fn procedural_surface_modes_perturb_normals_and_albedo() {
        let noise = NoiseVolume3D::bake(1337);
        let tri = FilmTriangle {
            v0: Vec3::new(-4.0, 0.0, -4.0),
            v1: Vec3::new(4.0, 0.0, -4.0),
            v2: Vec3::new(4.0, 0.0, 4.0),
            n0: Vec3::Y,
            n1: Vec3::Y,
            n2: Vec3::Y,
            uv0: [0.0, 0.0],
            uv1: [1.0, 0.0],
            uv2: [1.0, 1.0],
            material_index: 0,
        };
        let hit = CpuHit {
            hit: true,
            t: 3.1,
            tri: 0,
            bary: Vec2::new(0.27, 0.41),
        };
        let kinds = [
            FilmSurfaceKind::Rock,
            FilmSurfaceKind::Sand,
            FilmSurfaceKind::WetBeach,
            FilmSurfaceKind::Metal,
            FilmSurfaceKind::Ceramic,
            FilmSurfaceKind::Panel,
            FilmSurfaceKind::Coral,
            FilmSurfaceKind::Kelp,
            FilmSurfaceKind::Water,
        ];
        for kind in kinds {
            let mat = FilmMaterial {
                base_color: [0.6, 0.5, 0.4],
                roughness: 0.55,
                weathering: 0.6,
                brushed: 0.7,
                surface_kind: kind,
                bump_strength: 0.8,
                pattern_scale: 1.2,
                waterline_y: 0.05,
                ..FilmMaterial::default()
            };
            let s = eval_surface_cpu(
                Vec3::new(0.3, 3.0, 0.2),
                Vec3::new(0.0, -1.0, 0.0),
                hit,
                &[tri],
                &[mat],
                &noise,
                0.5,
            );
            assert!(s.ffn.is_finite() && (s.ffn.length() - 1.0).abs() < 1e-3);
            assert!(
                s.albedo.is_finite() && s.albedo.max_element() > 0.0,
                "bad albedo for {kind:?}: {:?}",
                s.albedo
            );
        }
    }
}
