//! Renders the Step 1 film path-tracer realism proof still to PNG.
//!
//! Demonstrates:
//! - Physical Rayleigh + Mie atmospheric sky with energy-conserving sun disc and clouds
//! - World-space procedural microstructure and normal perturbation (rock, sand, metal,
//!   ceramic, panel, and refractive glass)
//! - Noise-modulated height fog and volumetric dust puff with chord self-shadowing
//! - Depth + variance guided A-Trous denoising and AgX + `FilmGrade::cinema()`

use std::f32::consts::{PI, TAU};
use std::path::PathBuf;
use std::time::Instant;

use glam::Vec3;
use motion_sdk_render::denoise::DenoiserBackend;
use motion_sdk_render::path_trace_film::{render_cpu, FilmRenderOptions, FilmToneMapping};
use motion_sdk_render::path_trace_grade::FilmGrade;
use motion_sdk_render::path_trace_scene::{
    FilmCamera, FilmFog, FilmLight, FilmMaterial, FilmPuff, FilmScene, FilmSky, FilmSurfaceKind,
    FilmTriangle, FilmUnderwater,
};
use motion_sdk_render::Image;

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

fn push_box(tris: &mut Vec<FilmTriangle>, center: Vec3, size: Vec3, mat: u32) {
    let h = size * 0.5;
    let p = |sx: f32, sy: f32, sz: f32| center + Vec3::new(sx * h.x, sy * h.y, sz * h.z);
    tris.extend(quad(
        p(-1.0, -1.0, 1.0),
        p(1.0, -1.0, 1.0),
        p(1.0, 1.0, 1.0),
        p(-1.0, 1.0, 1.0),
        Vec3::Z,
        mat,
    ));
    tris.extend(quad(
        p(1.0, -1.0, -1.0),
        p(-1.0, -1.0, -1.0),
        p(-1.0, 1.0, -1.0),
        p(1.0, 1.0, -1.0),
        Vec3::NEG_Z,
        mat,
    ));
    tris.extend(quad(
        p(1.0, -1.0, 1.0),
        p(1.0, -1.0, -1.0),
        p(1.0, 1.0, -1.0),
        p(1.0, 1.0, 1.0),
        Vec3::X,
        mat,
    ));
    tris.extend(quad(
        p(-1.0, -1.0, -1.0),
        p(-1.0, -1.0, 1.0),
        p(-1.0, 1.0, 1.0),
        p(-1.0, 1.0, -1.0),
        Vec3::NEG_X,
        mat,
    ));
    tris.extend(quad(
        p(-1.0, 1.0, 1.0),
        p(1.0, 1.0, 1.0),
        p(1.0, 1.0, -1.0),
        p(-1.0, 1.0, -1.0),
        Vec3::Y,
        mat,
    ));
    tris.extend(quad(
        p(-1.0, -1.0, -1.0),
        p(1.0, -1.0, -1.0),
        p(1.0, -1.0, 1.0),
        p(-1.0, -1.0, 1.0),
        Vec3::NEG_Y,
        mat,
    ));
}

fn push_sphere(
    tris: &mut Vec<FilmTriangle>,
    center: Vec3,
    radius: f32,
    segs: u32,
    rings: u32,
    mat: u32,
) {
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
                uv0: [0.0; 2],
                uv1: [1.0, 0.0],
                uv2: [1.0; 2],
                material_index: mat,
            });
            tris.push(FilmTriangle {
                v0,
                v1: v2,
                v2: v3,
                n0,
                n1: n2,
                n2: n3,
                uv0: [0.0; 2],
                uv1: [1.0; 2],
                uv2: [0.0, 1.0],
                material_index: mat,
            });
        }
    }
}

