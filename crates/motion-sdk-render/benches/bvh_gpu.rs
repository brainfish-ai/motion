//! GPU compute ray throughput, before (the previous 48-byte nodes with a
//! fixed 32-entry stack per thread) against after (PLOC tree, stackless
//! traversal), on 1k, 50k and 500k triangle scenes. Each iteration is one
//! dispatch and a wait for it; uploads and readback are outside the timing.
//! The previous traversal runs on 512 rays spread over each batch, and only
//! up to 50k triangles: at 500k its stack overflows and rewalks subtrees,
//! so ten samples take hours (`bvh_report` measures it once).
//!
//! `cargo bench -p motion-sdk-render --features path-trace --bench bvh_gpu`
//!
//! Set `WGPU_BACKEND` to pick a GPU; without one the bench is skipped.
//! `MOTION_BVH_SIZES=1000,50000` limits the scene sizes.

#[path = "bvh_common/mod.rs"]
mod bvh_common;

use std::time::Duration;

use criterion::{criterion_group, criterion_main, BenchmarkId, Criterion, Throughput};
use motion_sdk_accel::baseline::Baseline;
use motion_sdk_accel::{synth, Bvh, FlatBvh, Hit, Quality};
use motion_sdk_render::bvh_compute::{GpuRaycaster, Query};
use motion_sdk_render::Gpu;

fn gpu_rays(c: &mut Criterion) {
    let gpu = match Gpu::shared() {
        Ok(gpu) => gpu,
        Err(e) => {
            eprintln!("skipping GPU BVH benches: {e}");
            return;
        }
    };
    let mut g = c.benchmark_group("gpu_rays");
    g.sample_size(10).measurement_time(Duration::from_secs(4));
    for n in bvh_common::sizes() {
        let id = bvh_common::label(n);
        let tris = synth::scene(n, 1);
        let flat = GpuRaycaster::new(&gpu, &FlatBvh::build(&tris, Quality::Balanced));
        let base =
            (n <= 50_000).then(|| bvh_common::baseline_raycaster(&gpu, &Baseline::build(&tris)));

        let primary = synth::camera_rays(&tris, 256, 256);
        let random = synth::random_rays(&tris, 65_536, 2);
        let mut hits = vec![Hit::MISS; primary.len()];
        Bvh::build(&tris, Quality::Balanced).closest_batch(&primary, &mut hits);
        let shadow = synth::shadow_rays(&primary, &hits);

        for (kind, rays, query) in [
            ("primary", &primary, Query::Closest),
            ("incoherent", &random, Query::Closest),
            ("shadow", &shadow, Query::Occluded),
        ] {
            let sub = bvh_common::sample(rays);
            let mut runs = vec![("stackless", &flat, &rays[..])];
            if let Some(base) = &base {
                runs.insert(0, ("baseline_stack", base, &sub[..]));
            }
            for (name, caster, rays) in runs {
                g.throughput(Throughput::Elements(rays.len() as u64));
                let batch = caster.batch(&gpu, rays);
                g.bench_function(BenchmarkId::new(format!("{kind}/{name}"), &id), |b| {
                    b.iter(|| caster.dispatch(&gpu, &batch, query))
                });
            }
        }
    }
    g.finish();
}

criterion_group!(benches, gpu_rays);
criterion_main!(benches);
