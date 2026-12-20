//! BVH build and ray-query benchmarks, before (the previous binned-SAH tree
//! and its fixed-stack traversal) against after (PLOC, compressed BVH8,
//! stackless flat layout), on 1k, 50k and 500k triangle scenes.
//!
//! `cargo bench -p motion-sdk-accel --features baseline --bench bvh`
//!
//! Criterion reports builds in triangles per second and queries in rays
//! per second. The previous traversal runs on 512 rays spread over each
//! batch, and only up to 50k triangles: at 500k its stack overflows and
//! rewalks subtrees, so ten samples take hours (`bvh_report` measures it
//! once).
//! `MOTION_BVH_SIZES=1000,50000` limits the scene sizes. The
//! GPU compute traversal is measured by `motion-sdk-render`'s `bvh_gpu`
//! bench; `cargo run --release -p motion-sdk-render --example bvh_report
//! --features path-trace` prints every number, memory included, as one
//! table.

use std::hint::black_box;
use std::time::Duration;

use criterion::{criterion_group, criterion_main, BenchmarkId, Criterion, Throughput};
use motion_sdk_accel::baseline::Baseline;
use motion_sdk_accel::{synth, Bvh, FlatBvh, Hit, Quality, Ray};

fn sizes() -> Vec<usize> {
    std::env::var("MOTION_BVH_SIZES")
        .ok()
        .map(|s| s.split(',').filter_map(|n| n.trim().parse().ok()).collect())
        .unwrap_or_else(|| vec![1_000, 50_000, 500_000])
}

fn label(n: usize) -> String {
    if n >= 1000 {
        format!("{}k", n / 1000)
    } else {
        n.to_string()
    }
}

fn sample<T: Copy>(items: &[T]) -> Vec<T> {
    let step = items.len().div_ceil(512).max(1);
    items.iter().step_by(step).copied().collect()
}

fn one_thread<R: Send>(f: impl FnOnce() -> R + Send) -> R {
    rayon::ThreadPoolBuilder::new()
        .num_threads(1)
        .build()
        .unwrap()
        .install(f)
}

fn build(c: &mut Criterion) {
    let mut g = c.benchmark_group("build");
    g.sample_size(10).measurement_time(Duration::from_secs(4));
    for n in sizes() {
        let tris = synth::scene(n, 1);
        let id = label(n);
        g.throughput(Throughput::Elements(n as u64));
        g.bench_with_input(BenchmarkId::new("baseline_sah_1t", &id), &tris, |b, t| {
            b.iter(|| black_box(Baseline::build(t)))
        });
        g.bench_with_input(BenchmarkId::new("ploc_bvh8_1t", &id), &tris, |b, t| {
            b.iter(|| one_thread(|| black_box(Bvh::build(t, Quality::Balanced))))
        });
        g.bench_with_input(BenchmarkId::new("ploc_bvh8_par", &id), &tris, |b, t| {
            b.iter(|| black_box(Bvh::build(t, Quality::Balanced)))
        });
        g.bench_with_input(BenchmarkId::new("ploc_flat_par", &id), &tris, |b, t| {
            b.iter(|| black_box(FlatBvh::build(t, Quality::Balanced)))
        });
    }
    g.finish();
}

struct Setup {
    id: String,
    /// The previous tree, up to 50k triangles.
    base: Option<Baseline>,
    wide: Bvh,
    flat: FlatBvh,
    primary: Vec<Ray>,
    random: Vec<Ray>,
    shadow: Vec<Ray>,
    support: (Vec<glam::Vec3>, f32),
}

