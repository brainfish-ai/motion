//! PBR mesh pass: GPU meshes, the material table, lights, and per-frame
//! instance batching with frustum culling.
//!
//! Every node with the same geometry is drawn by **one instanced draw call**
//! (materials are indexed per instance from a uniform table), so draw calls
//! scale with unique geometries, not with nodes or instances. Transparent
//! instances are sorted back-to-front and drawn after opaque ones.

use std::collections::BTreeMap;

use bytemuck::{Pod, Zeroable};
use glam::{Mat3, Mat4, Vec3, Vec4};
use motion_sdk_core::{FrameState, SceneGraph};
use motion_sdk_spec::{
    ColorManagement, EnvironmentMap, FlipbookKey, Geometry, Instance, Light, Material,
    MaterialPreset, Scene, Shading, SurfacePattern, PRESET_REF_PREFIX,
};

use crate::geometry::{self, Vertex};
use crate::texture::{self, SlotRaw, Textures};
use crate::{working, DEPTH_FORMAT, HDR_FORMAT};

pub const MAX_LIGHTS: usize = 8;
pub const MAX_MATERIALS: usize = 128;
/// Shadow map edge in pixels. With cascades it is an atlas of four tiles.
pub const SHADOW_SIZE: u32 = 2048;
/// Most sun shadow cascades.
const MAX_CASCADES: usize = 4;
/// Extra vertices (and triangles) an animated-trim mesh reserves over its
/// whole outline, for the points a trim adds where it cuts.
#[cfg(feature = "motion-graphics")]
const TRIM_SLACK: usize = 64;
/// Casters spanning more than this (radius, world units) get cascades by
/// default.
const AUTO_CASCADE_RADIUS: f32 = 25.0;

/// The one shadow-casting light (first light with `cast_shadows`).
#[derive(Debug, Clone, Copy)]
enum ShadowLight {
    Directional {
        index: u32,
        direction: Vec3,
    },
    Spot {
        index: u32,
        position: Vec3,
        target: Vec3,
        angle: f32,
    },
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub(crate) struct LightRaw {
    pos_type: [f32; 4],
    dir_range: [f32; 4],
    color: [f32; 4],
    cone: [f32; 4],
}

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub(crate) struct FrameRaw {
    pub view_proj: [[f32; 4]; 4],
    pub cam_pos: [f32; 4],
    pub ambient: [f32; 4],
    pub env: [f32; 4],
    pub fog_color: [f32; 4],
    pub shadow_mat: [[f32; 4]; 4],
    pub shadow: [f32; 4],
    /// Shadow softness, shadow strength, fog scatter, then MSAA samples
    /// with `face`, else the wind amount.
    pub style: [f32; 4],
    pub lights: [LightRaw; MAX_LIGHTS],
    /// 1/width, 1/height, mode (0 plain, 1 sample the reflection, 2 the
    /// mirrored pass: clip below the water), water level.
    pub water: [f32; 4],
    /// Shadow matrices of cascades 1..3 (cascade 0 is `shadow_mat`).
    pub cascades: [[[f32; 4]; 4]; MAX_CASCADES - 1],
    /// World size of one shadow texel in each cascade.
    pub cascade_texel: [f32; 4],
    /// `reflections: "sky"`: zenith (linear rgb, haze), horizon (w: fog
    /// height), ground (w: fog height falloff), sun direction (xyz, glow)
    /// and sun colour (rgb, 1 with a sun).
    pub sky: [[f32; 4]; 5],
    /// Open water's rim (see [`OPEN_WATER`]): centre x, z and the plane's
    /// x axis in xz; then 1 / half width, 1 / half depth, on, wind speed.
    pub rim: [[f32; 4]; 2],
    /// Wind amount, _, _, _ (`style.w` holds the MSAA samples here).
    #[cfg(feature = "face")]
    pub aux: [f32; 4],
    /// Print lighting/atmosphere extensions:
    /// pfx[0] = [pcss_light_size, fog_start (<0 = default), fog_max_opacity, fog_shafts]
    /// pfx[1] = [fog_height, fog_height_falloff, fog_anisotropy, fog_has_height]
    /// pfx[2] = [shaft_color.r, shaft_color.g, shaft_color.b, _]
    #[cfg(feature = "print")]
    pub pfx: [[f32; 4]; 3],
}

/// Water planes at least this wide (world units) are open water: their rim
/// fades into the horizon colour instead of ending in a hard square edge.
const OPEN_WATER: f32 = 100.0;

#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct MaterialRaw {
    base: [f32; 4],
    pbr: [f32; 4],
    /// Clearcoat, iridescence, unlit, shading (0 pbr, 1 flat, n >= 2 toon
    /// with n bands).
    extra: [f32; 4],
    emissive: [f32; 4],
    /// Outline color, width (0 = none).
    outline: [f32; 4],
    /// Texture slot of `map`, of `emissive_map` (-1 = none), additive,
    /// `occlusion_map` slot + 1 + 128 × (`alpha_map` slot + 1) (0 = none).
    tex: [f32; 4],
    /// Water waves (-1 = not water), scale, speed, reflect.
    water: [f32; 4],
    /// Sheen colour × strength (packed rgb, 0 = none), sheen and clearcoat
    /// roughness (packed), specular strength, specular colour (packed rgb).
    layer: [f32; 4],
}

/// Three 0..1 channels as 8-bit integers in one float (exact below 2^24).
fn pack_rgb(c: [f32; 3]) -> f32 {
    let q = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u32;
    ((q(c[0]) << 16) | (q(c[1]) << 8) | q(c[2])) as f32
}

/// Two 0..1 values as 12-bit codes (k / 4000) in one float.
fn pack_pair(hi: f32, lo: f32) -> f32 {
    let q = |v: f32| (v.clamp(0.0, 1.0) * 4000.0).round() as u32;
    ((q(hi) << 12) | q(lo)) as f32
}

#[cfg(feature = "print")]
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, Pod, Zeroable)]
struct PrintMatRaw {
    cel_a: [f32; 4],
    cel_b: [f32; 4],
    cel_c: [f32; 4],
    cel_col: [f32; 4],
    hl_a: [f32; 4],
    hl_b: [f32; 4],
    hl_col: [f32; 4],
}

#[cfg(feature = "fur")]
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, Pod, Zeroable)]
struct FurMatRaw {
    a: [f32; 4],
    b: [f32; 4],
    root_col: [f32; 4],
    tip_col: [f32; 4],
}

#[cfg(feature = "fur")]
fn pack_fur_mat(m: &Material, legacy: bool) -> FurMatRaw {
    let Some(f) = m.fur else {
        return FurMatRaw::default();
    };
    let root = working(f.root_color, legacy);
    let tip = working(f.tip_color, legacy);
    let d = Vec3::from_array(f.wind_dir).normalize_or(Vec3::X);
    FurMatRaw {
        a: [
            if f.fin { 2.0 } else { 1.0 },
            f.density.clamp(4.0, 128.0),
            f.rim_sheen.clamp(0.0, 3.0),
            f.wind_strength.clamp(0.0, 0.25),
        ],
        b: [d.x, d.y, d.z, f.wind_speed.clamp(0.0, 12.0)],
        root_col: [root[0], root[1], root[2], 0.0],
        tip_col: [tip[0], tip[1], tip[2], 0.0],
    }
}

#[cfg(feature = "print")]
fn pack_print_mat(m: &Material, legacy: bool) -> (PrintMatRaw, bool) {
    let rgb = |c: motion_sdk_spec::Color| {
        let w = working(c, legacy);
        [w[0], w[1], w[2]]
    };
    let mut pm = PrintMatRaw {
        cel_a: [0.0, 0.02, -1.0, -1.0],
        cel_b: [-1.0, 0.0, 0.35, 32.0],
        ..Default::default()
    };
    let mut has_back = false;
    let mut rim_rgb = [1.0f32; 3];
    if let Some(cel) = &m.cel {
        pm.cel_a[0] = 1.0;
        pm.cel_a[1] = cel.softness.clamp(0.0, 0.25);
        if let Some(&t0) = cel.thresholds.first() {
            pm.cel_a[2] = t0.clamp(0.0, 1.0);
        }
        if let Some(&t1) = cel.thresholds.get(1) {
            pm.cel_a[3] = t1.clamp(0.0, 1.0);
        }
        if let Some(&t2) = cel.thresholds.get(2) {
            pm.cel_b[0] = t2.clamp(0.0, 1.0);
        }
        pm.cel_b[1] = cel.specular_cutoff.clamp(0.0, 1.0);
        pm.cel_b[2] = cel.specular_strength.clamp(0.0, 2.0);
        pm.cel_b[3] = cel.specular_power.clamp(2.0, 256.0);
        pm.cel_c[0] = cel.rim.clamp(0.0, 2.0);
        pm.cel_c[1] = cel.rim_threshold.clamp(0.0, 1.0);
        let ns = cel.normal_smooth.clamp(0.0, 1.0);
        if cel.ramp.len() >= 2 {
            let n = cel.ramp.len().min(4);
            pm.cel_c[2] = n as f32;
            pm.cel_c[3] = ns;
            for (k, c) in cel.ramp.iter().take(4).enumerate() {
                pm.cel_col[k] = pack_rgb(rgb(*c));
            }
        } else if let Some(sh) = cel.shadow_color {
            pm.cel_c[3] = 2.0 + ns;
            pm.cel_col[0] = pack_rgb(rgb(sh));
        } else {
            pm.cel_c[3] = ns;
        }
        if let Some(rc) = cel.rim_color {
            rim_rgb = rgb(rc);
        }
    }
    if let Some(w) = &m.water {
        pm.hl_a = [
            w.roughness_stretch.clamp(0.0, 4.0),
            w.ripples.clamp(0.0, 2.0),
            w.puddles.clamp(0.0, 1.0),
            0.0,
        ];
    } else if let Some(hl) = &m.hidden_line {
        let mode = match hl.mode {
            motion_sdk_spec::HiddenLineMode::Grid => 1.0,
            motion_sdk_spec::HiddenLineMode::Edges => 2.0,
            motion_sdk_spec::HiddenLineMode::Blueprint => 3.0,
        };
        has_back = hl.back_color.is_some();
        pm.hl_a = [
            mode,
            hl.width.clamp(0.3, 8.0),
            hl.glow.clamp(0.0, 6.0),
            if has_back { 1.0 } else { 0.0 },
        ];
        pm.hl_b = [
            hl.divisions[0].max(0.0),
            hl.divisions[1].max(0.0),
            hl.dash[0].max(1.0),
            hl.dash[1].max(1.0),
        ];
        pm.hl_col[0] = pack_rgb(rgb(hl.color));
        pm.hl_col[1] = pack_rgb(rgb(hl.fill));
        if let Some(bc) = hl.back_color {
            pm.hl_col[2] = pack_rgb(rgb(bc));
        }
    }
    pm.hl_col[3] = pack_rgb(rim_rgb);
    (pm, has_back)
}

/// Procedural surface parameters (surface.wgsl `SurfaceParams`), indexed
/// like the material table.
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
struct SurfaceRaw {
    /// Second colour (linear), pattern (0 none).
    color2: [f32; 4],
    /// 1/scale, contrast, bump, roughness variation.
    p: [f32; 4],
    /// Seed offset, scale.
    q: [f32; 4],
}

/// Which fragment shader draws an item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Default)]
enum Variant {
    /// `fs_mesh`: PBR.
    #[default]
    Pbr = 0,
    /// `fs_matte`: flat or toon.
    Matte = 1,
    /// `fs_mesh` from the surface module: PBR plus procedural detail.
    Surface = 2,
    /// PBR drawing back faces too (`double_sided`).
    TwoSided = 3,
    /// PBR cut-out (`alpha_cutoff`): opaque, but its shadow keeps the holes.
    Cutout = 4,
    /// Both of the above.
    CutoutTwoSided = 5,
    /// Soft cut-out (`alpha_to_coverage`, hair): opaque and depth-written,
    /// two-sided, its edge feathered through MSAA coverage (or a dither).
    #[cfg(feature = "face")]
    Coverage = 6,
}

/// How many `Variant`s there are (one pipeline slot each).
const VARIANTS: usize = if cfg!(feature = "face") { 7 } else { 6 };

/// A pipeline per variant from the six every build has and the soft
/// cut-out's (dropped without `face`).
#[cfg(feature = "face")]
fn per_variant<T: Copy>(six: [T; 6], coverage: T) -> [T; VARIANTS] {
    let [a, b, c, d, e, f] = six;
    [a, b, c, d, e, f, coverage]
}

#[cfg(not(feature = "face"))]
fn per_variant<T: Copy>(six: [T; 6], _coverage: T) -> [T; VARIANTS] {
    six
}

#[cfg(feature = "face")]
fn coverage_variant() -> Variant {
    Variant::Coverage
}

#[cfg(not(feature = "face"))]
fn coverage_variant() -> Variant {
    Variant::Cutout
}

/// mesh.wgsl, with light scattered by fog spliced into `apply_fog` when
/// the `fog-scatter` feature is on and the 2D clip test when
/// `motion-graphics` is (both kept out of the lean player).
pub(crate) fn mesh_source() -> std::borrow::Cow<'static, str> {
    let src = std::borrow::Cow::Borrowed(crate::shader!("mesh.wgsl"));
    #[cfg(feature = "face")]
    let src: std::borrow::Cow<'static, str> = std::borrow::Cow::Owned({
        const ENTRY: &str =
            "@fragment fn fs_mesh(in:VsOut,@builtin(front_facing)front:bool)->@location(0)vec4f{";
        debug_assert_eq!(src.matches(ENTRY).count(), 1, "fs_mesh anchor");
        src.replacen(ENTRY, "fn mesh_shade(in:VsOut,front:bool)->vec4f{", 1)
            + crate::shader!("skin_shading.wgsl")
            + crate::shader!("eye.wgsl")
            + crate::shader!("hair.wgsl")
            + crate::shader!("coverage.wgsl")
    });
    #[cfg(feature = "motion-graphics")]
    let src: std::borrow::Cow<'static, str> = std::borrow::Cow::Owned(crate::clip::splice(&src));
    #[cfg(feature = "fog-scatter")]
    let src: std::borrow::Cow<'static, str> = {
        let from_std = "return mix(premul,frame.fog_color.rgb*alpha,fog);";
        let from_out = "return premul*T+fog_rgb*alpha;";
        debug_assert!(
            src.contains(from_std) || src.contains(from_out),
            "fog anchor missing from mesh.wgsl"
        );
        let mut s = src.into_owned();
        if s.contains(from_out) {
            s = s.replacen(
                from_out,
                "return premul*T+fog_rgb*alpha+fog_scatter(world_pos)*alpha;",
                1,
            );
        }
        if s.contains(from_std) {
            s = s.replacen(
                from_std,
                "return mix(premul,frame.fog_color.rgb*alpha,fog)+fog_scatter(world_pos)*alpha;",
                1,
            );
        }
        #[cfg(feature = "print")]
        {
            let from_prt = "return print_fog_res;";
            if s.contains(from_prt) {
                s = s.replacen(
                    from_prt,
                    "return print_fog_res+fog_scatter(world_pos)*alpha;",
                    1,
                );
            }
        }
        s.push_str(crate::shader!("scatter.wgsl"));
        std::borrow::Cow::Owned(s)
    };
    src
}

/// mesh.wgsl with the materials' shader graphs (`graphs`, one
/// `if(sg_i==N){...}` block each) run after the material inputs are read
/// in `fs_mesh` and `fs_matte`, and the helpers they call appended.
#[cfg(feature = "shader-graph")]
fn splice_graphs(src: &str, graphs: &str) -> String {
    // mesh.wgsl keeps emissive/opacity as `var` so custom_shader and graphs
    // can assign later; anchors must match the minified source (build.rs).
    const EMISSIVE: &str = "var emissive=mat.emissive.rgb*emissive_k*sample_map(mat.tex.y,in.uv,duv_dx,duv_dy,in.params.w).rgb;";
    const PBR: &str =
        "let metal=clamp(mat.pbr.x*pm_metal,0.,1.);let rough=clamp(mat.pbr.y*pm_rough,.03,1.);";
    debug_assert!(
        src.contains(EMISSIVE) && src.contains(PBR) && src.contains("opacity=cut("),
        "shader graph anchors missing from mesh.wgsl"
    );
    let hook =
        EMISSIVE.to_owned() + "var sg_r=-1.;var sg_m=-1.;let sg_i=u32(in.params.x+.5);" + graphs;
    src.replace(EMISSIVE, &hook).replacen(
        PBR,
        "let metal=select(clamp(mat.pbr.x*pm_metal,0.,1.),clamp(sg_m,0.,1.),sg_m>=0.);\
             let rough=select(clamp(mat.pbr.y*pm_rough,.03,1.),clamp(sg_r,.03,1.),sg_r>=0.);",
        1,
    ) + crate::shader!("graph.wgsl")
}

/// Outdoor-only: splice `custom_shader` displace / fragment hooks and builtins.
#[cfg(all(feature = "shader-graph", feature = "outdoor"))]
fn splice_custom(src: &str, displace: &str, custom_frag: &str) -> String {
    let mut out = if displace.is_empty() {
        src.replace("/*CS_DISPLACE*/", "")
    } else {
        src.replace("/*CS_DISPLACE*/", displace)
    };
    out = if custom_frag.is_empty() {
        out.replace("/*CS_FRAG*/", "")
    } else {
        // Ensure emissive / opacity stay writable for late fragment hooks
        // (sources already use `var`; keep the replace for older minified builds).
        let out = out
            .replace(
                "let emissive=mat.emissive.rgb*emissive_k*sample_map(mat.tex.y,in.uv,duv_dx,duv_dy,in.params.w).rgb;",
                "var emissive=mat.emissive.rgb*emissive_k*sample_map(mat.tex.y,in.uv,duv_dx,duv_dy,in.params.w).rgb;",
            )
            .replace(
                "let opacity=clamp(mat.base.a*in.tint.a*map.a*mask,0.,1.);",
                "var opacity=clamp(mat.base.a*in.tint.a*map.a*mask,0.,1.);",
            );
        out.replace("/*CS_FRAG*/", custom_frag)
    };
    if !displace.is_empty() || !custom_frag.is_empty() {
        out.push_str(motion_sdk_spec::custom_shader::CUSTOM_BUILTINS);
    }
    out
}

/// A model's previous clip, fading out over `anim.fade` seconds of scene
/// time from `start` after its `clip` changed. Its weight depends only on
/// the time (none before `start` or after the fade), so seeking is
/// deterministic.
#[cfg(feature = "models")]
#[derive(Debug, Clone)]
struct FadeFrom {
    clip: usize,
    anim: motion_sdk_spec::ModelAnimation,
    start: f32,
}

/// What a `Clip` deform played, kept across a rebuild: node, model source,
/// clip, animation, its fade and the scene time of its last pose.
#[cfg(feature = "models")]
type ClipWas = (
    u32,
    String,
    usize,
    motion_sdk_spec::ModelAnimation,
    Option<FadeFrom>,
    f32,
);

/// Optional mesh shader features (`/*#if name*/` blocks in mesh.wgsl).
pub(crate) mod feature {
    pub const ENV1: u32 = 1 << 0;
    pub const ENV2: u32 = 1 << 1;
    pub const ENV3: u32 = 1 << 2;
    pub const ENV4: u32 = 1 << 3;
    pub const FOG: u32 = 1 << 4;
    pub const SHADOW: u32 = 1 << 5;
    pub const WATER: u32 = 1 << 6;
    pub const CLEARCOAT: u32 = 1 << 7;
    pub const IRID: u32 = 1 << 8;
    pub const TRANSMISSION: u32 = 1 << 9;
    pub const ENV5: u32 = 1 << 10;
    pub const SHEEN: u32 = 1 << 11;
    pub const FLIPBOOK: u32 = 1 << 12;
    pub const PBRMAPS: u32 = 1 << 13;
    #[cfg(feature = "face")]
    pub const SKIN: u32 = 1 << 14;
    #[cfg(feature = "face")]
    pub const HAIR: u32 = 1 << 15;
    #[cfg(feature = "face")]
    pub const EYE: u32 = 1 << 16;
    #[cfg(feature = "face")]
    pub const COVERAGE: u32 = 1 << 17;
    // Bit order must match MESH_MARKERS in build.rs (`#0` is ENV1, …).
}

/// `src` (mesh.wgsl or its surface variant) with only `features`' code.
pub(crate) fn specialized(src: &str, features: u32) -> String {
    crate::specialize(src, features)
}
/// mesh.wgsl with the procedural surface hook spliced into `fs_mesh`.
pub(crate) fn surface_source() -> String {
    let mut src = mesh_source().into_owned();
    // Whole lines of the minified source (see build.rs: no indentation, no
    // spaces beside punctuation).
    let edits = [
        (
            "@location(4)@interpolate(flat)params:vec4f,",
            "@location(4)@interpolate(flat)params:vec4f,@location(5)@interpolate(flat)origin:vec3f,",
        ),
        (
            "out.params=v.params;",
            "out.params=v.params;out.origin=v.m3.xyz;",
        ),
        (
            "let nv=clamp(abs(dot(n,v)),1e-4,1.);",
            "let sf=surface(u32(in.params.x+.5),in.world_pos,in.origin,n,base);base=sf.base;n=sf.n;let nv=clamp(abs(dot(n,v)),1e-4,1.);",
        ),
        (
            "let rough=clamp(mat.pbr.y*pm_rough,.03,1.);",
            "let rough=clamp(mat.pbr.y*pm_rough*sf.rough,.03,1.);",
        ),
    ];
    for (from, to) in edits {
        assert_eq!(src.matches(from).count(), 1, "surface hook {from:?}");
        src = src.replacen(from, to, 1);
    }
    src.push_str(crate::shader!("surface.wgsl"));
    src
}

/// Per-instance vertex data (128 bytes).
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub(crate) struct InstanceRaw {
    model: [[f32; 4]; 4],
    tint: [f32; 4],
    params: [f32; 4],
    /// 2D clip region (see clip.rs), zero when unclipped.
    clip: [[f32; 4]; 2],
}

impl InstanceRaw {
    pub(crate) const ATTRS: [wgpu::VertexAttribute; 8] = wgpu::vertex_attr_array![
        3 => Float32x4, 4 => Float32x4, 5 => Float32x4, 6 => Float32x4, 7 => Float32x4, 8 => Float32x4,
        9 => Float32x4, 10 => Float32x4
    ];
}

/// Motion blur's velocity pass: position, the instance's model matrix and
/// its model matrix a shutter earlier (9 attributes of the 16 allowed).
#[cfg(feature = "motion-blur")]
pub(crate) const VELOCITY_BUFFERS: [Option<wgpu::VertexBufferLayout<'static>>; 3] = {
    const POSITION: [wgpu::VertexAttribute; 1] = wgpu::vertex_attr_array![0 => Float32x3];
    const MODEL: [wgpu::VertexAttribute; 4] =
        wgpu::vertex_attr_array![3 => Float32x4, 4 => Float32x4, 5 => Float32x4, 6 => Float32x4];
    const PREV: [wgpu::VertexAttribute; 4] =
        wgpu::vertex_attr_array![7 => Float32x4, 8 => Float32x4, 9 => Float32x4, 10 => Float32x4];
    [
        Some(wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<Vertex>() as u64,
            step_mode: wgpu::VertexStepMode::Vertex,
            attributes: &POSITION,
        }),
        Some(wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<InstanceRaw>() as u64,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &MODEL,
        }),
        Some(wgpu::VertexBufferLayout {
            array_stride: std::mem::size_of::<[[f32; 4]; 4]>() as u64,
            step_mode: wgpu::VertexStepMode::Instance,
            attributes: &PREV,
        }),
    ]
};

struct GpuMesh {
    geometry: Geometry,
    vertices: wgpu::Buffer,
    indices: wgpu::Buffer,
    index_count: u32,
    #[cfg(feature = "wireframe")]
    edges: Option<(wgpu::Buffer, u32)>,
    radius: f32,
    /// Re-posed every frame for one node (a [`Deform`]), so never shared.
    owned: bool,
    /// CPU copy of a 2D shape's triangles, kept to merge shapes into batches.
    #[cfg_attr(not(feature = "motion-graphics"), allow(dead_code))]
    cpu: Option<Box<geometry::MeshData>>,
}

/// Build a deduplicated `LineList` index buffer for `material.wireframe: true`,
/// automatically suppressing internal quad diagonals so retopologised quad
/// meshes render as crisp quad topology rather than cluttered triangulations.
#[cfg(feature = "wireframe")]
fn upload_wireframe_edges(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    verts: &[Vertex],
    tris: &[u32],
) -> Option<(wgpu::Buffer, u32)> {
    if tris.len() < 3 {
        return None;
    }
    let tri_count = tris.len() / 3;
    // Collect (edge_key, tri_idx, is_longest_in_tri) for every triangle half-edge.
    let mut half_edges: Vec<(u64, u32, bool)> = Vec::with_capacity(tri_count * 3);
    let mut normals: Vec<Vec3> = Vec::with_capacity(tri_count);
    for (ti, tri) in tris.chunks_exact(3).enumerate() {
        let (a, b, c) = (tri[0], tri[1], tri[2]);
        let (Some(va), Some(vb), Some(vc)) = (
            verts.get(a as usize),
            verts.get(b as usize),
            verts.get(c as usize),
        ) else {
            normals.push(Vec3::Y);
            continue;
        };
        let pa = Vec3::from_array(va.position);
        let pb = Vec3::from_array(vb.position);
        let pc = Vec3::from_array(vc.position);
        let n = (pb - pa).cross(pc - pa).normalize_or_zero();
        normals.push(n);
        let l_ab = pa.distance_squared(pb);
        let l_bc = pb.distance_squared(pc);
        let l_ca = pc.distance_squared(pa);
        let push = |out: &mut Vec<(u64, u32, bool)>, u: u32, v: u32, l: f32, o1: f32, o2: f32| {
            let (lo, hi) = if u < v { (u, v) } else { (v, u) };
            let key = ((lo as u64) << 32) | (hi as u64);
            // Strictly longer than both other edges by >10% squared (~5% length),
            // characteristic of a quad diagonal split into two triangles.
            let is_diag = l > o1 * 1.12 && l > o2 * 1.12;
            out.push((key, ti as u32, is_diag));
        };
        push(&mut half_edges, a, b, l_ab, l_bc, l_ca);
        push(&mut half_edges, b, c, l_bc, l_ca, l_ab);
        push(&mut half_edges, c, a, l_ca, l_ab, l_bc);
    }
    half_edges.sort_unstable_by_key(|e| e.0);
    let mut lines: Vec<u32> = Vec::with_capacity(half_edges.len());
    let mut i = 0;
    while i < half_edges.len() {
        let key = half_edges[i].0;
        let mut j = i + 1;
        while j < half_edges.len() && half_edges[j].0 == key {
            j += 1;
        }
        let skip_diag = if j - i == 2 && half_edges[i].2 && half_edges[i + 1].2 {
            let n0 = normals[half_edges[i].1 as usize];
            let n1 = normals[half_edges[i + 1].1 as usize];
            n0.dot(n1) > 0.85
        } else {
            false
        };
        if !skip_diag {
            lines.push((key >> 32) as u32);
            lines.push(key as u32);
        }
        i = j;
    }
    if lines.is_empty() {
        return None;
    }
    let buf = upload_buffer(
        device,
        queue,
        "wireframe-edges",
        bytemuck::cast_slice(&lines),
        wgpu::BufferUsages::INDEX,
    );
    Some((buf, lines.len() as u32))
}

/// A mesh whose vertices are recomputed every frame: a model playing a
/// clip, or a mesh bent by a procedural rig.
struct Deform {
    mesh: u32,
    kind: DeformKind,
    /// This frame's vertices, uploaded over the mesh's.
    out: Vec<Vertex>,
    /// This frame's triangles, when they change (floods draw only where
    /// there is water); empty to keep the mesh's.
    tris: Vec<u32>,
    /// Vertex ranges of `out` that changed this frame (model clips);
    /// `None` uploads all of `out`.
    ranges: Option<Vec<(usize, usize)>>,
}

enum DeformKind {
    /// `skin` bones: graph indices, each with the inverse of its bind-pose
    /// world matrix; the mesh's own graph index; bind-pose world-space
    /// vertices with four (bone slot, weight) pairs each.
    Rig {
        node: u32,
        bones: Vec<(u32, Mat4)>,
        rest: Vec<Vertex>,
        weights: Vec<([u8; 4], [f32; 4])>,
        /// Deform poses: a world-space offset per vertex, blended by the
        /// node's `morph` before skinning.
        #[cfg(feature = "motion-graphics")]
        poses: Vec<Vec<Vec3>>,
    },
    /// A `flood` node's water surface: a grid of `nx` x `nz` points
    /// `cell` apart, lifted to this frame's heights.
    #[cfg(feature = "physics")]
    Flood {
        node: u32,
        nx: u32,
        nz: u32,
        cell: f32,
    },
    /// A `cloth` node's deforming double-sided sheet: `(cols + 1) * (rows + 1)`
    /// front vertices followed by their back-face twins with flipped normals.
    #[cfg(feature = "physics")]
    Cloth { node: u32, cols: u32, rows: u32 },
    /// A `soft` tissue pad's deforming closed parametric surface: `(rings + 1) * (sectors + 1)`.
    #[cfg(feature = "physics")]
    Soft { node: u32, rings: u32, sectors: u32 },
    /// A shape blended through its `morph` outlines by the node's `morph`
    /// value, or with an animated stroke `trim`, re-tessellated when either
    /// changes.
    #[cfg(feature = "motion-graphics")]
    Morph {
        node: u32,
        shape: Box<motion_sdk_spec::Shape>,
        /// Last morph, trim start and trim end.
        last: [f32; 3],
    },
    /// A model playing a clip, or with morph targets (posed every frame so
    /// clip `weights` channels and live overrides show). `clip` is past the
    /// last clip when it plays none.
    #[cfg(feature = "models")]
    Clip {
        node: u32,
        src: String,
        name: Option<String>,
        fit: Option<f32>,
        clip: usize,
        anim: Box<motion_sdk_spec::ModelAnimation>,
        /// The node's `model.morph` weights.
        morph: BTreeMap<String, f32>,
        /// Node matrices and weights of the last pose (only changed parts
        /// re-upload).
        prev: crate::model::PoseCache,
        /// `anim.layers` with their clip indices (unknown clips left out).
        layers: Vec<(usize, motion_sdk_spec::ClipLayer)>,
        /// The clip this node played before `clip` changed, fading out.
        from: Option<FadeFrom>,
        /// Scene time of the last pose.
        last: f32,
        /// Per-frame layer list (reused).
        mix: Vec<crate::model::Layer>,
        /// `model.bones` layered on the clip: `(glTF node, scene node,
        /// bind offset, inverse rest)` (see [`bound_joints`]), and the
        /// per-frame deltas (reused). Boxed: most clips have none.
        bones: Option<Box<ClipBones>>,
        /// Root motion: the clip's ground travel per play (fitted model
        /// space; zero in place), and this frame's offset.
        #[cfg(feature = "humanoid")]
        travel: Vec3,
        #[cfg(feature = "humanoid")]
        root: Vec3,
        /// Posed on the GPU instead, when the device can.
        #[cfg(feature = "gpu-skin")]
        gpu: Option<Box<crate::skin_gpu::SkinDeform>>,
    },
    /// A glTF model whose skin joints are driven by scene nodes (`model.bones`).
    #[cfg(feature = "models")]
    ModelBones {
        node: u32,
        src: String,
        name: Option<String>,
        morph: BTreeMap<String, f32>,
        /// Rest-pose `fit_matrix * joint_world` for every glTF node.
        rest_fitted: Vec<Mat4>,
        /// `(gltf_node_idx, scene_node_idx, bind_offset)` for each bound bone.
        bones: Vec<(usize, u32, Mat4)>,
        /// Preallocated per-frame fitted joint matrices (zero-alloc update).
        work: Vec<Mat4>,
        #[cfg(feature = "gpu-skin")]
        gpu: Option<Box<crate::skin_gpu::SkinDeform>>,
    },
}

