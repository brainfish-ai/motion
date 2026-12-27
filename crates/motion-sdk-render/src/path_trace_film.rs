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
use crate::linear_to_srgb;
use crate::path_trace_scene::{
    FilmCamera, FilmFog, FilmLight, FilmMaterial, FilmScene, FilmSky, FilmTriangle,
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
    fog_col_density: [f32; 4],
    fog_amb_aniso: [f32; 4],
    fog_params: [f32; 4],
    params0: [u32; 4],
    params1: [u32; 4],
    params2: [u32; 4],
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
}

#[repr(C)]
#[derive(Clone, Copy, Pod, Zeroable)]
struct FilmLightGpu {
    pos_radius: [f32; 4],
    color_range: [f32; 4],
    spot_cos: [f32; 4],
    meta: [f32; 4],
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
        fog_col_density: [f.color[0], f.color[1], f.color[2], f.density],
        fog_amb_aniso: [f.ambient[0], f.ambient[1], f.ambient[2], f.anisotropy],
        fog_params: [f.base_y, f.height_falloff, f.max_dist, opts.clamp.max(0.0)],
        params0: [width, height, batch_samples, opts.max_bounces.max(1)],
        params1: [num_bvh_nodes, num_lights, sample_offset, opts.seed],
        params2: [
            u32::from(f.enabled && opts.volumetrics),
            f.steps.max(4),
            opts.samples.max(1),
            scene.materials.len().max(1) as u32,
        ],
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
                })
                .collect()
        };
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
        for i in 0..px_count {
            let bc = i * 4;
            let ac = (px_count + i) * 4;
            let nc = (2 * px_count + i) * 4;
            beauty.push([floats[bc] * inv, floats[bc + 1] * inv, floats[bc + 2] * inv]);
            albedo.push([floats[ac] * inv, floats[ac + 1] * inv, floats[ac + 2] * inv]);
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
        }
    }

    /// Render, optionally denoise, and tone-map to tightly packed RGBA8 sRGB.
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
        Ok(tone_map_aovs(&aovs, opts.exposure, opts.tone_mapping))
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
    let gain = exposure_stops.exp2();
    let mut out = Vec::with_capacity(aovs.beauty.len() * 4);
    for px in &aovs.beauty {
        let hdr = [
            sanitize_nonneg(px[0]) * gain,
            sanitize_nonneg(px[1]) * gain,
            sanitize_nonneg(px[2]) * gain,
        ];
        let mapped = match mode {
            FilmToneMapping::Neutral => tm_neutral(hdr),
            FilmToneMapping::Aces => tm_aces(hdr),
            FilmToneMapping::Agx => tm_agx(hdr),
        };
        out.push((linear_to_srgb(mapped[0].clamp(0.0, 1.0)) * 255.0 + 0.5) as u8);
        out.push((linear_to_srgb(mapped[1].clamp(0.0, 1.0)) * 255.0 + 0.5) as u8);
        out.push((linear_to_srgb(mapped[2].clamp(0.0, 1.0)) * 255.0 + 0.5) as u8);
        out.push(255);
    }
    out
}

fn sanitize_nonneg(x: f32) -> f32 {
    if x.is_finite() {
        x.max(0.0)
    } else {
        0.0
    }
}

fn tm_neutral(c: [f32; 3]) -> [f32; 3] {
    [
        c[0] / (1.0 + c[0]),
        c[1] / (1.0 + c[1]),
        c[2] / (1.0 + c[2]),
    ]
}

fn tm_aces(c: [f32; 3]) -> [f32; 3] {
    let f = |x: f32| {
        let a = 2.51;
        let b = 0.03;
        let cc = 2.43;
        let d = 0.59;
        let e = 0.14;
        ((x * (a * x + b)) / (x * (cc * x + d) + e)).clamp(0.0, 1.0)
    };
    [f(c[0]), f(c[1]), f(c[2])]
}