fn setups() -> impl Iterator<Item = Setup> {
    sizes().into_iter().map(|n| {
        let tris = synth::scene(n, 1);
        let wide = Bvh::build(&tris, Quality::Balanced);
        let primary = synth::camera_rays(&tris, 256, 256);
        let mut hits = vec![Hit::MISS; primary.len()];
        wide.closest_batch(&primary, &mut hits);
        Setup {
            id: label(n),
            base: (n <= 50_000).then(|| Baseline::build(&tris)),
            flat: FlatBvh::build(&tris, Quality::Balanced),
            random: synth::random_rays(&tris, 65_536, 2),
            shadow: synth::shadow_rays(&primary, &hits),
            support: synth::support_points(&tris, 65_536, 3),
            wide,
            primary,
        }
    })
}

fn rays(c: &mut Criterion) {
    let mut g = c.benchmark_group("rays");
    g.sample_size(10).measurement_time(Duration::from_secs(3));
    for s in setups() {
        for (kind, rays) in [("primary", &s.primary), ("incoherent", &s.random)] {
            let mut out = vec![Hit::MISS; rays.len()];
            if let Some(base) = &s.base {
                let sub = sample(rays);
                g.throughput(Throughput::Elements(sub.len() as u64));
                g.bench_function(
                    BenchmarkId::new(format!("{kind}/baseline_stack_1t"), &s.id),
                    |b| {
                        b.iter(|| {
                            for (r, o) in sub.iter().zip(out.iter_mut()) {
                                *o = base.closest(r).0;
                            }
                        })
                    },
                );
            }
            g.throughput(Throughput::Elements(rays.len() as u64));
            g.bench_function(BenchmarkId::new(format!("{kind}/bvh8_1t"), &s.id), |b| {
                b.iter(|| s.wide.closest_batch_seq(rays, &mut out))
            });
            g.bench_function(BenchmarkId::new(format!("{kind}/bvh8_par"), &s.id), |b| {
                b.iter(|| s.wide.closest_batch(rays, &mut out))
            });
            g.bench_function(
                BenchmarkId::new(format!("{kind}/flat_stackless_1t"), &s.id),
                |b| b.iter(|| s.flat.closest_batch_seq(rays, &mut out)),
            );
            g.bench_function(
                BenchmarkId::new(format!("{kind}/flat_stackless_par"), &s.id),
                |b| b.iter(|| s.flat.closest_batch(rays, &mut out)),
            );
        }

        let mut blocked = vec![false; s.shadow.len()];
        if let Some(base) = &s.base {
            let sub = sample(&s.shadow);
            g.throughput(Throughput::Elements(sub.len() as u64));
            g.bench_function(BenchmarkId::new("shadow/baseline_stack_1t", &s.id), |b| {
                b.iter(|| {
                    for (r, o) in sub.iter().zip(blocked.iter_mut()) {
                        *o = base.occluded(r);
                    }
                })
            });
        }
        g.throughput(Throughput::Elements(s.shadow.len() as u64));
        g.bench_function(BenchmarkId::new("shadow/bvh8_1t", &s.id), |b| {
            b.iter(|| s.wide.occluded_batch_seq(&s.shadow, &mut blocked))
        });
        g.bench_function(BenchmarkId::new("shadow/bvh8_par", &s.id), |b| {
            b.iter(|| s.wide.occluded_batch(&s.shadow, &mut blocked))
        });

        let (points, drop) = &s.support;
        let mut out = vec![Hit::MISS; points.len()];
        if let Some(base) = &s.base {
            let sub = sample(points);
            g.throughput(Throughput::Elements(sub.len() as u64));
            g.bench_function(BenchmarkId::new("support/baseline_stack_1t", &s.id), |b| {
                b.iter(|| {
                    for (p, o) in sub.iter().zip(out.iter_mut()) {
                        *o = base.closest(&Ray::down(*p, *drop)).0;
                    }
                })
            });
        }
        g.throughput(Throughput::Elements(points.len() as u64));
        g.bench_function(BenchmarkId::new("support/bvh8_par", &s.id), |b| {
            b.iter(|| s.wide.support_batch(points, *drop, &mut out))
        });
    }
    g.finish();
}

criterion_group!(benches, build, rays);
criterion_main!(benches);