#[cfg(feature = "gpu-skin")]
impl DeformKind {
    fn skin(&self) -> Option<&crate::skin_gpu::SkinDeform> {
        match self {
            DeformKind::Clip { gpu, .. } | DeformKind::ModelBones { gpu, .. } => gpu.as_deref(),
            _ => None,
        }
    }
}

/// `model.bones` on a model playing a clip.
#[cfg(feature = "models")]
struct ClipBones {
    joints: Vec<(usize, u32, Mat4, Mat4)>,
    deltas: Vec<(usize, Mat4)>,
}

/// A `model.morph` weight for target `name` (or its index `k`).
#[cfg(feature = "models")]
fn morph_weight(map: &BTreeMap<String, f32>, name: &str, k: usize) -> Option<f32> {
    if map.is_empty() {
        return None;
    }
    map.get(name)
        .filter(|_| !name.is_empty())
        .or_else(|| {
            map.iter()
                .find(|(key, _)| key.parse::<usize>() == Ok(k))
                .map(|(_, w)| w)
        })
        .copied()
}

/// A live (host-set) weight for node `node`'s target `name` or index `k`.
#[cfg(feature = "models")]
fn live_weight((live, frame, map): Live, node: u32, name: &str, k: usize) -> Option<f32> {
    live.iter()
        .filter(|(n, _, _)| *n == node)
        .find(|(_, t, _)| (!name.is_empty() && t == name) || t.parse::<usize>() == Ok(k))
        .map_or_else(|| face_weight(frame, map, node, name, k), |r| Some(r.2))
}

// Keep the body-center -> glTF joint-origin bridge explicit and independently
// testable. These are the same products used by ModelBones before extraction.
#[cfg(feature = "models")]
fn model_bone_bind_offset(body_rest: Mat4, model_rest: Mat4, rest_fitted: Mat4) -> Mat4 {
    body_rest.inverse() * model_rest * rest_fitted
}

#[cfg(feature = "models")]
fn model_bone_fitted_world(model_inverse: Mat4, body_world: Mat4, bind_offset: Mat4) -> Mat4 {
    model_inverse * body_world * bind_offset
}

/// `model.bones` resolved against the model and the scene: `(glTF node,
/// scene node, bind offset, inverse fitted rest world)` per mapped joint
/// both sides have.
#[cfg(feature = "models")]
fn bound_joints(
    model: &crate::model::Model,
    m: &motion_sdk_spec::Model,
    (graph, rest): (&SceneGraph, &[Mat4]),
    node: u32,
    rest_fitted: &[Mat4],
) -> Vec<(usize, u32, Mat4, Mat4)> {
    let at = |i: u32| rest.get(i as usize).copied().unwrap_or(Mat4::IDENTITY);
    m.bones
        .iter()
        .filter_map(|(joint, target)| {
            let g = model.node_index(joint)?;
            let k = graph.index_of(target)?;
            let fitted = *rest_fitted.get(g)?;
            let bind = model_bone_bind_offset(at(k), at(node), fitted);
            Some((g, k, bind, fitted.inverse()))
        })
        .collect()
}

#[cfg(all(test, feature = "models"))]
mod rig_verification {
    use super::{model_bone_bind_offset, model_bone_fitted_world};
    use glam::{Mat4, Quat, Vec3, Vec4};

    fn close(actual: Vec3, expected: Vec3) {
        assert!(
            actual.distance(expected) < 2e-5,
            "{actual:?} != {expected:?}"
        );
    }

    fn matrix_close(actual: Mat4, expected: Mat4) {
        for (a, b) in actual
            .to_cols_array()
            .into_iter()
            .zip(expected.to_cols_array())
        {
            assert!((a - b).abs() < 2e-5, "{actual:?} != {expected:?}");
        }
    }

    // Three.js r180 Skeleton.update + skinning_vertex.glsl.js, identity bindMatrix:
    // boneMatrix = bone.matrixWorld * boneInverse;
    // worldVertex = meshWorld * bindMatrixInverse * sum(weight * boneMatrix * vertex).
    // Attached SkinnedMesh uses bindMatrixInverse = inverse(meshWorld).
    fn three_world(
        mesh_world: Mat4,
        joints: &[Mat4; 2],
        inverse_bind: &[Mat4; 2],
        p: Vec3,
    ) -> Vec3 {
        let skin_vertex = Mat4::IDENTITY * p.extend(1.0);
        let mut skinned = Vec4::ZERO;
        for (i, weight) in [0.3, 0.7].into_iter().enumerate() {
            skinned += (joints[i] * inverse_bind[i] * skin_vertex) * weight;
        }
        (mesh_world * (mesh_world.inverse() * skinned)).truncate()
    }

    #[test]
    fn rig_rest_pose_preserves_joint_origin_and_orientation() {
        let model =
            Mat4::from_rotation_translation(Quat::from_rotation_z(0.4), Vec3::new(2.0, -1.0, 3.0));
        let joint =
            Mat4::from_rotation_translation(Quat::from_rotation_x(-0.7), Vec3::new(0.2, 0.6, -0.1));
        let body =
            Mat4::from_rotation_translation(Quat::from_rotation_y(0.8), Vec3::new(1.0, 2.0, 0.0));
        let offset = model_bone_bind_offset(body, model, joint);
        matrix_close(
            model_bone_fitted_world(model.inverse(), body, offset),
            joint,
        );
        close(
            (body * offset).transform_point3(Vec3::ZERO),
            (model * joint).transform_point3(Vec3::ZERO),
        );
    }

    #[test]
    fn rig_pivot_rotation_keeps_origin_not_body_center_fixed() {
        let pivot = Vec3::new(1.0, 2.0, 3.0);
        let joint = Mat4::from_translation(pivot);
        let body_rest = Mat4::from_translation(pivot + Vec3::Y * 0.5);
        let turn = Mat4::from_translation(pivot)
            * Mat4::from_rotation_z(std::f32::consts::FRAC_PI_2)
            * Mat4::from_translation(-pivot);
        let body_now = turn * body_rest;
        let offset = model_bone_bind_offset(body_rest, Mat4::IDENTITY, joint);
        let actual = model_bone_fitted_world(Mat4::IDENTITY, body_now, offset);
        close(actual.transform_point3(Vec3::ZERO), pivot);
        close(actual.transform_point3(Vec3::Y), pivot - Vec3::X);
        close(body_now.transform_point3(Vec3::ZERO), pivot - Vec3::X * 0.5);
        let p = pivot + Vec3::Y;
        close(
            (actual * joint.inverse()).transform_point3(p),
            three_world(Mat4::IDENTITY, &[turn * joint; 2], &[joint.inverse(); 2], p),
        );
    }

    #[test]
    fn rig_translated_scaled_placement_and_shared_body_match_three() {
        let model_rest = Mat4::from_scale_rotation_translation(
            Vec3::splat(8.5),
            Quat::from_euler(
                glam::EulerRot::XYZ,
                0.0,
                -std::f32::consts::FRAC_PI_2,
                std::f32::consts::FRAC_PI_2,
            ),
            Vec3::new(0.06, 0.92, -0.05),
        );
        let fit =
            Mat4::from_scale(Vec3::splat(1.3)) * Mat4::from_translation(Vec3::new(-0.1, 0.2, 0.3));
        let joints = [
            Mat4::from_rotation_translation(Quat::from_rotation_x(0.3), Vec3::new(0.1, 0.2, 0.0)),
            Mat4::from_rotation_translation(Quat::from_rotation_y(-0.6), Vec3::new(-0.2, 0.4, 0.1)),
        ];
        // Both joints follow the same rigid body, with distinct origin/rotation offsets.
        let body_rest =
            Mat4::from_rotation_translation(Quat::from_rotation_z(0.5), Vec3::new(0.3, 1.2, 0.1));
        let delta =
            Mat4::from_rotation_translation(Quat::from_rotation_x(-0.9), Vec3::new(0.0, 0.7, 0.2));
        let body_now = delta * body_rest;
        // The render model can itself move after binding; its inverse must cancel.
        let model_now = Mat4::from_translation(Vec3::new(3.0, -2.0, 1.0)) * model_rest;
        let mut fitted = [Mat4::IDENTITY; 2];
        for i in 0..2 {
            let offset = model_bone_bind_offset(body_rest, model_rest, fit * joints[i]);
            matrix_close(
                model_bone_fitted_world(model_rest.inverse(), body_rest, offset),
                fit * joints[i],
            );
            fitted[i] = model_bone_fitted_world(model_now.inverse(), body_now, offset);
            matrix_close(model_now * fitted[i], delta * model_rest * fit * joints[i]);
        }
        let p = Vec3::new(0.25, 0.6, -0.1);
        let inverse_bind = joints.map(|j| j.inverse());
        let sdk = model_now.transform_point3(
            (fitted[0] * inverse_bind[0]).transform_point3(p) * 0.3
                + (fitted[1] * inverse_bind[1]).transform_point3(p) * 0.7,
        );
        let expected_joints = joints.map(|j| delta * model_rest * fit * j);
        close(
            sdk,
            three_world(model_now, &expected_joints, &inverse_bind, p),
        );
        close(sdk, (delta * model_rest * fit).transform_point3(p));
    }
}

#[derive(Debug, Clone, Copy)]
struct ResolvedMat {
    index: u32,
    transparent: bool,
    variant: Variant,
    water: bool,
}

/// One mesh node, resolved at sync time.
struct Item {
    node: u32,
    mesh: u32,
    material: u32,
    transparent: bool,
    variant: Variant,
    /// Shadow flags: 1 = casts, 2 = receives.
    shadow_flags: f32,
    /// Hit-testable by pointer input.
    interactive: bool,
    /// Drawn with a water material (sets the reflection plane).
    water: bool,
    /// 2D clip region from this node or an ancestor.
    clip: crate::clip::ClipSpec,
    /// Local instance transforms and color multipliers (one identity entry
    /// for a plain mesh).
    instances: Vec<(Mat4, [f32; 3])>,
    /// Extruded text with an entrance: how each glyph instance moves.
    #[cfg(feature = "text3d")]
    glyphs: Option<Box<crate::text3d::GlyphAnim>>,
    /// Drawn in the overlay pass, after `post.stylise` (node `overlay`).
    #[cfg(feature = "stylise")]
    overlay: bool,
    /// The `Batch` that draws this item, or `NO_BATCH`.
    #[cfg_attr(not(feature = "motion-graphics"), allow(dead_code))]
    batch: u32,
}

#[cfg_attr(not(feature = "motion-graphics"), allow(dead_code))]
const NO_BATCH: u32 = u32::MAX;

/// Many static 2D shapes merged into one mesh, drawn in a single call while
/// every member sits where it was baked (checked each frame).
#[cfg(feature = "motion-graphics")]
struct Batch {
    mesh: u32,
    /// Nearest animated ancestor of the members (`None`: the scene root).
    root: Option<u32>,
    variant: Variant,
    material: u32,
    flags: f32,
    /// Colours ride in the vertices (`color` nodes on a plain material).
    packed: bool,
    /// The members' shared 2D clip region.
    clip: crate::clip::ClipSpec,
    /// Member node, its transform relative to `root`, its node color.
    members: Vec<(u32, Mat4, Option<motion_sdk_spec::Color>)>,
}

/// What shapes share to merge: root, variant, material, shadow flags, packed
/// colors, clip region.
#[cfg(feature = "motion-graphics")]
type GroupKey = (Option<u32>, Variant, u32, u32, bool, crate::clip::ClipSpec);

/// Fewer shapes than this aren't worth merging.
#[cfg(feature = "motion-graphics")]
const MIN_BATCH: usize = 16;

/// Whether node `i` or an ancestor is an overlay (kept out of stylise).
#[cfg(feature = "stylise")]
pub(crate) fn overlay_of(scene: &Scene, graph: &motion_sdk_core::SceneGraph, i: usize) -> bool {
    let mut at = Some(i as u32);
    while let Some(j) = at {
        if graph
            .ids
            .get(j as usize)
            .and_then(|id| scene.nodes.get(id))
            .is_some_and(|n| n.overlay)
        {
            return true;
        }
        at = graph.parents.get(j as usize).copied().flatten();
    }
    false
}

#[derive(Debug, Clone, Copy)]
struct Draw {
    mesh: u32,
    first: u32,
    count: u32,
    variant: Variant,
    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
    casts_shadow: bool,
}

/// Frustum planes (xyz normal, w distance), extracted from view-projection.
#[derive(Debug, Clone, Copy)]
pub struct Frustum([Vec4; 6]);

impl Frustum {
    /// For right-handed projections with a 0..1 depth range.
    pub fn from_view_proj(m: Mat4) -> Self {
        let r0 = m.row(0);
        let r1 = m.row(1);
        let r2 = m.row(2);
        let r3 = m.row(3);
        let planes = [r3 + r0, r3 - r0, r3 + r1, r3 - r1, r2, r3 - r2]
            .map(|p| p / p.truncate().length().max(1e-12));
        Self(planes)
    }

    pub fn sphere_visible(&self, center: Vec3, radius: f32) -> bool {
        self.0
            .iter()
            .all(|p| p.truncate().dot(center) + p.w >= -radius)
    }
}

pub(crate) struct MeshPass {
    module: wgpu::ShaderModule,
    /// Shader features the pipelines were built with (`feature::*`).
    features: u32,
    layout: wgpu::PipelineLayout,
    samples: u32,
    opaque_pipeline: wgpu::RenderPipeline,
    blend_pipeline: wgpu::RenderPipeline,
    outline_pipeline: wgpu::RenderPipeline,
    /// Opaque and blended pipelines for flat/toon materials, built on first
    /// use so PBR-only scenes neither compile nor pay for them.
    matte_pipelines: Option<(wgpu::RenderPipeline, wgpu::RenderPipeline)>,
    /// Some material is flat or toon.
    has_matte: bool,
    /// The two-sided opaque pipeline and the cut-out shadow pipeline, built
    /// on first use of `double_sided` or `alpha_cutoff`.
    cutout_pipelines: Option<(wgpu::RenderPipeline, wgpu::RenderPipeline)>,
    /// The soft cut-out pipeline (`Variant::Coverage`), built on first use.
    #[cfg(feature = "face")]
    coverage_pipeline: Option<wgpu::RenderPipeline>,
    /// Some mesh is a strand groom (`hair` geometry).
    #[cfg(feature = "face")]
    has_strands: bool,
    /// Some material is double-sided or a cut-out.
    has_cutout: bool,
    /// A texture slot plays a flipbook by time or angle (shader feature).
    has_flipbook: bool,
    /// The main bind group with a stand-in shadow map, for drawing cut-out
    /// shadows (a pass can't sample the map it renders).
    cut_group: Option<wgpu::BindGroup>,
    /// Opaque and blended pipelines for procedural surfaces, from their own
    /// shader module, built on first use.
    surface_pipelines: Option<(
        wgpu::ShaderModule,
        wgpu::RenderPipeline,
        wgpu::RenderPipeline,
    )>,
    surface_buf: wgpu::Buffer,
    surfaces: Vec<SurfaceRaw>,
    textures: Textures,
    slot_buf: wgpu::Buffer,
    slots: Vec<SlotRaw>,
    /// Textures the materials map: (name, src), unique by name.
    wanted: Vec<(String, String)>,
    /// Textures that asked for a `size` above [`texture::LAYER`] (stored in
    /// the large-texture array).
    large: Vec<String>,
    /// Loaded glTF models by `src`, and the `src`s the scene wants that are
    /// not loaded yet.
    #[cfg(feature = "models")]
    models: Vec<(String, crate::model::Model)>,
    wanted_models: Vec<String>,
    /// Loaded BVH mocap clips by `src`, and `src`s named by `bvh:` clips that
    /// are not loaded yet.
    #[cfg(feature = "controlnet")]
    bvhs: Vec<(String, crate::mocap::BvhClip)>,
    #[cfg(feature = "controlnet")]
    wanted_bvhs: Vec<String>,
    /// OpenPose hip and face placement measured once per loaded model `src`.
    #[cfg(feature = "controlnet")]
    actor_metrics: Vec<(String, ActorMetrics)>,
    /// The bundled humanoid animation library and its bone map, parsed
    /// the first time a scene plays a `library:` clip.
    #[cfg(feature = "humanoid")]
    library: Option<Option<(crate::model::Model, crate::humanoid::BoneMap)>>,
    /// Some clip moves its model by root motion (see `DeformKind::Clip`).
    #[cfg(feature = "humanoid")]
    root_motion: bool,
    bind_layout: wgpu::BindGroupLayout,
    shadow_sampler: wgpu::Sampler,
    /// Some material has an outline: run the outline pass.
    has_outline: bool,
    /// Some material uses `hidden_line.back_color`: run occluded dashed back-line pass.
    #[cfg(feature = "print")]
    has_hidden_back: bool,
    /// Single-sample G-buffer pipeline (`vs_gbuf` / `fs_gbuf`), created lazily.
    #[cfg(feature = "ao")]
    gbuf_pipeline: Option<wgpu::RenderPipeline>,
    /// Occluded dashed back-line pipeline (`fs_hidden_back`), created lazily.
    #[cfg(feature = "print")]
    hidden_back_pipeline: Option<wgpu::RenderPipeline>,
    /// Some material sets `wireframe: true`: run the real-topology `LineList` pass.
    #[cfg(feature = "wireframe")]
    has_wireframe: bool,
    /// Real-topology `LineList` wireframe pipeline (`vs_wire` / `fs_wire`), created lazily.
    #[cfg(feature = "wireframe")]
    wireframe_pipeline: Option<wgpu::RenderPipeline>,
    /// Legacy color management: colors are used as-is.
    legacy: bool,
    pub frame_buf: wgpu::Buffer,
    material_buf: wgpu::Buffer,
    #[cfg(feature = "print")]
    print_mat_buf: wgpu::Buffer,
    #[cfg(feature = "print")]
    print_mats: Vec<PrintMatRaw>,
    #[cfg(feature = "fur")]
    fur_mat_buf: wgpu::Buffer,
    #[cfg(feature = "fur")]
    fur_mats: Vec<FurMatRaw>,
    pub bind_group: wgpu::BindGroup,
    /// The mirrored pass above water: its frame uniform and bind group.
    mirror_buf: wgpu::Buffer,
    mirror_group: wgpu::BindGroup,
    mirror_frame: FrameRaw,
    refl_dummy: wgpu::TextureView,
    reflection: Option<Reflection>,
    /// Some item uses a water material.
    has_water: bool,
    /// World height of the first visible water surface this frame.
    water_level: Option<f32>,
    meshes: Vec<GpuMesh>,
    deforms: Vec<Deform>,
    rig_scratch: Vec<Mat4>,
    /// Morph weights set by the host every frame (`set_morph_weight`):
    /// graph index, target name or index, weight.
    #[cfg(feature = "models")]
    morph_live: Vec<(u32, String, f32)>,
    #[cfg(feature = "models")]
    morph_scratch: Vec<f32>,
    /// What each model played before the last rebuild (see `ClipWas`).
    #[cfg(feature = "models")]
    clip_was: Vec<ClipWas>,
    /// Skinning on the GPU, when the device can, and whether it is on.
    #[cfg(feature = "gpu-skin")]
    skin: Option<crate::skin_gpu::SkinPipeline>,
    #[cfg(feature = "gpu-skin")]
    skin_on: bool,
    items: Vec<Item>,
    /// Merged static 2D shapes, and whether each is still in place this frame.
    #[cfg(feature = "motion-graphics")]
    batches: Vec<Batch>,
    #[cfg(feature = "motion-graphics")]
    batch_ok: Vec<bool>,
    materials: Vec<MaterialRaw>,
    /// The materials' compiled shader graphs (see `splice_graphs`), and
    /// the ones the mesh module was last built with.
    #[cfg(feature = "shader-graph")]
    graphs: String,
    #[cfg(feature = "shader-graph")]
    graphs_built: String,
    /// Vertex `custom_shader.displace` blocks (outdoor + shader-graph).
    #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
    displaces: String,
    #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
    displaces_built: String,
    /// Fragment `custom_shader` blocks after normals (outdoor + shader-graph).
    #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
    customs: String,
    #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
    customs_built: String,
    // Per-frame scratch, reused (allocation-free once warmed up).
    instance_data: Vec<InstanceRaw>,
    blend_scratch: Vec<(f32, u32, Variant, InstanceRaw, bool)>,
    draws: Vec<Draw>,
    opaque_draws: usize,
    /// Draws from here on are overlays (drawn after the stylise pass).
    overlay_draws: usize,
    /// Draws from here on repeat the additive ones for the light target.
    light_draws: usize,
    /// The last prepared view was orthographic (flat 2D: layers order
    /// text and see-through shapes together, see [`MeshPass::flat_view`]).
    #[cfg(feature = "motion-graphics")]
    flat: bool,
    instance_buf: wgpu::Buffer,
    instance_capacity: usize,
    /// Motion blur: node world matrices a shutter earlier, and each opaque
    /// instance's model matrix then (same order as `instance_data`).
    #[cfg(feature = "motion-blur")]
    prev_world: Vec<Mat4>,
    #[cfg(feature = "motion-blur")]
    prev_models: Vec<[[f32; 4]; 4]>,
    #[cfg(feature = "motion-blur")]
    prev_buf: wgpu::Buffer,
    /// Cached static scene state: skips rebuilding & re-uploading static
    /// `instance_data` (up to tens of MB/frame) when no node moved/changed.
    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
    static_hash: Option<u64>,
    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
    cached_casters: (Vec3, Vec3),
    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
    cached_water: Option<f32>,
    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
    cached_rim: [[f32; 4]; 2],
    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
    instance_upload_dirty: std::cell::Cell<bool>,
    expand_scratch: Vec<Instance>,
    pub frame: FrameRaw,
    shadow_pipeline: wgpu::RenderPipeline,
    shadow_group: wgpu::BindGroup,
    /// Cascades 1..3: a frame-sized uniform each (only `shadow_mat` is
    /// written: the shadow pass reads nothing else) and its bind group.
    cascade_groups: Vec<(wgpu::Buffer, wgpu::BindGroup)>,
    /// Shadow matrices this frame, one per cascade (one without cascades).
    cascade_mats: Vec<Mat4>,
    /// `lighting.shadows` cascades and reach.
    cascade_setting: (u32, f32),
    /// Faces for extruded text (shared with the sprite pass's atlas).
    #[cfg(feature = "text3d")]
    fonts: crate::text::Fonts,
    shadow_view: wgpu::TextureView,
    shadow_light: Option<ShadowLight>,
    shadow_enabled: bool,
    /// Lights riding on nodes: light slot, node, local position and (spots)
    /// local target, re-placed from the node's world transform every frame.
    attached: Vec<(usize, u32, Vec3, Option<Vec3>)>,
    /// Skin materials (`materials.*.skin`): their uniform table, the
    /// scattering lookup table and pore tile they share, and the blend
    /// shape weights that drive their wrinkles and mouth each frame.
    #[cfg(feature = "face")]
    skins: crate::skin::Skins,
}

/// A buffer filled through the queue rather than `mapped_at_creation`: some
/// WebGPU implementations (e.g. Chrome on SwiftShader) refuse mapped-at-creation
/// allocations, and the queue path behaves the same everywhere.
fn upload_buffer(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    label: &str,
    data: &[u8],
    usage: wgpu::BufferUsages,
) -> wgpu::Buffer {
    let align = wgpu::COPY_BUFFER_ALIGNMENT as usize;
    let size = data.len().div_ceil(align).max(1) * align;
    let buffer = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some(label),
        size: size as u64,
        usage: usage | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let whole = data.len() / align * align;
    if whole > 0 {
        queue.write_buffer(&buffer, 0, &data[..whole]);
    }
    if whole < data.len() {
        let mut tail = [0u8; 4];
        tail[..data.len() - whole].copy_from_slice(&data[whole..]);
        queue.write_buffer(&buffer, whole as u64, &tail[..align]);
    }
    buffer
}

/// The mesh pass bind group: frame, materials, surfaces and texture slots
/// (uniforms), the shadow map and the texture array.
#[cfg_attr(
    any(feature = "face", feature = "print", feature = "fur"),
    allow(clippy::too_many_arguments)
)]
fn mesh_bind_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    [frame, materials, surfaces, slots]: [&wgpu::Buffer; 4],
    shadow_view: &wgpu::TextureView,
    shadow_sampler: &wgpu::Sampler,
    textures: &Textures,
    reflection: &wgpu::TextureView,
    #[cfg(feature = "face")] skin: &crate::skin::Skins,
    #[cfg(feature = "print")] print_mats: &wgpu::Buffer,
    #[cfg(feature = "fur")] fur_mats: &wgpu::Buffer,
) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("mesh"),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: frame.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: materials.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::TextureView(shadow_view),
            },
            wgpu::BindGroupEntry {
                binding: 3,
                resource: wgpu::BindingResource::Sampler(shadow_sampler),
            },
            wgpu::BindGroupEntry {
                binding: 4,
                resource: surfaces.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 5,
                resource: slots.as_entire_binding(),
            },
            wgpu::BindGroupEntry {
                binding: 6,
                resource: wgpu::BindingResource::TextureView(textures.view()),
            },
            wgpu::BindGroupEntry {
                binding: 7,
                resource: wgpu::BindingResource::Sampler(&textures.sampler),
            },
            wgpu::BindGroupEntry {
                binding: 8,
                resource: wgpu::BindingResource::TextureView(reflection),
            },
            wgpu::BindGroupEntry {
                binding: 9,
                resource: wgpu::BindingResource::TextureView(textures.hi_view()),
            },
            wgpu::BindGroupEntry {
                binding: 10,
                resource: wgpu::BindingResource::Sampler(&textures.hi_sampler),
            },
            #[cfg(feature = "face")]
            skin.entry(11),
            #[cfg(feature = "face")]
            skin.entry(12),
            #[cfg(feature = "face")]
            skin.entry(13),
            #[cfg(feature = "face")]
            skin.entry(14),
            #[cfg(feature = "print")]
            wgpu::BindGroupEntry {
                binding: 15,
                resource: print_mats.as_entire_binding(),
            },
            #[cfg(feature = "fur")]
            wgpu::BindGroupEntry {
                binding: 16,
                resource: fur_mats.as_entire_binding(),
            },
        ],
    })
}

/// The mirrored scene above a water plane, rendered at reduced size.
struct Reflection {
    size: (u32, u32, u32),
    msaa: Option<wgpu::TextureView>,
    color: wgpu::TextureView,
    depth: wgpu::TextureView,
}

fn instance_buffer(device: &wgpu::Device, capacity: usize) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("instances"),
        size: (capacity * std::mem::size_of::<InstanceRaw>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

#[cfg(feature = "motion-blur")]
fn prev_buffer(device: &wgpu::Device, capacity: usize) -> wgpu::Buffer {
    device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("prev-instances"),
        size: (capacity * std::mem::size_of::<[[f32; 4]; 4]>()) as u64,
        usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    })
}