fn push_cylinder(
    tris: &mut Vec<FilmTriangle>,
    center: Vec3,
    radius: f32,
    height: f32,
    segs: u32,
    mat: u32,
) {
    let hy = height * 0.5;
    for s in 0..segs {
        let a0 = TAU * s as f32 / segs as f32;
        let a1 = TAU * (s + 1) as f32 / segs as f32;
        let d0 = Vec3::new(a0.cos(), 0.0, a0.sin());
        let d1 = Vec3::new(a1.cos(), 0.0, a1.sin());
        let b0 = center + d0 * radius - Vec3::Y * hy;
        let b1 = center + d1 * radius - Vec3::Y * hy;
        let t0 = center + d0 * radius + Vec3::Y * hy;
        let t1 = center + d1 * radius + Vec3::Y * hy;
        tris.push(FilmTriangle {
            v0: b0,
            v1: b1,
            v2: t1,
            n0: d0,
            n1: d1,
            n2: d1,
            uv0: [0.0; 2],
            uv1: [1.0, 0.0],
            uv2: [1.0; 2],
            material_index: mat,
        });
        tris.push(FilmTriangle {
            v0: b0,
            v1: t1,
            v2: t0,
            n0: d0,
            n1: d1,
            n2: d0,
            uv0: [0.0; 2],
            uv1: [1.0; 2],
            uv2: [0.0, 1.0],
            material_index: mat,
        });
        let top_c = center + Vec3::Y * hy;
        tris.push(FilmTriangle {
            v0: top_c,
            v1: t0,
            v2: t1,
            n0: Vec3::Y,
            n1: Vec3::Y,
            n2: Vec3::Y,
            uv0: [0.5; 2],
            uv1: [0.0; 2],
            uv2: [1.0, 0.0],
            material_index: mat,
        });
    }
}

fn push_torus(
    tris: &mut Vec<FilmTriangle>,
    center: Vec3,
    major: f32,
    minor: f32,
    segs: u32,
    tube: u32,
    mat: u32,
) {
    for i in 0..segs {
        let u0 = TAU * i as f32 / segs as f32;
        let u1 = TAU * (i + 1) as f32 / segs as f32;
        for j in 0..tube {
            let v0 = TAU * j as f32 / tube as f32;
            let v1 = TAU * (j + 1) as f32 / tube as f32;
            let pt = |u: f32, v: f32| {
                let c_ring = Vec3::new(u.cos() * major, 0.0, u.sin() * major);
                let n = Vec3::new(v.cos() * u.cos(), v.sin(), v.cos() * u.sin()).normalize();
                (center + c_ring + n * minor, n)
            };
            let (p00, n00) = pt(u0, v0);
            let (p10, n10) = pt(u1, v0);
            let (p11, n11) = pt(u1, v1);
            let (p01, n01) = pt(u0, v1);
            tris.push(FilmTriangle {
                v0: p00,
                v1: p10,
                v2: p11,
                n0: n00,
                n1: n10,
                n2: n11,
                uv0: [0.0; 2],
                uv1: [1.0, 0.0],
                uv2: [1.0; 2],
                material_index: mat,
            });
            tris.push(FilmTriangle {
                v0: p00,
                v1: p11,
                v2: p01,
                n0: n00,
                n1: n11,
                n2: n01,
                uv0: [0.0; 2],
                uv1: [1.0; 2],
                uv2: [0.0, 1.0],
                material_index: mat,
            });
        }
    }
}

fn push_boulder(tris: &mut Vec<FilmTriangle>, center: Vec3, scale: Vec3, seed: f32, mat: u32) {
    let segs = 28u32;
    let rings = 18u32;
    let disp = |n: Vec3| {
        let w = (n.x * 3.1 + seed).sin() * (n.y * 2.7 - seed * 0.6).cos() * 0.14
            + (n.z * 4.3 + n.y * 5.2 + seed).sin() * 0.07;
        (n * (1.0 + w)) * scale
    };
    for r in 0..rings {
        let t0 = PI * r as f32 / rings as f32;
        let t1 = PI * (r + 1) as f32 / rings as f32;
        for s in 0..segs {
            let p0 = TAU * s as f32 / segs as f32;
            let p1 = TAU * (s + 1) as f32 / segs as f32;
            let pt = |th: f32, ph: f32| {
                let d = Vec3::new(th.sin() * ph.cos(), th.cos(), th.sin() * ph.sin());
                (center + disp(d), d)
            };
            let (v0, _) = pt(t0, p0);
            let (v1, _) = pt(t0, p1);
            let (v2, _) = pt(t1, p1);
            let (v3, _) = pt(t1, p0);
            let fn0 = (v1 - v0).cross(v2 - v0).normalize_or(Vec3::Y);
            let fn1 = (v2 - v0).cross(v3 - v0).normalize_or(Vec3::Y);
            tris.push(FilmTriangle {
                v0,
                v1,
                v2,
                n0: fn0,
                n1: fn0,
                n2: fn0,
                uv0: [0.0; 2],
                uv1: [1.0, 0.0],
                uv2: [1.0; 2],
                material_index: mat,
            });
            tris.push(FilmTriangle {
                v0,
                v1: v2,
                v2: v3,
                n0: fn1,
                n1: fn1,
                n2: fn1,
                uv0: [0.0; 2],
                uv1: [1.0; 2],
                uv2: [0.0, 1.0],
                material_index: mat,
            });
        }
    }
}