// AgX filmic approximation adapted from mechanical-evolution (MIT License).
fn tm_agx(c_in: [f32; 3]) -> [f32; 3] {
    let mut r = 0.84247906 * c_in[0] + 0.0784336 * c_in[1] + 0.07922375 * c_in[2];
    let mut g = 0.04232824 * c_in[0] + 0.87846864 * c_in[1] + 0.07916613 * c_in[2];
    let mut b = 0.04237565 * c_in[0] + 0.0784336 * c_in[1] + 0.879_143 * c_in[2];

    let min_ev = -12.47393_f32;
    let max_ev = 4.026069_f32;
    let curve = |v: f32| {
        let x = ((v.max(1e-10).log2() - min_ev) / (max_ev - min_ev)).clamp(0.0, 1.0);
        let x2 = x * x;
        let x4 = x2 * x2;
        (15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x
            - 0.00232)
            .clamp(0.0, 1.0)
    };
    r = curve(r);
    g = curve(g);
    b = curve(b);

    let or = 1.196879 * r - 0.09802088 * g - 0.09902975 * b;
    let og = -0.05289685 * r + 1.1519031 * g - 0.09896118 * b;
    let ob = -0.05297164 * r - 0.09804345 * g + 1.1510737 * b;
    [
        or.max(0.0).powf(2.2).clamp(0.0, 1.0),
        og.max(0.0).powf(2.2).clamp(0.0, 1.0),
        ob.max(0.0).powf(2.2).clamp(0.0, 1.0),
    ]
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

fn hash_f32(p: Vec3) -> f32 {
    let mut x = (p * 0.1031).fract();
    let d = x.dot(Vec3::new(x.z + 31.32, x.y + 31.32, x.x + 31.32));
    x += Vec3::splat(d);
    ((x.x + x.y) * x.z).fract()
}

fn value_noise(p: Vec3) -> f32 {
    let i = p.floor();
    let f = p.fract();
    let w = f * f * (Vec3::splat(3.0) - 2.0 * f);
    let n = |dx: f32, dy: f32, dz: f32| hash_f32(i + Vec3::new(dx, dy, dz));
    let x00 = n(0.0, 0.0, 0.0) + (n(1.0, 0.0, 0.0) - n(0.0, 0.0, 0.0)) * w.x;
    let x10 = n(0.0, 1.0, 0.0) + (n(1.0, 1.0, 0.0) - n(0.0, 1.0, 0.0)) * w.x;
    let x01 = n(0.0, 0.0, 1.0) + (n(1.0, 0.0, 1.0) - n(0.0, 0.0, 1.0)) * w.x;
    let x11 = n(0.0, 1.0, 1.0) + (n(1.0, 1.0, 1.0) - n(0.0, 1.0, 1.0)) * w.x;
    let y0 = x00 + (x10 - x00) * w.y;
    let y1 = x01 + (x11 - x01) * w.y;
    y0 + (y1 - y0) * w.z
}

fn fbm3(p: Vec3) -> f32 {
    let mut sum = 0.0;
    let mut amp = 0.5;
    let mut freq = 1.0;
    for _ in 0..3 {
        sum += amp * value_noise(p * freq);
        freq *= 2.03;
        amp *= 0.5;
    }
    sum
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

fn eval_sky_cpu(sky: &FilmSky, rd: Vec3, include_sun: bool) -> Vec3 {
    if !sky.is_sky {
        return Vec3::from(sky.horizon) * sky.env_intensity;
    }
    let y = rd.y.clamp(-1.0, 1.0);
    let up = y.max(0.0).powf(0.55);
    let mut col = Vec3::from(sky.horizon).lerp(Vec3::from(sky.zenith), up);
    if y < 0.0 {
        col = Vec3::from(sky.horizon).lerp(Vec3::from(sky.ground), (-y * 3.0).clamp(0.0, 1.0));
    }
    let sun_dir = Vec3::from(sky.sun_dir).normalize_or(Vec3::Y);
    let sun_col = Vec3::from(sky.sun_color);
    let cos_s = rd.dot(sun_dir);
    if sky.haze > 0.0 {
        col += sun_col * (sky.haze * hg_phase(cos_s, sky.haze_g) * 0.25);
    }
    if include_sun && sun_col.length() > 0.0 && cos_s > sky.sun_size.cos() {
        col += sun_col * 8.0;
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
) -> CpuSurface {
    let tri = &tris[hit.tri as usize];
    let w = 1.0 - hit.bary.x - hit.bary.y;
    let pos = ro + rd * hit.t;
    let mut n = (tri.n0 * w + tri.n1 * hit.bary.x + tri.n2 * hit.bary.y).normalize_or(Vec3::Y);
    let mat = &mats[tri.material_index as usize];
    let mut albedo = Vec3::from(mat.base_color);
    let mut rough = mat.roughness.clamp(0.02, 1.0);

    if mat.brushed > 0.01 {
        let grain = value_noise(Vec3::new(pos.x * 95.0, pos.y * 8.0, pos.z * 95.0)) - 0.5;
        rough = (rough + grain * 0.14 * mat.brushed).clamp(0.04, 0.95);
        albedo *= 1.0 + grain * 0.08 * mat.brushed;
        let (tb, _) = build_basis(n);
        n = (n + tb * (grain * 0.06 * mat.brushed)).normalize_or(n);
    }
    if mat.weathering > 0.01 {
        let pat = fbm3(pos * 4.5);
        let t = ((pat - 0.42) / (0.78 - 0.42)).clamp(0.0, 1.0);
        let mask = t * t * (3.0 - 2.0 * t) * mat.weathering;
        albedo = albedo.lerp(albedo * Vec3::new(0.62, 0.56, 0.48), mask * 0.48);
        rough = (rough + (0.82 - rough) * (mask * 0.42)).clamp(0.02, 1.0);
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
        trans: mat.transmission.clamp(0.0, 1.0),
        ior: mat.ior.max(1.01),
        cc: mat.clearcoat.clamp(0.0, 1.0),
        ccr: mat.clearcoat_roughness.clamp(0.02, 1.0),
        sheen: mat.sheen.clamp(0.0, 1.0),
        spec: mat.specular.clamp(0.0, 1.0),
        emissive: safe_vec3(Vec3::from(mat.emissive)),
        absorption: Vec3::from(mat.absorption).max(Vec3::ZERO),
    }
}

#[allow(clippy::too_many_arguments)]
fn march_fog_cpu(
    fog: &FilmFog,
    sky: &FilmSky,
    lights: &[FilmLight],
    nodes: &[FlatNode],
    tris: &[FilmTriangle],
    mats: &[FilmMaterial],
    ro: Vec3,
    rd: Vec3,
    max_t: f32,
    rng: &mut u32,
    volumetrics: bool,
) -> (f32, Vec3) {
    if !volumetrics || !fog.enabled || fog.density <= 0.0 {
        return (1.0, Vec3::ZERO);
    }
    let dist = max_t.min(fog.max_dist);
    if dist <= 0.01 {
        return (1.0, Vec3::ZERO);
    }
    let steps = fog.steps.max(4);
    let dt = dist / steps as f32;
    let jitter = pcg_next(rng);
    let fog_col = Vec3::from(fog.color);
    let fog_amb = Vec3::from(fog.ambient);
    let has_sun = sky.is_sky && Vec3::from(sky.sun_color).length() > 0.0;
    let sun_dir = Vec3::from(sky.sun_dir).normalize_or(Vec3::Y);
    let falloff = fog.height_falloff.max(0.5);

    let mut trans = 1.0_f32;
    let mut acc = Vec3::ZERO;
    for i in 0..steps {
        let t = (i as f32 + jitter) * dt;
        let p = ro + rd * t;
        let sigma = fog.density * (-(p.y - fog.base_y).max(0.0) / falloff).exp();
        if sigma > 1e-5 {
            let step_t = (-sigma * dt).exp();
            let mut lum = fog_amb;
            if has_sun && !trace_occluded_cpu(nodes, tris, mats, p, sun_dir, 100.0) {
                lum +=
                    Vec3::from(sky.sun_color) * (hg_phase(rd.dot(sun_dir), fog.anisotropy) * 0.9);
            }
            for lgt in lights {
                if lgt.kind == 0 {
                    let ld = Vec3::from(lgt.pos_or_dir).normalize_or(Vec3::Y);
                    if !trace_occluded_cpu(nodes, tris, mats, p, ld, 100.0) {
                        lum += Vec3::from(lgt.color) * (hg_phase(rd.dot(ld), fog.anisotropy) * 1.4);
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
                        let c = (-ld).dot(Vec3::from(lgt.spot_dir).normalize_or(Vec3::NEG_Y));
                        if c < lgt.spot_cos {
                            continue;
                        }
                        let edge = 1.0 + (lgt.spot_cos - 1.0) * lgt.penumbra.max(0.01);
                        atten *=
                            ((c - lgt.spot_cos) / (edge - lgt.spot_cos).max(1e-3)).clamp(0.0, 1.0);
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
    (trans, safe_vec3(acc))
}

#[allow(clippy::too_many_arguments)]
fn eval_nee_cpu(
    s: &CpuSurface,
    v: Vec3,
    sky: &FilmSky,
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
                sum += eval_brdf_cpu(s, v, ld) * Vec3::from(lgt.color) * ndl;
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
    if sky.is_sky && Vec3::from(sky.sun_color).length() > 0.0 {
        let axis = Vec3::from(sky.sun_dir).normalize_or(Vec3::Y);
        let ld = cone_dir(axis, sky.sun_size.cos(), pcg_next(rng), pcg_next(rng));
        let ndl = s.ffn.dot(ld);
        if ndl > 0.0 && !trace_occluded_cpu(nodes, tris, mats, org, ld, INF) {
            sum += eval_brdf_cpu(s, v, ld) * Vec3::from(sky.sun_color) * ndl;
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

/// Trace linear HDR AOVs (`beauty`, `albedo`, `normal`) on the CPU using
/// `rayon` across rows. Output is deterministic regardless of thread count.
pub fn render_aovs_cpu(
    scene: &FilmScene,
    width: u32,
    height: u32,
    opts: &FilmRenderOptions,
) -> AovBuffers {
    let (nodes, tris) = build_ordered_bvh(&scene.triangles);
    let mats = &scene.materials;
    let lights = &scene.lights;
    let sky = &scene.sky;
    let fog = &scene.fog;
    let cam: &FilmCamera = &scene.camera;
    let spp = opts.samples.max(1);
    let max_bounces = opts.max_bounces.max(1);
    let clamp_max = opts.clamp.max(0.0);

    type AovRow = (Vec<[f32; 3]>, Vec<[f32; 3]>, Vec<[f32; 3]>);
    let rows: Vec<AovRow> = (0..height)
        .into_par_iter()
        .map(|py| {
            let mut row_c = Vec::with_capacity(width as usize);
            let mut row_a = Vec::with_capacity(width as usize);
            let mut row_n = Vec::with_capacity(width as usize);
            for px in 0..width {
                let mut sum_c = Vec3::ZERO;
                let mut sum_a = Vec3::ZERO;
                let mut sum_n = Vec3::ZERO;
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
                    let mut captured = false;
                    let mut specular_chain = true;

                    for depth in 0..max_bounces {
                        let hit = trace_closest_cpu(&nodes, &tris, ro, rd, INF);
                        if !hit.hit {
                            let (fog_t, fog_in) = march_fog_cpu(
                                fog,
                                sky,
                                lights,
                                &nodes,
                                &tris,
                                mats,
                                ro,
                                rd,
                                fog.max_dist,
                                &mut rng,
                                opts.volumetrics,
                            );
                            let sky_col = eval_sky_cpu(sky, rd, specular_chain || depth == 0);
                            rad += throughput * (fog_in + fog_t * sky_col);
                            if !captured {
                                aov_a = sky_col.clamp(Vec3::ZERO, Vec3::ONE);
                                aov_n = Vec3::ZERO;
                            }
                            break;
                        }
                        if depth == 0 {
                            let (fog_t, fog_in) = march_fog_cpu(
                                fog,
                                sky,
                                lights,
                                &nodes,
                                &tris,
                                mats,
                                ro,
                                rd,
                                hit.t,
                                &mut rng,
                                opts.volumetrics,
                            );
                            rad += throughput * fog_in;
                            throughput *= fog_t;
                        }
                        let s = eval_surface_cpu(ro, rd, hit, &tris, mats);
                        if !captured {
                            aov_a = s.albedo.clamp(Vec3::ZERO, Vec3::ONE);
                            aov_n = s.ffn;
                            captured = true;
                        }
                        if !s.front && s.trans > 0.0 {
                            throughput *= (-s.absorption * hit.t).exp();
                        }
                        let v = -rd;
                        rad += throughput * s.emissive;
                        let mut direct =
                            eval_nee_cpu(&s, v, sky, lights, &nodes, &tris, mats, &mut rng);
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

                    sum_c += safe_vec3(rad);
                    sum_a += aov_a;
                    sum_n += aov_n;
                }
                let inv = 1.0 / spp as f32;
                row_c.push((sum_c * inv).into());
                row_a.push((sum_a * inv).into());
                let nv = sum_n.normalize_or_zero();
                row_n.push(nv.into());
            }
            (row_c, row_a, row_n)
        })
        .collect();

    let count = (width as usize) * (height as usize);
    let mut beauty = Vec::with_capacity(count);
    let mut albedo = Vec::with_capacity(count);
    let mut normal = Vec::with_capacity(count);
    for (rc, ra, rn) in rows {
        beauty.extend(rc);
        albedo.extend(ra);
        normal.extend(rn);
    }
    AovBuffers {
        width,
        height,
        beauty,
        albedo,
        normal,
    }
}

/// Render, optionally denoise, and tone-map on the CPU.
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
    Ok(tone_map_aovs(&aovs, opts.exposure, opts.tone_mapping))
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
            camera,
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
}