impl MeshPass {
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue, samples: u32) -> Self {
        // The smallest variant until the first frame picks the scene's
        // (see `ensure_specialized`): cheap to compile.
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("mesh"),
            source: wgpu::ShaderSource::Wgsl(specialized(&mesh_source(), 0).into()),
        });
        let uniform_entry = |binding| wgpu::BindGroupLayoutEntry {
            binding,
            visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
            ty: wgpu::BindingType::Buffer {
                ty: wgpu::BufferBindingType::Uniform,
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        };
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("mesh"),
            entries: &[
                uniform_entry(0),
                uniform_entry(1),
                wgpu::BindGroupLayoutEntry {
                    binding: 2,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Depth,
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 3,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Comparison),
                    count: None,
                },
                uniform_entry(4),
                uniform_entry(5),
                wgpu::BindGroupLayoutEntry {
                    binding: 6,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2Array,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 7,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 8,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                // Large textures (`size` above 1024).
                wgpu::BindGroupLayoutEntry {
                    binding: 9,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: true },
                        view_dimension: wgpu::TextureViewDimension::D2Array,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 10,
                    visibility: wgpu::ShaderStages::FRAGMENT,
                    ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
                    count: None,
                },
                #[cfg(feature = "face")]
                crate::skin::layout_entry(11),
                #[cfg(feature = "face")]
                crate::skin::layout_entry(12),
                #[cfg(feature = "face")]
                crate::skin::layout_entry(13),
                #[cfg(feature = "face")]
                crate::skin::layout_entry(14),
                #[cfg(feature = "print")]
                uniform_entry(15),
                #[cfg(feature = "fur")]
                uniform_entry(16),
            ],
        });
        let shadow_view = device
            .create_texture(&wgpu::TextureDescriptor {
                label: Some("shadow-map"),
                size: wgpu::Extent3d {
                    width: SHADOW_SIZE,
                    height: SHADOW_SIZE,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: DEPTH_FORMAT,
                usage: wgpu::TextureUsages::RENDER_ATTACHMENT
                    | wgpu::TextureUsages::TEXTURE_BINDING,
                view_formats: &[],
            })
            .create_view(&Default::default());
        let shadow_sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("shadow"),
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            compare: Some(wgpu::CompareFunction::LessEqual),
            ..Default::default()
        });
        let frame_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("frame"),
            size: std::mem::size_of::<FrameRaw>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let material_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("materials"),
            size: (MAX_MATERIALS * std::mem::size_of::<MaterialRaw>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        #[cfg(feature = "print")]
        let print_mat_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("print-materials"),
            size: (MAX_MATERIALS * std::mem::size_of::<PrintMatRaw>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        #[cfg(feature = "fur")]
        let fur_mat_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("fur-materials"),
            size: (MAX_MATERIALS * std::mem::size_of::<FurMatRaw>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let surface_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("surfaces"),
            size: (MAX_MATERIALS * std::mem::size_of::<SurfaceRaw>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let slot_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("texture-slots"),
            size: (texture::MAX_SLOTS * std::mem::size_of::<SlotRaw>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let textures = Textures::new(device, queue);
        let refl_dummy = crate::targets::tex(
            device,
            "reflection-none",
            1,
            1,
            1,
            HDR_FORMAT,
            wgpu::TextureUsages::TEXTURE_BINDING,
        )
        .create_view(&Default::default());
        #[cfg(feature = "face")]
        let skins = crate::skin::Skins::new(device, queue);
        let mirror_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("mirror-frame"),
            size: std::mem::size_of::<FrameRaw>() as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let bind_group = mesh_bind_group(
            device,
            &layout,
            [&frame_buf, &material_buf, &surface_buf, &slot_buf],
            &shadow_view,
            &shadow_sampler,
            &textures,
            &refl_dummy,
            #[cfg(feature = "face")]
            &skins,
            #[cfg(feature = "print")]
            &print_mat_buf,
            #[cfg(feature = "fur")]
            &fur_mat_buf,
        );
        let mirror_group = mesh_bind_group(
            device,
            &layout,
            [&mirror_buf, &material_buf, &surface_buf, &slot_buf],
            &shadow_view,
            &shadow_sampler,
            &textures,
            &refl_dummy,
            #[cfg(feature = "face")]
            &skins,
            #[cfg(feature = "print")]
            &print_mat_buf,
            #[cfg(feature = "fur")]
            &fur_mat_buf,
        );
        let pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("mesh"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let (opaque_pipeline, blend_pipeline, outline_pipeline) =
            build_pipelines(device, &module, &pl, samples);
        let shadow_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("shadow"),
            entries: &[uniform_entry(0)],
        });
        let shadow_group = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("shadow"),
            layout: &shadow_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: frame_buf.as_entire_binding(),
            }],
        });
        // The lean player draws one map: no cascade buffers.
        let cascade_groups = (1..if cfg!(feature = "cascades") {
            MAX_CASCADES
        } else {
            1
        })
            .map(|_| {
                let buf = device.create_buffer(&wgpu::BufferDescriptor {
                    label: Some("shadow cascade"),
                    size: std::mem::size_of::<FrameRaw>() as u64,
                    usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
                    mapped_at_creation: false,
                });
                let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: Some("shadow cascade"),
                    layout: &shadow_layout,
                    entries: &[wgpu::BindGroupEntry {
                        binding: 0,
                        resource: buf.as_entire_binding(),
                    }],
                });
                (buf, group)
            })
            .collect();
        let shadow_pl = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("shadow"),
            bind_group_layouts: &[Some(&shadow_layout)],
            immediate_size: 0,
        });
        let shadow_pipeline = build_shadow_pipeline(device, &module, &shadow_pl, false);
        Self {
            module,
            features: 0,
            layout: pl,
            samples,
            opaque_pipeline,
            blend_pipeline,
            outline_pipeline,
            matte_pipelines: None,
            has_matte: false,
            cutout_pipelines: None,
            #[cfg(feature = "face")]
            coverage_pipeline: None,
            #[cfg(feature = "face")]
            has_strands: false,
            has_cutout: false,
            has_flipbook: false,
            cut_group: None,
            surface_pipelines: None,
            surface_buf,
            surfaces: Vec::new(),
            textures,
            slot_buf,
            slots: Vec::new(),
            wanted: Vec::new(),
            large: Vec::new(),
            #[cfg(feature = "models")]
            models: Vec::new(),
            wanted_models: Vec::new(),
            #[cfg(feature = "controlnet")]
            bvhs: Vec::new(),
            #[cfg(feature = "controlnet")]
            wanted_bvhs: Vec::new(),
            #[cfg(feature = "controlnet")]
            actor_metrics: Vec::new(),
            #[cfg(feature = "humanoid")]
            library: None,
            #[cfg(feature = "humanoid")]
            root_motion: false,
            bind_layout: layout,
            shadow_sampler,
            has_outline: false,
            #[cfg(feature = "print")]
            has_hidden_back: false,
            #[cfg(feature = "ao")]
            gbuf_pipeline: None,
            #[cfg(feature = "print")]
            hidden_back_pipeline: None,
            #[cfg(feature = "wireframe")]
            has_wireframe: false,
            #[cfg(feature = "wireframe")]
            wireframe_pipeline: None,
            legacy: false,
            frame_buf,
            material_buf,
            #[cfg(feature = "print")]
            print_mat_buf,
            #[cfg(feature = "print")]
            print_mats: Vec::new(),
            #[cfg(feature = "fur")]
            fur_mat_buf,
            #[cfg(feature = "fur")]
            fur_mats: Vec::new(),
            bind_group,
            mirror_buf,
            mirror_group,
            mirror_frame: FrameRaw::zeroed(),
            refl_dummy,
            reflection: None,
            has_water: false,
            water_level: None,
            meshes: Vec::new(),
            deforms: Vec::new(),
            rig_scratch: Vec::new(),
            #[cfg(feature = "models")]
            morph_live: Vec::new(),
            #[cfg(feature = "models")]
            morph_scratch: Vec::new(),
            #[cfg(feature = "models")]
            clip_was: Vec::new(),
            #[cfg(feature = "gpu-skin")]
            skin: None,
            #[cfg(feature = "gpu-skin")]
            skin_on: true,
            items: Vec::new(),
            materials: Vec::new(),
            #[cfg(feature = "shader-graph")]
            graphs: String::new(),
            #[cfg(feature = "shader-graph")]
            graphs_built: String::new(),
            #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
            displaces: String::new(),
            #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
            displaces_built: String::new(),
            #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
            customs: String::new(),
            #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
            customs_built: String::new(),
            instance_data: Vec::new(),
            #[cfg(feature = "motion-graphics")]
            batches: Vec::new(),
            #[cfg(feature = "motion-graphics")]
            batch_ok: Vec::new(),
            blend_scratch: Vec::new(),
            draws: Vec::new(),
            opaque_draws: 0,
            overlay_draws: 0,
            light_draws: 0,
            #[cfg(feature = "motion-graphics")]
            flat: false,
            instance_buf: instance_buffer(device, 64),
            instance_capacity: 64,
            #[cfg(feature = "motion-blur")]
            prev_world: Vec::new(),
            #[cfg(feature = "motion-blur")]
            prev_models: Vec::new(),
            #[cfg(feature = "motion-blur")]
            prev_buf: prev_buffer(device, 64),
            #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
            static_hash: None,
            #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
            cached_casters: (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN)),
            #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
            cached_water: None,
            #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
            cached_rim: [[0.0; 4]; 2],
            #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
            instance_upload_dirty: std::cell::Cell::new(true),
            expand_scratch: Vec::new(),
            frame: FrameRaw::zeroed(),
            shadow_pipeline,
            shadow_group,
            cascade_groups,
            cascade_mats: Vec::with_capacity(MAX_CASCADES),
            cascade_setting: (0, 0.0),
            #[cfg(feature = "text3d")]
            fonts: crate::text::Fonts::default_set(),
            shadow_view,
            shadow_light: None,
            shadow_enabled: false,
            attached: Vec::new(),
            #[cfg(feature = "face")]
            skins,
        }
    }

    /// Textures the materials map that are not loaded (or whose `src`
    /// changed): `(name, src)`.
    pub fn missing_textures(&self) -> impl Iterator<Item = (&str, &str)> {
        self.wanted
            .iter()
            .filter(|(n, s)| {
                // Missing, or loaded into the other array than its `size` asks for.
                let hi = self.large.contains(n);
                self.textures.get(n, s).is_none_or(|(_, _, h)| h != hi)
            })
            .map(|(n, s)| (n.as_str(), s.as_str()))
    }

    /// Store a decoded image for texture `name` (call `rebuild` after).
    pub fn insert_texture(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        name: &str,
        src: &str,
        image: &crate::Image,
    ) -> Result<(), crate::RenderError> {
        let hi = self.large.iter().any(|n| n == name);
        if self.textures.insert(device, queue, name, src, image, hi)? {
            self.regroup(device);
        }
        Ok(())
    }

    /// Unload textures `keep` rejects (call `rebuild` after).
    #[cfg(feature = "film")]
    pub fn retain_textures(&mut self, keep: impl Fn(&str) -> bool) {
        self.textures.retain(keep);
    }

    /// Loaded textures, and the texture-array layers holding them.
    #[cfg(feature = "film")]
    pub fn resident_textures(&self) -> (usize, u32) {
        self.textures.resident()
    }

    /// Edge in pixels texture `name` is stored at (1024, or the large
    /// array's edge for textures with a larger `size`).
    pub fn texture_edge(&self, name: &str) -> u32 {
        if self.large.iter().any(|n| n == name) {
            self.textures.hi_edge()
        } else {
            texture::LAYER
        }
    }

    /// Generate the CSS-style gradient and procedural pattern textures
    /// materials map (they need no loading, so never show up as missing).
    #[cfg(feature = "motion-graphics")]
    fn make_gradients(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, scene: &Scene) {
        let maps = scene
            .materials
            .values()
            .flat_map(|m| {
                [
                    &m.map,
                    &m.emissive_map,
                    &m.occlusion_map,
                    &m.alpha_map,
                    &m.normal_map,
                    &m.metallic_roughness_map,
                ]
            })
            .flatten();
        for map in maps {
            let Some(t) = scene.textures.get(&map.texture) else {
                continue;
            };
            if self.textures.get(&map.texture, &t.src).is_some() {
                continue;
            }
            let image = match motion_sdk_spec::Gradient::parse(&t.src) {
                Some(Ok(g)) => texture::gradient_image(&g),
                Some(Err(_)) => continue,
                None => match texture::generated_image(&t.src) {
                    Some(image) => image,
                    None => continue,
                },
            };
            // Sizes are always valid, so insertion cannot fail.
            let _ = self.insert_texture(device, queue, &map.texture, &t.src, &image);
        }
    }

    /// Recreate the main and mirrored bind groups (textures or the
    /// reflection target changed).
    fn regroup(&mut self, device: &wgpu::Device) {
        let refl = self
            .reflection
            .as_ref()
            .map_or(&self.refl_dummy, |r| &r.color);
        let group = |frame: &wgpu::Buffer, refl: &wgpu::TextureView| {
            mesh_bind_group(
                device,
                &self.bind_layout,
                [frame, &self.material_buf, &self.surface_buf, &self.slot_buf],
                &self.shadow_view,
                &self.shadow_sampler,
                &self.textures,
                refl,
                #[cfg(feature = "face")]
                &self.skins,
                #[cfg(feature = "print")]
                &self.print_mat_buf,
                #[cfg(feature = "fur")]
                &self.fur_mat_buf,
            )
        };
        self.bind_group = group(&self.frame_buf, refl);
        self.mirror_group = group(&self.mirror_buf, &self.refl_dummy);
        self.cut_group = self.has_cutout.then(|| self.make_cut_group(device));
    }

    fn make_cut_group(&self, device: &wgpu::Device) -> wgpu::BindGroup {
        let none = crate::targets::tex(
            device,
            "shadow-none",
            1,
            1,
            1,
            DEPTH_FORMAT,
            wgpu::TextureUsages::TEXTURE_BINDING,
        )
        .create_view(&Default::default());
        mesh_bind_group(
            device,
            &self.bind_layout,
            [
                &self.frame_buf,
                &self.material_buf,
                &self.surface_buf,
                &self.slot_buf,
            ],
            &none,
            &self.shadow_sampler,
            &self.textures,
            &self.refl_dummy,
            #[cfg(feature = "face")]
            &self.skins,
            #[cfg(feature = "print")]
            &self.print_mat_buf,
            #[cfg(feature = "fur")]
            &self.fur_mat_buf,
        )
    }

    /// World height of the water this frame (after `build`).
    pub fn water_level(&self) -> Option<f32> {
        self.water_level
    }

    pub fn shadow_view(&self) -> &wgpu::TextureView {
        &self.shadow_view
    }

    pub fn shadow_sampler(&self) -> &wgpu::Sampler {
        &self.shadow_sampler
    }

    /// Make sure the reflection target exists at `width` x `height` (water
    /// scenes only).
    pub fn ensure_reflection(&mut self, device: &wgpu::Device, width: u32, height: u32) {
        let size = (width.max(1), height.max(1), self.samples);
        if !self.has_water || self.reflection.as_ref().is_some_and(|r| r.size == size) {
            return;
        }
        use wgpu::TextureUsages as U;
        let (w, h, samples) = size;
        let view = |t: wgpu::Texture| t.create_view(&Default::default());
        let t = |label, samples, format, usage| {
            view(crate::targets::tex(
                device, label, w, h, samples, format, usage,
            ))
        };
        self.reflection = Some(Reflection {
            size,
            msaa: (samples > 1)
                .then(|| t("reflection-msaa", samples, HDR_FORMAT, U::RENDER_ATTACHMENT)),
            color: t(
                "reflection",
                1,
                HDR_FORMAT,
                U::RENDER_ATTACHMENT | U::TEXTURE_BINDING,
            ),
            depth: t(
                "reflection-depth",
                samples,
                DEPTH_FORMAT,
                U::RENDER_ATTACHMENT,
            ),
        });
        self.regroup(device);
    }

    /// Set this frame's water uniforms: the inverse output size, and the
    /// mirrored camera (`view_proj`, position) when there is water.
    pub fn set_mirror(&mut self, inv_size: [f32; 2], mirror: Option<(Mat4, Vec3)>) {
        let level = self.water_level.unwrap_or(0.0);
        let on = mirror.is_some() && self.reflection.is_some();
        self.frame.water = [inv_size[0], inv_size[1], if on { 1.0 } else { 0.0 }, level];
        if let Some((vp, cam)) = mirror {
            self.mirror_frame = self.frame;
            self.mirror_frame.view_proj = vp.to_cols_array_2d();
            self.mirror_frame.cam_pos = [cam.x, cam.y, cam.z, self.frame.cam_pos[3]];
            self.mirror_frame.water = [inv_size[0], inv_size[1], 2.0, level];
        }
    }

    /// Draw the scene mirrored about the water into the reflection target.
    pub fn encode_reflection(&self, enc: &mut wgpu::CommandEncoder) {
        let (Some(_), Some(r)) = (self.water_level, &self.reflection) else {
            return;
        };
        let (view, resolve) = match &r.msaa {
            Some(msaa) => (msaa, Some(&r.color)),
            None => (&r.color, None),
        };
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("reflection"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view,
                depth_slice: None,
                resolve_target: resolve,
                ops: wgpu::Operations {
                    load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                    store: wgpu::StoreOp::Store,
                },
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &r.depth,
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
        self.draw_range_filtered(
            &mut pass,
            self.pipes(0),
            &self.mirror_group,
            0..self.opaque_draws,
            2,
        );
        self.draw_range(
            &mut pass,
            self.pipes(1),
            &self.mirror_group,
            self.opaque_draws..self.light_draws,
        );
    }

    /// Shader features this scene uses: env map kind, fog, shadows, water and
    /// the material features of the materials actually drawn.
    fn scene_features(&self) -> u32 {
        let mut f = match (self.frame.ambient[3] + 0.5) as u32 {
            1 => feature::ENV1,
            2 => feature::ENV2,
            3 => feature::ENV3,
            4 => feature::ENV4,
            5 => feature::ENV5,
            _ => 0,
        };
        if self.frame.env[2] > 0.0 {
            f |= feature::FOG;
        }
        #[cfg(feature = "print")]
        if self.frame.pfx[0][3] > 0.0 {
            f |= feature::FOG;
        }
        if self.shadow_light.is_some() {
            f |= feature::SHADOW;
        }
        if self.has_water {
            f |= feature::WATER;
        }
        for item in &self.items {
            let Some(m) = self.materials.get(item.material as usize) else {
                continue;
            };
            if m.extra[0] > 0.0 {
                f |= feature::CLEARCOAT;
            }
            if m.extra[1] > 0.0 {
                f |= feature::IRID;
            }
            if m.pbr[2] > 0.0 {
                f |= feature::TRANSMISSION;
            }
            if m.layer[0] > 0.5 {
                f |= feature::SHEEN;
            }
            if m.water[0] < 0.0 && m.water[2] > 0.5 {
                f |= feature::PBRMAPS;
            }
            #[cfg(feature = "face")]
            {
                if self.skins.on(item.material) {
                    f |= feature::SKIN | feature::PBRMAPS;
                }
                // Eyes and hair read the skin table, so carry its code too.
                f |= match self.skins.kind(item.material) {
                    crate::skin::KIND_EYE | crate::skin::KIND_TEAR => {
                        feature::EYE | feature::SKIN | feature::PBRMAPS
                    }
                    crate::skin::KIND_HAIR => {
                        feature::HAIR | feature::COVERAGE | feature::SKIN | feature::PBRMAPS
                    }
                    _ => 0,
                };
                if item.variant == Variant::Coverage {
                    f |= feature::COVERAGE;
                }
            }
        }
        #[cfg(feature = "face")]
        if self.has_strands {
            f |= feature::HAIR | feature::COVERAGE | feature::SKIN | feature::PBRMAPS;
        }
        if self.has_flipbook {
            f |= feature::FLIPBOOK;
        }
        f
    }

    /// Rebuild the pipelines from a shader with only the features this scene
    /// uses, when they changed (after `rebuild` / `set_lighting`).
    pub fn ensure_specialized(&mut self, device: &wgpu::Device) {
        self.rebuild_pipelines(device, self.samples, self.scene_features());
        #[cfg(feature = "print")]
        if self.has_hidden_back && self.hidden_back_pipeline.is_none() {
            self.hidden_back_pipeline = Some(build_hidden_back_pipeline(
                device,
                &self.module,
                &self.layout,
                self.samples,
            ));
        }
        #[cfg(feature = "wireframe")]
        if self.has_wireframe && self.wireframe_pipeline.is_none() {
            self.wireframe_pipeline = Some(build_wireframe_pipeline(
                device,
                &self.module,
                &self.layout,
                self.samples,
            ));
        }
    }

    #[cfg(feature = "ao")]
    pub fn ensure_gbuf(&mut self, device: &wgpu::Device) {
        if self.gbuf_pipeline.is_none() {
            self.gbuf_pipeline = Some(build_gbuf_pipeline(device, &self.module, &self.layout));
        }
    }

    /// Recreate pipelines when the MSAA sample count changes.
    pub fn ensure_samples(&mut self, device: &wgpu::Device, samples: u32) {
        self.rebuild_pipelines(device, samples, self.features);
    }

    /// Recreate the pipelines for `samples` and shader `features`, compiling
    /// the shaders again only when the features changed.
    fn rebuild_pipelines(&mut self, device: &wgpu::Device, samples: u32, features: u32) {
        #[cfg(not(feature = "shader-graph"))]
        if samples == self.samples && features == self.features {
            return;
        }
        #[cfg(not(feature = "shader-graph"))]
        let changed = features != self.features;
        #[cfg(all(feature = "shader-graph", not(feature = "outdoor")))]
        let graphs = self.graphs != self.graphs_built;
        #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
        let graphs = self.graphs != self.graphs_built
            || self.displaces != self.displaces_built
            || self.customs != self.customs_built;
        #[cfg(feature = "shader-graph")]
        if samples == self.samples && features == self.features && !graphs {
            return;
        }
        #[cfg(feature = "shader-graph")]
        let changed = features != self.features || graphs;
        if changed {
            #[cfg(not(feature = "shader-graph"))]
            {
                self.module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("mesh"),
                    source: wgpu::ShaderSource::Wgsl(specialized(&mesh_source(), features).into()),
                });
            }
            #[cfg(feature = "shader-graph")]
            {
                let src = specialized(&mesh_source(), features);
                self.graphs_built.clone_from(&self.graphs);
                #[cfg(feature = "outdoor")]
                self.displaces_built.clone_from(&self.displaces);
                #[cfg(feature = "outdoor")]
                self.customs_built.clone_from(&self.customs);
                let src = if self.graphs.is_empty() {
                    src
                } else {
                    splice_graphs(&src, &self.graphs)
                };
                #[cfg(feature = "outdoor")]
                let src = if self.displaces.is_empty() && self.customs.is_empty() {
                    src.replace("/*CS_DISPLACE*/", "")
                        .replace("/*CS_FRAG*/", "")
                } else {
                    splice_custom(&src, &self.displaces, &self.customs)
                };
                #[cfg(not(feature = "outdoor"))]
                let src = src
                    .replace("/*CS_DISPLACE*/", "")
                    .replace("/*CS_FRAG*/", "");
                self.module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("mesh"),
                    source: wgpu::ShaderSource::Wgsl(src.into()),
                });
            }
        }
        self.features = features;
        self.samples = samples;
        (
            self.opaque_pipeline,
            self.blend_pipeline,
            self.outline_pipeline,
        ) = build_pipelines(device, &self.module, &self.layout, samples);
        if self.matte_pipelines.is_some() {
            self.matte_pipelines = Some(build_matte_pipelines(
                device,
                &self.module,
                &self.layout,
                samples,
            ));
        }
        if self.cutout_pipelines.is_some() {
            self.cutout_pipelines = Some(build_cutout_pipelines(
                device,
                &self.module,
                &self.layout,
                samples,
            ));
        }
        #[cfg(feature = "face")]
        if self.coverage_pipeline.is_some() {
            self.coverage_pipeline = Some(build_coverage_pipeline(
                device,
                &self.module,
                &self.layout,
                samples,
            ));
        }
        #[cfg(feature = "ao")]
        if self.gbuf_pipeline.is_some() {
            self.gbuf_pipeline = Some(build_gbuf_pipeline(device, &self.module, &self.layout));
        }
        #[cfg(feature = "print")]
        if self.hidden_back_pipeline.is_some() {
            self.hidden_back_pipeline = Some(build_hidden_back_pipeline(
                device,
                &self.module,
                &self.layout,
                samples,
            ));
        }
        #[cfg(feature = "wireframe")]
        if self.wireframe_pipeline.is_some() {
            self.wireframe_pipeline = Some(build_wireframe_pipeline(
                device,
                &self.module,
                &self.layout,
                samples,
            ));
        }
        #[cfg(feature = "face")]
        {
            self.frame.style[3] = samples as f32;
        }
        if let Some((module, ..)) = self.surface_pipelines.take() {
            let module = if changed {
                device.create_shader_module(wgpu::ShaderModuleDescriptor {
                    label: Some("mesh-surface"),
                    source: wgpu::ShaderSource::Wgsl(
                        specialized(&surface_source(), features).into(),
                    ),
                })
            } else {
                module
            };
            let (o, b) = build_surface_pipelines(device, &module, &self.layout, samples);
            self.surface_pipelines = Some((module, o, b));
        }
    }

    /// Rebuild the material table (on material changes).
    fn rebuild_materials(
        &mut self,
        queue: &wgpu::Queue,
        scene: &Scene,
    ) -> BTreeMap<String, ResolvedMat> {
        let mut map = BTreeMap::new();
        self.materials.clear();
        #[cfg(feature = "print")]
        self.print_mats.clear();
        #[cfg(feature = "fur")]
        self.fur_mats.clear();
        #[cfg(feature = "shader-graph")]
        self.graphs.clear();
        #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
        self.displaces.clear();
        #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
        self.customs.clear();
        self.surfaces.clear();
        self.slots.clear();
        self.wanted.clear();
        #[cfg(feature = "face")]
        self.skins.clear();
        let legacy = scene.post.color_management == ColorManagement::Legacy;
        self.legacy = legacy;
        let mut has_outline = false;
        #[cfg(feature = "print")]
        let mut has_hidden_back = false;
        #[cfg(feature = "wireframe")]
        let mut has_wireframe = false;
        let mut has_matte = false;
        let mut has_cutout = false;
        let mut has_flipbook = false;
        let surfaces = &mut self.surfaces;
        #[cfg(feature = "print")]
        let print_mats = &mut self.print_mats;
        #[cfg(feature = "fur")]
        let fur_mats = &mut self.fur_mats;
        #[cfg(feature = "shader-graph")]
        let graphs = &mut self.graphs;
        #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
        let displaces = &mut self.displaces;
        #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
        let customs = &mut self.customs;
        #[cfg(feature = "face")]
        let skins = &mut self.skins;
        let (slots, wanted, textures, large) = (
            &mut self.slots,
            &mut self.wanted,
            &self.textures,
            &self.large,
        );
        let mut push = |name: String, m: &Material, materials: &mut Vec<MaterialRaw>| {
            if materials.len() >= MAX_MATERIALS {
                return;
            }
            let r = m.resolve();
            // Texture maps: a slot each once the image is loaded (-1 until then).
            // Returns the slot and whether the image has transparent pixels.
            // `data`: the image holds numbers, not colour (occlusion), so it
            // is read back without the sRGB decode (same path as legacy).
            let mut slot = |map: &Option<motion_sdk_spec::TextureMap>, data: bool| -> (f32, bool) {
                let Some(map) = map else { return (-1.0, false) };
                let src = match scene.textures.get(&map.texture) {
                    Some(t) => {
                        if !wanted.iter().any(|(n, _)| *n == map.texture) {
                            wanted.push((map.texture.clone(), t.src.clone()));
                        }
                        t.src.as_str()
                    }
                    // A model's own image: uploaded with the model, never fetched.
                    #[cfg(feature = "model-materials")]
                    None if crate::model::is_own_texture(&map.texture) => map.texture.as_str(),
                    None => return (-1.0, false),
                };
                // A large texture still loading draws plain (not from the small array).
                let want_hi = large.contains(&map.texture);
                match textures.get(&map.texture, src) {
                    Some((layer, a, hi)) if hi == want_hi && slots.len() < texture::MAX_SLOTS => {
                        let [u, v] = map.uv_rows();
                        // Generated gradients (the only textures whose
                        // source names one) clamp at the edge instead of
                        // wrapping (mesh.wgsl `sample_map`).
                        let clamp = cfg!(feature = "motion-graphics") && src.contains("-gradient(");
                        let flags = u32::from(legacy || data)
                            | (u32::from(clamp) << 1)
                            | (u32::from(hi) << 2);
                        let raw = match &map.flipbook {
                            Some(fb) => {
                                let (cols, rows) = (fb.columns.clamp(1, 64), fb.rows.clamp(1, 64));
                                let n = fb.frame_count();
                                let (su, sv) = (1.0 / cols as f32, 1.0 / rows as f32);
                                let start = (fb.frame.max(0.0) as u32) % n;
                                let [ou, ov] = map.offset;
                                match fb.by {
                                    // A fixed frame: an ordinary UV transform.
                                    FlipbookKey::Index => SlotRaw {
                                        u: [su, 0.0, ou + (start % cols) as f32 * su, layer as f32],
                                        v: [0.0, sv, ov + (start / cols) as f32 * sv, flags as f32],
                                    },
                                    by => {
                                        has_flipbook = true;
                                        let mode = if by == FlipbookKey::Angle { 2 } else { 1 };
                                        let bits = flags
                                            | (mode << 3)
                                            | ((cols - 1) << 5)
                                            | ((rows - 1) << 11);
                                        SlotRaw {
                                            u: [su, fb.fps, ou, layer as f32],
                                            v: [(start * 4097 + n) as f32, sv, ov, bits as f32],
                                        }
                                    }
                                }
                            }
                            None => SlotRaw {
                                u: [u[0], u[1], u[2], layer as f32],
                                v: [v[0], v[1], v[2], flags as f32],
                            },
                        };
                        slots.push(raw);
                        ((slots.len() - 1) as f32, a)
                    }
                    _ => (-1.0, false),
                }
            };
            let (map_slot, alpha_map) = slot(&m.map, false);
            let (emissive_slot, _) = slot(&m.emissive_map, false);
            let (occlusion_slot, _) = slot(&m.occlusion_map, true);
            let (alpha_slot, _) = slot(&m.alpha_map, true);
            // Normal and metal/rough maps hold data, not colour.
            let (normal_slot, _) = slot(&m.normal_map, true);
            let (mr_slot, _) = slot(&m.metallic_roughness_map, true);
            #[cfg(feature = "face")]
            let lit = !r.unlit && r.shading == Shading::Pbr && m.water.is_none();
            #[cfg(feature = "face")]
            skins.push(m, lit, &mut slot, legacy);
            // A tear film is only a sharp reflection: clear, colourless and
            // casting no shadow (transparent things don't).
            #[cfg(feature = "face")]
            let tear = m
                .tear
                .filter(|_| lit && m.hair.is_none() && m.eye.is_none());
            #[cfg(feature = "face")]
            let r = match tear {
                Some(t) => {
                    let k = t.f0.clamp(0.0, 0.2).sqrt();
                    motion_sdk_spec::ResolvedMaterial {
                        color: motion_sdk_spec::Color::BLACK,
                        opacity: 0.0,
                        metalness: 0.0,
                        roughness: t.roughness.clamp(0.01, 0.5),
                        transmission: 0.0,
                        ior: (1.0 + k) / (1.0 - k).max(1e-3),
                        specular: 1.0,
                        specular_color: motion_sdk_spec::Color::WHITE,
                        ..r
                    }
                }
                None => r,
            };
            // Soft cut-outs (`alpha_to_coverage`, and always for hair).
            #[cfg(feature = "face")]
            let coverage = lit
                && tear.is_none()
                && r.surface.is_none()
                && (m.alpha_to_coverage == Some(true) || m.hair.is_some());
            #[cfg(not(feature = "face"))]
            let coverage = false;
            let alpha_map = alpha_map || alpha_slot >= 0.0;
            let surface = r.surface.filter(|_| !r.unlit);
            surfaces.push(surface.map_or(SurfaceRaw::zeroed(), |sf| {
                let c = working(sf.second_color(r.color), legacy);
                let kind = match sf.pattern {
                    SurfacePattern::Noise => 1.0,
                    SurfacePattern::Gravel => 2.0,
                    SurfacePattern::Rock => 3.0,
                    SurfacePattern::Rust => 4.0,
                    SurfacePattern::Stucco => 5.0,
                };
                let scale = sf.scale().max(1e-3);
                // Seed offsets stay small so the hash keeps its precision.
                let o = |k: u32| (sf.seed.wrapping_mul(k) % 1000) as f32 * 0.137;
                SurfaceRaw {
                    color2: [c[0], c[1], c[2], kind],
                    p: [1.0 / scale, sf.contrast, sf.bump, sf.roughness_variation],
                    q: [o(7919), o(104_729), o(15_485_863), scale],
                }
            }));
            let base = working(r.color, legacy);
            let add = m.blend == Some(motion_sdk_spec::Blend::Add);
            let em = working(r.emissive, legacy);
            let outline = r.outline.filter(|o| o.width > 0.0).map_or([0.0; 4], |o| {
                let c = working(o.color, legacy);
                [c[0], c[1], c[2], o.width]
            });
            has_outline |= outline[3] > 0.0;
            let shading = match r.shading {
                Shading::Pbr => {
                    #[cfg(feature = "print")]
                    if m.cel.is_some() {
                        r.bands.clamp(2, 8) as f32
                    } else {
                        0.0
                    }
                    #[cfg(not(feature = "print"))]
                    {
                        0.0
                    }
                }
                Shading::Flat => 1.0,
                Shading::Toon => r.bands.clamp(2, 8) as f32,
            };
            #[cfg(feature = "print")]
            let matte = (r.shading != Shading::Pbr || m.cel.is_some() || m.hidden_line.is_some())
                && !r.unlit
                && surface.is_none();
            #[cfg(not(feature = "print"))]
            let matte = r.shading != Shading::Pbr && !r.unlit && surface.is_none();
            has_matte |= matte;
            // Cut-outs draw opaque: depth-tested and depth-writing, so they
            // need no sorting (glTF `MASK`).
            let cutoff = m.alpha_cutoff.filter(|_| m.water.is_none());
            let cutoff = if coverage {
                Some(cutoff.unwrap_or(0.5))
            } else {
                cutoff
            };
            // Outdoor leaf cards use matte + transmission for thin lighting without
            // transparent sorting; lean/XR bundles keep the simpler rule.
            #[cfg(feature = "outdoor")]
            let transparent = cutoff.is_none()
                && (r.opacity < 1.0 || (r.transmission > 0.0 && !matte) || alpha_map || add);
            #[cfg(not(feature = "outdoor"))]
            let transparent =
                cutoff.is_none() && (r.opacity < 1.0 || r.transmission > 0.0 || alpha_map || add);
            #[cfg(feature = "shader-graph")]
            let transparent = {
                let idx = materials.len();
                let mut t = transparent;
                if let Some(g) = m.shader_graph.as_ref() {
                    let is = |map: &Option<motion_sdk_spec::TextureMap>, name: &str| {
                        map.as_ref().is_some_and(|t| t.texture == name)
                    };
                    let tex = |name: &str| {
                        if is(&m.map, name) {
                            "mat.tex.x"
                        } else if is(&m.emissive_map, name) {
                            "mat.tex.y"
                        } else {
                            "-1.0"
                        }
                    };
                    if let Some(code) =
                        motion_sdk_spec::shader_graph_compiler::compile_wgsl_json(g, &tex)
                    {
                        graphs.push_str("if(sg_i==");
                        graphs.push_str(&idx.to_string());
                        graphs.push_str("u){\n");
                        graphs.push_str(&code);
                        graphs.push_str("}\n");
                        t = t || (cutoff.is_none() && code.contains("opacity="));
                    }
                }
                // Runtime custom_shader splice is outdoor-only so authoring /
                // WebGL stay under their size caps; outdoor bundles include it.
                #[cfg(all(feature = "shader-graph", feature = "outdoor"))]
                if let Some(raw) = m.custom_shader.as_ref() {
                    if let Ok(cs) = motion_sdk_spec::custom_shader::read_custom_shader(raw) {
                        let frag = motion_sdk_spec::custom_shader::compile_fragment(idx, &cs);
                        if !frag.is_empty() {
                            // Late splice after normals so glitter / rim can use `n`.
                            customs.push_str(&frag);
                            t = t || (cutoff.is_none() && frag.contains("opacity="));
                        }
                        let disp = motion_sdk_spec::custom_shader::compile_displace(idx, &cs);
                        if !disp.is_empty() {
                            displaces.push_str(&disp);
                        }
                    }
                }
                t
            };
            #[cfg(feature = "fur")]
            let two_sided = (m.double_sided == Some(true) || m.fur.is_some()) && !transparent;
            #[cfg(not(feature = "fur"))]
            let two_sided = m.double_sided == Some(true) && !transparent;
            #[cfg(feature = "wireframe")]
            let is_wire = r.wireframe;
            #[cfg(feature = "wireframe")]
            {
                has_wireframe |= is_wire;
            }
            #[cfg(feature = "wireframe")]
            let shading = if is_wire { -1.0 } else { shading };
            let variant = if m.water.is_some() {
                Variant::Pbr
            } else if surface.is_some() {
                Variant::Surface
            } else if matte {
                Variant::Matte
            } else if coverage {
                coverage_variant()
            } else {
                match (cutoff.is_some(), two_sided) {
                    (true, true) => Variant::CutoutTwoSided,
                    (true, _) => Variant::Cutout,
                    (_, true) => Variant::TwoSided,
                    _ => Variant::Pbr,
                }
            };
            has_cutout |= variant as u8 >= Variant::TwoSided as u8;
            map.insert(
                name,
                ResolvedMat {
                    variant,
                    index: materials.len() as u32,
                    transparent,
                    water: m.water.is_some(),
                },
            );
            materials.push(MaterialRaw {
                base: [base[0], base[1], base[2], r.opacity],
                pbr: [r.metalness, r.roughness, r.transmission, r.ior],
                extra: [
                    r.clearcoat,
                    r.iridescence,
                    if r.unlit { 1.0 } else { 0.0 },
                    shading,
                ],
                emissive: [em[0], em[1], em[2], r.emissive_intensity],
                outline,
                // z: 0/1 additive, 2 + the cut-out threshold, or 4 + it
                // for soft (alpha-to-coverage) cut-outs.
                tex: [
                    map_slot,
                    emissive_slot,
                    cutoff.map_or(add as u8 as f32, |c| {
                        2.0 * (1.0 + f32::from(u8::from(coverage))) + c.clamp(0.0, 1.0)
                    }),
                    (occlusion_slot + 1.0) + 128.0 * (alpha_slot + 1.0),
                ],
                // Not water (x < 0): y = normal_scale, z = normal map and
                // metal/rough map slots (+1 each, 7 bits apiece).
                water: m.water.as_ref().map_or(
                    [
                        -1.0,
                        m.normal_scale.unwrap_or(1.0).clamp(0.0, 10.0),
                        (normal_slot + 1.0) + 128.0 * (mr_slot + 1.0),
                        0.0,
                    ],
                    |w| [w.waves, w.scale, w.speed, w.reflect],
                ),
                layer: {
                    let sh = working(r.sheen_color, legacy);
                    let k = r.sheen.clamp(0.0, 1.0);
                    [
                        pack_rgb([sh[0] * k, sh[1] * k, sh[2] * k]),
                        pack_pair(r.sheen_roughness, r.clearcoat_roughness),
                        r.specular.clamp(0.0, 1.0),
                        pack_rgb({
                            let c = working(r.specular_color, legacy);
                            [c[0], c[1], c[2]]
                        }),
                    ]
                },
            });
            #[cfg(feature = "film")]
            if let Some(raw) = materials.last_mut() {
                film::pack(raw, m);
            }
            #[cfg(feature = "print")]
            {
                let (pm, hb) = pack_print_mat(m, legacy);
                has_hidden_back |= hb;
                print_mats.push(pm);
            }
            #[cfg(feature = "fur")]
            {
                fur_mats.push(pack_fur_mat(m, legacy));
            }
        };
        push(String::new(), &Material::default(), &mut self.materials);
        for p in MaterialPreset::ALL {
            let m = Material {
                preset: Some(p),
                ..Default::default()
            };
            push(
                format!("{PRESET_REF_PREFIX}{}", p.name()),
                &m,
                &mut self.materials,
            );
        }
        for (id, m) in &scene.materials {
            push(id.clone(), m, &mut self.materials);
        }
        // After the scene's, so a model with many materials can't crowd
        // them out of the table.
        #[cfg(feature = "model-materials")]
        for src in own_shaded(scene) {
            if let Some((_, model)) = self.models.iter().find(|(s, _)| s == src) {
                for (k, m) in model.materials().iter().enumerate() {
                    push(crate::model::material_name(src, k), m, &mut self.materials);
                }
            }
        }
        queue.write_buffer(&self.material_buf, 0, bytemuck::cast_slice(&self.materials));
        queue.write_buffer(&self.surface_buf, 0, bytemuck::cast_slice(&self.surfaces));
        #[cfg(feature = "print")]
        if !self.print_mats.is_empty() {
            queue.write_buffer(
                &self.print_mat_buf,
                0,
                bytemuck::cast_slice(&self.print_mats),
            );
        }
        #[cfg(feature = "fur")]
        if !self.fur_mats.is_empty() {
            queue.write_buffer(&self.fur_mat_buf, 0, bytemuck::cast_slice(&self.fur_mats));
        }
        #[cfg(feature = "face")]
        self.skins.write(queue);
        if !self.slots.is_empty() {
            queue.write_buffer(&self.slot_buf, 0, bytemuck::cast_slice(&self.slots));
        }
        self.has_outline = has_outline;
        #[cfg(feature = "print")]
        {
            self.has_hidden_back = has_hidden_back;
        }
        #[cfg(feature = "wireframe")]
        {
            self.has_wireframe = has_wireframe;
        }
        self.has_matte = has_matte;
        self.has_cutout = has_cutout;
        self.has_flipbook = has_flipbook;
        map
    }

    /// Models the scene uses that are not loaded: their `src`s.
    pub fn missing_models(&self) -> &[String] {
        &self.wanted_models
    }

    /// Store a parsed model for `src` (call `rebuild` after).
    #[cfg(feature = "models")]
    pub fn insert_model(&mut self, src: &str, model: crate::model::Model) {
        self.models.retain(|(s, _)| s != src);
        self.meshes
            .retain(|m| !matches!(&m.geometry, Geometry::Model(g) if g.src == src));
        #[cfg(feature = "controlnet")]
        self.actor_metrics.retain(|(s, _)| s != src);
        self.models.push((src.to_string(), model));
    }

    /// BVH mocap files the scene's `bvh:` clips use that are not loaded yet.
    #[cfg(feature = "controlnet")]
    pub fn missing_bvhs(&self) -> &[String] {
        &self.wanted_bvhs
    }

    /// Store a parsed BVH mocap clip for `src` (call `rebuild` after).
    #[cfg(feature = "controlnet")]
    pub fn insert_bvh(&mut self, src: &str, clip: crate::mocap::BvhClip) {
        self.bvhs.retain(|(s, _)| s != src);
        self.bvhs.push((src.to_string(), clip));
    }

    /// Set (or with `None` clear) a morph target weight on the model of
    /// graph node `node` for this and later frames, by target name or
    /// index. Wins over `model.morph`, clips and the file.
    #[cfg(feature = "models")]
    pub fn set_morph_weight(&mut self, node: u32, target: &str, weight: Option<f32>) {
        self.morph_live
            .retain(|(n, t, _)| *n != node || t != target);
        if let Some(w) = weight.filter(|w| w.is_finite()) {
            self.morph_live.push((node, target.to_string(), w));
        }
    }

    /// Clear the live morph weights of one node, or of all with `None`.
    #[cfg(feature = "models")]
    pub fn clear_morph_weights(&mut self, node: Option<u32>) {
        self.morph_live
            .retain(|(n, _, _)| node.is_some_and(|k| k != *n));
    }

    /// `None` while the geometry's model is not loaded.
    fn mesh_index(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        g: &Geometry,
    ) -> Option<u32> {
        if let Some(i) = self
            .meshes
            .iter()
            .position(|m| !m.owned && &m.geometry == g)
        {
            return Some(i as u32);
        }
        let data = match g {
            Geometry::Model(m) => {
                #[cfg(feature = "models")]
                if let Some((_, model)) = self.models.iter().find(|(s, _)| *s == m.src) {
                    let morph = |n: &str, k: usize| morph_weight(&m.morph, n, k);
                    model.select_morphed(m.mesh.as_deref(), m.fit, &morph)
                } else {
                    if !self.wanted_models.contains(&m.src) {
                        self.wanted_models.push(m.src.clone());
                    }
                    return None;
                }
                #[cfg(not(feature = "models"))]
                {
                    if !self.wanted_models.contains(&m.src) {
                        self.wanted_models.push(m.src.clone());
                    }
                    return None;
                }
            }
            _ => geometry::build(g),
        };
        let vertices = upload_buffer(
            device,
            queue,
            "vertices",
            bytemuck::cast_slice(&data.vertices),
            wgpu::BufferUsages::VERTEX,
        );
        let indices = upload_buffer(
            device,
            queue,
            "indices",
            bytemuck::cast_slice(&data.indices),
            wgpu::BufferUsages::INDEX,
        );
        #[cfg(feature = "wireframe")]
        let edges = upload_wireframe_edges(device, queue, &data.vertices, &data.indices);
        let (index_count, radius) = (data.indices.len() as u32, data.radius);
        #[cfg(feature = "motion-graphics")]
        let cpu = matches!(g, Geometry::Shape(_)).then(|| Box::new(data));
        #[cfg(not(feature = "motion-graphics"))]
        let cpu = None;
        self.meshes.push(GpuMesh {
            geometry: g.clone(),
            vertices,
            indices,
            index_count,
            #[cfg(feature = "wireframe")]
            edges,
            radius,
            owned: false,
            cpu,
        });
        Some((self.meshes.len() - 1) as u32)
    }

    /// A model whose glTF skin joints are driven by scene nodes (`model.bones`)
    /// gets its own mesh, re-skinned every frame from those nodes' world transforms.
    #[cfg(feature = "models")]
    fn model_bones_index(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        (graph, rest): (&SceneGraph, &[Mat4]),
        node: u32,
        g: &Geometry,
    ) -> Option<u32> {
        let Geometry::Model(m) = g else {
            return None;
        };
        if m.bones.is_empty() {
            return None;
        }
        #[cfg(feature = "controlnet")]
        self.bake_bvh(m);
        #[cfg(feature = "humanoid")]
        self.bake_library(m);
        let (_, model) = self.models.iter().find(|(s, _)| *s == m.src)?;
        // Playing a clip: the bones layer on it (see `deform_index`).
        if m.animation
            .as_ref()
            .is_some_and(|a| clip_index(model, m, a).is_some())
        {
            return None;
        }
        let morph = |n: &str, k: usize| morph_weight(&m.morph, n, k);
        let data = model.select_morphed(m.mesh.as_deref(), m.fit, &morph);
        let fit_mat = model.fit_matrix(m.mesh.as_deref(), m.fit);
        let rest_world = model.rest_world();
        let rest_fitted: Vec<Mat4> = rest_world.iter().map(|&jw| fit_mat * jw).collect();
        let bones: Vec<(usize, u32, Mat4)> =
            bound_joints(model, m, (graph, rest), node, &rest_fitted)
                .into_iter()
                .map(|(g, k, bind, _)| (g, k, bind))
                .collect();
        if bones.is_empty() {
            return None;
        }
        let vertices = upload_buffer(
            device,
            queue,
            "posed vertices",
            bytemuck::cast_slice(&data.vertices),
            self.posed_usage(),
        );
        #[cfg(feature = "gpu-skin")]
        let gpu = self.skin_deform((device, queue), model, m, &vertices);
        let indices = upload_buffer(
            device,
            queue,
            "indices",
            bytemuck::cast_slice(&data.indices),
            wgpu::BufferUsages::INDEX,
        );
        #[cfg(feature = "wireframe")]
        let edges = upload_wireframe_edges(device, queue, &data.vertices, &data.indices);
        self.meshes.push(GpuMesh {
            geometry: g.clone(),
            vertices,
            indices,
            index_count: data.indices.len() as u32,
            #[cfg(feature = "wireframe")]
            edges,
            // Room for physics-driven limbs to travel well beyond rest bounds.
            radius: (data.radius * 4.0).max(4.0),
            owned: true,
            cpu: None,
        });
        let mesh = (self.meshes.len() - 1) as u32;
        let work = rest_fitted.clone();
        self.deforms.push(Deform {
            mesh,
            kind: DeformKind::ModelBones {
                node,
                src: m.src.clone(),
                name: m.mesh.clone(),
                morph: m.morph.clone(),
                rest_fitted,
                bones,
                work,
                #[cfg(feature = "gpu-skin")]
                gpu,
            },
            out: Vec::with_capacity(data.vertices.len()),
            tris: Vec::new(),
            ranges: None,
        });
        Some(mesh)
    }

    #[cfg(not(feature = "models"))]
    fn model_bones_index(
        &mut self,
        _: &wgpu::Device,
        _: &wgpu::Queue,
        _: (&SceneGraph, &[Mat4]),
        _: u32,
        _: &Geometry,
    ) -> Option<u32> {
        None
    }

    /// A model playing a clip, or with morph targets, gets its own mesh,
    /// posed every frame. `None` for anything else (and while the model is
    /// loading).
    #[cfg(feature = "models")]
    fn deform_index(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: (&SceneGraph, &[Mat4]),
        node: u32,
        g: &Geometry,
    ) -> Option<u32> {
        let Geometry::Model(m) = g else {
            return None;
        };
        #[cfg(feature = "controlnet")]
        self.bake_bvh(m);
        #[cfg(feature = "humanoid")]
        self.bake_library(m);
        let (_, model) = self.models.iter().find(|(s, _)| *s == m.src)?;
        let playing = m
            .animation
            .as_ref()
            .and_then(|a| Some((clip_index(model, m, a)?, a.clone())));
        let (clip, anim) = match playing {
            Some(p) => p,
            None if model.has_morph(m.mesh.as_deref()) => (
                usize::MAX,
                motion_sdk_spec::ModelAnimation {
                    clip: None,
                    speed: 0.0,
                    offset: 0.0,
                    looped: false,
                    fade: 0.0,
                    layers: Vec::new(),
                    root_motion: Default::default(),
                    plant_feet: Default::default(),
                },
            ),
            None => return None,
        };
        let layers = anim
            .layers
            .iter()
            .filter_map(|l| Some((layer_index(model, m, &l.clip)?, l.clone())))
            .collect();
        // The clip it played before a change: fade from it when asked to.
        let from = self
            .clip_was
            .iter()
            .find(|w| w.0 == node && w.1 == m.src)
            .and_then(|(_, _, was, was_anim, was_from, last)| {
                if anim.fade <= 0.0 {
                    None
                } else if *was != clip {
                    Some(FadeFrom {
                        clip: *was,
                        anim: was_anim.clone(),
                        start: *last,
                    })
                } else {
                    was_from.clone()
                }
            });
        let bones = (!m.bones.is_empty()).then(|| {
            let fit = model.fit_matrix(m.mesh.as_deref(), m.fit);
            let rest_fitted: Vec<Mat4> = model.rest_world().iter().map(|&w| fit * w).collect();
            let joints = bound_joints(model, m, scene, node, &rest_fitted);
            Box::new(ClipBones {
                deltas: Vec::with_capacity(joints.len()),
                joints,
            })
        });
        #[cfg(feature = "humanoid")]
        let travel = if anim.root_motion == motion_sdk_spec::humanoid::RootMotion::Apply {
            model
                .fit_matrix(m.mesh.as_deref(), m.fit)
                .transform_vector3(model.clip_travel(clip))
        } else {
            Vec3::ZERO
        };
        #[cfg(feature = "humanoid")]
        {
            self.root_motion |= travel != Vec3::ZERO;
        }
        let morph = |n: &str, k: usize| morph_weight(&m.morph, n, k);
        let data = model.select_morphed(m.mesh.as_deref(), m.fit, &morph);
        let vertices = upload_buffer(
            device,
            queue,
            "posed vertices",
            bytemuck::cast_slice(&data.vertices),
            self.posed_usage(),
        );
        #[cfg(feature = "gpu-skin")]
        let gpu = self.skin_deform((device, queue), model, m, &vertices);
        let indices = upload_buffer(
            device,
            queue,
            "indices",
            bytemuck::cast_slice(&data.indices),
            wgpu::BufferUsages::INDEX,
        );
        #[cfg(feature = "wireframe")]
        let edges = upload_wireframe_edges(device, queue, &data.vertices, &data.indices);
        self.meshes.push(GpuMesh {
            geometry: g.clone(),
            vertices,
            indices,
            index_count: data.indices.len() as u32,
            #[cfg(feature = "wireframe")]
            edges,
            // Room for limbs to swing out of the rest pose's bounds.
            radius: data.radius * 2.0,
            owned: true,
            cpu: None,
        });
        let mesh = (self.meshes.len() - 1) as u32;
        self.deforms.push(Deform {
            mesh,
            kind: DeformKind::Clip {
                node,
                src: m.src.clone(),
                name: m.mesh.clone(),
                fit: m.fit,
                clip,
                anim: Box::new(anim),
                morph: m.morph.clone(),
                prev: Default::default(),
                layers,
                from,
                last: 0.0,
                mix: Vec::new(),
                bones,
                #[cfg(feature = "humanoid")]
                travel,
                #[cfg(feature = "humanoid")]
                root: Vec3::ZERO,
                #[cfg(feature = "gpu-skin")]
                gpu,
            },
            out: Vec::with_capacity(data.vertices.len()),
            tris: Vec::new(),
            ranges: Some(Vec::new()),
        });
        Some(mesh)
    }

    #[cfg(not(feature = "models"))]
    fn deform_index(
        &mut self,
        _: &wgpu::Device,
        _: &wgpu::Queue,
        _: (&SceneGraph, &[Mat4]),
        _: u32,
        _: &Geometry,
    ) -> Option<u32> {
        None
    }

    /// A shape with `morph` outlines, or a stroke whose `trim` a track
    /// animates (`trimmed`), gets its own mesh, re-tessellated whenever its
    /// node's `morph` or trim changes. `None` for anything else.
    #[cfg(feature = "motion-graphics")]
    fn morph_index(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        node: u32,
        g: &Geometry,
        trimmed: bool,
    ) -> Option<u32> {
        let Geometry::Shape(shape) = g else {
            return None;
        };
        let trimmed = trimmed && shape.stroke.is_some();
        if shape.morph.is_empty() && !trimmed {
            return None;
        }
        // Room for the most points any blend can have: every point distinct,
        // and the whole outline (trims only remove from it).
        let mut spread = shape.morphed(0.0);
        spread.trim = None;
        if !shape.morph.is_empty() {
            let n = spread.points().map_or(0, Vec::len);
            let unique: Vec<[f32; 2]> = (0..n).map(|i| [i as f32, (i * i) as f32 * 0.01]).collect();
            if spread.polygon.is_some() {
                spread.polygon = Some(unique);
            } else if spread.line.is_some() {
                spread.line = Some(unique);
            } else {
                spread.bezier = Some(unique);
            }
        }
        let mut cap = geometry::build(&Geometry::Shape(spread));
        // A trim cuts a closed outline open: a few more points at the cuts.
        cap.vertices
            .resize(cap.vertices.len() + TRIM_SLACK, Vertex::zeroed());
        cap.indices.resize(cap.indices.len() + TRIM_SLACK * 3, 0);
        let radius = (0..=shape.morph.len())
            .map(|k| geometry::build(&Geometry::Shape(shape.morphed(k as f32))).radius)
            .fold(0.0, f32::max);
        let vertices = upload_buffer(
            device,
            queue,
            "morph vertices",
            bytemuck::cast_slice(&cap.vertices),
            wgpu::BufferUsages::VERTEX,
        );
        let indices = upload_buffer(
            device,
            queue,
            "morph indices",
            bytemuck::cast_slice(&cap.indices),
            wgpu::BufferUsages::INDEX,
        );
        self.meshes.push(GpuMesh {
            geometry: g.clone(),
            vertices,
            indices,
            index_count: 0,
            #[cfg(feature = "wireframe")]
            edges: None,
            radius,
            owned: true,
            cpu: None,
        });
        let mesh = (self.meshes.len() - 1) as u32;
        self.deforms.push(Deform {
            mesh,
            kind: DeformKind::Morph {
                node,
                shape: Box::new(shape.clone()),
                last: [f32::NAN; 3],
            },
            out: Vec::with_capacity(cap.vertices.len()),
            tris: Vec::with_capacity(cap.indices.len()),
            ranges: None,
        });
        Some(mesh)
    }

    /// A mesh with a `skin` gets its own mesh, bent by its bones every
    /// frame. `None` without valid bones (it draws unbent).
    fn rig_index(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        (graph, rest, scene): (&SceneGraph, &[Mat4], &Scene),
        node: u32,
        mesh: &motion_sdk_spec::Mesh,
    ) -> Option<u32> {
        #[cfg(feature = "motion-graphics")]
        let contour = self.contour(scene, mesh);
        #[cfg(not(feature = "motion-graphics"))]
        let contour: Option<geometry::MeshData> = {
            let _ = scene;
            None
        };
        let bones: Vec<u32> = mesh
            .skin
            .iter()
            .flat_map(|s| &s.bones)
            .filter_map(|b| graph.index_of(b))
            .filter(|&b| b != node)
            .take(255)
            .collect();
        // Deform poses: a mesh shape's `morph` offsets, blended by the
        // node's `morph` value before skinning. Without bones the mesh is
        // its own bone.
        #[cfg(feature = "motion-graphics")]
        let poses: &[Vec<[f32; 2]>] = match &mesh.geometry {
            Geometry::Shape(s) if s.is_mesh() => &s.morph,
            _ => &[],
        };
        #[cfg(feature = "motion-graphics")]
        let bones = if bones.is_empty() && !poses.is_empty() {
            vec![node]
        } else {
            bones
        };
        if bones.is_empty() {
            // An unbent contour mesh: its own trimmed triangles.
            let data = contour?;
            let idx = self.push_owned(device, queue, &mesh.geometry, &data, 0.0);
            return Some(idx);
        }
        #[cfg(feature = "motion-graphics")]
        let skin = mesh.skin.as_ref();
        let data = match &mesh.geometry {
            _ if contour.is_some() => contour?,
            #[cfg(feature = "models")]
            Geometry::Model(m) => {
                let (_, model) = self.models.iter().find(|(s, _)| *s == m.src)?;
                model.select(m.mesh.as_deref(), m.fit)
            }
            #[cfg(not(feature = "models"))]
            Geometry::Model(_) => return None,
            g => geometry::build(g),
        };
        let at = |i: u32| rest.get(i as usize).copied().unwrap_or_default();
        // Each bone is a segment from its origin to its first child bone's.
        // A last bone carries on in its parent bone's direction for the
        // parent's length (a single bone is a point).
        let heads: Vec<Vec3> = bones.iter().map(|&b| at(b).w_axis.truncate()).collect();
        let parent_of = |b: u32| graph.parents.get(b as usize).copied().flatten();
        let segs: Vec<(Vec3, Vec3)> = bones
            .iter()
            .enumerate()
            .map(|(k, &b)| {
                let child = bones.iter().position(|&c| parent_of(c) == Some(b));
                let parent = bones.iter().position(|&p| Some(p) == parent_of(b));
                let tail = match (child, parent) {
                    (Some(c), _) => heads[c],
                    (None, Some(p)) => heads[k] * 2.0 - heads[p],
                    (None, None) => heads[k],
                };
                (heads[k], tail)
            })
            .collect();
        // Blend width: a quarter of the average bone length.
        let lens: Vec<f32> = segs
            .iter()
            .map(|(a, b)| a.distance(*b))
            .filter(|l| *l > 1e-4)
            .collect();
        let blend = if lens.is_empty() {
            data.radius.max(0.01)
        } else {
            lens.iter().sum::<f32>() / lens.len() as f32 / 4.0
        };
        #[cfg(feature = "motion-graphics")]
        let blend = skin.and_then(|s| s.blend).unwrap_or(blend).max(1e-4);
        let m = at(node);
        let nm = Mat3::from_mat4(m).inverse().transpose();
        let mut weights = Vec::with_capacity(data.vertices.len());
        let rest_vs: Vec<Vertex> = data
            .vertices
            .iter()
            .map(|v| {
                let p = m.transform_point3(v.position.into());
                let mut best = [(0u8, 0.0f32); 4];
                for (k, (a, b)) in segs.iter().enumerate() {
                    let ab = *b - *a;
                    let u = ((p - *a).dot(ab) / ab.length_squared().max(1e-12)).clamp(0.0, 1.0);
                    let d2 = p.distance_squared(*a + ab * u);
                    let w = 1.0 / (d2 + blend * blend).powi(4);
                    if let Some(slot) = (0..4).min_by(|&i, &j| best[i].1.total_cmp(&best[j].1)) {
                        if w > best[slot].1 {
                            best[slot] = (k as u8, w);
                        }
                    }
                }
                #[cfg(feature = "motion-graphics")]
                {
                    let vi = weights.len() as f32;
                    let hand = skin.and_then(|s| s.weights.iter().find(|h| h[0] == vi));
                    if let Some(&[_, b]) = hand {
                        let b = b.clamp(0.0, (bones.len() - 1) as f32);
                        let (k, f) = (b as u8, b.fract());
                        best = [(k, 1.0 - f), (k.saturating_add(1), f), (0, 0.0), (0, 0.0)];
                    }
                }
                let sum: f32 = best.iter().map(|b| b.1).sum::<f32>().max(1e-30);
                weights.push((best.map(|b| b.0), best.map(|b| b.1 / sum)));
                Vertex {
                    position: p.into(),
                    normal: (nm * Vec3::from(v.normal)).normalize_or_zero().into(),
                    uv: v.uv,
                    uv1: v.uv1,
                    tangent: v.tangent,
                }
            })
            .collect();
        let reach = segs
            .iter()
            .map(|(a, b)| a.distance(heads[0]).max(b.distance(heads[0])))
            .fold(0.0, f32::max);
        #[cfg(feature = "motion-graphics")]
        let poses: Vec<Vec<Vec3>> = poses
            .iter()
            .map(|o| {
                let get = |i: usize| o.get(i).map_or(Vec3::ZERO, |d| Vec3::new(d[0], d[1], 0.0));
                (0..rest_vs.len())
                    .map(|i| m.transform_vector3(get(i)))
                    .collect()
            })
            .collect();
        let idx = self.push_owned(device, queue, &mesh.geometry, &data, 2.0 * reach);
        self.deforms.push(Deform {
            mesh: idx,
            kind: DeformKind::Rig {
                node,
                bones: bones.iter().map(|&b| (b, at(b).inverse())).collect(),
                rest: rest_vs,
                weights,
                #[cfg(feature = "motion-graphics")]
                poses,
            },
            out: Vec::with_capacity(data.vertices.len()),
            tris: Vec::new(),
            ranges: None,
        });
        Some(idx)
    }

    /// Upload a node's own mesh (not shared through the geometry cache).
    #[inline]
    fn push_owned(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        geometry: &Geometry,
        data: &geometry::MeshData,
        reach: f32,
    ) -> u32 {
        let vertices = upload_buffer(
            device,
            queue,
            "rigged vertices",
            bytemuck::cast_slice(&data.vertices),
            wgpu::BufferUsages::VERTEX,
        );
        let indices = upload_buffer(
            device,
            queue,
            "indices",
            bytemuck::cast_slice(&data.indices),
            wgpu::BufferUsages::INDEX,
        );
        #[cfg(feature = "wireframe")]
        let edges = upload_wireframe_edges(device, queue, &data.vertices, &data.indices);
        self.meshes.push(GpuMesh {
            geometry: geometry.clone(),
            vertices,
            indices,
            index_count: data.indices.len() as u32,
            #[cfg(feature = "wireframe")]
            edges,
            radius: data.radius + reach,
            owned: true,
            cpu: None,
        });
        (self.meshes.len() - 1) as u32
    }

    /// A shape `mesh` with `alpha`, trimmed to its material image's outline
    /// (`None` until the image loads: it draws as the full grid).
    #[cfg(feature = "motion-graphics")]
    fn contour(&self, scene: &Scene, mesh: &motion_sdk_spec::Mesh) -> Option<geometry::MeshData> {
        let Geometry::Shape(s) = &mesh.geometry else {
            return None;
        };
        let cut = (s.alpha? * 255.0) as u8;
        let map = scene
            .materials
            .get(mesh.material.as_deref()?)?
            .map
            .as_ref()?;
        let src = &scene.textures.get(&map.texture)?.src;
        let (px, n) = self.textures.pixels(&map.texture, src)?;
        let n = n as usize;
        let keep = |b: [f32; 4]| {
            let [x0, y0, x1, y1] = b.map(|f| (f.clamp(0.0, 1.0) * n as f32) as usize);
            (y0..y1.min(n)).any(|y| (x0..x1.min(n)).any(|x| px[(y * n + x) * 4 + 3] > cut))
        };
        Some(geometry::build_shape(s, &keep))
    }

    /// Pose every deforming mesh for this frame (`time` in seconds).
    #[cfg_attr(not(feature = "models"), allow(unused_variables))]
    fn pose(&mut self, frame: &FrameState, time: f32) {
        let world = &frame.world;
        #[cfg(feature = "face")]
        self.skins.begin();
        for d in &mut self.deforms {
            #[cfg(feature = "motion-graphics")]
            if let DeformKind::Morph { node, shape, last } = &mut d.kind {
                let anim = frame.local.get(*node as usize).copied().unwrap_or_default();
                let own = shape.trim.unwrap_or([0.0, 1.0]);
                let trim = [
                    anim.trim[0].unwrap_or(own[0]),
                    anim.trim[1].unwrap_or(own[1]),
                ];
                let now = [anim.morph, trim[0], trim[1]];
                if now != *last {
                    *last = now;
                    let mut s = shape.morphed(anim.morph);
                    s.trim = Some(trim);
                    let m = geometry::build(&Geometry::Shape(s));
                    let cap_v = d.out.capacity();
                    let cap_i = d.tris.capacity();
                    d.out.clear();
                    d.tris.clear();
                    if m.vertices.len() <= cap_v && m.indices.len() <= cap_i {
                        d.out.extend_from_slice(&m.vertices);
                        d.tris.extend_from_slice(&m.indices);
                    }
                    if let Some(gm) = self.meshes.get_mut(d.mesh as usize) {
                        gm.index_count = d.tris.len() as u32;
                    }
                }
                continue;
            }
            match &mut d.kind {
                #[cfg(feature = "physics")]
                DeformKind::Flood { node, nx, nz, cell } => {
                    let Some(f) = frame.floods.iter().find(|f| f.node == *node) else {
                        continue;
                    };
                    if (f.nx, f.nz) != (*nx, *nz) {
                        continue;
                    }
                    flood_surface(f, *cell, &mut d.out, &mut d.tris);
                    if let Some(m) = self.meshes.get_mut(d.mesh as usize) {
                        m.index_count = d.tris.len() as u32;
                    }
                }
                #[cfg(feature = "physics")]
                DeformKind::Cloth { node, cols, rows } => {
                    let Some(c) = frame.cloths.iter().find(|c| c.node == *node) else {
                        continue;
                    };
                    if (c.cols, c.rows) != (*cols, *rows) {
                        continue;
                    }
                    cloth_surface(c, &mut d.out);
                }
                #[cfg(feature = "physics")]
                DeformKind::Soft {
                    node,
                    rings,
                    sectors,
                } => {
                    let Some(s) = frame.softs.iter().find(|s| s.node == *node) else {
                        continue;
                    };
                    if (s.rings, s.sectors) != (*rings, *sectors) {
                        continue;
                    }
                    soft_surface(s, &mut d.out);
                }
                DeformKind::Rig {
                    node,
                    bones,
                    rest,
                    weights,
                    #[cfg(feature = "motion-graphics")]
                    poses,
                } => {
                    #[cfg(feature = "motion-graphics")]
                    let (pa, pb, t) = {
                        let n = poses.len();
                        let w = frame.local.get(*node as usize).map_or(0.0, |a| a.morph);
                        let w = w.clamp(0.0, n as f32);
                        let k = (w.floor() as usize).min(n.saturating_sub(1));
                        (k, (k + 1).min(n), w - k as f32)
                    };
                    let get = |i: u32| world.get(i as usize).copied().unwrap_or_default();
                    let inv = get(*node).inverse();
                    self.rig_scratch.clear();
                    self.rig_scratch
                        .extend(bones.iter().map(|&(b, ib)| inv * get(b) * ib));
                    d.out.clear();
                    for (i, (v, (j, w))) in rest.iter().zip(weights).enumerate() {
                        #[cfg(not(feature = "motion-graphics"))]
                        let _ = i;
                        let p = Vec3::from(v.position);
                        #[cfg(feature = "motion-graphics")]
                        let p = {
                            let off = |f: usize| if f == 0 { Vec3::ZERO } else { poses[f - 1][i] };
                            p + off(pa).lerp(off(pb), t)
                        };
                        let mut m = Mat4::ZERO;
                        for k in 0..4 {
                            if w[k] > 0.0 {
                                m += self.rig_scratch[j[k] as usize] * w[k];
                            }
                        }
                        let n = Mat3::from_mat4(m).inverse().transpose() * Vec3::from(v.normal);
                        d.out.push(Vertex {
                            position: m.transform_point3(p).into(),
                            normal: n.normalize_or_zero().into(),
                            uv: v.uv,
                            uv1: v.uv1,
                            tangent: Vertex::tangent_by(Mat3::from_mat4(m), v.tangent),
                        });
                    }
                }
                #[cfg(feature = "motion-graphics")]
                DeformKind::Morph { .. } => {}
                #[cfg(feature = "models")]
                DeformKind::Clip {
                    node,
                    src,
                    name,
                    fit,
                    clip,
                    anim,
                    morph,
                    prev,
                    layers,
                    from,
                    last,
                    mix,
                    bones,
                    #[cfg(feature = "humanoid")]
                    travel,
                    #[cfg(feature = "humanoid")]
                    root,
                    #[cfg(feature = "gpu-skin")]
                    gpu,
                } => {
                    // Fades run on unwrapped scene time, so a looping
                    // timeline's wrap doesn't restart them.
                    let now = frame.time as f32;
                    *last = now;
                    if let Some((_, model)) = self.models.iter().find(|(s, _)| s == src) {
                        let t = anim.offset + time * anim.speed;
                        #[cfg(feature = "humanoid")]
                        if *travel != Vec3::ZERO {
                            let length = model.clip_duration(*clip).max(1e-6);
                            let plays = if anim.looped {
                                t / length
                            } else {
                                (t / length).clamp(0.0, 1.0)
                            };
                            *root = *travel * plays;
                        }
                        mix.clear();
                        mix.extend(layers.iter().map(|(c, l)| crate::model::Layer {
                            clip: *c,
                            time: l.offset + time * l.speed,
                            looped: l.looped,
                            weight: l.weight,
                            additive: l.additive,
                        }));
                        if let Some(f) = from.as_ref() {
                            // A pure function of time: before the switch
                            // (seeking back) the old clip has no weight.
                            let k = (now - f.start) / anim.fade.max(1e-6);
                            if (0.0..1.0).contains(&k) {
                                // The old clip over the new one, fading out
                                // (smoothstep, so it eases in and out).
                                mix.push(crate::model::Layer {
                                    clip: f.clip,
                                    time: f.anim.offset + time * f.anim.speed,
                                    looped: f.anim.looped,
                                    weight: 1.0 - k * k * (3.0 - 2.0 * k),
                                    additive: false,
                                });
                            }
                        }
                        // Each bound scene node's turn from its rest, in
                        // its joint's frame, on top of the clip pose.
                        if let Some(b) = bones.as_deref_mut() {
                            let get =
                                |i: u32| world.get(i as usize).copied().unwrap_or(Mat4::IDENTITY);
                            let inv = get(*node).inverse();
                            b.deltas.clear();
                            b.deltas
                                .extend(b.joints.iter().map(|&(g, k, bind, rest_inv)| {
                                    (g, rest_inv * model_bone_fitted_world(inv, get(k), bind))
                                }));
                        }
                        let ranges = d.ranges.get_or_insert_with(Vec::new);
                        ranges.clear();
                        let live = (&self.morph_live[..], frame, &*morph);
                        let weight = |n: &str, k: usize| {
                            live_weight(live, *node, n, k).or_else(|| morph_weight(morph, n, k))
                        };
                        let play = crate::model::Playback {
                            clip: *clip,
                            time: t,
                            looped: anim.looped,
                            layers: mix,
                            bones: bones.as_deref().map_or(&[], |b| &b.deltas),
                        };
                        #[cfg(feature = "face")]
                        let items = self.items.iter().map(|it| (it.mesh, it.material));
                        #[cfg(feature = "face")]
                        self.skins.drive(d.mesh, items, &weight);
                        #[cfg(feature = "gpu-skin")]
                        if let Some(g) = gpu.as_deref_mut().filter(|_| self.skin_on) {
                            g.pose(model, name.as_deref(), play, &weight);
                            // A later CPU frame rewrites every vertex.
                            d.out.clear();
                            continue;
                        }
                        model.posed_changed(
                            name.as_deref(),
                            *fit,
                            play,
                            &weight,
                            prev,
                            &mut d.out,
                            Some(ranges),
                        );
                    }
                }
                #[cfg(feature = "models")]
                DeformKind::ModelBones {
                    node,
                    src,
                    name,
                    morph,
                    rest_fitted,
                    bones,
                    work,
                    #[cfg(feature = "gpu-skin")]
                    gpu,
                } => {
                    if let Some((_, model)) = self.models.iter().find(|(s, _)| s == src) {
                        let get = |i: u32| world.get(i as usize).copied().unwrap_or(Mat4::IDENTITY);
                        let inv = get(*node).inverse();
                        work.clear();
                        work.extend_from_slice(rest_fitted);
                        for &(gltf_idx, scene_idx, bind_offset) in bones.iter() {
                            if let Some(slot) = work.get_mut(gltf_idx) {
                                *slot = model_bone_fitted_world(inv, get(scene_idx), bind_offset);
                            }
                        }
                        let live = (&self.morph_live[..], frame, &*morph);
                        let weight = |n: &str, k: usize| {
                            live_weight(live, *node, n, k).or_else(|| morph_weight(morph, n, k))
                        };
                        #[cfg(feature = "face")]
                        let items = self.items.iter().map(|it| (it.mesh, it.material));
                        #[cfg(feature = "face")]
                        self.skins.drive(d.mesh, items, &weight);
                        #[cfg(feature = "gpu-skin")]
                        if let Some(g) = gpu.as_deref_mut().filter(|_| self.skin_on) {
                            g.pose_fitted(model, name.as_deref(), work, &weight);
                            d.out.clear();
                            continue;
                        }
                        model.posed_with_fitted_world(
                            name.as_deref(),
                            work,
                            &weight,
                            (&mut self.rig_scratch, &mut self.morph_scratch),
                            &mut d.out,
                        );
                    }
                }
            }
        }
    }

    /// A draw item and deforming grid for every `flood` node.
    #[cfg(feature = "physics")]
    fn add_floods(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
        mats: &BTreeMap<String, ResolvedMat>,
    ) {
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(flood) = scene.nodes.get(id).and_then(|n| n.flood.as_ref()) else {
                continue;
            };
            let (nx, nz, cell) = flood.grid();
            let mut vertices = Vec::with_capacity(nx * nz);
            let (x0, z0) = (
                -(nx as f32 - 1.0) * 0.5 * cell,
                -(nz as f32 - 1.0) * 0.5 * cell,
            );
            for j in 0..nz {
                for k in 0..nx {
                    vertices.push(Vertex {
                        position: [x0 + k as f32 * cell, -0.05, z0 + j as f32 * cell],
                        normal: [0.0, 1.0, 0.0],
                        uv: [k as f32 / (nx - 1) as f32, j as f32 / (nz - 1) as f32],
                        uv1: [0.0; 2],
                        tangent: [0.0; 4],
                    });
                }
            }
            let mut indices: Vec<u32> = Vec::with_capacity((nx - 1) * (nz - 1) * 6);
            for j in 0..nz - 1 {
                for k in 0..nx - 1 {
                    let a = (j * nx + k) as u32;
                    let (b, d) = (a + 1, a + nx as u32);
                    indices.extend_from_slice(&[a, d, b, b, d, d + 1]);
                }
            }
            let vbuf = upload_buffer(
                device,
                queue,
                "flood vertices",
                bytemuck::cast_slice(&vertices),
                wgpu::BufferUsages::VERTEX,
            );
            let ibuf = upload_buffer(
                device,
                queue,
                "flood indices",
                bytemuck::cast_slice(&indices),
                wgpu::BufferUsages::INDEX,
            );
            let half = Vec3::new(flood.size[0], 0.0, flood.size[1]).length() * 0.5;
            self.meshes.push(GpuMesh {
                geometry: Geometry::Plane { size: flood.size },
                vertices: vbuf,
                indices: ibuf,
                index_count: indices.len() as u32,
                #[cfg(feature = "wireframe")]
                edges: None,
                radius: half + 10.0,
                owned: true,
                cpu: None,
            });
            let mesh = (self.meshes.len() - 1) as u32;
            self.deforms.push(Deform {
                mesh,
                kind: DeformKind::Flood {
                    node: i as u32,
                    nx: nx as u32,
                    nz: nz as u32,
                    cell,
                },
                out: Vec::with_capacity(nx * nz),
                tris: Vec::with_capacity(indices.len()),
                ranges: None,
            });
            let mat = flood
                .material
                .as_deref()
                .and_then(|m| mats.get(m))
                .or_else(|| mats.get(""))
                .copied()
                .unwrap_or(ResolvedMat {
                    index: 0,
                    transparent: false,
                    variant: Variant::Pbr,
                    water: false,
                });
            self.items.push(Item {
                node: i as u32,
                mesh,
                material: mat.index,
                transparent: mat.transparent,
                variant: mat.variant,
                // Takes shadows, casts none.
                shadow_flags: 2.0,
                interactive: false,
                water: mat.water,
                instances: vec![(Mat4::IDENTITY, [1.0; 3])],
                #[cfg(feature = "text3d")]
                glyphs: None,
                clip: None,
                #[cfg(feature = "stylise")]
                overlay: overlay_of(scene, graph, i),
                batch: NO_BATCH,
            });
        }
    }

    /// A draw item and double-sided deforming grid for every `cloth` node.
    #[cfg(feature = "physics")]
    fn add_cloths(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
        mats: &BTreeMap<String, ResolvedMat>,
    ) {
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(cloth) = scene.nodes.get(id).and_then(|n| n.cloth.as_ref()) else {
                continue;
            };
            let (cols, rows) = cloth.grid();
            let nx = cols + 1;
            let ny = rows + 1;
            let n = nx * ny;
            let w = cloth.size[0].max(0.05);
            let h = cloth.size[1].max(0.05);

            // Front face (0..n) + back face (n..2n) so opaque cloth renders
            // double-sided with depth writes and proper shadows.
            let mut vertices = Vec::with_capacity(n * 2);
            for face in 0..2 {
                let nz = if face == 0 { 1.0 } else { -1.0 };
                for r in 0..ny {
                    let v = r as f32 / rows as f32;
                    let ly = (0.5 - v) * h;
                    for c in 0..nx {
                        let u = c as f32 / cols as f32;
                        let lx = (u - 0.5) * w;
                        vertices.push(Vertex {
                            position: [lx, ly, 0.0],
                            normal: [0.0, 0.0, nz],
                            uv: [u, v],
                            uv1: [0.0; 2],
                            tangent: [0.0; 4],
                        });
                    }
                }
            }
            let mut indices: Vec<u32> = Vec::with_capacity(cols * rows * 12);
            let n_u32 = n as u32;
            for r in 0..rows {
                for c in 0..cols {
                    let a = (r * nx + c) as u32;
                    let b = a + 1;
                    let d = a + nx as u32;
                    let e = d + 1;
                    // Front face (+Z normal)
                    indices.extend_from_slice(&[a, d, b, b, d, e]);
                    // Back face (-Z normal, reversed winding)
                    let ba = a + n_u32;
                    let bb = b + n_u32;
                    let bd = d + n_u32;
                    let be = e + n_u32;
                    indices.extend_from_slice(&[ba, bb, bd, bb, be, bd]);
                }
            }
            let vbuf = upload_buffer(
                device,
                queue,
                "cloth vertices",
                bytemuck::cast_slice(&vertices),
                wgpu::BufferUsages::VERTEX,
            );
            let ibuf = upload_buffer(
                device,
                queue,
                "cloth indices",
                bytemuck::cast_slice(&indices),
                wgpu::BufferUsages::INDEX,
            );
            // Generous bounding radius so falling/draping cloth stays unculled.
            let half = Vec3::new(w, h, 0.0).length() * 0.5;
            self.meshes.push(GpuMesh {
                geometry: Geometry::Plane { size: cloth.size },
                vertices: vbuf,
                indices: ibuf,
                index_count: indices.len() as u32,
                #[cfg(feature = "wireframe")]
                edges: None,
                radius: half * 3.0 + 10.0,
                owned: true,
                cpu: None,
            });
            let mesh = (self.meshes.len() - 1) as u32;
            self.deforms.push(Deform {
                mesh,
                kind: DeformKind::Cloth {
                    node: i as u32,
                    cols: cols as u32,
                    rows: rows as u32,
                },
                out: vertices,
                tris: Vec::new(),
                ranges: None,
            });
            let mat = cloth
                .material
                .as_deref()
                .and_then(|m| mats.get(m))
                .or_else(|| mats.get(""))
                .copied()
                .unwrap_or(ResolvedMat {
                    index: 0,
                    transparent: false,
                    variant: Variant::Pbr,
                    water: false,
                });
            self.items.push(Item {
                node: i as u32,
                mesh,
                material: mat.index,
                transparent: mat.transparent,
                variant: mat.variant,
                // Both casts and receives shadows (bit 0 = cast, bit 1 = receive).
                shadow_flags: 3.0,
                interactive: false,
                water: mat.water,
                instances: vec![(Mat4::IDENTITY, [1.0; 3])],
                #[cfg(feature = "text3d")]
                glyphs: None,
                clip: None,
                #[cfg(feature = "stylise")]
                overlay: overlay_of(scene, graph, i),
                batch: NO_BATCH,
            });
        }
    }

    /// A draw item and deforming closed parametric surface for every `soft` node.
    #[cfg(feature = "physics")]
    fn add_softs(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
        mats: &BTreeMap<String, ResolvedMat>,
    ) {
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(node) = scene.nodes.get(id) else {
                continue;
            };
            let Some(soft) = node.soft.as_ref() else {
                continue;
            };
            let rings = soft.segments.clamp(8, 32) as usize;
            let sectors = rings;
            let nx = sectors + 1;
            let ny = rings + 1;
            let n = nx * ny;
            let mut vertices = Vec::with_capacity(n);
            for r in 0..ny {
                let v = r as f32 / rings as f32;
                let theta = v * std::f32::consts::PI;
                let sin_t = theta.sin();
                let cos_t = theta.cos();
                for c in 0..nx {
                    let u = c as f32 / sectors as f32;
                    let phi = u * std::f32::consts::TAU;
                    let dir = [sin_t * phi.cos(), cos_t, sin_t * phi.sin()];
                    vertices.push(Vertex {
                        position: dir,
                        normal: dir,
                        uv: [u, v],
                        uv1: [0.0; 2],
                        tangent: [0.0; 4],
                    });
                }
            }
            let mut indices: Vec<u32> = Vec::with_capacity(rings * sectors * 6);
            for r in 0..rings {
                for c in 0..sectors {
                    let a = (r * nx + c) as u32;
                    let b = a + 1;
                    let d = a + nx as u32;
                    let e = d + 1;
                    indices.extend_from_slice(&[a, b, d, b, e, d]);
                }
            }
            let vbuf = upload_buffer(
                device,
                queue,
                "soft vertices",
                bytemuck::cast_slice(&vertices),
                wgpu::BufferUsages::VERTEX,
            );
            let ibuf = upload_buffer(
                device,
                queue,
                "soft indices",
                bytemuck::cast_slice(&indices),
                wgpu::BufferUsages::INDEX,
            );
            let geom = node
                .mesh
                .as_ref()
                .map(|m| m.geometry.clone())
                .unwrap_or(Geometry::Sphere {
                    radius: 0.12,
                    segments: 16,
                });
            self.meshes.push(GpuMesh {
                geometry: geom,
                vertices: vbuf,
                indices: ibuf,
                index_count: indices.len() as u32,
                #[cfg(feature = "wireframe")]
                edges: None,
                radius: 2.0,
                owned: true,
                cpu: None,
            });
            let mesh = (self.meshes.len() - 1) as u32;
            self.deforms.push(Deform {
                mesh,
                kind: DeformKind::Soft {
                    node: i as u32,
                    rings: rings as u32,
                    sectors: sectors as u32,
                },
                out: vertices,
                tris: Vec::new(),
                ranges: None,
            });
            let mat_name = soft
                .material
                .as_deref()
                .or_else(|| node.mesh.as_ref().and_then(|m| m.material.as_deref()));
            let mat = mat_name
                .and_then(|m| mats.get(m))
                .or_else(|| mats.get(""))
                .copied()
                .unwrap_or(ResolvedMat {
                    index: 0,
                    transparent: false,
                    variant: Variant::Pbr,
                    water: false,
                });
            self.items.push(Item {
                node: i as u32,
                mesh,
                material: mat.index,
                transparent: mat.transparent,
                variant: mat.variant,
                shadow_flags: 3.0,
                interactive: false,
                water: mat.water,
                instances: vec![(Mat4::IDENTITY, [1.0; 3])],
                #[cfg(feature = "text3d")]
                glyphs: None,
                clip: None,
                #[cfg(feature = "stylise")]
                overlay: overlay_of(scene, graph, i),
                batch: NO_BATCH,
            });
        }
    }

    /// Faces for extruded text (call `rebuild` after).
    #[cfg(feature = "text3d")]
    pub fn set_fonts(&mut self, fonts: crate::text::Fonts) {
        self.fonts = fonts;
    }

    /// Extruded text: one owned mesh per distinct glyph of each text node
    /// with `depth`, drawn as one instance per occurrence.
    #[cfg(feature = "text3d")]
    fn add_texts(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
        mats: &BTreeMap<String, ResolvedMat>,
    ) {
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(text) = scene.nodes.get(id).and_then(|n| n.text.as_ref()) else {
                continue;
            };
            if !crate::text3d::extruded(text) {
                continue;
            }
            let Some(font) = self.fonts.face(text.font) else {
                continue;
            };
            let built = crate::text3d::build(font, text);
            let mat = text
                .material
                .as_deref()
                .and_then(|m| mats.get(m))
                .or_else(|| mats.get(""))
                .copied()
                .unwrap_or(ResolvedMat {
                    index: 0,
                    transparent: false,
                    variant: Variant::Pbr,
                    water: false,
                });
            for (k, (data, center)) in built.meshes.iter().enumerate() {
                let vertices = upload_buffer(
                    device,
                    queue,
                    "glyph vertices",
                    bytemuck::cast_slice(&data.vertices),
                    wgpu::BufferUsages::VERTEX,
                );
                let indices = upload_buffer(
                    device,
                    queue,
                    "glyph indices",
                    bytemuck::cast_slice(&data.indices),
                    wgpu::BufferUsages::INDEX,
                );
                self.meshes.push(GpuMesh {
                    geometry: Geometry::Plane { size: [0.0; 2] },
                    vertices,
                    indices,
                    index_count: data.indices.len() as u32,
                    #[cfg(feature = "wireframe")]
                    edges: None,
                    radius: data.radius,
                    owned: true,
                    cpu: None,
                });
                let mine = || {
                    built
                        .glyphs
                        .iter()
                        .enumerate()
                        .filter(move |(_, g)| g.0 == k)
                };
                let instances = mine()
                    .map(|(_, g)| (Mat4::from_translation(g.1), [1.0; 3]))
                    .collect();
                let glyphs = text.animate_in.as_ref().map(|anim| {
                    Box::new(crate::text3d::GlyphAnim {
                        anim: anim.clone(),
                        size: text.size,
                        glyphs: mine().map(|(i, g)| (i as u32, g.1 + *center)).collect(),
                    })
                });
                self.items.push(Item {
                    node: i as u32,
                    mesh: (self.meshes.len() - 1) as u32,
                    material: mat.index,
                    transparent: mat.transparent,
                    variant: mat.variant,
                    shadow_flags: if mat.transparent { 2.0 } else { 3.0 },
                    interactive: false,
                    water: false,
                    clip: crate::clip::find(scene, graph, i),
                    #[cfg(feature = "stylise")]
                    overlay: overlay_of(scene, graph, i),
                    instances,
                    glyphs,
                    batch: NO_BATCH,
                });
            }
        }
    }

    /// Rebuild draw items from the scene (on structure/geometry/material
    /// changes). Geometry buffers are cached by value and reused.
    pub fn rebuild(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
    ) {
        // Textures with a `size` above the default share the large array,
        // at the largest size asked for (GPU-capped).
        let cap = texture::MAX_EDGE.min(device.limits().max_texture_dimension_2d);
        self.large.clear();
        let mut edge = texture::LAYER;
        for (name, t) in &scene.textures {
            let size = t.size.map_or(0, |s| s.next_power_of_two().min(cap));
            if size > texture::LAYER {
                self.large.push(name.clone());
                edge = edge.max(size);
            }
        }
        if self.textures.set_hi_edge(device, queue, edge) {
            self.regroup(device);
        }
        #[cfg(feature = "motion-graphics")]
        self.make_gradients(device, queue, scene);
        #[cfg(feature = "model-materials")]
        self.upload_model_images(device, queue, scene);
        let mats = self.rebuild_materials(queue, scene);
        if self.has_matte && self.matte_pipelines.is_none() {
            self.matte_pipelines = Some(build_matte_pipelines(
                device,
                &self.module,
                &self.layout,
                self.samples,
            ));
        }
        if self.has_cutout && self.cutout_pipelines.is_none() {
            self.cutout_pipelines = Some(build_cutout_pipelines(
                device,
                &self.module,
                &self.layout,
                self.samples,
            ));
        }
        if self.has_cutout && self.cut_group.is_none() {
            self.cut_group = Some(self.make_cut_group(device));
        }
        self.items.clear();
        self.wanted_models.clear();
        #[cfg(feature = "controlnet")]
        self.wanted_bvhs.clear();
        self.meshes.retain(|m| !m.owned);
        #[cfg(feature = "models")]
        {
            // What each model played, so a changed `clip` can crossfade.
            self.clip_was.clear();
            for d in &self.deforms {
                if let DeformKind::Clip {
                    node,
                    src,
                    clip,
                    anim,
                    from,
                    last,
                    ..
                } = &d.kind
                {
                    self.clip_was.push((
                        *node,
                        src.clone(),
                        *clip,
                        (**anim).clone(),
                        from.clone(),
                        *last,
                    ));
                }
            }
        }
        self.deforms.clear();
        #[cfg(feature = "humanoid")]
        {
            self.root_motion = false;
        }
        // Bind pose of rigs: every node's world matrix from its `transform`.
        let mut rest: Vec<Mat4> = Vec::new();
        if graph.ids.iter().any(|id| {
            scene.nodes.get(id).is_some_and(|n| {
                n.mesh.as_ref().is_some_and(|m| {
                    m.skin.is_some()
                        || matches!(&m.geometry, Geometry::Model(gm) if !gm.bones.is_empty())
                })
            })
        }) {
            for (i, id) in graph.ids.iter().enumerate() {
                let local = scene.nodes.get(id).map_or(Mat4::IDENTITY, |n| {
                    #[allow(unused_mut)]
                    let mut m = motion_sdk_core::graph::transform_matrix(&n.transform);
                    // 2D layers stack along +z (as the evaluator does), so a
                    // skinned layer keeps its place in the stack.
                    #[cfg(feature = "motion-graphics")]
                    {
                        m.w_axis.z += n.layer as f32 * motion_sdk_core::eval::LAYER_DEPTH;
                    }
                    m
                });
                let parent = graph.parents[i].and_then(|p| rest.get(p as usize)).copied();
                rest.push(parent.map_or(local, |p| p * local));
            }
        }
        let mut used = vec![false; self.meshes.len()];
        #[cfg(feature = "physics")]
        {
            self.add_floods(device, queue, scene, graph, &mats);
            self.add_cloths(device, queue, scene, graph, &mats);
            self.add_softs(device, queue, scene, graph, &mats);
            used.resize(self.meshes.len(), false);
            for it in &self.items {
                used[it.mesh as usize] = true;
            }
        }
        // Nodes whose shape stroke trim a track animates.
        #[cfg(feature = "motion-graphics")]
        let trim_targets: Vec<&str> = std::iter::once(&scene.timeline)
            .chain(scene.clips.values())
            .flat_map(|tl| tl.tracks.values())
            .filter(|t| {
                use motion_sdk_spec::Property;
                matches!(t.property, Property::TrimStart | Property::TrimEnd)
            })
            .map(|t| t.target.as_str())
            .collect();
        #[cfg(feature = "model-materials")]
        let mut own_cache = Vec::new();
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(node) = scene.nodes.get(id) else {
                continue;
            };
            #[cfg(feature = "physics")]
            if node.soft.is_some() {
                continue;
            }
            let Some(mesh) = node.mesh.as_ref() else {
                continue;
            };
            let rig = self.rig_index(device, queue, (graph, &rest, scene), i as u32, mesh);
            #[cfg(feature = "motion-graphics")]
            let rig = rig.or_else(|| {
                let trimmed = trim_targets.contains(&id.as_str());
                self.morph_index(device, queue, i as u32, &mesh.geometry, trimmed)
            });
            let mesh_idx = match rig
                .or_else(|| {
                    self.model_bones_index(device, queue, (graph, &rest), i as u32, &mesh.geometry)
                })
                .or_else(|| {
                    self.deform_index(device, queue, (graph, &rest), i as u32, &mesh.geometry)
                }) {
                Some(m) => Some(m),
                None => self.mesh_index(device, queue, &mesh.geometry),
            };
            let Some(mesh_idx) = mesh_idx else {
                continue;
            };
            if mesh_idx as usize >= used.len() {
                used.resize(mesh_idx as usize + 1, false);
            }
            used[mesh_idx as usize] = true;
            let mat = mesh
                .material
                .as_deref()
                .and_then(|m| mats.get(m))
                .or_else(|| mats.get(""))
                .copied();
            let mat = mat.unwrap_or(ResolvedMat {
                index: 0,
                transparent: false,
                variant: Variant::Pbr,
                water: false,
            });
            let mut instances = Vec::new();
            match &mesh.instances {
                Some(inst) => {
                    let terrain = |id: &str| match scene.nodes.get(id)?.mesh.as_ref()?.geometry {
                        Geometry::Terrain(ref t) => Some(t),
                        _ => None,
                    };
                    inst.expand_with(scene.seed, terrain, &mut self.expand_scratch);
                    instances.extend(self.expand_scratch.iter().map(|it| {
                        let tint = it
                            .color
                            .map(|c| working(c, self.legacy))
                            .unwrap_or([1.0; 4]);
                        (
                            motion_sdk_core::graph::trs(
                                it.position.into(),
                                it.rotation.into(),
                                it.scale.into(),
                            ),
                            [tint[0], tint[1], tint[2]],
                        )
                    }));
                }
                None => instances.push((Mat4::IDENTITY, [1.0; 3])),
            }
            // Flags: 1 casts, 2 receives, 4 hard-edged box (outlines push
            // corners out along the box axes so they stay closed), 8
            // billboard (+16 cylindrical; mesh.wgsl turns it to the camera),
            // 32 vertex wind (`mesh.wind`).
            #[allow(unused_mut)]
            let mut shadow_flags = f32::from(u8::from(mesh.cast_shadows && !mat.transparent))
                + 2.0 * f32::from(u8::from(mesh.receive_shadows))
                + 4.0 * f32::from(u8::from(matches!(mesh.geometry, Geometry::Box { .. })));
            #[cfg(feature = "outdoor")]
            {
                shadow_flags += 32.0 * f32::from(u8::from(mesh.wind));
            }
            #[cfg(feature = "billboard")]
            {
                use motion_sdk_spec::Billboard;
                shadow_flags += match mesh.billboard {
                    Some(Billboard::Spherical) => 8.0,
                    Some(Billboard::Cylindrical) => 24.0,
                    None => 0.0,
                };
            }
            self.items.push(Item {
                node: i as u32,
                mesh: mesh_idx,
                material: mat.index,
                transparent: mat.transparent,
                variant: mat.variant,
                shadow_flags,
                interactive: node.interactive,
                water: mat.water,
                clip: crate::clip::find(scene, graph, i),
                #[cfg(feature = "stylise")]
                overlay: overlay_of(scene, graph, i),
                instances,
                #[cfg(feature = "text3d")]
                glyphs: None,
                batch: NO_BATCH,
            });
            #[cfg(feature = "model-materials")]
            self.split_own_draws(device, queue, mesh, &mats, &mut own_cache, &mut used);
        }
        #[cfg(feature = "text3d")]
        {
            let before = self.meshes.len();
            self.add_texts(device, queue, scene, graph, &mats);
            used.resize(before, false);
            used.resize(self.meshes.len(), true);
        }
        self.has_water = self.items.iter().any(|it| it.water);
        #[cfg(feature = "face")]
        {
            self.has_strands = graph.ids.iter().any(|id| {
                scene.nodes.get(id).is_some_and(|n| {
                    n.mesh
                        .as_ref()
                        .is_some_and(|m| matches!(m.geometry, Geometry::Hair(_)))
                })
            });
        }
        #[cfg(feature = "face")]
        if self.coverage_pipeline.is_none()
            && self.items.iter().any(|it| it.variant == Variant::Coverage)
        {
            self.coverage_pipeline = Some(build_coverage_pipeline(
                device,
                &self.module,
                &self.layout,
                self.samples,
            ));
        }
        if self.surface_pipelines.is_none()
            && self.items.iter().any(|it| it.variant == Variant::Surface)
        {
            let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("mesh-surface"),
                source: wgpu::ShaderSource::Wgsl(
                    specialized(&surface_source(), self.features).into(),
                ),
            });
            let (o, b) = build_surface_pipelines(device, &module, &self.layout, self.samples);
            self.surface_pipelines = Some((module, o, b));
        }
        // Drop geometry no longer referenced, remapping indices.
        let mut remap = vec![u32::MAX; self.meshes.len()];
        let mut kept = 0u32;
        let mut k = 0usize;
        self.meshes.retain(|_| {
            let keep = used.get(k).copied().unwrap_or(false);
            if keep {
                remap[k] = kept;
                kept += 1;
            }
            k += 1;
            keep
        });
        for it in &mut self.items {
            it.mesh = remap[it.mesh as usize];
        }
        for d in &mut self.deforms {
            d.mesh = remap[d.mesh as usize];
        }
        // State sorting: opaque first, grouped by mesh (one draw per mesh).
        self.items
            .sort_by_key(|it| (it.transparent, it.variant, it.mesh, it.material, it.node));
        #[cfg(feature = "motion-graphics")]
        self.batch_shapes(device, queue, scene, graph);
        let total: usize = self.items.iter().map(|it| it.instances.len()).sum();
        // Additive instances draw twice (the second time for the light target).
        let light: usize = self
            .items
            .iter()
            .filter(|it| {
                self.materials
                    .get(it.material as usize)
                    .is_some_and(|m| m.tex[2] == 1.0)
            })
            .map(|it| it.instances.len())
            .sum();
        self.blend_scratch
            .reserve(total.saturating_sub(self.blend_scratch.len()));
        let total = total + light;
        self.instance_data
            .reserve(total.saturating_sub(self.instance_data.len()));
        #[cfg(feature = "motion-blur")]
        self.prev_models
            .reserve(total.saturating_sub(self.prev_models.len()));
        self.draws
            .reserve((self.meshes.len() * 2 + light).saturating_sub(self.draws.len()));
        if total > self.instance_capacity {
            self.instance_capacity = total.next_power_of_two();
            self.instance_buf = instance_buffer(device, self.instance_capacity);
            #[cfg(feature = "motion-blur")]
            {
                self.prev_buf = prev_buffer(device, self.instance_capacity);
            }
        }
        #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
        {
            self.static_hash = None;
            self.instance_upload_dirty.set(true);
        }
    }

    /// Merge static 2D shapes that share a material into one mesh each, so
    /// an SVG with thousands of parts draws in a few calls. A batch hangs
    /// below the nearest ancestor a track drives; each member's transform
    /// relative to it, and its color, are baked into the vertices. `build`
    /// checks the members still sit there every frame and falls back to
    /// per-shape draws when one moved (a patch, an override, a rig).
    #[cfg(feature = "motion-graphics")]
    fn batch_shapes(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        scene: &Scene,
        graph: &SceneGraph,
    ) {
        use motion_sdk_core::{eval::LAYER_DEPTH, graph::transform_matrix};
        self.batches.clear();
        let mut driven = vec![false; graph.len()];
        for t in std::iter::once(&scene.timeline)
            .chain(scene.clips.values())
            .flat_map(|tl| tl.tracks.values())
        {
            if let Some(i) = graph.index_of(&t.target) {
                driven[i as usize] = true;
            }
        }
        let local = |i: u32| {
            scene
                .nodes
                .get(&graph.ids[i as usize])
                .map_or(Mat4::IDENTITY, |n| {
                    let mut m = transform_matrix(&n.transform);
                    m.w_axis.z += n.layer as f32 * LAYER_DEPTH;
                    m
                })
        };
        // Candidates by (root, variant, material, shadow flags, packed
        // colors, clip), each with its item and transform relative to the root.
        let mut groups: Vec<(GroupKey, Vec<(usize, Mat4)>)> = Vec::new();
        for (k, it) in self.items.iter().enumerate() {
            let Some(node) = scene.nodes.get(&graph.ids[it.node as usize]) else {
                continue;
            };
            let m = &self.meshes[it.mesh as usize];
            #[cfg(feature = "stylise")]
            let overlay = it.overlay;
            #[cfg(not(feature = "stylise"))]
            let overlay = false;
            let mat = node
                .mesh
                .as_ref()
                .and_then(|me| me.material.as_deref())
                .and_then(|n| scene.materials.get(n));
            if it.transparent
                || it.water
                || overlay
                || it.shadow_flags as u32 & 9 != 0
                || it.instances.len() != 1
                || it.instances[0].0 != Mat4::IDENTITY
                || m.owned
                || m.cpu.is_none()
                || node.opacity != 1.0
                || !node.visible
                || driven[it.node as usize]
                || mat.is_some_and(|mt| {
                    mt.outline.is_some()
                        || mt.surface.is_some()
                        || mt.emissive_map.is_some()
                        || mt.occlusion_map.is_some()
                        || mt.alpha_map.is_some()
                        || mt.normal_map.is_some()
                        || mt.metallic_roughness_map.is_some()
                        || mt.map.as_ref().is_some_and(|m| m.flipbook.is_some())
                        || (node.color.is_some() && mt.map.is_some())
                })
            {
                continue;
            }
            let mut rel = local(it.node);
            let mut at = graph.parents[it.node as usize];
            while let Some(p) = at.filter(|&p| !driven[p as usize]) {
                rel = local(p) * rel;
                at = graph.parents[p as usize];
            }
            let key = (
                at,
                it.variant,
                it.material,
                it.shadow_flags as u32,
                node.color.is_some(),
                it.clip,
            );
            match groups.iter_mut().find(|g| g.0 == key) {
                Some(g) => g.1.push((k, rel)),
                None => groups.push((key, vec![(k, rel)])),
            }
        }
        for ((root, variant, material, flags, packed, clip), group) in groups {
            if group.len() < MIN_BATCH {
                continue;
            }
            let mut data = geometry::MeshData::default();
            let mut members = Vec::with_capacity(group.len());
            for &(k, rel) in &group {
                let it = &self.items[k];
                let src = self.meshes[it.mesh as usize].cpu.as_ref().unwrap();
                let color = scene.nodes[&graph.ids[it.node as usize]].color;
                // Packed colors: 16 bits per linear channel over the two uv
                // floats (each exact up to 2^24); the vertex shader unpacks.
                let [r, g, b, _] = color
                    .map_or([0.0; 4], |c| working(c, self.legacy))
                    .map(|v| (v.clamp(0.0, 1.0) * 65535.0).round() as u32);
                let packed_uv = [(r * 256 + (g >> 8)) as f32, ((g & 255) * 65536 + b) as f32];
                let nm = Mat3::from_mat4(rel).inverse().transpose();
                let base = data.vertices.len() as u32;
                for v in &src.vertices {
                    let p = rel.transform_point3(Vec3::from(v.position));
                    data.radius = data.radius.max(p.length());
                    data.vertices.push(geometry::Vertex {
                        position: p.into(),
                        normal: (nm * Vec3::from(v.normal)).normalize_or_zero().into(),
                        uv: if packed { packed_uv } else { v.uv },
                        uv1: v.uv1,
                        tangent: [0.0; 4],
                    });
                }
                data.indices.extend(src.indices.iter().map(|i| i + base));
                members.push((it.node, rel, color));
            }
            let first = &self.meshes[self.items[group[0].0].mesh as usize];
            let geometry = first.geometry.clone();
            let mesh = GpuMesh {
                geometry,
                vertices: upload_buffer(
                    device,
                    queue,
                    "batch vertices",
                    bytemuck::cast_slice(&data.vertices),
                    wgpu::BufferUsages::VERTEX,
                ),
                indices: upload_buffer(
                    device,
                    queue,
                    "batch indices",
                    bytemuck::cast_slice(&data.indices),
                    wgpu::BufferUsages::INDEX,
                ),
                index_count: data.indices.len() as u32,
                #[cfg(feature = "wireframe")]
                edges: None,
                radius: data.radius,
                owned: true,
                cpu: None,
            };
            self.meshes.push(mesh);
            for &(k, _) in &group {
                self.items[k].batch = self.batches.len() as u32;
            }
            self.batches.push(Batch {
                mesh: (self.meshes.len() - 1) as u32,
                root,
                variant,
                material,
                flags: flags as f32,
                packed,
                clip,
                members,
            });
        }
    }

    /// Fill the light rig part of the frame uniform (on lighting changes).
    pub fn set_lighting(&mut self, scene: &Scene, graph: &SceneGraph) {
        let legacy = scene.post.color_management == ColorManagement::Legacy;
        let sh = scene.lighting.shadows;
        self.cascade_setting = (sh.cascades.min(MAX_CASCADES as u32), sh.distance.max(0.0));
        self.frame.style = [
            sh.softness.clamp(0.0, 8.0),
            sh.strength.clamp(0.0, 1.0),
            0.0,
            if cfg!(feature = "face") {
                self.samples as f32
            } else {
                0.0
            },
        ];
        let mut ambient = Vec3::ZERO;
        let mut n = 0;
        self.shadow_light = None;
        self.attached.clear();
        for l in scene.lighting.all_lights() {
            let node = match &l {
                Light::Point { parent, .. } | Light::Spot { parent, .. } => {
                    parent.as_deref().and_then(|p| graph.index_of(p))
                }
                _ => None,
            };
            match l {
                Light::Ambient { color, intensity } => {
                    ambient += Vec3::from_slice(&working(color, legacy)[..3]) * intensity
                }
                _ if n >= MAX_LIGHTS => {}
                Light::Directional {
                    color,
                    intensity,
                    direction,
                    cast_shadows,
                } => {
                    if cast_shadows && intensity > 0.0 && self.shadow_light.is_none() {
                        self.shadow_light = Some(ShadowLight::Directional {
                            index: n as u32,
                            direction: Vec3::from(direction).normalize_or(Vec3::NEG_Y),
                        });
                    }
                    self.frame.lights[n] = light_raw(
                        1.0,
                        Vec3::ZERO,
                        direction.into(),
                        0.0,
                        color,
                        intensity,
                        [0.0; 2],
                        legacy,
                    );
                    n += 1;
                }
                Light::Point {
                    color,
                    intensity,
                    position,
                    range,
                    ..
                } => {
                    if let Some(i) = node {
                        self.attached.push((n, i, position.into(), None));
                    }
                    self.frame.lights[n] = light_raw(
                        2.0,
                        position.into(),
                        Vec3::NEG_Y,
                        range,
                        color,
                        intensity,
                        [0.0; 2],
                        legacy,
                    );
                    n += 1;
                }
                Light::Spot {
                    color,
                    intensity,
                    position,
                    target,
                    angle,
                    penumbra,
                    cast_shadows,
                    ..
                } => {
                    if let Some(i) = node {
                        self.attached
                            .push((n, i, position.into(), Some(target.into())));
                    }
                    if cast_shadows && intensity > 0.0 && self.shadow_light.is_none() {
                        self.shadow_light = Some(ShadowLight::Spot {
                            index: n as u32,
                            position: position.into(),
                            target: target.into(),
                            angle,
                        });
                    }
                    let p = Vec3::from(position);
                    let outer = angle.clamp(1.0, 89.0).to_radians();
                    let inner = outer * (1.0 - penumbra.clamp(0.0, 1.0));
                    let cone = [outer.cos(), inner.cos().max(outer.cos() + 1e-4)];
                    self.frame.lights[n] = light_raw(
                        3.0,
                        p,
                        Vec3::from(target) - p,
                        0.0,
                        color,
                        intensity,
                        cone,
                        legacy,
                    );
                    n += 1;
                }
                #[cfg(feature = "outdoor")]
                Light::Hemisphere {
                    sky,
                    ground,
                    intensity,
                } => {
                    let s = working(sky, legacy);
                    let g = working(ground, legacy);
                    self.frame.lights[n] = LightRaw {
                        pos_type: [0.0, 0.0, 0.0, 4.0],
                        dir_range: [g[0] * intensity, g[1] * intensity, g[2] * intensity, 0.0],
                        color: [s[0] * intensity, s[1] * intensity, s[2] * intensity, 0.0],
                        cone: [0.0; 4],
                    };
                    n += 1;
                }
                #[allow(unreachable_patterns)]
                _ => {}
            }
        }
        let env = &scene.environment;
        let kind = match env.reflections {
            EnvironmentMap::None => 0.0,
            EnvironmentMap::Studio => 1.0,
            EnvironmentMap::Sunset => 2.0,
            EnvironmentMap::City => 3.0,
            EnvironmentMap::Night => 4.0,
            EnvironmentMap::Sky => 5.0,
        };
        if env.reflections == EnvironmentMap::Sky {
            let s = env.light_sky();
            let c = |c, w: f32| {
                let v = working(c, legacy);
                [v[0], v[1], v[2], w]
            };
            self.frame.sky[0] = c(s.zenith, s.haze);
            self.frame.sky[1] = c(s.horizon, 0.0);
            self.frame.sky[2] = c(s.ground, 0.0);
            if let Some(sun) = &s.sun {
                let d = sun.direction();
                self.frame.sky[3] = [d[0], d[1], d[2], sun.glow];
                self.frame.sky[4] = c(sun.color, 1.0);
            } else {
                self.frame.sky[4] = [0.0; 4];
            }
        }
        let ambient = ambient * AMBIENT_SCALE;
        self.frame.ambient = [ambient.x, ambient.y, ambient.z, kind];
        self.frame.style[2] = env.fog.as_ref().map_or(0.0, |f| f.scatter);
        let (fog_density, fog_color) = match &env.fog {
            Some(f) => (
                f.density,
                working(f.color.unwrap_or_else(|| env.background.horizon()), legacy),
            ),
            // No fog, but water still reflects the horizon where it is empty.
            None => (0.0, working(env.background.horizon(), legacy)),
        };
        self.frame.env = [1.0, n as f32, fog_density, LIGHT_SCALE];
        self.frame.fog_color = fog_color;
        #[cfg(feature = "print")]
        {
            let fog = env.fog.as_ref();
            let shaft_col = fog
                .and_then(|f| f.shaft_color)
                .map(|c| working(c, legacy))
                .unwrap_or_else(|| {
                    // Default to primary directional light colour, or warm daylight.
                    let idx = match self.shadow_light {
                        Some(ShadowLight::Directional { index, .. }) => Some(index as usize),
                        _ => (0..n).find(|&i| (self.frame.lights[i].pos_type[3] - 1.0).abs() < 0.5),
                    };
                    idx.map_or([1.0, 0.94, 0.84, 1.0], |i| {
                        let c = self.frame.lights[i].color;
                        let peak = c[0].max(c[1]).max(c[2]).max(1e-3);
                        [c[0] / peak, c[1] / peak, c[2] / peak, 1.0]
                    })
                });
            let (has_h, h, hf) = match fog {
                Some(f) if f.height.is_some() => {
                    (1.0, f.height.unwrap_or(0.0), f.height_falloff.max(0.05))
                }
                _ => (0.0, 0.0, 0.0),
            };
            self.frame.pfx = [
                [
                    sh.light_size.clamp(0.0, 16.0),
                    fog.and_then(|f| f.start).map_or(-1.0, |v| v.max(0.0)),
                    fog.map_or(1.0, |f| f.max_opacity.clamp(0.0, 1.0)),
                    fog.map_or(0.0, |f| f.shafts.clamp(0.0, 5.0)),
                ],
                [
                    h,
                    hf,
                    fog.map_or(0.65, |f| f.anisotropy.clamp(-0.9, 0.95)),
                    has_h,
                ],
                [shaft_col[0], shaft_col[1], shaft_col[2], 0.0],
            ];
        }
        #[cfg(feature = "outdoor")]
        {
            let (amount, speed) = env.wind.map_or((0.0, 0.0), |w| (w.amount, w.speed));
            #[cfg(feature = "face")]
            {
                self.frame.aux[0] = amount;
            }
            #[cfg(not(feature = "face"))]
            {
                self.frame.style[3] = amount;
            }
            self.frame.rim[1][3] = speed;
            let fog = env.fog.as_ref();
            self.frame.sky[1][3] = fog.and_then(|f| f.height).unwrap_or(0.0);
            self.frame.sky[2][3] = fog.map_or(0.0, |f| f.height_falloff);
        }
    }

    /// Nearest interactive, visible mesh node hit by the ray (bounding-sphere
    /// test per instance) and the hit distance along `dir` (normalized).
    pub fn pick(&self, frame: &FrameState, origin: Vec3, dir: Vec3) -> Option<(u32, f32)> {
        let mut best: Option<(u32, f32)> = None;
        for item in &self.items {
            let n = item.node as usize;
            if !item.interactive
                || n >= frame.world.len()
                || !frame.world_visible[n]
                || frame.world_opacity[n] <= 0.0
            {
                continue;
            }
            let radius = self.meshes[item.mesh as usize].radius;
            let moving = frame.path_instances(item.node);
            for (k, (local, _)) in item.instances.iter().enumerate() {
                let local = moving.and_then(|m| m.get(k)).unwrap_or(local);
                let model = frame.world[n] * *local;
                let center = model.w_axis.truncate();
                let scale = model
                    .x_axis
                    .truncate()
                    .length()
                    .max(model.y_axis.truncate().length())
                    .max(model.z_axis.truncate().length());
                let r = radius * scale;
                // Ray / sphere: |o + t d - c|^2 = r^2.
                let oc = origin - center;
                let b = oc.dot(dir);
                let c = oc.length_squared() - r * r;
                let disc = b * b - c;
                if disc < 0.0 {
                    continue;
                }
                let sq = disc.sqrt();
                let t = if -b - sq >= 0.0 { -b - sq } else { -b + sq };
                if t >= 0.0 && best.is_none_or(|(_, bt)| t < bt) {
                    best = Some((item.node, t));
                }
            }
        }
        best
    }

    /// Primary directional light direction (unit vector pointing toward the
    /// light) for screen-space contact shadows.
    #[cfg(feature = "ao")]
    pub fn primary_light_dir(&self) -> [f32; 3] {
        if let Some(ShadowLight::Directional { direction, .. }) = self.shadow_light {
            let v = (-direction).normalize_or(Vec3::Y);
            return [v.x, v.y, v.z];
        }
        let n = (self.frame.env[1] as usize).min(MAX_LIGHTS);
        for light in self.frame.lights.iter().take(n) {
            if (light.pos_type[3] - 1.0).abs() < 0.5 {
                let d = light.dir_range;
                let v = (-Vec3::new(d[0], d[1], d[2])).normalize_or(Vec3::Y);
                return [v.x, v.y, v.z];
            }
        }
        [0.4, 0.8, 0.4]
    }

    /// Per-frame CPU work: cull and batch instances (no allocation once
    /// warmed up). Returns (draw calls, visible instances, culled instances).
    pub fn build(
        &mut self,
        frame: &FrameState,
        view_proj: Mat4,
        cam_pos: Vec3,
        focus: f32,
        time: f32,
    ) -> (u32, u32, u32) {
        self.frame.view_proj = view_proj.to_cols_array_2d();
        self.frame.cam_pos = [cam_pos.x, cam_pos.y, cam_pos.z, time];
        self.frame.fog_color[3] = focus;
        if !self.deforms.is_empty() {
            self.pose(frame, time);
        }
        for &(slot, node, pos, target) in &self.attached {
            let Some(m) = frame.world.get(node as usize) else {
                continue;
            };
            let p = m.transform_point3(pos);
            let l = &mut self.frame.lights[slot];
            l.pos_type[..3].copy_from_slice(&p.to_array());
            if let Some(t) = target {
                let t = m.transform_point3(t);
                let d = (t - p).normalize_or(Vec3::NEG_Y);
                l.dir_range[..3].copy_from_slice(&d.to_array());
                if let Some(ShadowLight::Spot {
                    index,
                    position,
                    target,
                    ..
                }) = &mut self.shadow_light
                {
                    if *index as usize == slot {
                        *position = p;
                        *target = t;
                    }
                }
            }
        }
        let mut caster_min = Vec3::splat(f32::MAX);
        let mut caster_max = Vec3::splat(f32::MIN);

        let frustum = Frustum::from_view_proj(view_proj);
        #[cfg(feature = "motion-graphics")]
        let ortho = view_proj.row(3).truncate().length_squared() < 1e-12;
        #[cfg(not(feature = "motion-graphics"))]
        let ortho = false;
        #[cfg(feature = "motion-graphics")]
        {
            self.flat = ortho;
        }
        // The mirrored pass sees what the camera does not: no culling with water.
        // Large outdoor instanced scenes also skip CPU per-instance culling so
        // static instance buffers stay GPU-resident without multi-MB uploads.
        #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
        let cull = !self.has_water && self.instance_capacity < 4096;
        #[cfg(not(any(feature = "outdoor", not(target_arch = "wasm32"))))]
        let cull = !self.has_water;
        #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
        let cache_key = (!cull).then(|| self.static_items_hash(frame)).flatten();
        #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
        if let Some(h) = cache_key {
            if self.static_hash == Some(h) {
                self.water_level = self.cached_water;
                self.frame.rim[0] = self.cached_rim[0];
                self.frame.rim[1][0] = self.cached_rim[1][0];
                self.frame.rim[1][1] = self.cached_rim[1][1];
                self.frame.rim[1][2] = self.cached_rim[1][2];
                self.update_shadow(
                    self.cached_casters.0,
                    self.cached_casters.1,
                    view_proj,
                    cam_pos,
                );
                return (self.draws.len() as u32, self.instance_data.len() as u32, 0);
            }
        }
        self.water_level = None;
        self.frame.rim[1][2] = 0.0;
        self.instance_data.clear();
        #[cfg(feature = "motion-blur")]
        self.prev_models.clear();
        self.blend_scratch.clear();
        self.draws.clear();
        let mut culled = 0u32;
        // A batch draws as one only while every member is where it was baked.
        #[cfg(feature = "motion-graphics")]
        {
            self.batch_ok.clear();
            for b in &self.batches {
                let root = b.root.map_or(Mat4::IDENTITY, |r| frame.world[r as usize]);
                self.batch_ok.push(b.members.iter().all(|(n, rel, color)| {
                    let n = *n as usize;
                    n < frame.world.len()
                        && frame.world_visible[n]
                        && frame.world_opacity[n] == 1.0
                        && frame.local[n].color == *color
                        && frame.local[n].emissive_intensity.is_none()
                        && frame.world[n].abs_diff_eq(root * *rel, 1e-4)
                }));
            }
        }
        for item in &self.items {
            #[cfg(feature = "motion-graphics")]
            if item.batch != NO_BATCH && self.batch_ok[item.batch as usize] {
                continue;
            }
            let n = item.node as usize;
            if !frame.world_visible[n] || frame.world_opacity[n] <= 0.0 {
                continue;
            }
            let anim = &frame.local[n];
            let world = frame.world[n];
            let opacity = frame.world_opacity[n];
            let radius = self.meshes[item.mesh as usize].radius;
            let replace = anim.color.is_some();
            let override_color = anim
                .color
                .map(|c| working(c, self.legacy))
                .unwrap_or([1.0; 4]);
            let emissive = anim.emissive_intensity.unwrap_or(-1.0);
            #[cfg(feature = "stylise")]
            let overlay = item.overlay;
            #[cfg(not(feature = "stylise"))]
            let overlay = false;
            let transparent = item.transparent || opacity < 1.0 || overlay;
            let clip = crate::clip::raw(&item.clip, frame);
            // Path instances move every frame; others keep their layout.
            let moving = frame.path_instances(item.node);
            #[cfg(feature = "motion-blur")]
            let to_prev = self
                .prev_world
                .get(n)
                .filter(|_| world.determinant().abs() > 1e-12)
                .map(|p| *p * world.inverse());
            for (k, (local, tint)) in item.instances.iter().enumerate() {
                let local = moving.and_then(|m| m.get(k)).unwrap_or(local);
                #[cfg(feature = "text3d")]
                let (local, alpha) = match &item.glyphs {
                    Some(g) => g.pose(k, *local, frame.time),
                    None => (*local, 1.0),
                };
                #[cfg(feature = "text3d")]
                let local = &local;
                #[cfg(feature = "text3d")]
                if alpha <= 0.0 {
                    continue;
                }
                #[cfg(feature = "text3d")]
                let (opacity, transparent) = (opacity * alpha, transparent || alpha < 1.0);
                #[cfg(not(feature = "humanoid"))]
                let model = world * *local;
                #[cfg(feature = "humanoid")]
                let model = match self
                    .root_motion
                    .then(|| self.root_offset(item.node))
                    .flatten()
                {
                    Some(r) => world * *local * Mat4::from_translation(r),
                    None => world * *local,
                };
                let center = model.w_axis.truncate();
                let scale = model
                    .x_axis
                    .truncate()
                    .length()
                    .max(model.y_axis.truncate().length())
                    .max(model.z_axis.truncate().length());
                if item.shadow_flags as u32 & 1 == 1 {
                    caster_min = caster_min.min(center - Vec3::splat(radius * scale));
                    caster_max = caster_max.max(center + Vec3::splat(radius * scale));
                }
                if item.water && self.water_level.is_none() {
                    // A flood mirrors about its mean surface.
                    let flood = frame.floods.iter().find(|f| f.node == item.node);
                    self.water_level = Some(center.y + flood.map_or(0.0, |f| f.level));
                    if let (None, Geometry::Plane { size }) =
                        (flood, &self.meshes[item.mesh as usize].geometry)
                    {
                        let (ax, ay) = (model.x_axis.truncate(), model.y_axis.truncate());
                        let half = [ax.length() * size[0] * 0.5, ay.length() * size[1] * 0.5];
                        if half[0].min(half[1]) * 2.0 >= OPEN_WATER {
                            let u = glam::Vec2::new(ax.x, ax.z).normalize_or(glam::Vec2::X);
                            self.frame.rim = [
                                [center.x, center.z, u.x, u.y],
                                [1.0 / half[0], 1.0 / half[1], 1.0, self.frame.rim[1][3]],
                            ];
                        }
                    }
                }
                if cull && !frustum.sphere_visible(center, radius * scale) {
                    culled += 1;
                    continue;
                }
                let raw = InstanceRaw {
                    model: model.to_cols_array_2d(),
                    tint: [
                        override_color[0] * tint[0],
                        override_color[1] * tint[1],
                        override_color[2] * tint[2],
                        opacity,
                    ],
                    params: [
                        item.material as f32,
                        emissive,
                        if replace { 1.0 } else { 0.0 },
                        item.shadow_flags,
                    ],
                    clip,
                };
                if transparent {
                    // Orthographic (2D) views sort by depth along the view,
                    // so layers stack regardless of sideways distance.
                    let key = if ortho {
                        view_proj.project_point3(center).z
                    } else {
                        center.distance_squared(cam_pos)
                    };
                    self.blend_scratch
                        .push((key, item.mesh, item.variant, raw, overlay));
                } else {
                    push_draw(
                        &mut self.draws,
                        item.mesh,
                        item.variant,
                        self.instance_data.len() as u32,
                        (item.shadow_flags as u32 & 1) != 0,
                    );
                    self.instance_data.push(raw);
                    #[cfg(feature = "motion-blur")]
                    self.prev_models
                        .push(to_prev.map_or(model, |d| d * model).to_cols_array_2d());
                }
            }
        }
        #[cfg(feature = "motion-graphics")]
        for (b, _) in self
            .batches
            .iter()
            .zip(&self.batch_ok)
            .filter(|(_, ok)| **ok)
        {
            let model = b.root.map_or(Mat4::IDENTITY, |r| frame.world[r as usize]);
            if cull {
                let scale = model
                    .x_axis
                    .truncate()
                    .length()
                    .max(model.y_axis.truncate().length())
                    .max(model.z_axis.truncate().length());
                if !frustum.sphere_visible(
                    model.w_axis.truncate(),
                    self.meshes[b.mesh as usize].radius * scale,
                ) {
                    culled += b.members.len() as u32;
                    continue;
                }
            }
            push_draw(
                &mut self.draws,
                b.mesh,
                b.variant,
                self.instance_data.len() as u32,
                (b.flags as u32 & 1) != 0,
            );
            self.instance_data.push(InstanceRaw {
                model: model.to_cols_array_2d(),
                tint: [1.0; 4],
                params: [
                    b.material as f32,
                    -1.0,
                    if b.packed { 2.0 } else { 0.0 },
                    b.flags,
                ],
                clip: crate::clip::raw(&b.clip, frame),
            });
            #[cfg(feature = "motion-blur")]
            self.prev_models.push(model.to_cols_array_2d());
        }
        self.opaque_draws = self.draws.len();
        self.overlay_draws = usize::MAX;
        // Back to front; overlays after everything else.
        self.blend_scratch
            .sort_unstable_by(|a, b| a.4.cmp(&b.4).then(b.0.total_cmp(&a.0)));
        for (_, mesh, variant, raw, overlay) in &self.blend_scratch {
            let first_overlay = *overlay && self.overlay_draws == usize::MAX;
            if first_overlay {
                self.overlay_draws = self.draws.len();
            }
            if self.draws.len() == self.opaque_draws || first_overlay {
                self.draws.push(Draw {
                    mesh: *mesh,
                    first: self.instance_data.len() as u32,
                    count: 1,
                    variant: *variant,
                    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
                    casts_shadow: false,
                });
            } else {
                push_draw(
                    &mut self.draws,
                    *mesh,
                    *variant,
                    self.instance_data.len() as u32,
                    false,
                );
            }
            self.instance_data.push(*raw);
        }
        self.overlay_draws = self.overlay_draws.min(self.draws.len());
        self.light_draws = self.draws.len();
        for (_, mesh, variant, raw, overlay) in &self.blend_scratch {
            let additive = self
                .materials
                .get(raw.params[0] as usize)
                .is_some_and(|m| m.tex[2] == 1.0);
            if additive && !overlay {
                if self.draws.len() == self.light_draws {
                    self.draws.push(Draw {
                        mesh: *mesh,
                        first: self.instance_data.len() as u32,
                        count: 1,
                        variant: *variant,
                        #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
                        casts_shadow: false,
                    });
                } else {
                    push_draw(
                        &mut self.draws,
                        *mesh,
                        *variant,
                        self.instance_data.len() as u32,
                        false,
                    );
                }
                self.instance_data.push(*raw);
            }
        }
        #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
        {
            self.instance_upload_dirty.set(true);
            if let Some(h) = cache_key.filter(|_| self.blend_scratch.len() <= 1) {
                self.static_hash = Some(h);
                self.cached_casters = (caster_min, caster_max);
                self.cached_water = self.water_level;
                self.cached_rim = self.frame.rim;
            } else {
                self.static_hash = None;
            }
        }
        self.update_shadow(caster_min, caster_max, view_proj, cam_pos);
        (
            self.draws.len() as u32,
            self.instance_data.len() as u32,
            culled,
        )
    }
    /// Upload this frame's uniforms and instances.
    pub fn upload(&self, queue: &wgpu::Queue) {
        queue.write_buffer(&self.frame_buf, 0, bytemuck::bytes_of(&self.frame));
        #[cfg(feature = "cascades")]
        {
            let at = std::mem::offset_of!(FrameRaw, shadow_mat) as u64;
            for (m, (buf, _)) in self.cascade_mats.iter().skip(1).zip(&self.cascade_groups) {
                queue.write_buffer(buf, at, bytemuck::bytes_of(&m.to_cols_array_2d()));
            }
        }
        if self.water_level.is_some() {
            queue.write_buffer(&self.mirror_buf, 0, bytemuck::bytes_of(&self.mirror_frame));
        }
        for d in &self.deforms {
            #[cfg(feature = "gpu-skin")]
            if let Some(g) = d.kind.skin().filter(|_| self.skin_on) {
                g.upload(queue);
            }
            if let Some(m) = self.meshes.get(d.mesh as usize) {
                match &d.ranges {
                    Some(ranges) => {
                        for &(a, b) in ranges {
                            let at = (a * std::mem::size_of::<Vertex>()) as u64;
                            queue.write_buffer(&m.vertices, at, bytemuck::cast_slice(&d.out[a..b]));
                        }
                    }
                    None if !d.out.is_empty() => {
                        queue.write_buffer(&m.vertices, 0, bytemuck::cast_slice(&d.out));
                    }
                    None => {}
                }
                if !d.tris.is_empty() {
                    queue.write_buffer(&m.indices, 0, bytemuck::cast_slice(&d.tris));
                }
            }
        }
        #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
        let upload_instances = self.instance_upload_dirty.replace(false);
        #[cfg(not(any(feature = "outdoor", not(target_arch = "wasm32"))))]
        let upload_instances = true;
        if upload_instances && !self.instance_data.is_empty() {
            queue.write_buffer(
                &self.instance_buf,
                0,
                bytemuck::cast_slice(&self.instance_data),
            );
        }
        #[cfg(feature = "motion-blur")]
        if upload_instances && !self.prev_models.is_empty() && !self.prev_world.is_empty() {
            queue.write_buffer(&self.prev_buf, 0, bytemuck::cast_slice(&self.prev_models));
        }
        #[cfg(feature = "face")]
        self.skins.upload(queue);
    }

    /// Fit the shadow camera(s) around this frame's casters: one map, or
    /// for a big scene under the sun, cascades over slices of the view.
    fn update_shadow(&mut self, min: Vec3, max: Vec3, view_proj: Mat4, cam: Vec3) {
        self.shadow_enabled = false;
        self.frame.shadow = [0.0; 4];
        self.cascade_mats.clear();
        let Some(light) = self.shadow_light else {
            return;
        };
        if min.x > max.x {
            return;
        }
        let center = (min + max) * 0.5;
        let radius = ((max - min).length() * 0.5).max(0.05);
        let up_for = |d: Vec3| {
            if d.cross(Vec3::Y).length_squared() < 1e-4 {
                Vec3::Z
            } else {
                Vec3::Y
            }
        };
        let mut texel = [0.0f32; 4];
        let (index, bias) = match light {
            ShadowLight::Directional { index, direction } => {
                let (wanted, reach) = self.cascade_setting;
                let count = match wanted {
                    0 if radius > AUTO_CASCADE_RADIUS => MAX_CASCADES,
                    0 => 1,
                    n => n as usize,
                };
                #[cfg(feature = "cascades")]
                let slices = (count > 1)
                    .then(|| view_slices(view_proj, cam, (min, max), reach, count))
                    .flatten();
                #[cfg(not(feature = "cascades"))]
                let slices: Option<[(Vec3, f32); MAX_CASCADES]> = {
                    let _ = (view_proj, cam, reach, count);
                    None
                };
                match slices {
                    Some(spheres) => {
                        let tile = (SHADOW_SIZE / 2) as f32;
                        let rot = glam::camera::rh::view::look_at_mat4(
                            Vec3::ZERO,
                            direction,
                            up_for(direction),
                        );
                        for (k, &(c, r)) in spheres.iter().enumerate().take(count) {
                            // Snap to whole texels so edges hold still as
                            // the camera moves.
                            let step = 2.0 * r / tile;
                            let l = rot.transform_point3(c);
                            let (x, y) = ((l.x / step).round() * step, (l.y / step).round() * step);
                            // Depth: from behind every caster to past the slice.
                            let back = r + c.distance(center) + radius;
                            let depth = -l.z;
                            let proj = glam::camera::rh::proj::directx::orthographic(
                                x - r,
                                x + r,
                                y - r,
                                y + r,
                                depth - back,
                                depth + r,
                            );
                            self.cascade_mats.push(proj * rot);
                            texel[k] = step;
                        }
                    }
                    None => {
                        let eye = center - direction * radius * 3.0;
                        let view =
                            glam::camera::rh::view::look_at_mat4(eye, center, up_for(direction));
                        let r = radius * 1.05;
                        let proj = glam::camera::rh::proj::directx::orthographic(
                            -r,
                            r,
                            -r,
                            r,
                            0.01,
                            radius * 8.0,
                        );
                        self.cascade_mats.push(proj * view);
                        texel[0] = 2.0 * r / SHADOW_SIZE as f32;
                    }
                }
                (index, 0.0015)
            }
            ShadowLight::Spot {
                index,
                position,
                target,
                angle,
            } => {
                let dir = (target - position).normalize_or(Vec3::NEG_Y);
                let view =
                    glam::camera::rh::view::look_at_mat4(position, position + dir, up_for(dir));
                let fov = (angle.clamp(1.0, 80.0) * 2.0 + 10.0).to_radians();
                let far = position.distance(center) + radius * 4.0;
                let proj = glam::camera::rh::proj::directx::perspective(fov, 1.0, 0.05, far);
                self.cascade_mats.push(proj * view);
                (index, 0.0004)
            }
        };
        self.frame.shadow_mat = self.cascade_mats[0].to_cols_array_2d();
        #[cfg(feature = "cascades")]
        {
            for (k, m) in self.cascade_mats.iter().enumerate().skip(1) {
                self.frame.cascades[k - 1] = m.to_cols_array_2d();
            }
            self.frame.cascade_texel = texel;
        }
        #[cfg(not(feature = "cascades"))]
        let _ = texel;
        // x: number of maps (cascades), y: light, z: texel, w: depth bias.
        self.frame.shadow = [
            self.cascade_mats.len() as f32,
            index as f32,
            1.0 / SHADOW_SIZE as f32,
            bias,
        ];
        self.shadow_enabled = true;
    }

    /// Depth-only pass from the shadow light over opaque casters (once per
    /// cascade, each into its quarter of the atlas).
    pub fn encode_shadow(&self, enc: &mut wgpu::CommandEncoder) {
        if !self.shadow_enabled {
            return;
        }
        let mut pass = enc.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("shadow"),
            color_attachments: &[],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &self.shadow_view,
                depth_ops: Some(wgpu::Operations {
                    load: wgpu::LoadOp::Clear(1.0),
                    store: wgpu::StoreOp::Store,
                }),
                stencil_ops: None,
            }),
            timestamp_writes: None,
            occlusion_query_set: None,
            multiview_mask: None,
        });
        // The lean player always draws one map.
        let count = if cfg!(feature = "cascades") {
            self.cascade_mats.len()
        } else {
            1
        };
        for k in 0..count {
            if count > 1 {
                let half = (SHADOW_SIZE / 2) as f32;
                let (x, y) = ((k % 2) as f32 * half, (k / 2) as f32 * half);
                pass.set_viewport(x, y, half, half, 0.0, 1.0);
            }
            let group = match k {
                0 => &self.shadow_group,
                k => &self.cascade_groups[k - 1].1,
            };
            // Cut-outs cast shadows with their holes, through the main
            // bind group (the first map's light matrix); the native extra
            // cascades draw them solid.
            let mask = self
                .cutout_pipelines
                .as_ref()
                .zip(self.cut_group.as_ref())
                .filter(|_| k == 0);
            let solid = Some(&self.shadow_pipeline);
            let cut = if mask.is_some() { None } else { solid };
            self.draw_range_filtered(
                &mut pass,
                per_variant([solid, solid, solid, solid, cut, cut], cut),
                group,
                0..self.opaque_draws,
                1,
            );
            if let Some(((_, m), g)) = mask {
                let m = Some(m);
                self.draw_range_filtered(
                    &mut pass,
                    per_variant([None, None, None, None, m, m], m),
                    g,
                    0..self.opaque_draws,
                    1,
                );
            }
        }
    }

    pub fn draw_opaque<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(pass, self.pipes(0), &self.bind_group, 0..self.opaque_draws);
        #[cfg(feature = "print")]
        if self.has_hidden_back {
            if let Some(p) = &self.hidden_back_pipeline {
                self.draw_range(
                    pass,
                    [Some(p); VARIANTS],
                    &self.bind_group,
                    0..self.opaque_draws,
                );
            }
        }
        if self.has_outline {
            // Inverted hulls: back faces pushed outward, so only the rim
            // around each silhouette survives the depth test.
            self.draw_range(
                pass,
                [Some(&self.outline_pipeline); VARIANTS],
                &self.bind_group,
                0..self.opaque_draws,
            );
        }
        #[cfg(feature = "wireframe")]
        if self.has_wireframe {
            if let Some(p) = &self.wireframe_pipeline {
                pass.set_bind_group(0, &self.bind_group, &[]);
                pass.set_vertex_buffer(1, self.instance_buf.slice(..));
                pass.set_pipeline(p);
                let mut bound = u32::MAX;
                for d in &self.draws[0..self.opaque_draws] {
                    let has_w = self.instance_data[d.first as usize..(d.first + d.count) as usize]
                        .iter()
                        .any(|inst| {
                            self.materials
                                .get(inst.params[0] as usize)
                                .is_some_and(|m| m.extra[3] < -0.5)
                        });
                    if !has_w {
                        continue;
                    }
                    let m = &self.meshes[d.mesh as usize];
                    let Some((ref edge_buf, edge_count)) = m.edges else {
                        continue;
                    };
                    if bound != d.mesh {
                        pass.set_vertex_buffer(0, m.vertices.slice(..));
                        pass.set_index_buffer(edge_buf.slice(..), wgpu::IndexFormat::Uint32);
                        bound = d.mesh;
                    }
                    pass.draw_indexed(0..edge_count, 0, d.first..d.first + d.count);
                }
            }
        }
    }

    /// Node world matrices a shutter before the next [`MeshPass::build`]
    /// (motion blur); empty turns velocity off.
    #[cfg(feature = "motion-blur")]
    pub fn set_prev_world(&mut self, world: &[Mat4]) {
        self.prev_world.clear();
        self.prev_world.extend_from_slice(world);
    }

    /// The opaque draws into motion blur's velocity pass (its pipeline is
    /// already set; it reads `VELOCITY_BUFFERS`).
    #[cfg(feature = "motion-blur")]
    pub fn draw_velocity<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        pass.set_vertex_buffer(1, self.instance_buf.slice(..));
        pass.set_vertex_buffer(2, self.prev_buf.slice(..));
        let mut bound = u32::MAX;
        let known = self.prev_models.len() as u32;
        for d in &self.draws[0..self.opaque_draws] {
            if d.first + d.count > known {
                continue;
            }
            let m = &self.meshes[d.mesh as usize];
            if bound != d.mesh {
                pass.set_vertex_buffer(0, m.vertices.slice(..));
                pass.set_index_buffer(m.indices.slice(..), wgpu::IndexFormat::Uint32);
                bound = d.mesh;
            }
            pass.draw_indexed(0..m.index_count, 0, d.first..d.first + d.count);
        }
    }

    #[cfg(feature = "ao")]
    pub fn draw_gbuf<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        if let Some(p) = &self.gbuf_pipeline {
            self.draw_range(
                pass,
                [Some(p); VARIANTS],
                &self.bind_group,
                0..self.opaque_draws,
            );
        }
    }

    /// Posed (skinned or clip-driven) glTF characters: the ControlNet passes
    /// treat these as actors and everything else as the set.
    #[cfg(feature = "controlnet")]
    fn is_actor_mesh(m: &GpuMesh) -> bool {
        m.owned && matches!(m.geometry, Geometry::Model(_))
    }

    /// Draw the opaque actor meshes (`actors`) or the opaque set meshes.
    #[cfg(feature = "controlnet")]
    pub(crate) fn draw_opaque_geometry<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        actors: bool,
    ) {
        if self.opaque_draws == 0 {
            return;
        }
        pass.set_vertex_buffer(1, self.instance_buf.slice(..));
        let mut bound = u32::MAX;
        for d in &self.draws[0..self.opaque_draws] {
            let m = &self.meshes[d.mesh as usize];
            if Self::is_actor_mesh(m) != actors {
                continue;
            }
            if bound != d.mesh {
                pass.set_vertex_buffer(0, m.vertices.slice(..));
                pass.set_index_buffer(m.indices.slice(..), wgpu::IndexFormat::Uint32);
                bound = d.mesh;
            }
            pass.draw_indexed(0..m.index_count, 0, d.first..d.first + d.count);
        }
    }

    /// The shadow map for the ControlNet clay pass: the sharpest cascade that
    /// keeps every `focus` point well inside its atlas tile, with the tile's
    /// `[offset.x, offset.y, scale, 0]` in atlas UV.
    #[cfg(feature = "controlnet")]
    pub(crate) fn shadow_info(
        &self,
        focus: &[Vec3],
    ) -> (
        &wgpu::TextureView,
        &wgpu::Sampler,
        Mat4,
        [f32; 4],
        Vec3,
        bool,
        f32,
    ) {
        let enabled = self.frame.shadow[0] > 0.5;
        let texel = self.frame.shadow[2];
        let count = self.cascade_mats.len();
        let (shadow_vp, tile) = if count > 1 {
            // Margin leaves room for the actors' cast shadows.
            let covers = |m: &Mat4| {
                focus.iter().all(|p| {
                    let q = m.project_point3(*p);
                    q.x.abs() < 0.7 && q.y.abs() < 0.7
                })
            };
            let k = (0..count)
                .find(|&k| covers(&self.cascade_mats[k]))
                .unwrap_or(count - 1);
            let off = [(k % 2) as f32 * 0.5, (k / 2) as f32 * 0.5];
            (self.cascade_mats[k], [off[0], off[1], 0.5, 0.0])
        } else {
            (
                Mat4::from_cols_array_2d(&self.frame.shadow_mat),
                [0.0, 0.0, 1.0, 0.0],
            )
        };
        // Direction TO the key light (from shadow-casting light or studio default).
        let light_idx = self.frame.shadow[1].round() as usize;
        let key_dir = if enabled && light_idx < MAX_LIGHTS {
            let l = &self.frame.lights[light_idx];
            let d = Vec3::new(-l.dir_range[0], -l.dir_range[1], -l.dir_range[2]);
            if d.length_squared() > 1e-4 {
                d.normalize()
            } else {
                Vec3::new(0.55, 0.78, 0.48).normalize()
            }
        } else {
            Vec3::new(0.55, 0.78, 0.48).normalize()
        };
        (
            &self.shadow_view,
            &self.shadow_sampler,
            shadow_vp,
            tile,
            key_dir,
            enabled,
            texel,
        )
    }

    /// Bounding spheres of the opaque set (actors excluded: their skinned
    /// bounds are loose, and their joints give tighter ranges).
    #[cfg(feature = "controlnet")]
    pub(crate) fn opaque_set_bounds(&self) -> Vec<(Vec3, f32)> {
        let mut out = Vec::new();
        for d in &self.draws[0..self.opaque_draws] {
            let mesh = &self.meshes[d.mesh as usize];
            if Self::is_actor_mesh(mesh) {
                continue;
            }
            let r = mesh.radius;
            for inst in &self.instance_data[d.first as usize..(d.first + d.count) as usize] {
                let c0 = Vec3::new(inst.model[0][0], inst.model[0][1], inst.model[0][2]).length();
                let c1 = Vec3::new(inst.model[1][0], inst.model[1][1], inst.model[1][2]).length();
                let c2 = Vec3::new(inst.model[2][0], inst.model[2][1], inst.model[2][2]).length();
                let scale = c0.max(c1).max(c2);
                let center = Vec3::new(inst.model[3][0], inst.model[3][1], inst.model[3][2]);
                out.push((center, r * scale));
            }
        }
        out
    }

    /// Collect world-space humanoid joint positions for every visible humanoid
    /// character (animated glTF models, static glTF models, or scene-graph rigs)
    /// for OpenPose skeleton projection.
    #[cfg(feature = "controlnet")]
    pub(crate) fn collect_humanoid_actors(
        &mut self,
        graph: &SceneGraph,
        frame: &FrameState,
    ) -> Vec<crate::controlnet::ActorPose> {
        use crate::controlnet::ActorPose;
        use crate::mocap::{detect_humanoid_bones, map_bone_name, HumanoidBone};

        for (src, model) in &self.models {
            if !self.actor_metrics.iter().any(|(s, _)| s == src) {
                let metrics = measure_actor(model, &detect_humanoid_bones(model, &[]));
                self.actor_metrics.push((src.clone(), metrics));
            }
        }
        let metrics = |src: &str| {
            self.actor_metrics
                .iter()
                .find(|(s, _)| s == src)
                .map_or(ActorMetrics::default(), |(_, m)| *m)
        };

        let mut actors: Vec<ActorPose> = Vec::new();
        let mut seen_nodes: Vec<u32> = Vec::new();
        let mut scratch = crate::model::PoseScratch::default();

        // 1. Animated / posed glTF models (`DeformKind::Clip`).
        for d in &self.deforms {
            let DeformKind::Clip {
                node,
                src,
                name,
                fit,
                clip,
                anim,
                layers,
                ..
            } = &d.kind
            else {
                continue;
            };
            let ni = *node as usize;
            if seen_nodes.contains(node) || !frame.world_visible.get(ni).copied().unwrap_or(false) {
                continue;
            }
            let Some((_, model)) = self.models.iter().find(|(s, _)| s == src) else {
                continue;
            };
            let bones = detect_humanoid_bones(model, &[]);
            if bones.count() < 5 {
                continue;
            }
            seen_nodes.push(*node);

            let time_f32 = frame.time as f32;
            let t = anim.offset + time_f32 * anim.speed;
            let mix: Vec<crate::model::Layer> = layers
                .iter()
                .map(|(ci, l)| crate::model::Layer {
                    clip: *ci,
                    time: l.offset + time_f32 * l.speed,
                    looped: l.looped,
                    weight: l.weight,
                    additive: l.additive,
                })
                .collect();
            let play = crate::model::Playback {
                clip: *clip,
                time: t,
                looped: anim.looped,
                layers: &mix,
                bones: &[],
            };
            model.pose_into(&play, &mut scratch);
            let fit_mat = model.fit_matrix(name.as_deref(), *fit);
            #[allow(unused_mut)]
            let mut node_world = frame.world.get(ni).copied().unwrap_or(Mat4::IDENTITY);
            #[cfg(feature = "humanoid")]
            if let Some(off) = self.root_offset(*node) {
                node_world *= Mat4::from_translation(off);
            }
            let xf = node_world * fit_mat;
            let world_joints = scratch.world();

            let am = metrics(src);
            let mut pose = ActorPose {
                hip_spread: am.hip_spread,
                ..Default::default()
            };
            for bone in HumanoidBone::ALL {
                if let Some(ji) = bones.get(bone) {
                    if let Some(&jm) = world_joints.get(ji) {
                        let m = xf * jm;
                        pose.joints[bone as usize] = Some(m.w_axis.truncate());
                        if bone == HumanoidBone::Head {
                            let (_, r, _) = m.to_scale_rotation_translation();
                            pose.head_rot = Some(r.normalize());
                            pose.face = am.head.map(|h| h.posed(m));
                        }
                    }
                }
            }
            actors.push(pose);
        }

        // 2. Static / un-animated humanoid glTF models.
        for item in &self.items {
            let ni = item.node as usize;
            if seen_nodes.contains(&item.node)
                || !frame.world_visible.get(ni).copied().unwrap_or(false)
            {
                continue;
            }
            let Geometry::Model(m) = &self.meshes[item.mesh as usize].geometry else {
                continue;
            };
            let Some((_, model)) = self.models.iter().find(|(s, _)| s == &m.src) else {
                continue;
            };
            let overrides: Vec<(&str, &str)> = m
                .humanoid
                .iter()
                .map(|(b, n)| (b.as_str(), n.as_str()))
                .collect();
            let bones = detect_humanoid_bones(model, &overrides);
            if bones.count() < 5 {
                continue;
            }
            seen_nodes.push(item.node);
            let fit_mat = model.fit_matrix(m.mesh.as_deref(), m.fit);
            let rest = model.rest_world();
            let node_world = frame.world.get(ni).copied().unwrap_or(Mat4::IDENTITY);
            let xf = node_world * fit_mat;
            let am = metrics(&m.src);
            let mut pose = ActorPose {
                hip_spread: am.hip_spread,
                ..Default::default()
            };
            for bone in HumanoidBone::ALL {
                if let Some(ji) = bones.get(bone) {
                    if let Some(&jm) = rest.get(ji) {
                        pose.joints[bone as usize] = Some((xf * jm).w_axis.truncate());
                        if bone == HumanoidBone::Head {
                            pose.face = am.head.map(|h| h.posed(xf * jm));
                        }
                    }
                }
            }
            actors.push(pose);
        }

        // 3. Fallback: procedural scene-graph rigs whose node IDs match humanoid bone names.
        if actors.is_empty() {
            let mut pose = ActorPose::default();
            let mut matched = 0usize;
            for (idx, id) in graph.ids.iter().enumerate() {
                if !frame.world_visible.get(idx).copied().unwrap_or(false) {
                    continue;
                }
                if let Some(bone) = map_bone_name(id) {
                    if pose.joints[bone as usize].is_none() {
                        if let Some(&m) = frame.world.get(idx) {
                            pose.joints[bone as usize] = Some(m.w_axis.truncate());
                            matched += 1;
                        }
                    }
                }
            }
            if matched >= 5 {
                actors.push(pose);
            }
        }

        actors
    }

    /// Whether the last prepared view was orthographic. Flat 2D scenes
    /// stack see-through shapes by layer under text, so the renderer draws
    /// text after them there.
    #[cfg(feature = "motion-graphics")]
    pub fn flat_view(&self) -> bool {
        self.flat
    }

    pub fn draw_transparent<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(
            pass,
            self.pipes(1),
            &self.bind_group,
            self.opaque_draws..self.overlay_draws,
        );
    }

    /// Whether the last prepared frame has overlay draws.
    #[cfg(feature = "stylise")]
    pub fn has_overlay_draws(&self) -> bool {
        self.overlay_draws < self.light_draws
    }

    /// Whether any node is an overlay (the renderer keeps a target for them).
    #[cfg(feature = "stylise")]
    pub fn has_overlay(&self) -> bool {
        self.items.iter().any(|it| it.overlay)
    }

    /// Overlay nodes (`overlay`), into their own target after the scene.
    #[cfg(feature = "stylise")]
    pub fn draw_overlay<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(
            pass,
            self.pipes(1),
            &self.bind_group,
            self.overlay_draws..self.light_draws,
        );
    }

    /// Whether any material adds light (`blend: "add"`): the renderer then
    /// keeps a light target.
    pub fn has_light(&self) -> bool {
        self.materials.iter().any(|m| m.tex[2] == 1.0)
    }

    /// The additive draws again, into the light target.
    pub fn draw_light<'a>(&'a self, pass: &mut wgpu::RenderPass<'a>) {
        self.draw_range(
            pass,
            self.pipes(1),
            &self.bind_group,
            self.light_draws..self.draws.len(),
        );
    }

    fn draw_range<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        pipes: [Option<&'a wgpu::RenderPipeline>; VARIANTS],
        group: &'a wgpu::BindGroup,
        range: std::ops::Range<usize>,
    ) {
        self.draw_range_filtered(pass, pipes, group, range, 0);
    }

    /// `filter`: `0` draws everything, `1` shadow casters only, `2` planar
    /// reflection (skips dense non-shadow-casting instanced ground cover like
    /// grass blades, matching world-taste `LAYER.NO_REFLECT`).
    fn draw_range_filtered<'a>(
        &'a self,
        pass: &mut wgpu::RenderPass<'a>,
        // The pipeline for each `Variant`; draws whose entry is `None` are
        // skipped (pipelines not built, or drawn by another call).
        pipes: [Option<&'a wgpu::RenderPipeline>; VARIANTS],
        group: &'a wgpu::BindGroup,
        range: std::ops::Range<usize>,
        filter: u8,
    ) {
        if range.is_empty() {
            return;
        }
        pass.set_bind_group(0, group, &[]);
        pass.set_vertex_buffer(1, self.instance_buf.slice(..));
        let mut bound = u32::MAX;
        let mut set: Option<&wgpu::RenderPipeline> = None;
        for d in &self.draws[range] {
            #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
            if (filter == 1 && !d.casts_shadow)
                || (filter == 2 && !d.casts_shadow && d.count > 1024)
            {
                continue;
            }
            #[cfg(not(any(feature = "outdoor", not(target_arch = "wasm32"))))]
            let _ = filter;
            let Some(p) = pipes[d.variant as usize] else {
                continue;
            };
            if !set.is_some_and(|s| std::ptr::eq(s, p)) {
                pass.set_pipeline(p);
                set = Some(p);
            }
            let m = &self.meshes[d.mesh as usize];
            if bound != d.mesh {
                pass.set_vertex_buffer(0, m.vertices.slice(..));
                pass.set_index_buffer(m.indices.slice(..), wgpu::IndexFormat::Uint32);
                bound = d.mesh;
            }
            pass.draw_indexed(0..m.index_count, 0, d.first..d.first + d.count);
        }
    }

    /// Allocation-free hash of every per-node input that affects `instance_data`
    /// and `draws`. Returns `None` when any dynamic layout (paths, animated
    /// glyphs, floods, root motion or batched 2D shapes) is active.
    #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
    fn static_items_hash(&self, frame: &FrameState) -> Option<u64> {
        #[cfg(feature = "motion-graphics")]
        if !self.batches.is_empty() {
            return None;
        }
        #[cfg(feature = "humanoid")]
        if self.root_motion {
            return None;
        }
        if !frame.floods.is_empty() {
            return None;
        }
        let mut h: u64 = 0xcbf2_9ce4_8422_2325 ^ u64::from(self.legacy);
        let mix = |h: &mut u64, v: u64| {
            *h = (*h ^ v).wrapping_mul(0x0000_0100_0000_01b3);
        };
        for item in &self.items {
            if frame.path_instances(item.node).is_some() {
                return None;
            }
            #[cfg(feature = "text3d")]
            if item.glyphs.is_some() {
                return None;
            }
            let n = item.node as usize;
            mix(&mut h, u64::from(frame.world_visible[n]));
            mix(&mut h, u64::from(frame.world_opacity[n].to_bits()));
            for f in frame.world[n].to_cols_array() {
                mix(&mut h, u64::from(f.to_bits()));
            }
            let anim = &frame.local[n];
            match anim.color {
                Some(c) => {
                    mix(&mut h, 1);
                    for ch in [c.r, c.g, c.b, c.a] {
                        mix(&mut h, u64::from(ch.to_bits()));
                    }
                }
                None => mix(&mut h, 0),
            }
            match anim.emissive_intensity {
                Some(e) => {
                    mix(&mut h, 1);
                    mix(&mut h, u64::from(e.to_bits()));
                }
                None => mix(&mut h, 0),
            }
            let clip = crate::clip::raw(&item.clip, frame);
            for row in clip {
                for f in row {
                    mix(&mut h, u64::from(f.to_bits()));
                }
            }
        }
        Some(h)
    }

    /// The skinning pre-pass: before anything draws a posed model.
    pub fn encode_skin(&self, enc: &mut wgpu::CommandEncoder) {
        #[cfg(feature = "gpu-skin")]
        if let Some(p) = self.skin.as_ref().filter(|_| self.skin_on) {
            p.encode(enc, self.deforms.iter().filter_map(|d| d.kind.skin()));
        }
        #[cfg(not(feature = "gpu-skin"))]
        let _ = enc;
    }
}

