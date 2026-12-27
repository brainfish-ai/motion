//! The renderer: owns GPU resources and turns a scene + time into pixels.

use bytemuck::{Pod, Zeroable};
use glam::Mat4;
use motion_sdk_core::{CameraState, Evaluator, FrameState};
use motion_sdk_spec::{
    Background, ChangeSet, Dirty, Environment, Framing, PostFx, Scene, Sky, ToneMapping,
};

use crate::bloom::{BloomParams, BloomPass, BloomTargets};
#[cfg(feature = "shader-graph")]
use crate::custom_post::{CustomPostPassGpu, CustomPostTargets};
use crate::dof::{DofParams, DofPass, DofTargets};
use crate::gpu::{Gpu, RenderError};
use crate::image::Image;
use crate::mesh_pass::MeshPass;
use crate::sprites::SpritePass;
use crate::targets::{TargetSpec, Targets};
use crate::HDR_FORMAT;

#[cfg(feature = "film")]
#[path = "film.rs"]
mod film;

/// Output size and framing for a frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct RenderOptions {
    pub width: u32,
    pub height: u32,
    /// How a scene designed for the canvas aspect adapts to other aspects.
    pub framing: Framing,
}

impl RenderOptions {
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            framing: Framing::default(),
        }
    }
}

/// Where frames go.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Output {
    /// Offscreen sRGB texture plus a readback buffer ([`Renderer::render`]).
    Headless,
    /// Caller-provided views of this format, e.g. a browser canvas surface
    /// ([`Renderer::encode_to_view`]). Use an sRGB format (or an sRGB view).
    View(wgpu::TextureFormat),
}

/// Counters for the last prepared frame.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct FrameStats {
    pub draw_calls: u32,
    pub instances: u32,
    pub culled: u32,
    pub particles: u32,
    pub text_nodes: u32,
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct PostUniform {
    bg_a: [f32; 4],
    bg_b: [f32; 4],
    bg_params: [f32; 4],
    tm: [f32; 4],
    fx: [f32; 4],
    size: [f32; 4],
    /// Inverse view-projection, for the sky's per-pixel view ray.
    inv_vp: [[f32; 4]; 4],
    /// Camera position, ambient time.
    cam: [f32; 4],
    /// Sky parameters (see `sky_uniform`).
    sky: [[f32; 4]; 11],
    /// Grade: (contrast, saturation, temperature, tint), (shadows, split),
    /// (highlights, _); colours linear.
    grade: [[f32; 4]; 3],
    /// DOF on, grade on, exposure multiplier, _.
    extra: [f32; 4],
    /// Shot transition: kind (0 none, 1 cover, 2 wipe on, 3 wipe off),
    /// amount, angle (rad), _; then its linear colour + alpha.
    trans: [f32; 4],
    trans_color: [f32; 4],
    /// Stylise pass and light shafts (see `stylise_uniform`).
    sty: [[f32; 4]; 9],
    /// Pixel-art pass (see `pixel_uniform`).
    pix: [[f32; 4]; 66],
    /// AO and print/visual-language extensions (see `ao_uniform` and
    /// `print_uniform`).
    #[cfg(feature = "ao")]
    prt: [[f32; 4]; 26],
}

/// The pixel-art grid for a frame: art pixels across and down, and the
/// samples per art pixel along each axis. `None` without `post.pixel_art`.
#[cfg(feature = "stylise")]
fn pixel_grid(p: &motion_sdk_spec::PostFx, w: u32, h: u32) -> Option<(u32, u32, u32)> {
    let a = p.pixel_art.as_ref()?;
    let size = a.size.clamp(1, 32);
    let cells = |n: u32| ((n as f32 / size as f32).round() as u32).max(1);
    Some((cells(w), cells(h), a.supersample.clamp(1, 3)))
}

/// OKLab of a linear sRGB colour, for palette matching.
#[cfg(feature = "stylise")]
fn oklab(c: [f32; 3]) -> [f32; 3] {
    let l = (0.412_221_46 * c[0] + 0.536_332_55 * c[1] + 0.051_445_995 * c[2])
        .max(0.0)
        .cbrt();
    let m = (0.211_903_5 * c[0] + 0.680_699_5 * c[1] + 0.107_396_96 * c[2])
        .max(0.0)
        .cbrt();
    let s = (0.088_302_46 * c[0] + 0.281_718_85 * c[1] + 0.629_978_7 * c[2])
        .max(0.0)
        .cbrt();
    [
        0.210_454_26 * l + 0.793_617_8 * m - 0.004_072_047 * s,
        1.977_998_5 * l - 2.428_592_2 * m + 0.450_593_7 * s,
        0.025_904_037 * l + 0.782_771_77 * m - 0.808_675_77 * s,
    ]
}

/// Pack `post.pixel_art` for composite.wgsl: (size, supersample, levels,
/// dither), (palette length, vote, outline, _), then each palette colour as
/// OKLab and linear rgb. All zero without the pass.
#[cfg(feature = "stylise")]
fn pixel_uniform(p: &motion_sdk_spec::PostFx, legacy: bool) -> [[f32; 4]; 66] {
    let mut u = [[0.0; 4]; 66];
    let Some(a) = &p.pixel_art else {
        return u;
    };
    let palette = if a.palette.len() >= 2 {
        &a.palette[..a.palette.len().min(32)]
    } else {
        &[]
    };
    u[0] = [
        a.size as f32,
        a.supersample.clamp(1, 3) as f32,
        if palette.is_empty() && a.levels >= 2 {
            a.levels.min(32) as f32
        } else {
            0.0
        },
        a.dither.clamp(0.0, 1.0),
    ];
    u[1] = [
        palette.len() as f32,
        a.vote as u8 as f32,
        a.outline.clamp(0.0, 1.0),
        0.0,
    ];
    for (i, c) in palette.iter().enumerate() {
        let [r, g, b, _] = crate::working(*c, legacy);
        let [l, oa, ob] = oklab([r, g, b]);
        u[2 + 2 * i] = [l, oa, ob, 0.0];
        u[3 + 2 * i] = [r, g, b, 0.0];
    }
    u
}

/// Pack `post.stylise` and `post.rays` for composite.wgsl.
#[cfg(feature = "stylise")]
fn stylise_uniform(
    p: &motion_sdk_spec::PostFx,
    shots: &[motion_sdk_spec::Shot],
    t: f64,
    legacy: bool,
) -> [[f32; 4]; 9] {
    let mut u = [[0.0; 4]; 9];
    let shot = motion_sdk_spec::shot::shot_at(shots, t).and_then(|(i, _)| shots.get(i));
    let stylise = shot.and_then(|s| s.stylise.as_ref()).or(p.stylise.as_ref());
    let rays = shot.and_then(|s| s.rays.as_ref()).or(p.rays.as_ref());
    let rgb = |c: motion_sdk_spec::Color| {
        let [r, g, b, _] = crate::working(c, legacy);
        [r, g, b]
    };
    if let Some(s) = stylise {
        u[0] = [
            s.hatch,
            s.hatch_scale.max(1.0),
            s.hatch_angle.to_radians(),
            s.hatch_threshold,
        ];
        u[1] = [s.cross_threshold, s.ink, s.ink_width, s.paper];
        u[2] = [
            s.paper_scale,
            s.halftone,
            s.halftone_scale.max(1.0),
            s.posterize as f32,
        ];
        let fps = s.boil_fps.max(1.0) as f64;
        u[3] = [fps as f32, s.boil, ((t * fps).floor() % 977.0) as f32, 1.0];
        let [r, g, b] = rgb(s.ink_color);
        u[4] = [r, g, b, if s.ramp.is_some() { s.ramp_amount } else { 0.0 }];
        u[7][3] = s.dither;
        if let Some([a, b]) = s.ramp {
            let ([ar, ag, ab], [br, bg, bb]) = (rgb(a), rgb(b));
            u[7] = [ar, ag, ab, s.dither];
            u[8] = [br, bg, bb, 0.0];
        }
        u[8][3] = s.hatch_follow;
    }
    if let Some(r) = rays {
        u[5] = [r.from[0], r.from[1], r.strength, r.length];
        let [cr, cg, cb] = rgb(r.color);
        u[6] = [cr, cg, cb, r.threshold];
    }
    u
}

/// Pack `post.ao` for composite.wgsl's `compute_ao` (slots 15, 16 and 18;
/// the camera fills 17 to 22 each frame).
#[cfg(feature = "ao")]
fn ao_uniform(p: &motion_sdk_spec::PostFx, light_dir: [f32; 3]) -> [[f32; 4]; 26] {
    let mut u = [[0.0; 4]; 26];
    if let Some(ao) = &p.ao {
        u[15] = [
            ao.strength.clamp(0.0, 2.0),
            ao.radius.clamp(0.05, 8.0),
            ao.bias.clamp(0.0, 0.5),
            ao.power.clamp(0.5, 4.0),
        ];
        u[16] = [
            light_dir[0],
            light_dir[1],
            light_dir[2],
            ao.contact_shadows.clamp(0.0, 1.0),
        ];
        u[18][0] = ao.contact_length.clamp(0.05, 4.0);
    }
    u
}

/// Pack `print` extensions on `post.stylise`, `post.pixel_art` and
/// `post.grade` into the slots of `u` that `ao_uniform` leaves free.
#[cfg(feature = "print")]
fn print_uniform(
    mut u: [[f32; 4]; 26],
    p: &motion_sdk_spec::PostFx,
    shots: &[motion_sdk_spec::Shot],
    t: f64,
    legacy: bool,
) -> [[f32; 4]; 26] {
    let shot = motion_sdk_spec::shot::shot_at(shots, t).and_then(|(i, _)| shots.get(i));
    let stylise = shot.and_then(|s| s.stylise.as_ref()).or(p.stylise.as_ref());
    let rgb = |c: motion_sdk_spec::Color| {
        let [r, g, b, _] = crate::working(c, legacy);
        [r, g, b]
    };
    if let Some(s) = stylise {
        let imode = match s.ink_mode {
            motion_sdk_spec::InkMode::Luma => 0.0,
            motion_sdk_spec::InkMode::DepthNormal => 1.0,
            motion_sdk_spec::InkMode::Silhouette => 2.0,
            motion_sdk_spec::InkMode::Crease => 3.0,
            motion_sdk_spec::InkMode::All => 4.0,
        };
        let ht_mode = match s.halftone_mode {
            motion_sdk_spec::HalftoneMode::Screen => 0.0,
            motion_sdk_spec::HalftoneMode::Object => 1.0,
            motion_sdk_spec::HalftoneMode::Light => 2.0,
            motion_sdk_spec::HalftoneMode::Cmyk => 3.0,
        };
        let d_mode = match s.dither_mode {
            motion_sdk_spec::DitherMode::Noise => 0.0,
            motion_sdk_spec::DitherMode::Bayer4 => 1.0,
            motion_sdk_spec::DitherMode::Bayer8 => 2.0,
            motion_sdk_spec::DitherMode::OneBitBayer4 => 3.0,
            motion_sdk_spec::DitherMode::OneBitBayer8 => 4.0,
        };
        let n_thr = if s.ink_crease_angle > 0.0 {
            (1.0 - s.ink_crease_angle.clamp(1.0, 179.0).to_radians().cos()).clamp(0.02, 2.0)
        } else {
            s.ink_normal_threshold.clamp(0.05, 2.0)
        };
        let id_flags =
            (if s.ink_id { 1.0 } else { 0.0 }) + (if s.ink_material_id { 2.0 } else { 0.0 });
        u[0] = [
            imode,
            s.ink_depth_threshold.clamp(0.001, 2.0),
            n_thr,
            s.ink_crease.clamp(0.0, 1.0),
        ];
        u[1] = [
            id_flags,
            s.ink_pressure.clamp(0.0, 1.0),
            ht_mode,
            s.halftone_angle.to_radians(),
        ];
        if let Some(cc) = s.ink_color_crease {
            let [r, g, b] = rgb(cc);
            u[2] = [r, g, b, 1.0];
        }
        u[3][0] = d_mode;
        u[3][1] = s.dither_scale.clamp(1.0, 16.0);
        u[3][2] = s.dither_bias.clamp(-0.5, 0.5);
        let [ir, ig, ib] = rgb(s.dither_ink);
        u[4][0] = ir;
        u[4][1] = ig;
        u[4][2] = ib;
        let [pr, pg, pb] = rgb(s.dither_paper);
        u[5][0] = pr;
        u[5][1] = pg;
        u[5][2] = pb;
        if let Some(riso) = &s.riso {
            u[6][3] = 1.0;
            let [rr, rg, rb] = rgb(riso.paper);
            u[7] = [rr, rg, rb, riso.overprint.clamp(0.0, 2.0)];
            let [ar, ag, ab] = rgb(riso.ink_a);
            u[8] = [ar, ag, ab, riso.grain.clamp(0.0, 1.0)];
            let [br, bg, bb] = rgb(riso.ink_b);
            u[9] = [br, bg, bb, if riso.ink_c.is_some() { 1.0 } else { 0.0 }];
            if let Some(ic) = riso.ink_c {
                let [cr, cg, cb] = rgb(ic);
                u[10] = [cr, cg, cb, 0.0];
            }
            u[11] = [
                riso.offset_a[0],
                riso.offset_a[1],
                riso.offset_b[0],
                riso.offset_b[1],
            ];
            u[12][0] = riso.offset_c[0];
            u[12][1] = riso.offset_c[1];
        }
        if let Some(dc) = s.halftone_dot_color {
            let [r, g, b] = rgb(dc);
            u[12][2] = 1.0;
            u[13] = [r, g, b, 0.0];
        }
        if let Some(pc) = s.halftone_paper_color {
            let [r, g, b] = rgb(pc);
            u[12][3] = 1.0;
            u[14] = [r, g, b, 0.0];
        }
    }
    if let Some(px) = &p.pixel_art {
        u[3][3] = px.depth_contour.clamp(0.0, 1.0);
        u[4][3] = px.depth_threshold.clamp(0.001, 2.0);
        if let Some(cc) = px.contour_color {
            let [r, g, b] = rgb(cc);
            u[5][3] = 1.0;
            u[6][0] = r;
            u[6][1] = g;
            u[6][2] = b;
        }
    }
    if let Some(g) = &p.grade {
        let lut_id = match g.lut {
            None => 0.0,
            Some(motion_sdk_spec::LutPreset::TealNoir) => 1.0,
            Some(motion_sdk_spec::LutPreset::KodakWarm) => 2.0,
            Some(motion_sdk_spec::LutPreset::FujiCool) => 3.0,
            Some(motion_sdk_spec::LutPreset::XuanInk) => 4.0,
            Some(motion_sdk_spec::LutPreset::Newsprint) => 5.0,
            Some(motion_sdk_spec::LutPreset::HighContrastMono) => 6.0,
        };
        u[23] = [
            g.lift[0].clamp(-0.5, 0.5),
            g.lift[1].clamp(-0.5, 0.5),
            g.lift[2].clamp(-0.5, 0.5),
            g.split_balance.clamp(-1.0, 1.0),
        ];
        u[24] = [
            g.gamma[0].clamp(0.2, 3.0),
            g.gamma[1].clamp(0.2, 3.0),
            g.gamma[2].clamp(0.2, 3.0),
            lut_id,
        ];
        u[25] = [
            g.gain[0].clamp(0.2, 3.0),
            g.gain[1].clamp(0.2, 3.0),
            g.gain[2].clamp(0.2, 3.0),
            g.lut_strength.clamp(0.0, 1.0),
        ];
    } else {
        u[24] = [1.0, 1.0, 1.0, 0.0];
        u[25] = [1.0, 1.0, 1.0, 0.0];
    }
    u
}

