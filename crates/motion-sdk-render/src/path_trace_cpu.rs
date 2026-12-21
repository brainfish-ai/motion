#![cfg(feature = "path-trace-cpu")]

//! The path tracer on the CPU, for every target (wasm32 included).
//!
//! The integrator of the compute pass (`shaders/path_trace.wgsl`): camera
//! rays unprojected through the inverse view-projection, the background as
//! the light (boosted to match raster luminance), cosine-sampled bounces
//! weighted by the GGX/Lambert BRDF, the neutral tone map and sRGB encode.
//! Every pixel and sample seeds its own PCG stream exactly as the shader
//! does, so the two agree up to float rounding and an image never depends
//! on the thread count. Rays are answered by the compressed 8-wide PLOC BVH
//! ([`motion_sdk_accel::Bvh`]); rows run on every core natively and in
//! order on wasm32.

use std::f32::consts::{FRAC_1_PI, TAU};

use glam::{Mat4, Vec3, Vec4};
use motion_sdk_accel::{Bvh, Quality, Ray};
use motion_sdk_core::{CameraState, Evaluator};
use motion_sdk_spec::{Background, Scene};

use crate::path_trace_scene::{self, PathTraceMaterial};
use crate::Image;

/// Largest output side in pixels (the canvas limit of the spec).
pub const MAX_SIZE: u32 = 8192;

/// Background radiance scale, the compute pass's `env_params.x`.
const ENV_INTENSITY: f32 = 1.92;
const T_MIN: f32 = 0.001;
const MAX_DIST: f32 = 1e10;

/// A still to path trace.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CpuPathTrace {
    pub width: u32,
    pub height: u32,
    /// Samples per pixel, averaged. The first is the pixel centre, the rest
    /// are jittered for anti-aliasing.
    pub samples: u32,
    /// Bounces per path; 1 is direct background light only.
    pub max_bounces: u32,
    /// Scene time in seconds.
    pub time: f64,
    /// Replaces parts of the scene's camera at `time`.
    pub camera: CameraOverride,
}

impl CpuPathTrace {
    /// `width` x `height` with 16 samples and 4 bounces at `t = 0`.
    pub fn new(width: u32, height: u32) -> Self {
        Self {
            width,
            height,
            samples: 16,
            max_bounces: 4,
            time: 0.0,
            camera: CameraOverride::default(),
        }
    }
}

/// Camera fields to replace; `None` keeps the scene's.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct CameraOverride {
    pub position: Option<Vec3>,
    pub target: Option<Vec3>,
    /// Vertical field of view in degrees.
    pub fov: Option<f32>,
}

impl CameraOverride {
    fn apply(&self, cam: &mut CameraState) {
        if let Some(p) = self.position {
            cam.position = p;
        }
        if let Some(t) = self.target {
            cam.target = t;
        }
        if let Some(f) = self.fov {
            cam.fov = f;
        }
    }
}

/// Path trace `scene` at `opts.time` into an sRGB RGBA8 image (row 0 at the
/// top, opaque). Sizes are clamped to `1..=MAX_SIZE`, samples and bounces
/// to at least 1.
pub fn render(scene: &Scene, opts: &CpuPathTrace) -> Image {
    let width = opts.width.clamp(1, MAX_SIZE);
    let height = opts.height.clamp(1, MAX_SIZE);
    let scene = scene.expanded();
    let mut eval = Evaluator::new(&scene);
    let frame = eval.evaluate(opts.time);
    let (materials, names) = path_trace_scene::extract_materials(&scene.materials);
    let triangles = path_trace_scene::extract_triangles(&eval, &frame, &scene, &names);

    let corners: Vec<[Vec3; 3]> = triangles.iter().map(|t| [t.v0, t.v1, t.v2]).collect();
    let last_material = materials.len() as u32 - 1;
    let tris = triangles
        .iter()
        .map(|t| {
            let (e1, e2) = (t.v1 - t.v0, t.v2 - t.v0);
            Tri {
                v0: t.v0,
                e1,
                e2,
                normal: e1.cross(e2).normalize_or_zero(),
                material: t.material_index.min(last_material),
            }
        })
        .collect();

    let mut cam = frame
        .camera
        .unwrap_or_else(|| CameraState::from_spec(&scene.camera));
    opts.camera.apply(&mut cam);
    let view_proj = cam.projection(width as f32 / height as f32) * cam.view();

    let tracer = Tracer {
        bvh: Bvh::build(&corners, Quality::Balanced),
        tris,
        materials,
        background: background(&scene.environment.background),
        inv_view_proj: view_proj.inverse(),
        width,
        height,
        samples: opts.samples.max(1),
        max_bounces: opts.max_bounces.max(1),
    };

    let mut data = vec![0u8; width as usize * height as usize * 4];
    let row = width as usize * 4;
    #[cfg(not(target_arch = "wasm32"))]
    {
        use rayon::prelude::*;
        data.par_chunks_mut(row)
            .enumerate()
            .for_each(|(y, out)| tracer.row(y as u32, out));
    }
    #[cfg(target_arch = "wasm32")]
    for (y, out) in data.chunks_mut(row).enumerate() {
        tracer.row(y as u32, out);
    }
    Image {
        width,
        height,
        data,
    }
}