impl MeshPass {
    /// Per-variant pipelines for a main pass: `o` 0 opaque, 1 blended.
    fn pipes(&self, o: usize) -> [Option<&wgpu::RenderPipeline>; VARIANTS] {
        let base = [&self.opaque_pipeline, &self.blend_pipeline][o];
        let matte = self
            .matte_pipelines
            .as_ref()
            .map(|m| if o == 0 { &m.0 } else { &m.1 });
        let surface = self
            .surface_pipelines
            .as_ref()
            .map(|m| if o == 0 { &m.1 } else { &m.2 });
        // The blended pipeline already draws both sides.
        let two = if o == 0 {
            self.cutout_pipelines.as_ref().map(|c| &c.0)
        } else {
            Some(base)
        };
        #[cfg(feature = "face")]
        let soft = self.coverage_pipeline.as_ref().filter(|_| o == 0);
        #[cfg(not(feature = "face"))]
        let soft = None;
        per_variant([Some(base), matte, surface, two, Some(base), two], soft)
    }
}

fn build_pipelines(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> (
    wgpu::RenderPipeline,
    wgpu::RenderPipeline,
    wgpu::RenderPipeline,
) {
    let pipeline = |blend: bool, outline: bool| {
        mesh_pipeline::<false>(device, module, pl, samples, blend, outline, false, false)
    };
    (
        pipeline(false, false),
        pipeline(true, false),
        pipeline(false, true),
    )
}

/// Opaque and blended pipelines for flat/toon materials (`fs_matte`).
fn build_matte_pipelines(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> (wgpu::RenderPipeline, wgpu::RenderPipeline) {
    (
        mesh_pipeline::<false>(device, module, pl, samples, false, false, true, false),
        mesh_pipeline::<false>(device, module, pl, samples, true, false, true, false),
    )
}

#[cfg(feature = "ao")]
fn build_gbuf_pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
) -> wgpu::RenderPipeline {
    let vertex_attrs = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 11 => Float32x2, 12 => Float32x4];
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("mesh-gbuf"),
        layout: Some(pl),
        vertex: wgpu::VertexState {
            module,
            entry_point: Some("vs_gbuf"),
            compilation_options: Default::default(),
            buffers: &[
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<Vertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &vertex_attrs,
                }),
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<InstanceRaw>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &InstanceRaw::ATTRS,
                }),
            ],
        },
        primitive: wgpu::PrimitiveState {
            cull_mode: None,
            ..Default::default()
        },
        depth_stencil: Some(wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(true),
            depth_compare: Some(wgpu::CompareFunction::LessEqual),
            stencil: Default::default(),
            bias: Default::default(),
        }),
        multisample: wgpu::MultisampleState::default(),
        fragment: Some(wgpu::FragmentState {
            module,
            entry_point: Some("fs_gbuf"),
            compilation_options: Default::default(),
            targets: &[
                Some(wgpu::ColorTargetState {
                    format: HDR_FORMAT,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                }),
                Some(wgpu::ColorTargetState {
                    format: HDR_FORMAT,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                }),
            ],
        }),
        multiview_mask: None,
        cache: None,
    })
}

