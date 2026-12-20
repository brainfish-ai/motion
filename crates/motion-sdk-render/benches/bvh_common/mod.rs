//! Shared by the `bvh_gpu` bench and the `bvh_report` example: the previous
//! stack traversal as a compute raycaster, for before/after runs.

use motion_sdk_accel::baseline::Baseline;
use motion_sdk_accel::Ray;
use motion_sdk_render::bvh::FlatTri;
use motion_sdk_render::bvh_compute::GpuRaycaster;
use motion_sdk_render::Gpu;

/// Rays the previous traversal is timed and checked on: at 500k triangles
/// its stack overflows and rewalks subtrees, so a full batch takes hours.
pub const BASELINE_RAYS: usize = 512;

/// `BASELINE_RAYS` rays spread evenly over `rays`, so a camera batch keeps
/// its mix of sky and geometry.
pub fn sample(rays: &[Ray]) -> Vec<Ray> {
    let step = rays.len().div_ceil(BASELINE_RAYS).max(1);
    rays.iter().step_by(step).copied().collect()
}

pub fn baseline_raycaster(gpu: &Gpu, base: &Baseline) -> GpuRaycaster {
    let tris: Vec<FlatTri> = base
        .tris
        .iter()
        .map(|t| FlatTri {
            v0: t.v0.to_array(),
            prim: t.prim_index,
            e1: (t.v1 - t.v0).to_array(),
            _pad0: 0,
            e2: (t.v2 - t.v0).to_array(),
            _pad1: 0,
        })
        .collect();
    GpuRaycaster::from_parts(
        gpu,
        bytemuck::cast_slice(&base.nodes),
        &tris,
        include_str!("baseline_raycast.wgsl"),
    )
}

pub fn sizes() -> Vec<usize> {
    std::env::var("MOTION_BVH_SIZES")
        .ok()
        .map(|s| s.split(',').filter_map(|n| n.trim().parse().ok()).collect())
        .unwrap_or_else(|| vec![1_000, 50_000, 500_000])
}

pub fn label(n: usize) -> String {
    if n >= 1000 {
        format!("{}k", n / 1000)
    } else {
        n.to_string()
    }
}