/// Pack a [`Sky`] for composite.wgsl. Colours stay sRGB; the shader
/// linearises them like the other backgrounds.
fn sky_uniform(sky: &Sky, seed: u64) -> [[f32; 4]; 11] {
    let rgb = |c: motion_sdk_spec::Color, w: f32| [c.r, c.g, c.b, w];
    let mut u = [[0.0; 4]; 11];
    u[0] = rgb(sky.zenith, sky.haze);
    u[1] = rgb(sky.horizon, sky.sun.is_some() as u8 as f32);
    u[2] = rgb(sky.ground, sky.clouds.is_some() as u8 as f32);
    if let Some(sun) = &sky.sun {
        let d = sun.direction();
        u[3] = [d[0], d[1], d[2], (sun.size.to_radians() * 0.5).cos()];
        u[4] = rgb(sun.color, sun.glow);
        u[8][0] = sun.intensity;
    } else {
        u[3] = [0.0, 1.0, 0.0, 1.0];
    }
    if let Some(c) = &sky.clouds {
        u[5] = rgb(c.color, c.coverage);
        u[6] = rgb(c.shade, c.scale);
        u[7] = rgb(c.underlight, c.speed);
        u[8][1] = c.layers.clamp(1, 3) as f32;
    }
    u[8][2] = (seed % 997) as f32;
    if let Some(g) = &sky.glow {
        let az = g.azimuth.to_radians();
        u[9] = rgb(g.color, g.intensity);
        u[10] = [
            az.sin(),
            -az.cos(),
            (g.width * 0.5).to_radians(),
            g.height.to_radians().sin(),
        ];
    }
    u
}

/// Composite effects a frame uses; each one off drops its shader code.
mod fx {
    pub const CA: u32 = 1 << 0;
    pub const DOF: u32 = 1 << 1;
    pub const BLOOM: u32 = 1 << 2;
    pub const GRADE: u32 = 1 << 3;
    pub const VIGNETTE: u32 = 1 << 4;
    pub const GRAIN: u32 = 1 << 5;
    pub const LEGACY: u32 = 1 << 6;
    pub const SKY: u32 = 1 << 7;
    pub const GRADIENT: u32 = 1 << 8;
    pub const NEUTRAL: u32 = 1 << 9;
    pub const ACES: u32 = 1 << 10;
    pub const AGX: u32 = 1 << 11;
    // Only read when the matching crate feature is on; the bit still has to
    // sit in `NAMES` so a specialized shader keeps a stable key.
    #[cfg_attr(not(feature = "motion-graphics"), allow(dead_code))]
    pub const TRANSITION: u32 = 1 << 12;
    #[cfg_attr(not(feature = "stylise"), allow(dead_code))]
    pub const STYLISE: u32 = 1 << 13;
    #[cfg_attr(not(feature = "stylise"), allow(dead_code))]
    pub const BOIL: u32 = 1 << 14;
    #[cfg_attr(not(feature = "stylise"), allow(dead_code))]
    pub const RAYS: u32 = 1 << 15;
    #[cfg_attr(not(feature = "stylise"), allow(dead_code))]
    pub const OVERLAY: u32 = 1 << 16;
    #[cfg_attr(not(feature = "stylise"), allow(dead_code))]
    pub const PIXEL: u32 = 1 << 17;
    pub const LIGHT: u32 = 1 << 18;
    #[cfg_attr(not(feature = "ao"), allow(dead_code))]
    pub const AO: u32 = 1 << 19;
    // Bit order must match FX_MARKERS in build.rs (`#0` is CA, …).
}

struct CompositePass {
    /// Pipelines specialized by effect key; the frame's is `current`.
    pipelines: Vec<(u32, wgpu::RenderPipeline)>,
    current: usize,
    source: String,
    format: wgpu::TextureFormat,
    pipeline_layout: wgpu::PipelineLayout,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniform: wgpu::Buffer,
    black: wgpu::TextureView,
    /// Draws the low-resolution pixel-art frame to the output; built when
    /// a scene first uses `post.pixel_art`.
    #[cfg(feature = "stylise")]
    blit: Option<BlitPass>,
}

/// Nearest-neighbour upscale of the pixel-art target.
#[cfg(feature = "stylise")]
struct BlitPass {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
}

#[cfg(feature = "stylise")]
impl BlitPass {
    fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("pixel-blit"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("pixel-blit"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("pixel-blit"),
            source: wgpu::ShaderSource::Wgsl(crate::shader!("blit.wgsl").into()),
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("pixel-blit"),
            layout: Some(&pipeline_layout),
            vertex: wgpu::VertexState {
                module: &module,
                entry_point: Some("vs_blit"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some("fs_blit"),
                compilation_options: Default::default(),
                targets: &[Some(format.into())],
            }),
            multiview_mask: None,
            cache: None,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("nearest-clamp"),
            ..Default::default()
        });
        Self {
            pipeline,
            layout,
            sampler,
        }
    }

    fn group(&self, device: &wgpu::Device, art: &wgpu::TextureView) -> wgpu::BindGroup {
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("pixel-blit"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(art),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
            ],
        })
    }
}

impl CompositePass {
    fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        #[cfg(feature = "motion-graphics")]
        let source = crate::splice_stub(
            crate::shader!("composite.wgsl"),
            "fn transition(",
            "return c;",
            "return transition_overlay(uv,c);",
            crate::shader!("transition.wgsl"),
        );
        #[cfg(not(feature = "motion-graphics"))]
        let source = crate::shader!("composite.wgsl").to_string();
        let tex_entry = |binding| wgpu::BindGroupLayoutEntry {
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
            label: Some("composite"),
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
                tex_entry(1),
                tex_entry(2),
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                tex_entry(4),
                tex_entry(5),
                #[cfg(feature = "stylise")]
                tex_entry(6),
                tex_entry(7),
                #[cfg(feature = "ao")]
                tex_entry(8),
                #[cfg(feature = "ao")]
                tex_entry(9),
                #[cfg(all(feature = "ao", feature = "lit-particles"))]
                tex_entry(10),
            ],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("composite"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("linear-clamp"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let uniform = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("post"),
            size: std::mem::size_of::<PostUniform>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let black = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("black"),
                size: wgpu::Extent3d {
                    width: 1,
                    height: 1,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: HDR_FORMAT,
                usage: wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        Self {
            pipelines: Vec::new(),
            current: 0,
            source,
            format,
            pipeline_layout,
            layout,
            sampler,
            uniform,
            black,
            #[cfg(feature = "stylise")]
            blit: None,
        }
    }

    /// Select (building on first use) the pipeline for effect `key`.
    fn ensure(&mut self, device: &wgpu::Device, key: u32) {
        if let Some(i) = self.pipelines.iter().position(|(k, _)| *k == key) {
            self.current = i;
            return;
        }
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("composite"),
            source: wgpu::ShaderSource::Wgsl(crate::specialize(&self.source, key).into()),
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("composite"),
            layout: Some(&self.pipeline_layout),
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
                entry_point: Some("fs_composite"),
                compilation_options: Default::default(),
                targets: &[Some(self.format.into())],
            }),
            multiview_mask: None,
            cache: None,
        });
        self.pipelines.push((key, pipeline));
        self.current = self.pipelines.len() - 1;
    }

    fn pipeline(&self) -> &wgpu::RenderPipeline {
        &self.pipelines[self.current].1
    }

    #[allow(clippy::too_many_arguments)]
    fn bind_group(
        &self,
        device: &wgpu::Device,
        hdr: &wgpu::TextureView,
        bloom: &wgpu::TextureView,
        dof: Option<&DofTargets>,
        #[cfg(feature = "stylise")] overlay: Option<&wgpu::TextureView>,
        light: Option<&wgpu::TextureView>,
        #[cfg(feature = "ao")] gbuf: Option<(&wgpu::TextureView, &wgpu::TextureView)>,
        #[cfg(all(feature = "ao", feature = "lit-particles"))] lit: Option<&wgpu::TextureView>,
    ) -> wgpu::BindGroup {
        #[cfg(feature = "ao")]
        let (gn, gl) = gbuf.unwrap_or((&self.black, &self.black));
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("composite"),
            layout: &self.layout,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: self.uniform.as_entire_binding(),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(hdr),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: wgpu::BindingResource::TextureView(bloom),
                },
                wgpu::BindGroupEntry {
                    binding: 3,
                    resource: wgpu::BindingResource::Sampler(&self.sampler),
                },
                wgpu::BindGroupEntry {
                    binding: 4,
                    resource: wgpu::BindingResource::TextureView(
                        dof.map_or(&self.black, |d| &d.color),
                    ),
                },
                wgpu::BindGroupEntry {
                    binding: 5,
                    resource: wgpu::BindingResource::TextureView(
                        dof.map_or(&self.black, |d| &d.blend),
                    ),
                },
                #[cfg(feature = "stylise")]
                wgpu::BindGroupEntry {
                    binding: 6,
                    resource: wgpu::BindingResource::TextureView(overlay.unwrap_or(&self.black)),
                },
                wgpu::BindGroupEntry {
                    binding: 7,
                    resource: wgpu::BindingResource::TextureView(light.unwrap_or(&self.black)),
                },
                #[cfg(feature = "ao")]
                wgpu::BindGroupEntry {
                    binding: 8,
                    resource: wgpu::BindingResource::TextureView(gn),
                },
                #[cfg(feature = "ao")]
                wgpu::BindGroupEntry {
                    binding: 9,
                    resource: wgpu::BindingResource::TextureView(gl),
                },
                #[cfg(all(feature = "ao", feature = "lit-particles"))]
                wgpu::BindGroupEntry {
                    binding: 10,
                    resource: wgpu::BindingResource::TextureView(lit.unwrap_or(&self.black)),
                },
            ],
        })
    }
}