#[cfg(feature = "print")]
fn build_hidden_back_pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> wgpu::RenderPipeline {
    let vertex_attrs = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 11 => Float32x2, 12 => Float32x4];
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("mesh-hidden-back"),
        layout: Some(pl),
        vertex: wgpu::VertexState {
            module,
            entry_point: Some("vs_mesh"),
            compilation_options: Default::default(),
            buffers: &[
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<Vertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &vertex_attrs,
                }),
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<InstanceRaw>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &InstanceRaw::ATTRS,
                }),
            ],
        },
        primitive: wgpu::PrimitiveState {
            cull_mode: None,
            ..Default::default()
        },
        depth_stencil: Some(wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(false),
            depth_compare: Some(wgpu::CompareFunction::Greater),
            stencil: Default::default(),
            bias: Default::default(),
        }),
        multisample: wgpu::MultisampleState {
            count: samples,
            ..Default::default()
        },
        fragment: Some(wgpu::FragmentState {
            module,
            entry_point: Some("fs_hidden_back"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format: HDR_FORMAT,
                blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        multiview_mask: None,
        cache: None,
    })
}

/// Opaque and blended pipelines for procedural surfaces (`fs_mesh` from
/// the surface module).
#[cfg(feature = "wireframe")]
fn build_wireframe_pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> wgpu::RenderPipeline {
    let vertex_attrs = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 11 => Float32x2, 12 => Float32x4];
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("mesh-wireframe"),
        layout: Some(pl),
        vertex: wgpu::VertexState {
            module,
            entry_point: Some("vs_wire"),
            compilation_options: Default::default(),
            buffers: &[
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<Vertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &vertex_attrs,
                }),
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<InstanceRaw>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &InstanceRaw::ATTRS,
                }),
            ],
        },
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::LineList,
            cull_mode: None,
            ..Default::default()
        },
        depth_stencil: Some(wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(false),
            depth_compare: Some(wgpu::CompareFunction::LessEqual),
            stencil: Default::default(),
            bias: Default::default(),
        }),
        multisample: wgpu::MultisampleState {
            count: samples,
            ..Default::default()
        },
        fragment: Some(wgpu::FragmentState {
            module,
            entry_point: Some("fs_wire"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format: HDR_FORMAT,
                blend: None,
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        multiview_mask: None,
        cache: None,
    })
}