/// Linear background radiance: the colour nearest the horizon, or the
/// compute pass's default sky when the background is transparent.
fn background(bg: &Background) -> Vec3 {
    if matches!(bg, Background::Transparent) {
        return Vec3::new(0.5, 0.6, 0.7);
    }
    Vec4::from(crate::linear(bg.horizon())).truncate()
}

/// A triangle as `v0` and its edges, with its face normal.
struct Tri {
    v0: Vec3,
    e1: Vec3,
    e2: Vec3,
    normal: Vec3,
    material: u32,
}

struct Tracer {
    bvh: Bvh,
    tris: Vec<Tri>,
    materials: Vec<PathTraceMaterial>,
    background: Vec3,
    inv_view_proj: Mat4,
    width: u32,
    height: u32,
    samples: u32,
    max_bounces: u32,
}

impl Tracer {
    fn row(&self, y: u32, out: &mut [u8]) {
        for (x, px) in out.chunks_exact_mut(4).enumerate() {
            px.copy_from_slice(&self.pixel(x as u32, y));
        }
    }

    fn pixel(&self, x: u32, y: u32) -> [u8; 4] {
        let mut accum = Vec3::ZERO;
        for s in 0..self.samples {
            let mut rng = Pcg::new(x, y, s);
            // Drawn on every sample: the shader's `select` evaluates both arms.
            let (jx, jy) = (rng.f32() - 0.5, rng.f32() - 0.5);
            let (jx, jy) = if s > 0 { (jx, jy) } else { (0.0, 0.0) };
            let px = x as f32 + 0.5 + jx;
            let py = y as f32 + 0.5 + jy;
            let ndc_x = 2.0 * px / self.width as f32 - 1.0;
            let ndc_y = 1.0 - 2.0 * py / self.height as f32;
            let unproject = |z: f32| {
                let h = self.inv_view_proj * Vec4::new(ndc_x, ndc_y, z, 1.0);
                h.truncate() / h.w.abs().max(1e-8)
            };
            let near = unproject(0.0);
            let dir = (unproject(0.01) - near).normalize();
            accum += self.trace(near, dir, &mut rng);
        }
        accum /= self.samples as f32;
        let accum = Vec3::from_array(accum.to_array().map(|c| if c.is_nan() { 0.0 } else { c }))
            .min(Vec3::splat(100.0));
        let c = tone_map_neutral(accum).clamp(Vec3::ZERO, Vec3::ONE);
        let byte = |v: f32| (crate::linear_to_srgb(v) * 255.0).round() as u8;
        [byte(c.x), byte(c.y), byte(c.z), 255]
    }

    fn trace(&self, mut origin: Vec3, mut dir: Vec3, rng: &mut Pcg) -> Vec3 {
        let mut radiance = Vec3::ZERO;
        let mut throughput = Vec3::ONE;
        for _ in 0..self.max_bounces {
            let hit = self
                .bvh
                .closest(&Ray::segment(origin, dir, T_MIN, MAX_DIST));
            if !hit.is_hit() {
                radiance += throughput * self.background * ENV_INTENSITY;
                break;
            }
            let tri = &self.tris[hit.prim as usize];
            let m = &self.materials[tri.material as usize];
            let p = tri.v0 + tri.e1 * hit.u + tri.e2 * hit.v;
            let n = tri.normal;

            radiance += throughput * Vec3::from(m.emissive);

            let wo = -dir;
            let wi = sample_cosine(n, rng);
            let brdf = eval_brdf(
                wo,
                wi,
                n,
                Vec3::from(m.base_color),
                m.metallic,
                m.roughness.max(0.001),
            );
            let pdf = n.dot(wi).max(0.0) * FRAC_1_PI;
            if pdf < 0.001 {
                break;
            }
            throughput *= brdf / pdf;
            if throughput.max_element() < 0.001 {
                break;
            }
            origin = p + n * 0.001;
            dir = wi;
        }
        radiance
    }
}