/// Size-dependent GPU state.
struct SizedState {
    targets: Targets,
    /// Pixel-art grid (art pixels across, down, samples per axis) the
    /// targets were made for.
    #[cfg(feature = "stylise")]
    grid: Option<(u32, u32, u32)>,
    /// Draws `targets.art` to the output.
    #[cfg(feature = "stylise")]
    blit_group: Option<wgpu::BindGroup>,
    bloom: Option<BloomTargets>,
    #[cfg(feature = "shader-graph")]
    custom_post: Option<CustomPostTargets>,
    dof: Option<DofTargets>,
    #[cfg(feature = "motion-blur")]
    motion_blur: Option<crate::motion_blur::MotionBlurTargets>,
    composite_group: wgpu::BindGroup,
}

/// Scene-level settings the renderer keeps between patches.
struct Settings {
    environment: Environment,
    post: PostFx,
    seed: u64,
    fps: u32,
    design_aspect: f32,
    camera: motion_sdk_spec::Camera,
    /// Shots, for their transitions.
    #[cfg(feature = "motion-graphics")]
    shots: Vec<motion_sdk_spec::Shot>,
}

/// Headless renderer. Load a scene once, then apply patch change sets with
/// [`Renderer::sync`] and render any time `t`.
pub struct Renderer {
    gpu: Gpu,
    output: Output,
    evaluator: Evaluator,
    frame: FrameState,
    /// Scratch for past samples of trail particles' emitters.
    trail_frame: FrameState,
    settings: Settings,
    composite: CompositePass,
    meshes: MeshPass,
    bloom: BloomPass,
    #[cfg(feature = "shader-graph")]
    custom_post: CustomPostPassGpu,
    sprites: SpritePass,
    #[cfg(feature = "splat")]
    splats: crate::splat::SplatPass,
    sized: Option<SizedState>,
    stats: FrameStats,
    /// View-projection of the last prepared frame (for picking).
    view_proj: Mat4,
    post: PostUniform,
    /// Built when a scene first asks for depth of field.
    dof: Option<DofPass>,
    dof_params: DofParams,
    /// The node `post.dof.focus` names, if it exists.
    dof_focus: Option<motion_sdk_core::graph::NodeIndex>,
    /// Built when a scene first asks for real-time motion blur.
    #[cfg(feature = "motion-blur")]
    motion_blur: Option<crate::motion_blur::MotionBlurPass>,
    #[cfg(feature = "motion-blur")]
    motion_blur_params: crate::motion_blur::MotionBlurParams,
    /// The scene a shutter before `frame`, for motion blur's velocity.
    #[cfg(feature = "motion-blur")]
    shutter_frame: FrameState,
    /// View and projection set by an XR host for the next frames.
    #[cfg(feature = "xr")]
    xr_view: Option<(Mat4, Mat4)>,
    /// Per-shot post, dissolves and texture residency.
    #[cfg(feature = "film")]
    film: Option<Box<film::Film>>,
    /// Synchronized ControlNet 4-pass renderer (lazily initialized on first use).
    #[cfg(feature = "controlnet")]
    controlnet: Option<crate::controlnet::pass::ControlNetPass>,
    #[cfg(feature = "controlnet")]
    cn_view: crate::controlnet::ControlNetView,
    #[cfg(feature = "controlnet")]
    cn_opts: crate::controlnet::ControlNetOptions,
    #[cfg(feature = "controlnet")]
    last_view: Mat4,
    #[cfg(feature = "controlnet")]
    last_proj: Mat4,
    #[cfg(feature = "controlnet")]
    last_cam_pos: glam::Vec3,
    #[cfg(feature = "controlnet")]
    last_cam_target: glam::Vec3,
    #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
    pt_scene: Scene,
}

/// The triangle mesh a physics collider needs for model `$src`, when a body
/// in the expanded scene collides with it. A macro rather than a function so
/// sharing it with the native loader doesn't grow the browser bundles.
#[cfg(all(feature = "models", feature = "physics"))]
macro_rules! collider_mesh {
    ($expanded:expr, $src:ident, $model:ident) => {{
        let expanded = $expanded;
        let used = expanded.nodes.values().any(|n| {
            n.body.as_ref().is_some_and(|b| b.collider.is_some())
                && matches!(
                    n.mesh.as_ref().map(|m| &m.geometry),
                    Some(motion_sdk_spec::Geometry::Model(m)) if m.src.trim() == $src.trim()
                )
        });
        used.then(|| {
            let md = $model.select(None, None);
            let vertices = md
                .vertices
                .iter()
                .map(|v| glam::Vec3::from(v.position))
                .collect::<Vec<_>>();
            let triangles = md
                .indices
                .chunks_exact(3)
                .map(|c| [c[0], c[1], c[2]])
                .collect::<Vec<_>>();
            motion_sdk_core::physics::ColliderMesh {
                vertices,
                triangles,
            }
        })
    }};
}

/// Upload texture `name` of the expanded `scene` (returns early on error).
/// A macro rather than a function so sharing it with the native loader
/// doesn't grow the browser bundles.
macro_rules! upload_texture {
    ($r:ident, $scene:ident, $name:ident, $image:ident) => {
        let src = $scene
            .textures
            .get($name)
            .map(|t| t.src.as_str())
            .ok_or_else(|| {
                RenderError::Texture(format!("`{}` is not in the scene's textures", $name))
            })?;
        $r.meshes
            .insert_texture(&$r.gpu.device, &$r.gpu.queue, $name, src, $image)?;
        #[cfg(all(feature = "shader-graph", feature = "print"))]
        if $r.custom_post.wants_texture($name) {
            $r.custom_post.set_extra_texture(
                &$r.gpu.device,
                &$r.gpu.queue,
                $name,
                $image.width,
                $image.height,
                &$image.data,
            );
            $r.sized = None;
        }
    };
}