/// Opaque and blended pipelines for procedural surfaces (`fs_mesh` from
/// the surface module).
fn build_surface_pipelines(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> (wgpu::RenderPipeline, wgpu::RenderPipeline) {
    (
        mesh_pipeline::<false>(device, module, pl, samples, false, false, false, false),
        mesh_pipeline::<false>(device, module, pl, samples, true, false, false, false),
    )
}

/// The two-sided opaque PBR pipeline and the cut-out shadow pipeline
/// (depth only, discarding below each material's threshold).
fn build_cutout_pipelines(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> (wgpu::RenderPipeline, wgpu::RenderPipeline) {
    (
        mesh_pipeline::<false>(device, module, pl, samples, false, false, false, true),
        build_shadow_pipeline(device, module, pl, true),
    )
}

#[allow(clippy::too_many_arguments)]
fn mesh_pipeline<const COVERAGE: bool>(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
    blend: bool,
    outline: bool,
    matte: bool,
    two_sided: bool,
) -> wgpu::RenderPipeline {
    // A const parameter: only native builds make a soft cut-out pipeline.
    let coverage = COVERAGE;
    let vertex_attrs = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 11 => Float32x2, 12 => Float32x4];
    {
        device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(match (blend, outline, matte) {
                _ if coverage => "mesh-coverage",
                (_, true, _) => "mesh-outline",
                (true, _, true) => "mesh-blend-matte",
                (true, _, _) => "mesh-blend",
                (_, _, true) => "mesh-opaque-matte",
                _ => "mesh-opaque",
            }),
            layout: Some(pl),
            vertex: wgpu::VertexState {
                module,
                entry_point: Some(if outline { "vs_outline" } else { "vs_mesh" }),
                compilation_options: Default::default(),
                buffers: &[
                    Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<Vertex>() as u64,
                        step_mode: wgpu::VertexStepMode::Vertex,
                        attributes: &vertex_attrs,
                    }),
                    Some(wgpu::VertexBufferLayout {
                        array_stride: std::mem::size_of::<InstanceRaw>() as u64,
                        step_mode: wgpu::VertexStepMode::Instance,
                        attributes: &InstanceRaw::ATTRS,
                    }),
                ],
            },
            primitive: wgpu::PrimitiveState {
                cull_mode: match (blend || two_sided || coverage, outline) {
                    (_, true) => Some(wgpu::Face::Front),
                    (true, _) => None,
                    _ => Some(wgpu::Face::Back),
                },
                ..Default::default()
            },
            depth_stencil: Some(wgpu::DepthStencilState {
                format: DEPTH_FORMAT,
                depth_write_enabled: Some(!blend),
                depth_compare: Some(wgpu::CompareFunction::LessEqual),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: wgpu::MultisampleState {
                count: samples,
                ..Default::default()
            },
            fragment: Some(wgpu::FragmentState {
                module,
                entry_point: Some(match (outline, matte) {
                    (true, _) => "fs_outline",
                    (_, true) => "fs_matte",
                    _ if coverage => "fs_coverage",
                    _ => "fs_mesh",
                }),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: HDR_FORMAT,
                    // Soft cut-outs write alpha 1 where they cover, so this
                    // leaves their colour as it is.
                    blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        })
    }
}

/// The soft cut-out pipeline (`Variant::Coverage`).
#[cfg(feature = "face")]
fn build_coverage_pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    samples: u32,
) -> wgpu::RenderPipeline {
    mesh_pipeline::<true>(device, module, pl, samples, false, false, false, true)
}