/// The shader's PCG hash generator, seeded per pixel and sample.
struct Pcg(u32);

impl Pcg {
    fn new(x: u32, y: u32, sample: u32) -> Self {
        Self(
            x.wrapping_add(y.wrapping_mul(1920))
                .wrapping_add(sample.wrapping_mul(719_393)),
        )
    }

    fn next_u32(&mut self) -> u32 {
        let state = self.0;
        self.0 = state.wrapping_mul(747_796_405).wrapping_add(2_891_336_453);
        let word = ((state >> ((state >> 28) + 4)) ^ state).wrapping_mul(277_803_737);
        (word >> 22) ^ word
    }

    fn f32(&mut self) -> f32 {
        (self.next_u32() as f32 / 4_294_967_296.0).clamp(0.0, 1.0)
    }
}

/// Cosine-weighted direction around `n`.
fn sample_cosine(n: Vec3, rng: &mut Pcg) -> Vec3 {
    let theta = TAU * rng.f32();
    let r = rng.f32().sqrt();
    let (dx, dy) = (r * theta.cos(), r * theta.sin());
    let dz = (1.0 - dx * dx - dy * dy).max(0.0).sqrt();
    let sign = if n.z >= 0.0 { 1.0 } else { -1.0 };
    let a = -1.0 / (sign + n.z);
    let b = n.x * n.y * a;
    let tangent = Vec3::new(1.0 + sign * n.x * n.x * a, sign * b, -sign * n.x);
    let bitangent = Vec3::new(b, sign + n.y * n.y * a, -n.y);
    tangent * dx + bitangent * dy + n * dz
}

/// GGX specular plus Lambert diffuse, times `n . wi`.
fn eval_brdf(wo: Vec3, wi: Vec3, n: Vec3, albedo: Vec3, metallic: f32, roughness: f32) -> Vec3 {
    let n_dot_l = n.dot(wi).max(0.0);
    let n_dot_v = n.dot(wo).max(0.0);
    if n_dot_l <= 0.0 || n_dot_v <= 0.0 {
        return Vec3::ZERO;
    }
    let h = (wi + wo).normalize();
    let n_dot_h = n.dot(h).max(0.0);
    let v_dot_h = wo.dot(h).max(0.0);

    let f0 = Vec3::splat(0.04).lerp(albedo, metallic);
    let f = f0 + (Vec3::ONE - f0) * (1.0 - v_dot_h).powf(5.0);

    let a2 = (roughness * roughness).powi(2);
    let denom = n_dot_h * n_dot_h * (a2 - 1.0) + 1.0;
    let d = a2 / (std::f32::consts::PI * denom * denom);
    let k = (roughness + 1.0).powi(2) / 8.0;
    let g = n_dot_l / (n_dot_l * (1.0 - k) + k) * (n_dot_v / (n_dot_v * (1.0 - k) + k));

    let specular = f * (d * g / (4.0 * n_dot_l * n_dot_v).max(0.001));
    let diffuse = (Vec3::ONE - f) * (1.0 - metallic) * albedo * FRAC_1_PI;
    (diffuse + specular) * n_dot_l
}