fn build_scene(width: u32, height: u32) -> FilmScene {
    let mut tris = Vec::new();
    // Wind-rippled desert sand floor.
    tris.extend(quad(
        Vec3::new(-32.0, 0.0, -36.0),
        Vec3::new(32.0, 0.0, -36.0),
        Vec3::new(32.0, 0.0, 20.0),
        Vec3::new(-32.0, 0.0, 20.0),
        Vec3::Y,
        0,
    ));
    // Machined paneled plinth.
    push_box(
        &mut tris,
        Vec3::new(0.0, 0.16, 0.0),
        Vec3::new(2.9, 0.32, 2.2),
        3,
    );
    // Weathered brushed brass mechanical assembly.
    push_torus(
        &mut tris,
        Vec3::new(-0.78, 0.56, 0.12),
        0.52,
        0.14,
        48,
        22,
        2,
    );
    push_cylinder(&mut tris, Vec3::new(-0.78, 0.42, 0.12), 0.24, 0.52, 32, 2);
    // Glazed craquelure ceramic column.
    push_cylinder(&mut tris, Vec3::new(0.86, 0.96, -0.35), 0.36, 1.60, 40, 4);
    // Optical amber-tinted refractive glass orb.
    push_sphere(&mut tris, Vec3::new(0.22, 0.80, 0.32), 0.48, 40, 26, 5);
    // Sedimentary rock monoliths framing the scene while leaving the sky open.
    push_boulder(
        &mut tris,
        Vec3::new(-3.85, 0.85, -2.9),
        Vec3::new(1.45, 1.45, 1.25),
        1.4,
        1,
    );
    push_boulder(
        &mut tris,
        Vec3::new(4.10, 0.72, -3.2),
        Vec3::new(1.65, 1.15, 1.35),
        3.7,
        1,
    );
    push_boulder(
        &mut tris,
        Vec3::new(-1.85, 0.95, -9.5),
        Vec3::new(2.8, 1.65, 1.9),
        5.1,
        1,
    );

    let materials = vec![
        // 0: Wind-rippled sand dune
        FilmMaterial {
            base_color: [0.64, 0.49, 0.34],
            roughness: 0.84,
            surface_kind: FilmSurfaceKind::Sand,
            pattern_scale: 0.72,
            bump_strength: 0.92,
            ..FilmMaterial::default()
        },
        // 1: Sedimentary rock with cracks, desert varnish, lichen
        FilmMaterial {
            base_color: [0.46, 0.32, 0.24],
            roughness: 0.86,
            weathering: 0.72,
            surface_kind: FilmSurfaceKind::Rock,
            pattern_scale: 1.05,
            bump_strength: 1.05,
            ..FilmMaterial::default()
        },
        // 2: Weathered brushed brass
        FilmMaterial {
            base_color: [0.88, 0.63, 0.28],
            metallic: 1.0,
            roughness: 0.24,
            brushed: 0.88,
            weathering: 0.46,
            surface_kind: FilmSurfaceKind::Metal,
            pattern_scale: 1.4,
            bump_strength: 0.42,
            ..FilmMaterial::default()
        },
        // 3: Machined panel plinth with seams and micro-rivets
        FilmMaterial {
            base_color: [0.24, 0.26, 0.29],
            metallic: 0.55,
            roughness: 0.46,
            weathering: 0.58,
            surface_kind: FilmSurfaceKind::Panel,
            pattern_scale: 1.1,
            bump_strength: 0.68,
            ..FilmMaterial::default()
        },
        // 4: Glazed ceramic column with craquelure
        FilmMaterial {
            base_color: [0.82, 0.79, 0.73],
            roughness: 0.24,
            clearcoat: 0.86,
            clearcoat_roughness: 0.06,
            weathering: 0.38,
            surface_kind: FilmSurfaceKind::Ceramic,
            pattern_scale: 1.25,
            bump_strength: 0.38,
            ..FilmMaterial::default()
        },
        // 5: Optical glass sphere
        FilmMaterial {
            base_color: [0.96, 0.99, 1.0],
            roughness: 0.025,
            transmission: 1.0,
            ior: 1.52,
            absorption: [0.22, 0.08, 0.03],
            ..FilmMaterial::default()
        },
    ];

    let sun_dir = Vec3::new(0.42, 0.21, -0.88).normalize();
    let sky = FilmSky {
        zenith: [0.05, 0.14, 0.38],
        horizon: [0.72, 0.52, 0.36],
        ground: [0.14, 0.10, 0.08],
        sun_dir: sun_dir.into(),
        sun_color: [4.6, 3.0, 1.8],
        sun_size: 0.032,
        haze: 0.28,
        haze_g: 0.84,
        is_sky: true,
        env_intensity: 1.0,
        sun_from_light: false,
        cloud_coverage: 0.42,
        cloud_scale: 1.35,
        cloud_color: [1.0, 0.90, 0.78],
        cloud_shade: [0.22, 0.28, 0.44],
    };

    let lights = vec![FilmLight {
        kind: 1,
        pos_or_dir: [-1.8, 2.4, 2.8],
        radius: 0.35,
        color: [3.2, 3.8, 5.2],
        range: 14.0,
        spot_dir: [0.0, -1.0, 0.0],
        spot_cos: -1.0,
        penumbra: 0.0,
    }];

    let fog = FilmFog {
        enabled: true,
        color: [0.82, 0.68, 0.54],
        density: 0.016,
        base_y: 0.0,
        height_falloff: 2.8,
        anisotropy: 0.78,
        ambient: [0.12, 0.14, 0.20],
        max_dist: 52.0,
        steps: 18,
        noise: 0.55,
        noise_scale: 0.20,
    };

    let puffs = vec![
        FilmPuff {
            center: [-1.95, 0.55, 0.65],
            radii: [1.35, 0.58, 0.95],
            color: [0.90, 0.74, 0.56],
            density: 0.78,
            anisotropy: 0.70,
            emission: [0.0; 3],
            noise: 0.82,
            noise_scale: 1.4,
            falloff: 1.7,
        },
        FilmPuff {
            center: [1.85, 0.62, -0.95],
            radii: [1.65, 0.72, 1.15],
            color: [0.86, 0.70, 0.54],
            density: 0.62,
            anisotropy: 0.72,
            emission: [0.0; 3],
            noise: 0.78,
            noise_scale: 1.2,
            falloff: 1.8,
        },
    ];

    let cam_pos = Vec3::new(0.18, 1.28, 5.45);
    let cam_tgt = Vec3::new(0.05, 0.92, -0.45);
    let forward = (cam_tgt - cam_pos).normalize();
    let right = forward.cross(Vec3::Y).normalize();
    let up = right.cross(forward).normalize();
    let tan_y = (37.0f32.to_radians() * 0.5).tan();
    let camera = FilmCamera {
        position: cam_pos,
        right,
        up,
        forward,
        tan_half_x: tan_y * (width as f32 / height as f32),
        tan_half_y: tan_y,
        aperture: 0.032,
        focus_distance: (cam_tgt - cam_pos).length(),
    };

    FilmScene {
        triangles: tris,
        materials,
        lights,
        sky,
        fog,
        puffs,
        underwater: FilmUnderwater::default(),
        camera,
        time: 1.2,
    }
}

fn main() {
    let out = std::env::args()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/opt/cursor/artifacts/film_v2_proof.png"));
    let (width, height) = (960u32, 540u32);
    let spp: u32 = std::env::var("PROOF_SPP")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(48);

    let scene = build_scene(width, height);
    let opts = FilmRenderOptions {
        samples: spp,
        max_bounces: 6,
        denoise: true,
        denoiser: DenoiserBackend::Atrous,
        aperture: scene.camera.aperture,
        focus_distance: Some(scene.camera.focus_distance),
        volumetrics: true,
        fog_density: None,
        exposure: 0.15,
        tone_mapping: FilmToneMapping::Agx,
        clamp: 12.0,
        seed: 7,
        batch_size: 4,
        grade: FilmGrade::cinema(),
    };

    let t0 = Instant::now();
    let data = render_cpu(&scene, width, height, &opts).expect("proof render failed");
    let dt = t0.elapsed();
    let img = Image {
        width,
        height,
        data,
    };
    if let Some(parent) = out.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    img.save_png(&out).expect("save proof png");
    println!(
        "Saved {} ({width}x{height}, {spp} SPP, {} tris) in {:.2}s",
        out.display(),
        scene.triangles.len(),
        dt.as_secs_f32()
    );
}