fn build_shadow_pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    pl: &wgpu::PipelineLayout,
    mask: bool,
) -> wgpu::RenderPipeline {
    let vertex_attrs = wgpu::vertex_attr_array![0 => Float32x3, 1 => Float32x3, 2 => Float32x2, 11 => Float32x2, 12 => Float32x4];
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some("shadow"),
        layout: Some(pl),
        vertex: wgpu::VertexState {
            module,
            entry_point: Some(if mask { "vs_shadow_mask" } else { "vs_shadow" }),
            compilation_options: Default::default(),
            buffers: &[
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<Vertex>() as u64,
                    step_mode: wgpu::VertexStepMode::Vertex,
                    attributes: &vertex_attrs,
                }),
                Some(wgpu::VertexBufferLayout {
                    array_stride: std::mem::size_of::<InstanceRaw>() as u64,
                    step_mode: wgpu::VertexStepMode::Instance,
                    attributes: &InstanceRaw::ATTRS,
                }),
            ],
        },
        primitive: Default::default(),
        depth_stencil: Some(wgpu::DepthStencilState {
            format: DEPTH_FORMAT,
            depth_write_enabled: Some(true),
            depth_compare: Some(wgpu::CompareFunction::LessEqual),
            stencil: Default::default(),
            bias: wgpu::DepthBiasState {
                constant: 2,
                slope_scale: 2.0,
                clamp: 0.0,
            },
        }),
        multisample: Default::default(),
        fragment: mask.then_some(wgpu::FragmentState {
            module,
            entry_point: Some("fs_shadow_mask"),
            compilation_options: Default::default(),
            targets: &[],
        }),
        multiview_mask: None,
        cache: None,
    })
}