/// The composite pass's neutral tone map (`tm_neutral`).
fn tone_map_neutral(color: Vec3) -> Vec3 {
    const START: f32 = 0.8 - 0.04;
    const DESAT: f32 = 0.15;
    let x = color.min_element();
    let offset = if x < 0.08 { x - 6.25 * x * x } else { 0.04 };
    let c = color - offset;
    let peak = c.max_element();
    if peak < START {
        return c;
    }
    let d = 1.0 - START;
    let new_peak = 1.0 - d * d / (peak + d - START);
    let g = 1.0 - 1.0 / (DESAT * (peak - new_peak) + 1.0);
    (c * (new_peak / peak)).lerp(Vec3::splat(new_peak), g)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ORB: &str = r##"{
        "camera": {"position": [0, 1, 4], "target": [0, 0.5, 0], "fov": 45},
        "environment": {"background": {"solid": "#e0e8f0"}},
        "materials": {
            "clay": {"preset": "matte_clay", "color": "#c06040"},
            "floor": {"color": "#d0d8e0"}
        },
        "nodes": {
            "orb": {
                "transform": {"position": [0, 0.6, 0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.6}}, "material": "clay"}
            },
            "floor": {
                "transform": {"rotation": [-90, 0, 0]},
                "mesh": {"geometry": {"plane": {"size": [8, 8]}}, "material": "floor"}
            }
        }
    }"##;

    fn scene(json: &str) -> Scene {
        Scene::from_json(json).expect("scene")
    }

    fn opts(w: u32, h: u32) -> CpuPathTrace {
        CpuPathTrace {
            samples: 4,
            max_bounces: 3,
            ..CpuPathTrace::new(w, h)
        }
    }

    #[test]
    fn empty_scene_is_the_lit_background() {
        let img = render(&scene("{}"), &opts(8, 6));
        assert_eq!((img.width, img.height, img.data.len()), (8, 6, 8 * 6 * 4));
        let first = img.pixel(0, 0);
        assert!(img.data.chunks_exact(4).all(|p| p == first));
        assert_eq!(first[3], 255);
    }

    #[test]
    fn the_orb_covers_the_centre_and_reads_warm() {
        let img = render(&scene(ORB), &opts(48, 48));
        let sky = render(
            &scene("{\"environment\": {\"background\": {\"solid\": \"#e0e8f0\"}}}"),
            &opts(1, 1),
        )
        .pixel(0, 0);
        let [r, g, b, _] = img.pixel(24, 22);
        assert_ne!([r, g, b, 255], sky);
        assert!(r > b, "clay orb should be warm, got {r},{g},{b}");
        assert_eq!(
            img.pixel(24, 0),
            sky,
            "the top row sees only the background"
        );
    }

    #[test]
    fn hidden_nodes_are_left_out() {
        let shown = render(&scene(ORB), &opts(24, 24));
        let hidden = ORB.replace("\"orb\": {", "\"orb\": {\"visible\": false,");
        assert_ne!(render(&scene(&hidden), &opts(24, 24)), shown);
    }

    #[test]
    fn every_instance_is_traced() {
        let row = |instances: &str| {
            format!(
                r#"{{"camera": {{"position": [0, 0, 8], "target": [0, 0, 0]}},
                    "nodes": {{"cube": {{"mesh": {{"geometry": {{"box": {{}}}}{instances}}}}}}}}}"#
            )
        };
        let covered = |json: &str| {
            let img = render(&scene(json), &opts(48, 24));
            let sky = img.pixel(0, 0);
            img.data.chunks_exact(4).filter(|p| *p != sky).count()
        };
        let one = covered(&row(""));
        let three = covered(&row(
            r#", "instances": {"array": {"count": 3, "start": [-2.5, 0, 0], "step": [2.5, 0, 0]}}"#,
        ));
        assert!(
            one > 0 && three > 2 * one,
            "one copy {one} px, three copies {three} px"
        );
    }

    #[test]
    fn camera_override_replaces_the_view() {
        let base = opts(24, 24);
        let away = CpuPathTrace {
            camera: CameraOverride {
                target: Some(Vec3::new(0.0, 10.0, 4.0)),
                ..CameraOverride::default()
            },
            ..base
        };
        let img = render(&scene(ORB), &away);
        let first = img.pixel(0, 0);
        assert!(
            img.data.chunks_exact(4).all(|p| p == first),
            "looking up sees only sky"
        );
        assert_ne!(render(&scene(ORB), &base).pixel(12, 12), first);
    }

    #[test]
    fn sizes_and_counts_are_clamped() {
        let img = render(
            &scene("{}"),
            &CpuPathTrace {
                samples: 0,
                max_bounces: 0,
                ..CpuPathTrace::new(0, MAX_SIZE + 1)
            },
        );
        assert_eq!((img.width, img.height), (1, MAX_SIZE));
    }

    #[cfg(not(target_arch = "wasm32"))]
    #[test]
    fn same_pixels_on_any_thread_count() {
        let s = scene(ORB);
        let many = render(&s, &opts(40, 30));
        let one = rayon::ThreadPoolBuilder::new()
            .num_threads(1)
            .build()
            .unwrap()
            .install(|| render(&s, &opts(40, 30)));
        assert_eq!(one, many);
    }

    #[test]
    fn tone_map_matches_the_composite_pass() {
        assert!(tone_map_neutral(Vec3::splat(0.5)).abs_diff_eq(Vec3::splat(0.46), 1e-6));
        let bright = tone_map_neutral(Vec3::new(4.0, 2.0, 1.0));
        assert!(bright.max_element() < 1.0 && bright.x > bright.y && bright.y > bright.z);
    }
}
