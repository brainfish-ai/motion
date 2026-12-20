#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! The stackless WGSL compute traversal against the CPU: every ray must
//! agree on hit or miss, the distance must match to float rounding, and a
//! different triangle is only accepted at the same distance (a shared
//! edge). Without an adapter the CPU side of the same traversal is still
//! checked by motion-sdk-accel's own tests.

use motion_sdk_accel::{synth, Bvh, FlatBvh, Hit, Quality, Ray};
use motion_sdk_render::bvh_compute::GpuRaycaster;
use motion_sdk_render::Gpu;

fn gpu() -> Option<Gpu> {
    match Gpu::shared() {
        Ok(gpu) => Some(gpu),
        Err(e) if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none() => {
            eprintln!("skipping GPU test: {e}");
            None
        }
        Err(e) => panic!("{e}"),
    }
}

fn close(a: f32, b: f32) -> bool {
    (a - b).abs() <= 1e-5 * a.abs().max(1.0)
}

fn assert_parity(what: &str, rays: &[Ray], cpu: &[Hit], gpu: &[Hit]) {
    assert_eq!(cpu.len(), gpu.len());
    let mut hits = 0;
    for ((ray, c), g) in rays.iter().zip(cpu).zip(gpu) {
        assert_eq!(
            c.is_hit(),
            g.is_hit(),
            "{what}: hit/miss differs for {ray:?}: cpu {c:?}, gpu {g:?}"
        );
        if c.is_hit() {
            hits += 1;
            assert!(
                close(c.t, g.t),
                "{what}: t differs for {ray:?}: cpu {c:?}, gpu {g:?}"
            );
        }
    }
    assert!(
        hits * 4 > rays.len(),
        "{what}: only {hits} of {} rays hit",
        rays.len()
    );
}

#[test]
fn compute_traversal_matches_cpu() {
    let Some(gpu) = gpu() else { return };
    for (n, quality) in [
        (5_000, Quality::Fast),
        (40_000, Quality::Balanced),
        (20_000, Quality::High),
    ] {
        let tris = synth::scene(n, n as u32);
        let flat = FlatBvh::build(&tris, quality);
        let wide = Bvh::build(&tris, quality);
        let caster = GpuRaycaster::new(&gpu, &flat);

        let mut rays = synth::camera_rays(&tris, 96, 96);
        rays.extend(synth::random_rays(&tris, 20_000, 9));
        let (points, drop) = synth::support_points(&tris, 4_000, 4);
        rays.extend(points.iter().map(|&p| Ray::down(p, drop)));

        let what = format!("{n} tris, {quality:?}");
        let got = caster.closest(&gpu, &rays);
        let reference: Vec<Hit> = rays.iter().map(|r| flat.closest(r)).collect();
        assert_parity(&what, &rays, &reference, &got);
        let shared_edges = reference
            .iter()
            .zip(&got)
            .filter(|(c, g)| c.prim != g.prim)
            .count();
        assert!(
            shared_edges * 1000 <= rays.len(),
            "{what}: {shared_edges} different triangles"
        );
        for (r, c) in rays.iter().zip(&reference) {
            assert_eq!(
                c.t,
                wide.closest(r).t,
                "{what}: flat and wide trees disagree on {r:?}"
            );
        }

        let shadow = synth::shadow_rays(&rays, &reference);
        let blocked = caster.occluded(&gpu, &shadow);
        let expected: Vec<bool> = shadow.iter().map(|r| flat.occluded(r)).collect();
        assert_eq!(blocked, expected, "{what}: occlusion differs");
        assert!(blocked.iter().any(|&b| b) && blocked.iter().any(|&b| !b));
    }
}

#[test]
fn empty_inputs() {
    let Some(gpu) = gpu() else { return };
    let empty = GpuRaycaster::new(&gpu, &FlatBvh::default());
    let rays = [Ray::new(glam::Vec3::ZERO, glam::Vec3::X)];
    assert_eq!(empty.closest(&gpu, &rays), vec![Hit::MISS]);
    assert_eq!(empty.occluded(&gpu, &rays), vec![false]);
    let one = FlatBvh::build(
        &[[
            glam::Vec3::new(1.0, -1.0, -1.0),
            glam::Vec3::new(1.0, 1.0, -1.0),
            glam::Vec3::new(1.0, 0.0, 1.0),
        ]],
        Quality::Fast,
    );
    let caster = GpuRaycaster::new(&gpu, &one);
    assert!(caster.closest(&gpu, &[]).is_empty());
    let hit = caster.closest(&gpu, &rays)[0];
    assert_eq!(hit.prim, 0);
    assert!(close(hit.t, 1.0));
}