/// Scale from spec light intensities to shader radiance (Three.js-like:
/// a white directional light of intensity 1 gives `base / PI` at normal incidence).
const LIGHT_SCALE: f32 = 1.0;
/// Ambient lights fill gently; the environment carries most indirect light.
const AMBIENT_SCALE: f32 = 0.5;

fn push_draw(draws: &mut Vec<Draw>, mesh: u32, variant: Variant, first: u32, casts_shadow: bool) {
    #[cfg(not(any(feature = "outdoor", not(target_arch = "wasm32"))))]
    let _ = casts_shadow;
    match draws.last_mut() {
        Some(d)
            if d.mesh == mesh && d.variant == variant && d.first + d.count == first && {
                #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
                {
                    d.casts_shadow == casts_shadow
                }
                #[cfg(not(any(feature = "outdoor", not(target_arch = "wasm32"))))]
                {
                    true
                }
            } =>
        {
            d.count += 1
        }
        _ => draws.push(Draw {
            mesh,
            first,
            count: 1,
            variant,
            #[cfg(any(feature = "outdoor", not(target_arch = "wasm32")))]
            casts_shadow,
        }),
    }
}

#[allow(clippy::too_many_arguments)]
fn light_raw(
    kind: f32,
    pos: Vec3,
    dir: Vec3,
    range: f32,
    color: motion_sdk_spec::Color,
    intensity: f32,
    cone: [f32; 2],
    legacy: bool,
) -> LightRaw {
    let c = working(color, legacy);
    let d = dir.normalize_or(Vec3::NEG_Y);
    LightRaw {
        pos_type: [pos.x, pos.y, pos.z, kind],
        dir_range: [d.x, d.y, d.z, range],
        color: [c[0] * intensity, c[1] * intensity, c[2] * intensity, 0.0],
        cone: [cone[0], cone[1], 0.0, 0.0],
    }
}

/// A flood's grid at this frame's heights, with normals from the slopes,
/// and the triangles that touch water.
#[cfg(feature = "physics")]
fn flood_surface(
    f: &motion_sdk_core::FloodFrame,
    cell: f32,
    out: &mut Vec<Vertex>,
    tris: &mut Vec<u32>,
) {
    let (nx, nz) = (f.nx as usize, f.nz as usize);
    let (x0, z0) = (
        -(nx as f32 - 1.0) * 0.5 * cell,
        -(nz as f32 - 1.0) * 0.5 * cell,
    );
    let h = |i: usize, j: usize| f.heights[j * nx + i];
    out.clear();
    for j in 0..nz {
        for i in 0..nx {
            let (l, r) = (i.saturating_sub(1), (i + 1).min(nx - 1));
            let (b, t) = (j.saturating_sub(1), (j + 1).min(nz - 1));
            let dx = (h(r, j) - h(l, j)) / ((r - l).max(1) as f32 * cell);
            let dz = (h(i, t) - h(i, b)) / ((t - b).max(1) as f32 * cell);
            out.push(Vertex {
                position: [x0 + i as f32 * cell, h(i, j), z0 + j as f32 * cell],
                normal: Vec3::new(-dx, 1.0, -dz).normalize().into(),
                uv: [i as f32 / (nx - 1) as f32, j as f32 / (nz - 1) as f32],
                uv1: [0.0; 2],
                tangent: [0.0; 4],
            });
        }
    }
    tris.clear();
    for j in 0..nz - 1 {
        for i in 0..nx - 1 {
            let a = j * nx + i;
            let (b, d, e) = (a + 1, a + nx, a + nx + 1);
            if f.wet[a] || f.wet[b] || f.wet[d] || f.wet[e] {
                let [a, b, d, e] = [a, b, d, e].map(|v| v as u32);
                tris.extend_from_slice(&[a, d, b, b, d, e]);
            }
        }
    }
}

/// Update a double-sided cloth mesh's vertex positions and smooth area-weighted
/// normals in-place from `c` (front face in `0..n`, back face in `n..2n`).
#[cfg(feature = "physics")]
fn cloth_surface(c: &motion_sdk_core::ClothFrame, out: &mut [Vertex]) {
    let cols = c.cols as usize;
    let rows = c.rows as usize;
    let nx = cols + 1;
    let ny = rows + 1;
    let n = nx * ny;
    if c.positions.len() != n || out.len() < n * 2 {
        return;
    }
    for (v, &pos) in out.iter_mut().take(n).zip(&c.positions) {
        v.position = pos;
        v.normal = [0.0; 3];
    }
    for r in 0..rows {
        for col in 0..cols {
            let a = r * nx + col;
            let b = a + 1;
            let d = a + nx;
            let e = d + 1;
            let pa = Vec3::from(c.positions[a]);
            let pb = Vec3::from(c.positions[b]);
            let pd = Vec3::from(c.positions[d]);
            let pe = Vec3::from(c.positions[e]);
            let n1 = (pd - pa).cross(pb - pa);
            let n2 = (pd - pb).cross(pe - pb);
            for k in [a, d, b] {
                out[k].normal[0] += n1.x;
                out[k].normal[1] += n1.y;
                out[k].normal[2] += n1.z;
            }
            for k in [b, d, e] {
                out[k].normal[0] += n2.x;
                out[k].normal[1] += n2.y;
                out[k].normal[2] += n2.z;
            }
        }
    }
    for i in 0..n {
        let mut nrm = Vec3::from(out[i].normal);
        let len2 = nrm.length_squared();
        nrm = if len2 > 1e-12 {
            nrm / len2.sqrt()
        } else {
            Vec3::Z
        };
        out[i].normal = nrm.into();
        out[n + i].position = c.positions[i];
        out[n + i].normal = (-nrm).into();
    }
}

/// Update a soft tissue pad's vertex positions and smooth area-weighted normals
/// in-place from `s`, welding normals across the UV seam.
#[cfg(feature = "physics")]
fn soft_surface(s: &motion_sdk_core::SoftFrame, out: &mut [Vertex]) {
    let rings = s.rings as usize;
    let sectors = s.sectors as usize;
    let nx = sectors + 1;
    let ny = rings + 1;
    let n = nx * ny;
    if s.positions.len() != n || out.len() < n {
        return;
    }
    for (v, &pos) in out.iter_mut().take(n).zip(&s.positions) {
        v.position = pos;
        v.normal = [0.0; 3];
    }
    for r in 0..rings {
        for c in 0..sectors {
            let a = r * nx + c;
            let b = a + 1;
            let d = a + nx;
            let e = d + 1;
            let pa = Vec3::from(s.positions[a]);
            let pb = Vec3::from(s.positions[b]);
            let pd = Vec3::from(s.positions[d]);
            let pe = Vec3::from(s.positions[e]);
            let n1 = (pb - pa).cross(pd - pa);
            let n2 = (pe - pb).cross(pd - pb);
            for k in [a, b, d] {
                out[k].normal[0] += n1.x;
                out[k].normal[1] += n1.y;
                out[k].normal[2] += n1.z;
            }
            for k in [b, e, d] {
                out[k].normal[0] += n2.x;
                out[k].normal[1] += n2.y;
                out[k].normal[2] += n2.z;
            }
        }
    }
    for r in 0..ny {
        let first = r * nx;
        let last = first + sectors;
        let sum = [
            out[first].normal[0] + out[last].normal[0],
            out[first].normal[1] + out[last].normal[1],
            out[first].normal[2] + out[last].normal[2],
        ];
        out[first].normal = sum;
        out[last].normal = sum;
    }
    for v in out.iter_mut().take(n) {
        let nrm = Vec3::from(v.normal);
        let len2 = nrm.length_squared();
        v.normal = if len2 > 1e-12 {
            (nrm / len2.sqrt()).into()
        } else {
            [0.0, 1.0, 0.0]
        };
    }
}

#[cfg(feature = "cascades")]
/// The view from `cam` (through `view_proj`) cut into `count` slices by
/// distance, each as a bounding sphere `(centre, radius)`: from the near
/// plane to the farthest caster in `casters` (or `reach`, if set), closer
/// slices thinner. `None` when there is nothing in front to split.
fn view_slices(
    view_proj: Mat4,
    cam: Vec3,
    casters: (Vec3, Vec3),
    reach: f32,
    count: usize,
) -> Option<[(Vec3, f32); MAX_CASCADES]> {
    let inv = view_proj.inverse();
    let corners = [(-1.0, -1.0), (1.0, -1.0), (-1.0, 1.0), (1.0, 1.0)];
    let near = corners.map(|(x, y)| inv.project_point3(Vec3::new(x, y, 0.0)));
    let far = corners.map(|(x, y)| inv.project_point3(Vec3::new(x, y, 1.0)));
    let fwd = (far.iter().sum::<Vec3>() - near.iter().sum::<Vec3>()).normalize_or_zero();
    if fwd == Vec3::ZERO {
        return None;
    }
    let depth = |p: Vec3| (p - cam).dot(fwd);
    let (lo, hi) = casters;
    let farthest = (0..8)
        .map(|k| {
            depth(Vec3::new(
                if k & 1 == 0 { lo.x } else { hi.x },
                if k & 2 == 0 { lo.y } else { hi.y },
                if k & 4 == 0 { lo.z } else { hi.z },
            ))
        })
        .fold(f32::MIN, f32::max);
    let d0 = near
        .iter()
        .map(|&p| depth(p))
        .fold(f32::MAX, f32::min)
        .max(0.05);
    let mut d1 = far
        .iter()
        .map(|&p| depth(p))
        .fold(f32::MIN, f32::max)
        .min(farthest);
    if reach > 0.0 {
        d1 = d1.min(reach);
    }
    if d1 <= d0 * 1.01 {
        return None;
    }
    // Practical split: part logarithmic, part even.
    let split = |k: usize| {
        let f = k as f32 / count as f32;
        0.6 * d0 * (d1 / d0).powf(f) + 0.4 * (d0 + (d1 - d0) * f)
    };
    let at = |i: usize, d: f32| {
        let (a, b) = (near[i], far[i]);
        let (da, db) = (depth(a), depth(b));
        a + (b - a) * ((d - da) / (db - da).max(1e-6))
    };
    let mut out = [(Vec3::ZERO, 0.0); MAX_CASCADES];
    for (k, o) in out.iter_mut().enumerate().take(count) {
        let (s0, s1) = (split(k), split(k + 1));
        let pts: [Vec3; 8] = std::array::from_fn(|n| at(n % 4, if n < 4 { s0 } else { s1 }));
        let c = pts.iter().sum::<Vec3>() / 8.0;
        let r = pts.iter().map(|p| p.distance(c)).fold(0.0, f32::max);
        // Rounded up so the size holds steady while the camera turns.
        *o = (c, (r * 16.0).ceil() / 16.0);
    }
    Some(out)
}

#[cfg(feature = "models")]
mod characters;
#[cfg(feature = "film")]
mod film;
#[cfg(feature = "models")]
use characters::*;

/// Host-set weights, this frame's lipsync and `face` weights, and the
/// model's own `morph` map, in that order of precedence.
#[cfg(feature = "models")]
type Live<'a> = (
    &'a [(u32, String, f32)],
    &'a FrameState,
    &'a BTreeMap<String, f32>,
);

/// Lipsync and `face` weights add to the node's `model.morph` value.
#[cfg(all(feature = "models", feature = "face"))]
fn face_weight(
    frame: &FrameState,
    map: &BTreeMap<String, f32>,
    node: u32,
    name: &str,
    k: usize,
) -> Option<f32> {
    let base = morph_weight(map, name, k).unwrap_or(0.0);
    frame
        .morph(node, name)
        .filter(|_| !name.is_empty())
        .map(|w| (w + base).clamp(-1.0, 1.0))
}

/// Per-model OpenPose placement measured from the rest-pose skin.
#[cfg(feature = "controlnet")]
#[derive(Debug, Clone, Copy)]
struct ActorMetrics {
    hip_spread: f32,
    head: Option<HeadLocal>,
}

#[cfg(feature = "controlnet")]
impl Default for ActorMetrics {
    fn default() -> Self {
        Self {
            hip_spread: 1.0,
            head: None,
        }
    }
}

/// The head mesh's centroid, facing, up and half-height in the head joint's
/// local space, so it follows the posed head.
#[cfg(feature = "controlnet")]
#[derive(Debug, Clone, Copy)]
struct HeadLocal {
    center: Vec3,
    forward: Vec3,
    up: Vec3,
    radius: f32,
}

#[cfg(feature = "controlnet")]
impl HeadLocal {
    fn posed(&self, head_world: Mat4) -> crate::controlnet::FaceFrame {
        crate::controlnet::FaceFrame {
            center: head_world.transform_point3(self.center),
            forward: head_world
                .transform_vector3(self.forward)
                .normalize_or(Vec3::Z),
            up: head_world.transform_vector3(self.up).normalize_or(Vec3::Y),
            radius: head_world.transform_vector3(Vec3::X * self.radius).length(),
        }
    }
}

#[cfg(feature = "controlnet")]
fn measure_actor(model: &crate::model::Model, bones: &crate::mocap::HumanoidBones) -> ActorMetrics {
    use crate::mocap::HumanoidBone;
    let rest = model.rest_world();
    let head = bones.get(HumanoidBone::Head).and_then(|hi| {
        let hm = *rest.get(hi)?;
        let (mut sum, mut n) = (Vec3::ZERO, 0.0f32);
        let (mut lo, mut hi_y) = (f32::INFINITY, f32::NEG_INFINITY);
        model.joint_vertices(|node, p| {
            if node == hi {
                sum += p;
                n += 1.0;
                lo = lo.min(p.y);
                hi_y = hi_y.max(p.y);
            }
        });
        if n < 8.0 || hi_y - lo < 1e-4 {
            return None;
        }
        // glTF characters face +Z with +Y up in their rest pose.
        let inv = hm.inverse();
        let scale = hm.x_axis.truncate().length().max(1e-6);
        Some(HeadLocal {
            center: inv.transform_point3(sum / n),
            forward: inv.transform_vector3(Vec3::Z).normalize_or(Vec3::Z),
            up: inv.transform_vector3(Vec3::Y).normalize_or(Vec3::Y),
            radius: (hi_y - lo) * 0.5 / scale,
        })
    });
    ActorMetrics {
        hip_spread: measure_hip_spread(model, bones, &rest),
        head,
    }
}

/// [`crate::controlnet::ActorPose::hip_spread`] for `model`: the rest-pose
/// half-width of the skin around the hips (pelvis, lower spine and thigh
/// vertices within a slab at thigh-joint height) over the thigh joints'
/// half-spacing.
#[cfg(feature = "controlnet")]
fn measure_hip_spread(
    model: &crate::model::Model,
    bones: &crate::mocap::HumanoidBones,
    rest: &[Mat4],
) -> f32 {
    use crate::mocap::HumanoidBone;
    let (Some(li), Some(ri)) = (
        bones.get(HumanoidBone::LThigh),
        bones.get(HumanoidBone::RThigh),
    ) else {
        return 1.0;
    };
    let (Some(l), Some(r)) = (rest.get(li), rest.get(ri)) else {
        return 1.0;
    };
    let (l, r) = (l.w_axis.truncate(), r.w_axis.truncate());
    let mid = (l + r) * 0.5;
    let joint_half = (l - r).length() * 0.5;
    if joint_half < 1e-4 {
        return 1.0;
    }
    let lateral = (l - r) / (2.0 * joint_half);
    let height = bones
        .get(HumanoidBone::Head)
        .and_then(|h| rest.get(h))
        .map_or(1.7, |h| (h.w_axis.y - mid.y).abs() * 1.8)
        .max(0.2);
    let hip_nodes = [
        Some(li),
        Some(ri),
        bones.get(HumanoidBone::Pelvis),
        bones.get(HumanoidBone::Spine),
    ];
    let mut mesh_half = 0.0f32;
    model.joint_vertices(|node, p| {
        if hip_nodes.contains(&Some(node)) && (p.y - mid.y).abs() < height * 0.04 {
            mesh_half = mesh_half.max((p - mid).dot(lateral).abs());
        }
    });
    crate::controlnet::hip_spread_from_mesh(joint_half, mesh_half)
}

#[cfg(all(feature = "models", not(feature = "face")))]
fn face_weight(
    _: &FrameState,
    _: &BTreeMap<String, f32>,
    _: u32,
    _: &str,
    _: usize,
) -> Option<f32> {
    None
}

#[cfg(test)]
mod tests {
    #[cfg(feature = "motion-graphics")]
    #[test]
    fn trims_fit_in_the_reserved_mesh() {
        let shapes = [
            r#"{"rect": [2, 1], "stroke": 0.1, "radius": 0.2}"#,
            r#"{"circle": 1, "stroke": 0.05}"#,
            r#"{"polygon": [[0,0],[1,0],[1,1],[0,1]], "stroke": 0.1}"#,
            r#"{"bezier": [[0,0],[1,1],[2,1],[3,0]], "stroke": 0.1, "closed": true}"#,
            r#"{"line": [[0,0],[1,0],[2,1]], "stroke": 0.1}"#,
        ];
        for json in shapes {
            let mut shape: motion_sdk_spec::Shape = serde_json::from_str(json).unwrap();
            let full = geometry::build(&Geometry::Shape(shape.clone()));
            for a in 0..=20 {
                for b in a..=20 {
                    shape.trim = Some([a as f32 / 20.0, b as f32 / 20.0]);
                    let m = geometry::build(&Geometry::Shape(shape.clone()));
                    assert!(
                        m.vertices.len() <= full.vertices.len() + TRIM_SLACK
                            && m.indices.len() <= full.indices.len() + TRIM_SLACK * 3,
                        "{json} trim {:?}: {} > {} vertices",
                        shape.trim,
                        m.vertices.len(),
                        full.vertices.len()
                    );
                }
            }
        }
    }

    use super::*;

    #[test]
    #[cfg(feature = "fog-scatter")]
    fn fog_scatter_is_spliced_into_the_mesh_shader() {
        let src = mesh_source();
        assert!(src.contains("+fog_scatter(world_pos)*alpha;"));
        assert!(surface_source().contains("+fog_scatter(world_pos)*alpha;"));
    }

    #[test]
    fn frustum_culls_spheres_behind_and_beside() {
        let proj =
            glam::camera::rh::proj::directx::perspective(60f32.to_radians(), 1.0, 0.1, 100.0);
        let view =
            glam::camera::rh::view::look_at_mat4(Vec3::new(0.0, 0.0, 5.0), Vec3::ZERO, Vec3::Y);
        let f = Frustum::from_view_proj(proj * view);
        assert!(f.sphere_visible(Vec3::ZERO, 0.5));
        assert!(
            !f.sphere_visible(Vec3::new(0.0, 0.0, 10.0), 0.5),
            "behind camera"
        );
        assert!(
            !f.sphere_visible(Vec3::new(50.0, 0.0, 0.0), 0.5),
            "far right"
        );
        assert!(
            f.sphere_visible(Vec3::new(4.0, 0.0, 0.0), 2.0),
            "straddles edge"
        );
        assert!(
            !f.sphere_visible(Vec3::new(0.0, 0.0, -200.0), 1.0),
            "beyond far"
        );
    }
}