impl Renderer {
    /// Create a headless renderer for `scene` on a new device.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn new(scene: &Scene) -> Result<Self, RenderError> {
        Ok(Self::with_gpu(Gpu::new()?, scene, Output::Headless))
    }

    /// Create a renderer for `scene` on an existing device.
    pub fn with_gpu(gpu: Gpu, scene: &Scene, output: Output) -> Self {
        // Everything below works on plain nodes: prefabs and repeats expanded.
        let scene = &*scene.expanded();
        let format = match output {
            Output::Headless => crate::OUTPUT_FORMAT,
            Output::View(f) => f,
        };
        let composite = CompositePass::new(&gpu.device, format);
        let evaluator = Evaluator::new(scene);
        let mut meshes = MeshPass::new(&gpu.device, &gpu.queue, gpu.sample_count(scene.post.msaa));
        #[cfg(feature = "gpu-skin")]
        if crate::skin_gpu::supported(&gpu.adapter, &gpu.device) {
            meshes.enable_gpu_skin(&gpu.device);
        }
        meshes.rebuild(&gpu.device, &gpu.queue, scene, evaluator.graph());
        meshes.set_lighting(scene, evaluator.graph());
        let mut sprites = SpritePass::new(
            &gpu.device,
            &gpu.queue,
            &meshes.frame_buf,
            meshes.shadow_view(),
            meshes.shadow_sampler(),
            #[cfg(all(feature = "ao", feature = "lit-particles"))]
            &composite.black,
            gpu.sample_count(scene.post.msaa),
        );
        sprites.rebuild(&gpu.device, &gpu.queue, scene, evaluator.graph());
        #[cfg(feature = "splat")]
        let splats = {
            let mut s =
                crate::splat::SplatPass::new(&gpu.device, gpu.sample_count(scene.post.msaa));
            s.rebuild(&gpu.device, &gpu.queue, scene, evaluator.graph());
            s
        };
        #[cfg(feature = "shader-graph")]
        let mut custom_post = CustomPostPassGpu::new(&gpu.device, composite.format);
        #[cfg(feature = "shader-graph")]
        {
            let passes = read_scene_post_passes(scene);
            custom_post.ensure(&gpu.device, &passes);
        }
        Self {
            output,
            sprites,
            #[cfg(feature = "splat")]
            splats,
            bloom: BloomPass::new(&gpu.device),
            #[cfg(feature = "shader-graph")]
            custom_post,
            evaluator,
            meshes,
            frame: FrameState::default(),
            trail_frame: FrameState::default(),
            settings: Settings {
                environment: scene.environment.clone(),
                post: scene.post.clone(),
                seed: scene.seed,
                fps: scene.canvas.fps,
                design_aspect: scene.canvas.width.max(1) as f32 / scene.canvas.height.max(1) as f32,
                camera: scene.camera.clone(),
                #[cfg(feature = "motion-graphics")]
                shots: scene.shots.clone(),
            },
            composite,
            sized: None,
            stats: FrameStats::default(),
            view_proj: Mat4::IDENTITY,
            post: PostUniform::zeroed(),
            dof: None,
            dof_params: DofParams::default(),
            dof_focus: None,
            #[cfg(feature = "motion-blur")]
            motion_blur: None,
            #[cfg(feature = "motion-blur")]
            motion_blur_params: crate::motion_blur::MotionBlurParams::default(),
            #[cfg(feature = "motion-blur")]
            shutter_frame: FrameState::default(),
            #[cfg(feature = "xr")]
            xr_view: None,
            #[cfg(feature = "film")]
            film: None,
            #[cfg(feature = "controlnet")]
            controlnet: None,
            #[cfg(feature = "controlnet")]
            cn_view: crate::controlnet::ControlNetView::Off,
            #[cfg(feature = "controlnet")]
            cn_opts: crate::controlnet::ControlNetOptions::default(),
            #[cfg(feature = "controlnet")]
            last_view: Mat4::IDENTITY,
            #[cfg(feature = "controlnet")]
            last_proj: Mat4::IDENTITY,
            #[cfg(feature = "controlnet")]
            last_cam_pos: glam::Vec3::ZERO,
            #[cfg(feature = "controlnet")]
            last_cam_target: glam::Vec3::ZERO,
            #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
            pt_scene: scene.clone(),
            gpu,
        }
        .with_focus(scene)
    }

    /// Resolve `post.dof.focus` to a node.
    fn with_focus(mut self, scene: &Scene) -> Self {
        self.resolve_focus(scene);
        #[cfg(feature = "film")]
        self.film_init(scene);
        self
    }

    fn resolve_focus(&mut self, scene: &Scene) {
        self.dof_focus = scene
            .post
            .dof
            .as_ref()
            .and_then(|d| d.focus.as_deref())
            .and_then(|id| self.evaluator.graph().index_of(id));
    }

    /// Depth of field runs: asked for, and the depth buffer can be read
    /// (WebGL2 cannot sample multisampled depth).
    fn dof_enabled(&self, samples: u32) -> bool {
        self.settings.post.dof.is_some()
            && (samples == 1 || self.gpu.adapter.get_info().backend != wgpu::Backend::Gl)
    }

    pub fn gpu(&self) -> &Gpu {
        &self.gpu
    }

    /// The scene's shots (for per-shot export settings like motion blur).
    #[cfg(feature = "motion-graphics")]
    pub fn shots(&self) -> &[motion_sdk_spec::Shot] {
        &self.settings.shots
    }

    pub fn stats(&self) -> FrameStats {
        self.stats
    }

    pub fn evaluator(&self) -> &Evaluator {
        &self.evaluator
    }

    /// Render from `view` (world to eye) through `projection` (right-handed,
    /// 0..1 depth) instead of the scene camera, as an XR headset's eye
    /// dictates (asymmetric frusta included); `None` returns to the scene
    /// camera.
    #[cfg(feature = "xr")]
    pub fn set_view(&mut self, view: Option<(Mat4, Mat4)>) {
        self.xr_view = view;
    }

    /// For delivering input events to state machines.
    pub fn evaluator_mut(&mut self) -> &mut Evaluator {
        &mut self.evaluator
    }

    /// Set (or with `None` clear) a morph target weight on the glTF model
    /// of graph node `node`, by target name or index, for this and later
    /// frames. Wins over `model.morph`, clips and the file; never touches
    /// the document. Cleared when the scene's structure changes.
    #[cfg(feature = "models")]
    pub fn set_morph_weight(
        &mut self,
        node: motion_sdk_core::graph::NodeIndex,
        target: &str,
        weight: Option<f32>,
    ) {
        self.meshes.set_morph_weight(node, target, weight);
    }

    /// Pose skinned and morphing glTF models on the GPU (a compute pass
    /// before the frame draws) where the device runs compute shaders, the
    /// default, or with `false` always on the CPU. Same pixels either way,
    /// within float rounding.
    #[cfg(feature = "gpu-skin")]
    pub fn set_gpu_skinning(&mut self, on: bool) {
        self.meshes.set_gpu_skin(on);
    }

    /// Whether glTF models are posed on the GPU: the device can and
    /// [`Renderer::set_gpu_skinning`] has not turned it off.
    #[cfg(feature = "gpu-skin")]
    pub fn gpu_skinning(&self) -> bool {
        self.meshes.gpu_skin()
    }

    /// Clear the live morph weights of one node, or of every node.
    #[cfg(feature = "models")]
    pub fn clear_morph_weights(&mut self, node: Option<motion_sdk_core::graph::NodeIndex>) {
        self.meshes.clear_morph_weights(node);
    }

    /// The interactive mesh node under a point of the last prepared frame,
    /// given in normalized canvas coordinates (`x` right, `y` down, 0..1).
    /// Hit-tests bounding spheres, nearest first.
    pub fn pick(&self, x: f32, y: f32) -> Option<motion_sdk_core::graph::NodeIndex> {
        let inv = self.view_proj.inverse();
        let ndc = glam::Vec2::new(x * 2.0 - 1.0, 1.0 - y * 2.0);
        let near = inv.project_point3(ndc.extend(0.0));
        let far = inv.project_point3(ndc.extend(1.0));
        let dir = (far - near).try_normalize()?;
        self.meshes
            .pick(&self.frame, near, dir)
            .map(|(node, _)| node)
    }

    /// Bit mask (see [`crate::text::font_index`]) of fonts the scene's text
    /// needs that are not loaded. Always 0 with `embedded-fonts`.
    pub fn missing_fonts(&self) -> u32 {
        self.sprites.missing_fonts()
    }

    /// Load a font at runtime and re-lay out text.
    pub fn load_font(
        &mut self,
        scene: &Scene,
        font: motion_sdk_spec::Font,
        data: Vec<u8>,
    ) -> Result<(), RenderError> {
        let scene = &*scene.expanded();
        self.sprites
            .atlas_mut()
            .insert_font(font, data)
            .map_err(|e| RenderError::Font(e.to_string()))?;
        self.sprites.rebuild(
            &self.gpu.device,
            &self.gpu.queue,
            scene,
            self.evaluator.graph(),
        );
        #[cfg(feature = "text3d")]
        {
            let fonts = self.sprites.atlas_mut().fonts().clone();
            self.meshes.set_fonts(fonts);
            self.meshes.rebuild(
                &self.gpu.device,
                &self.gpu.queue,
                scene,
                self.evaluator.graph(),
            );
        }
        Ok(())
    }

    /// Textures the scene's materials map that are not loaded yet, as
    /// `(name, src)`. Until loaded, those maps draw as plain colour.
    pub fn missing_textures(&self) -> Vec<(String, String)> {
        self.meshes
            .missing_textures()
            .map(|(n, s)| (n.to_string(), s.to_string()))
            .collect()
    }

    /// Edge in pixels texture `name` is stored at: 1024, or up to 4096 when
    /// it asks for a larger `size`. Loaders that resize images themselves
    /// (the browser) resize to this square.
    pub fn texture_edge(&self, name: &str) -> u32 {
        self.meshes.texture_edge(name)
    }

    /// Whether any mapped texture still needs [`Renderer::load_texture`].
    /// Allocation-free, for per-frame polling.
    pub fn has_missing_textures(&self) -> bool {
        self.meshes.missing_textures().next().is_some()
    }

    /// Load decoded RGBA8 pixels for texture `name` (see
    /// [`Renderer::missing_textures`]).
    pub fn load_texture(
        &mut self,
        scene: &Scene,
        name: &str,
        image: &Image,
    ) -> Result<(), RenderError> {
        let scene = &*scene.expanded();
        upload_texture!(self, scene, name, image);
        self.meshes.rebuild(
            &self.gpu.device,
            &self.gpu.queue,
            scene,
            self.evaluator.graph(),
        );
        #[cfg(feature = "film")]
        self.film_refresh();
        Ok(())
    }

    /// [`Renderer::load_texture`] without rebuilding the draw items, for
    /// loaders that insert many textures and rebuild once.
    #[cfg(not(target_arch = "wasm32"))]
    fn insert_texture(
        &mut self,
        scene: &Scene,
        name: &str,
        image: &Image,
    ) -> Result<(), RenderError> {
        upload_texture!(self, scene, name, image);
        Ok(())
    }

    /// Rebuild the draw items of the expanded `scene` after textures,
    /// models or clips arrived.
    #[cfg(any(
        not(target_arch = "wasm32"),
        feature = "models",
        feature = "controlnet"
    ))]
    #[inline(always)]
    fn refresh_meshes(&mut self, scene: &Scene) {
        self.meshes.rebuild(
            &self.gpu.device,
            &self.gpu.queue,
            scene,
            self.evaluator.graph(),
        );
        #[cfg(feature = "film")]
        self.film_refresh();
    }

    /// glTF models the scene uses that are not loaded yet (their `src`s).
    /// Until loaded, those nodes draw nothing.
    pub fn missing_models(&self) -> &[String] {
        self.meshes.missing_models()
    }

    /// Load a model from its `.glb` / `.gltf` bytes (see
    /// [`Renderer::missing_models`]). A `.gltf` whose buffers live in other
    /// files needs [`Renderer::load_models`] (native) to find them.
    #[cfg(feature = "models")]
    pub fn load_model(
        &mut self,
        scene: &Scene,
        src: &str,
        bytes: &[u8],
    ) -> Result<(), RenderError> {
        let mut no_files = |uri: &str| Err(format!("buffer `{uri}`: embed buffers (use .glb)"));
        let model = crate::model::Model::parse(bytes, &mut no_files).map_err(RenderError::Model)?;
        self.insert_model(scene, src, model);
        Ok(())
    }

    /// Without the `models` feature (the lean browser player), models
    /// cannot load: the loader picks the authoring bundle for them.
    #[cfg(not(feature = "models"))]
    pub fn load_model(&mut self, _: &Scene, src: &str, _: &[u8]) -> Result<(), RenderError> {
        Err(RenderError::Model(format!(
            "`{src}`: this bundle has no glTF import (load the authoring bundle)"
        )))
    }

    #[cfg(feature = "models")]
    /// Store an already parsed model for `src` (tests that tweak models).
    #[doc(hidden)]
    pub fn insert_model(&mut self, scene: &Scene, src: &str, model: crate::model::Model) {
        #[cfg(feature = "physics")]
        let collider_mesh = collider_mesh!(scene.expanded(), src, model);
        self.meshes.insert_model(src, model);
        #[cfg(feature = "physics")]
        if let Some(cm) = collider_mesh {
            self.evaluator.insert_collider_mesh(scene, src, cm);
        }
        self.refresh_meshes(&scene.expanded());
    }

    /// Load every missing model: data URIs, and files relative to `base`
    /// (the scene's folder), including a `.gltf`'s separate buffers.
    /// Returns one error per model that failed; those draw nothing.
    #[cfg(all(not(target_arch = "wasm32"), feature = "models"))]
    pub fn load_models(&mut self, scene: &Scene, base: &std::path::Path) -> Vec<RenderError> {
        use rayon::prelude::*;
        let mut errors = Vec::new();
        let missing = self.missing_models().to_vec();
        // Files are read and parsed in parallel; models are then inserted in
        // the scene's order and the draw items (and baked physics) rebuilt
        // once, not after every model.
        let parsed: Vec<Result<crate::model::Model, String>> = missing
            .par_iter()
            .map(|src| crate::model::Model::read(src, base))
            .collect();
        let expanded = scene.expanded();
        let mut changed = false;
        #[cfg(feature = "physics")]
        let mut colliders = Vec::new();
        for (src, model) in missing.iter().zip(parsed) {
            match model {
                Ok(model) => {
                    #[cfg(feature = "physics")]
                    if let Some(cm) = collider_mesh!(&*expanded, src, model) {
                        colliders.push((src.clone(), cm));
                    }
                    self.meshes.insert_model(src, model);
                    changed = true;
                }
                Err(m) => errors.push(RenderError::Model(format!("`{src}`: {m}"))),
            }
        }
        #[cfg(feature = "physics")]
        if !colliders.is_empty() {
            self.evaluator.insert_collider_meshes(scene, colliders);
        }
        #[cfg(feature = "controlnet")]
        for src in self.missing_bvhs().to_vec() {
            let err = |m: String| RenderError::Model(format!("`{src}`: {m}"));
            let path = base.join(src.trim());
            let text = match src.trim().strip_prefix("data:") {
                Some(rest) => rest
                    .split_once(";base64,")
                    .and_then(|(_, d)| crate::texture::base64(d))
                    .and_then(|b| String::from_utf8(b).ok())
                    .ok_or_else(|| "data URI is not valid UTF-8 base64".to_string()),
                None if src.starts_with("http://") || src.starts_with("https://") => {
                    Err("URLs load in the browser only; download the BVH and use a path".into())
                }
                None => {
                    std::fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))
                }
            };
            match text.map_err(err).and_then(|t| self.insert_bvh(&src, &t)) {
                Ok(()) => changed = true,
                Err(e) => errors.push(e),
            }
        }
        if changed {
            self.refresh_meshes(&expanded);
        }
        errors
    }

    /// BVH mocap files the scene's `bvh:` clips name that are not loaded yet.
    #[cfg(feature = "controlnet")]
    pub fn missing_bvhs(&self) -> &[String] {
        self.meshes.missing_bvhs()
    }

    /// Parse and register a `.bvh` mocap clip for `src` (see
    /// [`Renderer::missing_bvhs`]) and rebuild retargeted model clips.
    #[cfg(feature = "controlnet")]
    pub fn load_bvh(&mut self, scene: &Scene, src: &str, text: &str) -> Result<(), RenderError> {
        let clip = crate::mocap::parse_bvh(text)
            .map_err(|e| RenderError::Model(format!("`{src}`: {e}")))?;
        self.meshes.insert_bvh(src, clip);
        self.refresh_meshes(&scene.expanded());
        Ok(())
    }

    #[cfg(all(not(target_arch = "wasm32"), feature = "controlnet"))]
    fn insert_bvh(&mut self, src: &str, text: &str) -> Result<(), RenderError> {
        let clip = crate::mocap::parse_bvh(text)
            .map_err(|e| RenderError::Model(format!("`{src}`: {e}")))?;
        self.meshes.insert_bvh(src, clip);
        Ok(())
    }

    /// `.ply` / `.splat` files the scene's `splats` name that are not loaded
    /// yet (their `src`s). Until loaded, only the node's shapes draw.
    #[cfg(feature = "splat")]
    pub fn missing_splats(&self) -> &[String] {
        self.splats.missing()
    }

    /// Load a splat file's bytes for `src` (see [`Renderer::missing_splats`]).
    #[cfg(feature = "splat")]
    pub fn load_splat(
        &mut self,
        scene: &Scene,
        src: &str,
        bytes: &[u8],
    ) -> Result<(), RenderError> {
        self.splats
            .insert_file(src, bytes)
            .map_err(|m| RenderError::Splat(format!("`{src}`: {m}")))?;
        self.splats.rebuild(
            &self.gpu.device,
            &self.gpu.queue,
            &scene.expanded(),
            self.evaluator.graph(),
        );
        Ok(())
    }

    /// Load every missing splat file: data URIs, and files relative to
    /// `base` (the scene's folder). One error per file that failed.
    #[cfg(all(not(target_arch = "wasm32"), feature = "splat"))]
    pub fn load_splats(&mut self, scene: &Scene, base: &std::path::Path) -> Vec<RenderError> {
        let mut errors = Vec::new();
        for src in self.missing_splats().to_vec() {
            let path = base.join(src.trim());
            let bytes = match src.trim().strip_prefix("data:") {
                Some(rest) => rest
                    .split_once(";base64,")
                    .and_then(|(_, d)| crate::texture::base64(d))
                    .ok_or_else(|| "data URI is not base64".to_string()),
                None if src.starts_with("http://") || src.starts_with("https://") => {
                    Err("URLs load in the browser only; download the file and use a path".into())
                }
                None => std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display())),
            };
            match bytes {
                Ok(b) => {
                    if let Err(e) = self.load_splat(scene, &src, &b) {
                        errors.push(e);
                    }
                }
                Err(m) => errors.push(RenderError::Splat(format!("`{src}`: {m}"))),
            }
        }
        errors
    }

    fn splat_calls(&self) -> u32 {
        #[cfg(feature = "splat")]
        return self.splats.draw_calls();
        #[cfg(not(feature = "splat"))]
        0
    }

    /// Decode and load every missing texture: data URIs, and file paths
    /// relative to `base` (the scene's folder). Returns one error per
    /// texture that failed; those keep drawing as plain colour.
    #[cfg(not(target_arch = "wasm32"))]
    pub fn load_textures(&mut self, scene: &Scene, base: &std::path::Path) -> Vec<RenderError> {
        let mut errors = Vec::new();
        #[cfg(feature = "film")]
        if let Some(f) = self.film.as_mut() {
            f.base = Some(base.to_path_buf());
        }
        let missing = self.missing_textures();
        if missing.is_empty() {
            return errors;
        }
        let expanded = scene.expanded();
        let mut loaded = false;
        // Uploads keep the scene's order; the draw items are rebuilt once at
        // the end rather than after every texture.
        crate::texture::decode_each(&missing, base, |name, _, image| {
            match image.and_then(|img| self.insert_texture(&expanded, name, &img)) {
                Ok(()) => loaded = true,
                Err(RenderError::Texture(m)) => {
                    errors.push(RenderError::Texture(format!("`{name}`: {m}")))
                }
                Err(e) => errors.push(e),
            }
        });
        if loaded {
            self.refresh_meshes(&expanded);
        }
        errors
    }

    /// Apply a committed patch's change set.
    pub fn sync(&mut self, scene: &Scene, changes: &ChangeSet) {
        let changes = &*changes.for_expanded(scene);
        let scene = &*scene.expanded();
        self.evaluator.sync(scene, changes);
        #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
        {
            self.pt_scene = scene.clone();
        }
        if changes.dirty.contains(Dirty::ENVIRONMENT) {
            self.settings.environment = scene.environment.clone();
            self.settings.post = scene.post.clone();
            self.sized = None;
            #[cfg(feature = "shader-graph")]
            {
                let passes = read_scene_post_passes(scene);
                self.custom_post.ensure(&self.gpu.device, &passes);
            }
        }
        let d = changes.dirty;
        if d.intersects(Dirty::STRUCTURE | Dirty::ENVIRONMENT) {
            self.resolve_focus(scene);
        }
        // Node indices move with the structure, like transform overrides.
        #[cfg(feature = "models")]
        if d.contains(Dirty::STRUCTURE) {
            self.meshes.clear_morph_weights(None);
        }
        if d.intersects(Dirty::STRUCTURE | Dirty::GEOMETRY | Dirty::MATERIAL) {
            self.meshes.rebuild(
                &self.gpu.device,
                &self.gpu.queue,
                scene,
                self.evaluator.graph(),
            );
            self.sprites.rebuild(
                &self.gpu.device,
                &self.gpu.queue,
                scene,
                self.evaluator.graph(),
            );
            #[cfg(feature = "splat")]
            self.splats.rebuild(
                &self.gpu.device,
                &self.gpu.queue,
                scene,
                self.evaluator.graph(),
            );
        }
        if d.intersects(Dirty::LIGHTING | Dirty::ENVIRONMENT | Dirty::STRUCTURE) {
            self.meshes.set_lighting(scene, self.evaluator.graph());
        }
        if d.contains(Dirty::CAMERA) {
            self.settings.camera = scene.camera.clone();
            #[cfg(feature = "motion-graphics")]
            {
                self.settings.shots = scene.shots.clone();
            }
        }
        self.settings.seed = scene.seed;
        self.settings.fps = scene.canvas.fps;
        self.settings.design_aspect =
            scene.canvas.width.max(1) as f32 / scene.canvas.height.max(1) as f32;
        #[cfg(feature = "film")]
        self.film_sync(scene);
    }

    /// Size of the scene targets for an output of `w` x `h`: the output
    /// itself, or a pixel-art frame's supersampled art grid.
    fn scene_size(&self, w: u32, h: u32) -> (u32, u32) {
        #[cfg(feature = "stylise")]
        if let Some((gx, gy, ss)) = pixel_grid(&self.settings.post, w, h) {
            return (gx * ss, gy * ss);
        }
        (w, h)
    }

    fn ensure_size(&mut self, w: u32, h: u32) {
        let samples = self.gpu.sample_count(self.settings.post.msaa);
        #[cfg(feature = "stylise")]
        let overlay = self.meshes.has_overlay() || self.sprites.has_overlay();
        #[cfg(not(feature = "stylise"))]
        let overlay = false;
        #[cfg(feature = "stylise")]
        let grid = pixel_grid(&self.settings.post, w, h);
        let light = self.meshes.has_light();
        #[cfg(all(feature = "ao", feature = "lit-particles"))]
        let has_lit = self.sprites.has_lit();
        let ok = self.sized.as_ref().is_some_and(|s| {
            #[cfg(feature = "stylise")]
            let same = s.targets.overlay.is_some() == overlay && s.grid == grid;
            #[cfg(not(feature = "stylise"))]
            let same = !overlay;
            #[cfg(all(feature = "ao", feature = "lit-particles"))]
            let same_lit = s.targets.lit.is_some() == (s.targets.gbuf.is_some() && has_lit);
            #[cfg(not(all(feature = "ao", feature = "lit-particles")))]
            let same_lit = true;
            s.targets.width == w
                && s.targets.height == h
                && s.targets.samples == samples
                && s.targets.light.is_some() == light
                && same
                && same_lit
        });
        if !ok {
            let (sw, sh) = self.scene_size(w, h);
            self.meshes.ensure_samples(&self.gpu.device, samples);
            self.sprites.ensure_samples(&self.gpu.device, samples);
            #[cfg(feature = "splat")]
            self.splats.ensure_samples(&self.gpu.device, samples);
            let dof_on = self.dof_enabled(samples);
            #[cfg(feature = "ao")]
            let gbuf_on = {
                let p = &self.settings.post;
                let on =
                    p.ao.as_ref()
                        .is_some_and(|a| a.strength > 0.0 || a.contact_shadows > 0.0);
                #[cfg(feature = "print")]
                let on = on || {
                    let sty_needs = |s: &motion_sdk_spec::Stylise| {
                        (s.ink > 0.0 && s.ink_mode != motion_sdk_spec::InkMode::Luma)
                            || (s.halftone > 0.0
                                && s.halftone_mode == motion_sdk_spec::HalftoneMode::Object)
                    };
                    let sty = p.stylise.as_ref().is_some_and(sty_needs)
                        || self
                            .settings
                            .shots
                            .iter()
                            .any(|sh| sh.stylise.as_ref().is_some_and(sty_needs));
                    let pix = p
                        .pixel_art
                        .as_ref()
                        .is_some_and(|pa| pa.depth_contour > 0.0);
                    #[cfg(feature = "shader-graph")]
                    let cp = self.custom_post.needs_gbuf();
                    #[cfg(not(feature = "shader-graph"))]
                    let cp = false;
                    sty || pix || cp
                };
                on
            };
            #[cfg(feature = "ao")]
            if gbuf_on {
                self.meshes.ensure_gbuf(&self.gpu.device);
            }
            #[cfg(feature = "print")]
            let post_stage_fmt = {
                #[cfg(feature = "shader-graph")]
                {
                    self.custom_post
                        .has_post_stage()
                        .then_some(self.composite.format)
                }
                #[cfg(not(feature = "shader-graph"))]
                {
                    None
                }
            };
            #[cfg(feature = "stylise")]
            if grid.is_some() && self.composite.blit.is_none() {
                self.composite.blit = Some(BlitPass::new(&self.gpu.device, self.composite.format));
            }
            let targets = Targets::new(
                &self.gpu.device,
                TargetSpec {
                    size: (w, h),
                    scene: (sw, sh),
                    samples,
                    headless: self.output == Output::Headless,
                    depth_sampled: dof_on,
                    light,
                    #[cfg(feature = "stylise")]
                    overlay,
                    #[cfg(feature = "stylise")]
                    art: grid.map(|(gx, gy, _)| ((gx, gy), self.composite.format)),
                    #[cfg(feature = "ao")]
                    gbuf: gbuf_on,
                    #[cfg(all(feature = "ao", feature = "lit-particles"))]
                    lit: gbuf_on && has_lit,
                    #[cfg(feature = "print")]
                    post_stage: post_stage_fmt,
                },
            );
            let p = &self.settings.post;
            let bloom = (p.bloom > 0.0 || p.mist > 0.0)
                .then(|| self.bloom.targets(&self.gpu.device, &targets.hdr, sw, sh));
            let bloom_view = bloom.as_ref().map_or(&self.composite.black, |b| &b.out);
            #[cfg(feature = "ao")]
            let gbuf_views = targets.gbuf.as_ref().map(|(gn, gl, _)| (gn, gl));
            #[cfg(all(feature = "ao", feature = "lit-particles"))]
            self.sprites.set_depth_view(
                &self.gpu.device,
                gbuf_views.map_or(&self.composite.black, |(_, gl)| gl),
            );
            #[cfg(feature = "shader-graph")]
            let custom_post = self.custom_post.targets(
                &self.gpu.device,
                &targets.hdr,
                (sw, sh),
                #[cfg(feature = "print")]
                targets.post_stage.as_ref(),
                #[cfg(feature = "print")]
                (w, h),
                #[cfg(feature = "print")]
                gbuf_views,
            );
            #[cfg(feature = "shader-graph")]
            let hdr_for_composite = custom_post
                .as_ref()
                .and_then(|c| c.hdr_out.as_ref())
                .unwrap_or(&targets.hdr);
            #[cfg(not(feature = "shader-graph"))]
            let hdr_for_composite = &targets.hdr;
            let dof = dof_on.then(|| {
                let ms = samples > 1;
                if self.dof.as_ref().is_none_or(|d| d.multisampled() != ms) {
                    self.dof = Some(DofPass::new(&self.gpu.device, ms));
                }
                self.dof.as_ref().unwrap().targets(
                    &self.gpu.device,
                    &targets.hdr,
                    &targets.depth,
                    sw,
                    sh,
                )
            });
            #[cfg(feature = "motion-blur")]
            let motion_blur = p.motion_blur.is_some().then(|| {
                let gpu = &self.gpu;
                self.motion_blur
                    .get_or_insert_with(|| crate::motion_blur::MotionBlurPass::new(gpu))
                    .targets(&gpu.device, &targets.hdr, sw, sh)
            });
            #[cfg(not(feature = "motion-blur"))]
            let _motion_blur: Option<()> = None;
            #[cfg(feature = "motion-blur")]
            let hdr_view = motion_blur
                .as_ref()
                .map_or(hdr_for_composite, |mb| &mb.blurred);
            #[cfg(not(feature = "motion-blur"))]
            let hdr_view = hdr_for_composite;
            let composite_group = self.composite.bind_group(
                &self.gpu.device,
                hdr_view,
                bloom_view,
                dof.as_ref(),
                #[cfg(feature = "stylise")]
                targets.overlay.as_ref().map(|o| &o.1),
                targets.light.as_ref().map(|o| &o.1),
                #[cfg(feature = "ao")]
                gbuf_views,
                #[cfg(all(feature = "ao", feature = "lit-particles"))]
                targets.lit.as_ref().map(|o| &o.1),
            );
            #[cfg(feature = "stylise")]
            let blit_group = match (&targets.art, &self.composite.blit) {
                (Some(art), Some(blit)) => Some(blit.group(&self.gpu.device, art)),
                _ => None,
            };
            self.sized = Some(SizedState {
                targets,
                #[cfg(feature = "stylise")]
                grid,
                #[cfg(feature = "stylise")]
                blit_group,
                bloom,
                #[cfg(feature = "shader-graph")]
                custom_post,
                dof,
                #[cfg(feature = "motion-blur")]
                motion_blur,
                composite_group,
            });
        }
    }

    /// CPU work for a frame: evaluate the scene at `t` and fill GPU upload
    /// buffers. Allocation-free after the first frame at a given size.
    pub fn prepare(&mut self, t: f64, opts: RenderOptions) -> FrameStats {
        self.ensure_size(opts.width, opts.height);
        // Water reflects a half-size mirrored render of the scene.
        let (sw, sh) = self.scene_size(opts.width, opts.height);
        self.meshes
            .ensure_reflection(&self.gpu.device, sw / 2, sh / 2);
        let stats = self.prepare_cpu(t, opts);
        let key = self.composite_key();
        self.composite.ensure(&self.gpu.device, key);
        self.meshes.ensure_specialized(&self.gpu.device);
        self.upload();
        stats
    }

    /// Composite effects this frame needs. Effects that can switch on during
    /// playback (shot transitions, per-shot stylise) count as on for the
    /// whole scene, so playback never stalls on a shader compile.
    fn composite_key(&self) -> u32 {
        let p = &self.post;
        let mut key = 0;
        let mut set = |bit: u32, on: bool| {
            if on {
                key |= bit;
            }
        };
        set(fx::CA, p.fx[0] > 0.0);
        set(fx::DOF, p.extra[0] > 0.5);
        set(fx::BLOOM, p.tm[1] != 0.0);
        set(fx::GRADE, p.extra[1] > 0.5);
        set(fx::VIGNETTE, p.tm[2] != 0.0);
        set(fx::GRAIN, p.tm[3] > 0.0);
        set(fx::LEGACY, p.fx[3] > 0.5);
        let kind = (p.bg_params[0] + 0.5) as i32;
        set(fx::SKY, kind == 4);
        set(fx::GRADIENT, kind == 1 || kind == 2);
        let mode = (p.tm[0] + 0.5) as i32;
        set(fx::NEUTRAL, mode == 1);
        set(fx::ACES, mode == 2);
        set(fx::AGX, mode == 3);
        set(
            fx::LIGHT,
            self.sized
                .as_ref()
                .is_some_and(|s| s.targets.light.is_some()),
        );
        #[cfg(feature = "ao")]
        set(fx::AO, p.prt[15][0] > 0.001 || p.prt[16][3] > 0.001);
        #[cfg(feature = "motion-graphics")]
        set(
            fx::TRANSITION,
            p.trans[0] > 0.0 || self.settings.shots.iter().any(|s| s.transition.is_some()),
        );
        #[cfg(feature = "stylise")]
        {
            let shots = &self.settings.shots;
            let post = &self.settings.post;
            let stylise = post.stylise.is_some() || shots.iter().any(|s| s.stylise.is_some());
            set(fx::STYLISE, stylise || p.sty[3][3] >= 0.5);
            set(fx::BOIL, stylise || p.sty[3][1] > 0.0);
            set(fx::PIXEL, p.pix[0][1] > 0.0);
            let rays = post.rays.is_some() || shots.iter().any(|s| s.rays.is_some());
            set(fx::RAYS, rays || p.sty[5][2] > 0.0);
            set(
                fx::OVERLAY,
                self.sized
                    .as_ref()
                    .is_some_and(|s| s.targets.overlay.is_some()),
            );
        }
        key
    }

    /// The CPU half of [`Renderer::prepare`]: evaluation, culling, batching,
    /// text animation and particles, without GPU uploads. Allocation-free
    /// once the scene has been prepared at this size.
    pub fn prepare_cpu(&mut self, t: f64, opts: RenderOptions) -> FrameStats {
        self.evaluator.evaluate_into(t, &mut self.frame);
        if let Some(span) = self.sprites.trail_span() {
            self.sprites.record_trail(0, &self.frame);
            for j in 1..=crate::sprites::TRAIL_SAMPLES {
                let tj = t - span * j as f64 / crate::sprites::TRAIL_SAMPLES as f64;
                self.evaluator.evaluate_past_into(tj, &mut self.trail_frame);
                self.sprites.record_trail(j, &self.trail_frame);
            }
        }
        // Ambient time (grain, animated materials) repeats with a looping
        // timeline so the frame after the last matches the first.
        let ambient = self.evaluator.loop_period().map_or(t, |p| t.rem_euclid(p));
        self.post = self.post_uniform(ambient, opts);
        // Materials and particles run on the shot's (remapped) time.
        #[cfg(feature = "film")]
        let (t, ambient) = match self.film {
            Some(_) => {
                let c = self.frame.time;
                (
                    c,
                    self.evaluator.loop_period().map_or(c, |p| c.rem_euclid(p)),
                )
            }
            None => (t, ambient),
        };
        let aspect = opts.width as f32 / opts.height as f32;
        let mut cam = self
            .frame
            .camera
            .unwrap_or_else(|| CameraState::from_spec(&self.settings.camera));
        if opts.framing == Framing::Contain {
            cam.fov = cam.contain_fov(self.settings.design_aspect, aspect);
        }
        #[cfg(not(feature = "xr"))]
        let view_proj: Mat4 = cam.projection(aspect) * cam.view();
        #[cfg(feature = "xr")]
        let view_proj: Mat4 = match self.xr_view {
            Some((view, proj)) => {
                let eye = view.inverse();
                cam.position = eye.w_axis.truncate();
                cam.target = cam.position - eye.z_axis.truncate();
                cam.up = eye.y_axis.truncate();
                proj * view
            }
            None => cam.projection(aspect) * cam.view(),
        };
        self.view_proj = view_proj;
        #[cfg(feature = "controlnet")]
        {
            #[cfg(feature = "xr")]
            let (cv, cp) = match self.xr_view {
                Some((v, p)) => (v, p),
                None => (cam.view(), cam.projection(aspect)),
            };
            #[cfg(not(feature = "xr"))]
            let (cv, cp) = (cam.view(), cam.projection(aspect));
            self.last_view = cv;
            self.last_proj = cp;
            self.last_cam_pos = cam.position;
            self.last_cam_target = cam.target;
        }
        #[cfg(feature = "splat")]
        {
            #[cfg(feature = "xr")]
            let vp = match self.xr_view {
                Some((v, p)) => (v, p),
                None => (cam.view(), cam.projection(aspect)),
            };
            #[cfg(not(feature = "xr"))]
            let vp = (cam.view(), cam.projection(aspect));
            let (sw, sh) = self.scene_size(opts.width, opts.height);
            self.splats.build(&self.frame, vp.0, vp.1, [sw, sh]);
        }
        self.post.inv_vp = view_proj.inverse().to_cols_array_2d();
        self.post.cam[..3].copy_from_slice(&cam.position.to_array());
        #[cfg(feature = "ao")]
        {
            let fwd = (cam.target - cam.position).normalize_or(glam::Vec3::NEG_Z);
            let is_ortho = cam.projection != motion_sdk_core::camera::Projection::Perspective;
            let h = self.scene_size(opts.width, opts.height).1 as f32;
            let focal_px = if is_ortho {
                h / cam.ortho_height.max(1e-3)
            } else {
                0.5 * h / (cam.fov.to_radians() * 0.5).tan().max(1e-3)
            };
            self.post.prt[17] = [fwd.x, fwd.y, fwd.z, if is_ortho { 1.0 } else { 0.0 }];
            self.post.prt[18][1] = focal_px;
            let vp_cols = view_proj.to_cols_array_2d();
            self.post.prt[19] = vp_cols[0];
            self.post.prt[20] = vp_cols[1];
            self.post.prt[21] = vp_cols[2];
            self.post.prt[22] = vp_cols[3];
        }
        if let Some(d) = &self.settings.post.dof {
            let forward = (cam.target - cam.position).normalize_or(glam::Vec3::NEG_Z);
            let focus = self
                .dof_focus
                .and_then(|i| self.frame.world.get(i as usize))
                .map_or(d.distance, |m| {
                    (m.w_axis.truncate() - cam.position).dot(forward).max(0.01)
                });
            let h = self.scene_size(opts.width, opts.height).1 as f32;
            let perspective = cam.projection == motion_sdk_core::camera::Projection::Perspective;
            // Orthographic (2D): blur grows with the depth gap itself, about
            // a pixel per world unit per frame-height pixel over 2 x aperture,
            // so pushing a background group back (transform z) softens it.
            let scale = if perspective {
                crate::dof::coc_scale(cam.fov, d.aperture, focus, h)
            } else {
                h / cam.ortho_height.max(1e-3) / (2.0 * d.aperture.max(0.1))
            };
            #[cfg(feature = "print")]
            let (tilt_mode, tilt_c, tilt_d, focus_world) = if let Some(pn) = d.plane_normal {
                let n = glam::Vec3::from_array(pn).normalize_or(glam::Vec3::Y);
                let fp = self
                    .dof_focus
                    .and_then(|i| self.frame.world.get(i as usize))
                    .map_or(cam.position + forward * focus, |m| m.w_axis.truncate());
                (2.0, [0.0; 4], [n.x, n.y, n.z, 0.0], [fp.x, fp.y, fp.z, 0.0])
            } else if d.tilt[0] != 0.0 || d.tilt[1] != 0.0 {
                (
                    1.0,
                    [d.tilt[0], d.tilt[1], d.tilt_center[0], d.tilt_center[1]],
                    [0.0; 4],
                    [0.0; 4],
                )
            } else {
                (0.0, [0.0; 4], [0.0; 4], [0.0; 4])
            };
            self.dof_params = DofParams {
                a: [
                    cam.depth_near(),
                    cam.far,
                    if perspective { 1.0 } else { 0.0 },
                    scale,
                ],
                b: [focus, (d.max_blur * h).max(0.0), d.range.max(0.0), {
                    #[cfg(feature = "print")]
                    {
                        tilt_mode
                    }
                    #[cfg(not(feature = "print"))]
                    {
                        0.0
                    }
                }],
                #[cfg(feature = "print")]
                c: tilt_c,
                #[cfg(feature = "print")]
                d: tilt_d,
                #[cfg(feature = "print")]
                focus_world,
                #[cfg(feature = "print")]
                inv_vp: view_proj.inverse().to_cols_array_2d(),
            };
        }
        #[cfg(feature = "motion-blur")]
        match &self.settings.post.motion_blur {
            Some(mb) => {
                let (w, h) = self.scene_size(opts.width, opts.height);
                self.evaluator.evaluate_shutter_into(
                    self.frame.time - crate::motion_blur::SHUTTER_DT,
                    &mut self.shutter_frame,
                );
                let mut prev = self
                    .shutter_frame
                    .camera
                    .unwrap_or_else(|| CameraState::from_spec(&self.settings.camera));
                if opts.framing == Framing::Contain {
                    prev.fov = prev.contain_fov(self.settings.design_aspect, aspect);
                }
                #[cfg(feature = "xr")]
                let prev_vp = match self.xr_view {
                    Some(_) => view_proj,
                    None => prev.projection(aspect) * prev.view(),
                };
                #[cfg(not(feature = "xr"))]
                let prev_vp = prev.projection(aspect) * prev.view();
                self.meshes.set_prev_world(&self.shutter_frame.world);
                self.motion_blur_params = crate::motion_blur::MotionBlurParams {
                    a: [
                        mb.shutter,
                        mb.samples.clamp(5, 40) as f32,
                        1.0 / w as f32,
                        1.0 / h as f32,
                    ],
                    view_proj: view_proj.to_cols_array_2d(),
                    prev_view_proj: prev_vp.to_cols_array_2d(),
                };
            }
            None => self.meshes.set_prev_world(&[]),
        }
        let (draw_calls, instances, culled) = self.meshes.build(
            &self.frame,
            view_proj,
            cam.position,
            cam.position.distance(cam.target),
            ambient as f32,
        );
        let (sw, sh) = self.scene_size(opts.width, opts.height);
        let inv_size = [1.0 / sw as f32, 1.0 / sh as f32];
        let mirror = self.meshes.water_level().map(|y| {
            // Reflect the world about the water plane, then flip clip-space x
            // so triangles keep their winding (the water samples at 1 - u).
            let reflect = Mat4::from_cols_array(&[
                1.0,
                0.0,
                0.0,
                0.0,
                0.0,
                -1.0,
                0.0,
                0.0,
                0.0,
                0.0,
                1.0,
                0.0,
                0.0,
                2.0 * y,
                0.0,
                1.0,
            ]);
            let flip = Mat4::from_scale(glam::Vec3::new(-1.0, 1.0, 1.0));
            let p = cam.position;
            (
                flip * view_proj * reflect,
                glam::Vec3::new(p.x, 2.0 * y - p.y, p.z),
            )
        });
        self.meshes.set_mirror(inv_size, mirror);
        let (text_nodes, particles) = self.sprites.build(&self.frame, t, cam.position);
        self.stats = FrameStats {
            draw_calls: draw_calls + self.sprites.draw_calls() + self.splat_calls(),
            instances,
            culled,
            particles,
            text_nodes,
        };
        self.stats
    }

    fn upload(&self) {
        let q = &self.gpu.queue;
        q.write_buffer(&self.composite.uniform, 0, bytemuck::bytes_of(&self.post));
        let p = &self.settings.post;
        let bloom = BloomParams {
            a: [
                p.bloom_threshold,
                0.25 * p.bloom_threshold + 1e-3,
                p.bloom,
                p.mist,
            ],
            b: [p.bloom_radius, p.exposure.exp2(), 0.0, 0.0],
        };
        q.write_buffer(&self.bloom.params, 0, bytemuck::bytes_of(&bloom));
        if let Some(dof) = &self.dof {
            q.write_buffer(&dof.params, 0, bytemuck::bytes_of(&self.dof_params));
        }
        #[cfg(feature = "motion-blur")]
        if let Some(mb) = &self.motion_blur {
            mb.write_params(q, &self.motion_blur_params);
        }
        #[cfg(all(feature = "shader-graph", feature = "print"))]
        if let Some(s) = &self.sized {
            let (sw, sh) = self.scene_size(s.targets.width, s.targets.height);
            self.custom_post.update_uniforms(
                q,
                self.post.cam[3],
                self.post.fx[2],
                self.post.fx[1],
                (sw, sh),
                (s.targets.width, s.targets.height),
            );
        }
        self.meshes.upload(q);
        self.sprites.upload(q);
        #[cfg(feature = "splat")]
        {
            let f = &self.meshes.frame;
            let fog = [f.fog_color[0], f.fog_color[1], f.fog_color[2], f.env[2]];
            self.splats.upload(q, fog, f.fog_color[3]);
        }
    }

    fn post_uniform(&self, t: f64, opts: RenderOptions) -> PostUniform {
        let env = &self.settings.environment;
        let p = &self.settings.post;
        let c = |c: motion_sdk_spec::Color| [c.r, c.g, c.b, c.a];
        let aspect = opts.width as f32 / opts.height as f32;
        let (a, b, params) = match &env.background {
            Background::Solid(col) => (c(*col), c(*col), [0.0, 0.0, aspect, 0.0]),
            Background::LinearGradient { from, to, angle } => {
                (c(*from), c(*to), [1.0, angle.to_radians(), aspect, 0.0])
            }
            Background::RadialGradient { inner, outer } => {
                (c(*inner), c(*outer), [2.0, 0.0, aspect, 0.0])
            }
            Background::Transparent => ([0.0; 4], [0.0; 4], [3.0, 0.0, aspect, 0.0]),
            Background::Sky(_) => ([0.0; 4], [0.0; 4], [4.0, 0.0, aspect, 0.0]),
        };
        let sky = match &env.background {
            Background::Sky(sky) => sky_uniform(sky, self.settings.seed),
            _ => [[0.0; 4]; 11],
        };
        let tm = match p.tone_mapping {
            ToneMapping::None => 0.0,
            ToneMapping::Neutral => 1.0,
            ToneMapping::Aces => 2.0,
            ToneMapping::Agx => 3.0,
            #[cfg(feature = "print")]
            ToneMapping::Filmic => 4.0,
            #[cfg(feature = "print")]
            ToneMapping::Reinhard => 5.0,
        };
        let frame = (t * self.settings.fps as f64).floor() as f32;
        let legacy = p.color_management == motion_sdk_spec::ColorManagement::Legacy;
        let lin = |c: Option<motion_sdk_spec::Color>| {
            let [r, g, b, _] = c.map_or([1.0; 4], |c| crate::working(c, legacy));
            [r, g, b]
        };
        let (grade, grade_on) = match &p.grade {
            Some(g) => {
                let [sr, sg, sb] = lin(g.shadows);
                let [hr, hg, hb] = lin(g.highlights);
                (
                    [
                        [g.contrast, g.saturation, g.temperature, g.tint],
                        [sr, sg, sb, g.split],
                        [hr, hg, hb, 0.0],
                    ],
                    1.0,
                )
            }
            None => ([[0.0; 4]; 3], 0.0),
        };
        #[allow(unused_mut)]
        let (mut trans, mut trans_color) = ([0.0; 4], [0.0; 4]);
        #[cfg(feature = "motion-graphics")]
        if let Some(([kind, k, angle], col)) =
            motion_sdk_spec::shot::transition_at(&self.settings.shots, t)
        {
            trans = [kind, k, angle, 0.0];
            trans_color = crate::working(col, legacy);
        }
        let dof_on = self.sized.as_ref().is_some_and(|s| s.dof.is_some());
        let bloom_on = p.bloom > 0.0 || p.mist > 0.0;
        PostUniform {
            #[cfg(feature = "stylise")]
            sty: stylise_uniform(p, &self.settings.shots, t, legacy),
            #[cfg(not(feature = "stylise"))]
            sty: [[0.0; 4]; 9],
            #[cfg(feature = "stylise")]
            pix: pixel_uniform(p, legacy),
            #[cfg(not(feature = "stylise"))]
            pix: [[0.0; 4]; 66],
            #[cfg(feature = "ao")]
            prt: {
                let u = ao_uniform(p, self.meshes.primary_light_dir());
                #[cfg(feature = "print")]
                let u = print_uniform(u, p, &self.settings.shots, t, legacy);
                u
            },
            trans,
            trans_color,
            grade,
            extra: [
                if dof_on { 1.0 } else { 0.0 },
                grade_on,
                p.exposure.exp2(),
                0.0,
            ],
            bg_a: a,
            bg_b: b,
            bg_params: params,
            // Bloom strength is applied in the prefilter.
            tm: [tm, if bloom_on { 1.0 } else { 0.0 }, p.vignette, p.grain],
            fx: [
                p.chromatic_aberration,
                (self.settings.seed % 9973) as f32,
                frame % 4096.0,
                if p.color_management == motion_sdk_spec::ColorManagement::Legacy {
                    1.0
                } else {
                    0.0
                },
            ],
            size: {
                // The composite runs at the art grid on pixel-art frames.
                #[cfg(feature = "stylise")]
                let (w, h) = pixel_grid(p, opts.width, opts.height)
                    .map_or((opts.width, opts.height), |(gx, gy, _)| (gx, gy));
                #[cfg(not(feature = "stylise"))]
                let (w, h) = (opts.width, opts.height);
                [w as f32, h as f32, 1.0 / w as f32, 1.0 / h as f32]
            },
            inv_vp: Mat4::IDENTITY.to_cols_array_2d(),
            cam: [0.0, 0.0, 0.0, t as f32],
            sky,
        }
    }

    /// Record and submit the GPU work for the prepared frame, including the
    /// copy into the readback buffer.
    pub fn encode(&mut self) -> wgpu::SubmissionIndex {
        let commands = self.encode_commands();
        self.gpu.queue.submit(Some(commands))
    }

    /// Record (without submitting) the command buffer for the prepared frame,
    /// including the copy into the readback buffer. Headless output only.
    pub fn encode_commands(&mut self) -> wgpu::CommandBuffer {
        let sized = self.sized.as_ref().expect("prepare() first");
        let t = &sized.targets;
        let out = t.output.as_ref().expect("headless output");
        let mut enc = self
            .gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });
        self.record(&mut enc, &out.view);
        enc.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &out.texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &out.readback,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(out.padded_row),
                    rows_per_image: Some(t.height),
                },
            },
            wgpu::Extent3d {
                width: t.width,
                height: t.height,
                depth_or_array_layers: 1,
            },
        );
        enc.finish()
    }

    /// Record the prepared frame into `view` (for example a canvas surface
    /// texture of the [`Output::View`] format, sized like the frame).
    pub fn encode_to_view(&mut self, view: &wgpu::TextureView) -> wgpu::CommandBuffer {
        let mut enc = self
            .gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });
        #[cfg(feature = "controlnet")]
        if self.cn_view != crate::controlnet::ControlNetView::Off {
            self.record_controlnet_to_view(&mut enc, view);
            return enc.finish();
        }
        self.record(&mut enc, view);
        enc.finish()
    }

    /// Select which ControlNet view is presented onto an interactive surface
    /// (`Off` restores normal PBR/stylised output).
    #[cfg(feature = "controlnet")]
    pub fn set_controlnet_view(&mut self, view: crate::controlnet::ControlNetView) {
        self.cn_view = view;
    }

    /// Current ControlNet surface presentation view.
    #[cfg(feature = "controlnet")]
    pub fn controlnet_view(&self) -> crate::controlnet::ControlNetView {
        self.cn_view
    }

    /// Set the studio clay cyclorama lighting mood for ControlNet passes.
    #[cfg(feature = "controlnet")]
    pub fn set_controlnet_mood(&mut self, mood: crate::controlnet::ClayMood) {
        self.cn_opts.mood = mood;
    }

    /// Set all ControlNet rendering options (mood, gutter, optional manual depth bounds).
    #[cfg(feature = "controlnet")]
    pub fn set_controlnet_options(&mut self, opts: crate::controlnet::ControlNetOptions) {
        self.cn_opts = opts;
    }

    /// Render all four synchronized ControlNet passes (clay, adaptive depth,
    /// camera-space normal, and OpenPose skeleton) at time `t` headlessly.
    #[cfg(all(not(target_arch = "wasm32"), feature = "controlnet"))]
    pub fn render_controlnet(
        &mut self,
        t: f64,
        opts: RenderOptions,
        cn_opts: &crate::controlnet::ControlNetOptions,
    ) -> Result<crate::controlnet::ControlNetFrame, RenderError> {
        let width = opts.width.max(1);
        let height = opts.height.max(1);
        self.prepare(t, opts);

        let (actors, bounds) = self.controlnet_scene(cn_opts);
        let pose = crate::controlnet::render_pose_frame(
            &actors,
            self.last_view,
            self.last_proj,
            width,
            height,
        );
        let keypoints = crate::controlnet::project_keypoints(
            &actors,
            self.last_view,
            self.last_proj,
            width,
            height,
        );

        let mut enc = self
            .gpu
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("controlnet frame"),
            });
        self.meshes.encode_skin(&mut enc);
        self.meshes.encode_shadow(&mut enc);

        let cn_pass = self
            .controlnet
            .get_or_insert_with(|| crate::controlnet::pass::ControlNetPass::new(&self.gpu));
        cn_pass.encode_mrt(
            &self.gpu,
            &mut enc,
            width,
            height,
            self.last_view,
            self.last_proj,
            self.last_cam_pos,
            &bounds,
            &actors,
            &self.meshes,
            cn_opts,
        );
        self.gpu.queue.submit([enc.finish()]);
        let (clay, depth, normal) = cn_pass.readback_mrt(&self.gpu);
        Ok(crate::controlnet::ControlNetFrame {
            clay,
            depth,
            normal,
            pose,
            keypoints,
        })
    }

    /// This frame's humanoid actors and the depth ranges fitted to them,
    /// with `cn_opts`' manual near/span applied to the band they control.
    #[cfg(feature = "controlnet")]
    fn controlnet_scene(
        &mut self,
        cn_opts: &crate::controlnet::ControlNetOptions,
    ) -> (
        Vec<crate::controlnet::ActorPose>,
        crate::controlnet::DepthBounds,
    ) {
        use crate::controlnet::DepthMode;
        let actors = self
            .meshes
            .collect_humanoid_actors(self.evaluator.graph(), &self.frame);
        let set = self.meshes.opaque_set_bounds();
        let mut b = crate::controlnet::auto_depth_bounds(
            self.last_view,
            self.last_proj,
            &set,
            &actors,
            self.last_cam_pos,
            self.last_cam_target,
        );
        let (near, span) = match cn_opts.depth_mode {
            DepthMode::Matte => (&mut b.actor_near, &mut b.actor_span),
            DepthMode::Raw => (&mut b.scene_near, &mut b.scene_span),
        };
        if let Some(n) = cn_opts.depth_near {
            *near = n.max(0.01);
        }
        if let Some(s) = cn_opts.depth_span {
            *span = s.max(0.1);
        }
        (actors, b)
    }

    #[cfg(feature = "controlnet")]
    fn record_controlnet_to_view(
        &mut self,
        enc: &mut wgpu::CommandEncoder,
        target: &wgpu::TextureView,
    ) {
        let sized = self.sized.as_ref().expect("prepare() first");
        let width = sized.targets.width.max(1);
        let height = sized.targets.height.max(1);
        let format = match self.output {
            Output::Headless => crate::OUTPUT_FORMAT,
            Output::View(f) => f,
        };

        let cn_opts = self.cn_opts;
        let (actors, bounds) = self.controlnet_scene(&cn_opts);

        self.meshes.encode_skin(enc);
        self.meshes.encode_shadow(enc);

        let cn_pass = self
            .controlnet
            .get_or_insert_with(|| crate::controlnet::pass::ControlNetPass::new(&self.gpu));
        cn_pass.encode_mrt(
            &self.gpu,
            enc,
            width,
            height,
            self.last_view,
            self.last_proj,
            self.last_cam_pos,
            &bounds,
            &actors,
            &self.meshes,
            &cn_opts,
        );

        if matches!(
            self.cn_view,
            crate::controlnet::ControlNetView::Quad | crate::controlnet::ControlNetView::Pose
        ) {
            let pose = crate::controlnet::render_pose_frame(
                &actors,
                self.last_view,
                self.last_proj,
                width,
                height,
            );
            cn_pass.upload_pose(&self.gpu.queue, &pose);
        }

        cn_pass.encode_present(&self.gpu, enc, target, format, self.cn_view);
    }

    fn record(&self, enc: &mut wgpu::CommandEncoder, target: &wgpu::TextureView) {
        let sized = self.sized.as_ref().expect("prepare() first");
        let t = &sized.targets;
        self.meshes.encode_skin(enc);
        self.meshes.encode_shadow(enc);
        self.meshes.encode_reflection(enc);
        #[cfg(feature = "ao")]
        if let Some((gn, gl, gd)) = &t.gbuf {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("gbuf"),
                color_attachments: &[
                    Some(wgpu::RenderPassColorAttachment {
                        view: gn,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                    Some(wgpu::RenderPassColorAttachment {
                        view: gl,
                        depth_slice: None,
                        resolve_target: None,
                        ops: wgpu::Operations {
                            load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                            store: wgpu::StoreOp::Store,
                        },
                    }),
                ],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: gd,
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
            self.meshes.draw_gbuf(&mut pass);
        }
        {
            let (view, resolve) = match &t.msaa {
                Some(msaa) => (msaa, Some(&t.hdr)),
                None => (&t.hdr, None),
            };
            #[cfg(all(feature = "ao", feature = "lit-particles"))]
            let lit_separate = t.lit.is_some();
            #[cfg(not(all(feature = "ao", feature = "lit-particles")))]
            let lit_separate = false;
            // Single HDR color target. Motion blur reconstructs velocity from
            // depth in its own pass (mesh MRT would need a matching second
            // pipeline target whenever the attachment is present).
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: resolve,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        // Only the resolved copy is read afterwards: don't
                        // write the multisampled samples back to memory.
                        store: if resolve.is_some() {
                            wgpu::StoreOp::Discard
                        } else {
                            wgpu::StoreOp::Store
                        },
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &t.depth,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Clear(1.0),
                        // Depth of field, light and separate lit-particle passes read it afterwards.
                        store: if sized.dof.is_some() || t.light.is_some() || lit_separate {
                            wgpu::StoreOp::Store
                        } else {
                            wgpu::StoreOp::Discard
                        },
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            self.meshes.draw_opaque(&mut pass);
            #[cfg(feature = "splat")]
            {
                self.splats.draw_hard(&mut pass);
                self.splats.draw_soft(&mut pass);
            }
            #[cfg(feature = "motion-graphics")]
            let flat = self.meshes.flat_view();
            #[cfg(not(feature = "motion-graphics"))]
            let flat = false;
            if flat {
                // Orthographic (2D): text sits on top of see-through
                // shapes, as layered motion graphics expect.
                self.meshes.draw_transparent(&mut pass);
                self.sprites.draw(&mut pass);
            } else {
                self.sprites.draw(&mut pass);
                self.meshes.draw_transparent(&mut pass);
            }
            #[cfg(feature = "lit-particles")]
            if !lit_separate {
                self.sprites.draw_lit(&mut pass);
            }
        }
        #[cfg(all(feature = "ao", feature = "lit-particles"))]
        if let Some((ms, one)) = &t.lit {
            // Separate HDR pass for lit volumetric particles when G-buffer AO is
            // active, depth-tested against opaque geometry and composited after AO.
            let (view, resolve) = match ms {
                Some(ms) => (ms, Some(one)),
                None => (one, None),
            };
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("lit-particles"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: resolve,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: if resolve.is_some() {
                            wgpu::StoreOp::Discard
                        } else {
                            wgpu::StoreOp::Store
                        },
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &t.depth,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Load,
                        store: if sized.dof.is_some() || t.light.is_some() {
                            wgpu::StoreOp::Store
                        } else {
                            wgpu::StoreOp::Discard
                        },
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            self.sprites.draw_lit(&mut pass);
        }
        if let Some((ms, one)) = &t.light {
            // Additive light again, alone, against the scene's depth: the
            // composite adds it over the background, which the scene
            // target (coverage-weighted) can't carry.
            let (view, resolve) = match ms {
                Some(ms) => (ms, Some(one)),
                None => (one, None),
            };
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("light"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: resolve,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: if resolve.is_some() {
                            wgpu::StoreOp::Discard
                        } else {
                            wgpu::StoreOp::Store
                        },
                    },
                })],
                depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                    view: &t.depth,
                    depth_ops: Some(wgpu::Operations {
                        load: wgpu::LoadOp::Load,
                        store: if sized.dof.is_some() {
                            wgpu::StoreOp::Store
                        } else {
                            wgpu::StoreOp::Discard
                        },
                    }),
                    stencil_ops: None,
                }),
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            self.meshes.draw_light(&mut pass);
        }
        if let (Some(dof), Some(pass)) = (&sized.dof, &self.dof) {
            pass.encode(enc, dof);
        }
        #[cfg(feature = "motion-blur")]
        if let (Some(mb), Some(pass)) = (&sized.motion_blur, &self.motion_blur) {
            self.meshes.draw_velocity(&mut pass.begin_velocity(enc, mb));
            pass.encode(enc, mb);
        }
        #[cfg(feature = "stylise")]
        if let Some((ms, one)) = &t.overlay {
            // Overlays draw into their own target, over everything (fresh
            // depth, after depth of field read the scene's), and the
            // composite lays them over the stylised frame.
            let (view, resolve) = match ms {
                Some(ms) => (ms, Some(one)),
                None => (one, None),
            };
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("overlay"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    depth_slice: None,
                    resolve_target: resolve,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        // Only the resolved copy is read afterwards: don't
                        // write the multisampled samples back to memory.
                        store: if resolve.is_some() {
                            wgpu::StoreOp::Discard
                        } else {
                            wgpu::StoreOp::Store
                        },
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
            if self.meshes.has_overlay_draws() {
                self.meshes.draw_overlay(&mut pass);
            }
            self.sprites.draw_overlay(&mut pass);
        }
        if let Some(bloom) = &sized.bloom {
            self.bloom.encode(enc, bloom);
        }
        #[cfg(feature = "shader-graph")]
        if let Some(post) = &sized.custom_post {
            self.custom_post.encode_hdr(enc, post);
        }
        #[cfg(all(feature = "shader-graph", feature = "print"))]
        let output_target = target;
        #[cfg(feature = "print")]
        let target = t.post_stage.as_ref().unwrap_or(target);
        #[cfg(feature = "stylise")]
        let final_target = target;
        #[cfg(feature = "stylise")]
        let (target, blit) = match (&t.art, &sized.blit_group, &self.composite.blit) {
            (Some(art), Some(group), Some(blit)) => (art, Some((group, blit))),
            _ => (target, None),
        };
        {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("composite"),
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
            pass.set_pipeline(self.composite.pipeline());
            pass.set_bind_group(0, &sized.composite_group, &[]);
            pass.draw(0..3, 0..1);
        }
        #[cfg(feature = "stylise")]
        if let Some((group, blit)) = blit {
            let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("pixel-blit"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: final_target,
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
            pass.set_pipeline(&blit.pipeline);
            pass.set_bind_group(0, group, &[]);
            pass.draw(0..3, 0..1);
        }
        #[cfg(all(feature = "shader-graph", feature = "print"))]
        if t.post_stage.is_some() {
            if let Some(post) = &sized.custom_post {
                self.custom_post.encode_post(enc, post, output_target);
            }
        }
    }

    /// Wait for the submitted frame and copy it out.
    pub fn read_back(&mut self) -> Result<Image, RenderError> {
        let t = &self.sized.as_ref().expect("encode() first").targets;
        let out = t.output.as_ref().expect("headless output");
        let slice = out.readback.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        self.gpu
            .device
            .poll(wgpu::PollType::Wait {
                submission_index: None,
                timeout: None,
            })
            .map_err(|e| RenderError::Readback(e.to_string()))?;
        rx.recv()
            .map_err(|e| RenderError::Readback(e.to_string()))?
            .map_err(|e| RenderError::Readback(e.to_string()))?;
        let mut data = Vec::with_capacity((t.width * t.height * 4) as usize);
        {
            let view = slice
                .get_mapped_range()
                .map_err(|e| RenderError::Readback(format!("{e:?}")))?;
            for row in 0..t.height {
                let start = (row * out.padded_row) as usize;
                data.extend_from_slice(&view[start..start + (t.width * 4) as usize]);
            }
        }
        out.readback.unmap();
        Ok(Image {
            width: t.width,
            height: t.height,
            data,
        })
    }

    /// Render one frame at `t` seconds (headless output).
    pub fn render(&mut self, t: f64, opts: RenderOptions) -> Result<Image, RenderError> {
        #[cfg(feature = "film")]
        if self.film.is_some() {
            return self.render_film(t, opts);
        }
        self.prepare(t, opts);
        self.encode();
        self.read_back()
    }

    /// Render one frame at `t` seconds with the cross-platform film path
    /// tracer and denoiser using default film settings.
    #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
    pub fn render_path_traced(
        &mut self,
        t: f64,
        opts: RenderOptions,
        samples: u32,
        max_bounces: u32,
    ) -> Result<Image, RenderError> {
        let cfg = crate::PathTraceConfig {
            samples,
            max_bounces,
            ..crate::PathTraceConfig::default()
        };
        self.render_path_traced_with_config(t, opts, &cfg)
    }

    /// Render one frame at `t` seconds using an explicit [`crate::PathTraceConfig`].
    #[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
    pub fn render_path_traced_with_config(
        &mut self,
        t: f64,
        opts: RenderOptions,
        cfg: &crate::PathTraceConfig,
    ) -> Result<Image, RenderError> {
        crate::path_trace_config::render_scene_with_gpu(
            &self.pt_scene,
            t as f32,
            opts.width,
            opts.height,
            cfg,
            Some(&self.gpu),
        )
        .map_err(RenderError::PathTrace)
    }
}

#[cfg(feature = "shader-graph")]
fn read_scene_post_passes(scene: &Scene) -> Vec<motion_sdk_spec::custom_shader::CustomPostPass> {
    let mut passes: Vec<_> = scene
        .post
        .passes
        .iter()
        .map(|p| {
            #[cfg(feature = "print")]
            let mut params = [0.0f32; 8];
            #[cfg(feature = "print")]
            for (k, &v) in p.params.iter().take(8).enumerate() {
                params[k] = v;
            }
            motion_sdk_spec::custom_shader::CustomPostPass {
                name: p.name.clone().unwrap_or_else(|| "pass".into()),
                order: p.order,
                wgsl: p.wgsl.clone(),
                #[cfg(feature = "print")]
                stage: p.stage,
                #[cfg(feature = "print")]
                params,
                #[cfg(feature = "print")]
                texture: p.texture.clone(),
                #[cfg(feature = "print")]
                needs_gbuf: p.needs_gbuf,
            }
        })
        .collect();
    for i in 1..passes.len() {
        let mut j = i;
        while j > 0 && passes[j - 1].order > passes[j].order {
            passes.swap(j - 1, j);
            j -= 1;
        }
    }
    passes
}
