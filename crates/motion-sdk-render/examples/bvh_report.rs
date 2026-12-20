//! Before/after BVH report as Markdown tables: build time, memory per
//! triangle, CPU (one thread and all cores) and GPU compute ray throughput,
//! GPU/CPU hit parity, and how often the previous 32-entry stack overflowed.
//!
//! `cargo run --release -p motion-sdk-render --features path-trace --example bvh_report`
//!
//! Each number is the median of several runs after a warm-up.
//! `MOTION_BVH_SIZES=1000,50000` limits the scene sizes; `WGPU_BACKEND`
//! picks the GPU (GPU columns read n/a without one).

#[path = "../benches/bvh_common/mod.rs"]
mod bvh_common;

use std::time::{Duration, Instant};

use glam::Vec3;
use motion_sdk_accel::baseline::Baseline;
use motion_sdk_accel::{synth, Bvh, FlatBvh, Hit, Quality, Ray};
use motion_sdk_render::bvh_compute::{GpuRaycaster, Query};
use motion_sdk_render::Gpu;

/// Median of `runs` timed runs after a warm-up; a warm-up slower than five
/// seconds (the previous traversal at 500k) is the measurement itself.
fn median(runs: usize, mut f: impl FnMut()) -> Duration {
    let start = Instant::now();
    f();
    let warm = start.elapsed();
    if warm > Duration::from_secs(5) {
        return warm;
    }
    let mut times: Vec<Duration> = (0..runs)
        .map(|_| {
            let start = Instant::now();
            f();
            start.elapsed()
        })
        .collect();
    times.sort();
    times[runs / 2]
}

fn one_thread<R: Send>(f: impl FnOnce() -> R + Send) -> R {
    rayon::ThreadPoolBuilder::new()
        .num_threads(1)
        .build()
        .unwrap()
        .install(f)
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1e3
}

fn mrays(n: usize, d: Duration) -> String {
    let m = n as f64 / d.as_secs_f64() / 1e6;
    if m < 0.001 {
        format!("{m:.1e}")
    } else if m < 0.1 {
        format!("{m:.4}")
    } else {
        format!("{m:.2}")
    }
}

struct Scene {
    n: usize,
    tris: Vec<[Vec3; 3]>,
    base: Baseline,
    wide: Bvh,
    flat: FlatBvh,
}

fn main() {
    let gpu = Gpu::shared().ok();
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    println!("## Machine\n");
    println!(
        "- logical cores: {cores} (rayon threads: {})",
        rayon::current_num_threads()
    );
    println!("- cpu: {}", cpu_name());
    match &gpu {
        Some(g) => {
            let info = g.adapter.get_info();
            println!(
                "- gpu: {} ({:?}, {:?})",
                info.name, info.backend, info.device_type
            );
        }
        None => println!("- gpu: none"),
    }

    let scenes: Vec<Scene> = bvh_common::sizes()
        .into_iter()
        .map(|n| {
            let tris = synth::scene(n, 1);
            Scene {
                n,
                base: Baseline::build(&tris),
                wide: Bvh::build(&tris, Quality::Balanced),
                flat: FlatBvh::build(&tris, Quality::Balanced),
                tris,
            }
        })
        .collect();

    println!("\n## Build (median of 5; ms, Mtris/s in brackets)\n");
    println!("| tris | before: binned SAH, 1 thread | PLOC BVH8, 1 thread | PLOC BVH8, {cores} threads | PLOC flat, {cores} threads |");
    println!("|---:|---:|---:|---:|---:|");
    for s in &scenes {
        let cell =
            |d: Duration| format!("{:.2} ({:.1})", ms(d), s.n as f64 / d.as_secs_f64() / 1e6);
        let base = median(5, || drop(Baseline::build(&s.tris)));
        let wide1 = median(5, || {
            one_thread(|| drop(Bvh::build(&s.tris, Quality::Balanced)))
        });
        let wide = median(5, || drop(Bvh::build(&s.tris, Quality::Balanced)));
        let flat = median(5, || drop(FlatBvh::build(&s.tris, Quality::Balanced)));
        println!(
            "| {} | {} | {} | {} | {} |",
            bvh_common::label(s.n),
            cell(base),
            cell(wide1),
            cell(wide),
            cell(flat)
        );
    }

    println!("\n## Memory (bytes per triangle: tree / tree + triangles as traversed)\n");
    println!("| tris | before: 48 B nodes | BVH8: 80 B nodes | flat stackless: 32 B nodes |");
    println!("|---:|---:|---:|---:|");
    for s in &scenes {
        let per = |tree: usize, tris: usize| {
            format!(
                "{:.1} / {:.1}",
                tree as f64 / s.n as f64,
                (tree + tris) as f64 / s.n as f64
            )
        };
        println!(
            "| {} | {} | {} | {} |",
            bvh_common::label(s.n),
            per(s.base.tree_bytes(), s.base.triangle_bytes()),
            per(s.wide.tree_bytes(), s.wide.triangle_bytes()),
            per(s.flat.tree_bytes(), s.flat.triangle_bytes()),
        );
    }

    println!(
        "\n## Tree quality ({} incoherent rays)\n",
        bvh_common::BASELINE_RAYS
    );
    println!("| tris | SAH cost before / flat | depth before / flat | nodes read per ray before / flat (mean, median) | before: rays overflowing the 32-entry stack | before: wrong closest hits |");
    println!("|---:|---:|---:|---:|---:|---:|");
    for s in &scenes {
        let rays = synth::random_rays(&s.tris, bvh_common::BASELINE_RAYS, 2);
        let (mut overflowed, mut wrong) = (0, 0);
        let (mut read_base, mut read_flat) = (Vec::new(), Vec::new());
        for r in &rays {
            let (hit, overflow) = s.base.closest(r);
            overflowed += overflow as usize;
            wrong += (hit.t != s.wide.closest(r).t) as usize;
            read_base.push(s.base.nodes_visited(r));
            read_flat.push(s.flat.nodes_visited(r));
        }
        println!(
            "| {} | {:.0} / {:.0} | {} / {} | {} / {} | {overflowed} | {wrong} |",
            bvh_common::label(s.n),
            s.base.sah_cost(),
            s.flat.sah_cost(),
            s.base.depth(),
            s.flat.depth(),
            mean_median(&mut read_base),
            mean_median(&mut read_flat),
        );
    }

    println!("\n## Ray throughput (Mrays/s, median of 5; 65,536 rays per batch; both before columns: median of 3 on {} rays spread over it)\n", bvh_common::BASELINE_RAYS);
    println!("| tris | rays | before: stack, 1 thread | BVH8, 1 thread | BVH8, {cores} threads | flat stackless, {cores} threads | before: GPU stack | after: GPU stackless |");
    println!("|---:|---|---:|---:|---:|---:|---:|---:|");
    for s in &scenes {
        let primary = synth::camera_rays(&s.tris, 256, 256);
        let random = synth::random_rays(&s.tris, 65_536, 2);
        let mut hits = vec![Hit::MISS; primary.len()];
        s.wide.closest_batch(&primary, &mut hits);
        let shadow = synth::shadow_rays(&primary, &hits);
        let (points, drop_len) = synth::support_points(&s.tris, 65_536, 3);
        let support: Vec<Ray> = points.iter().map(|&p| Ray::down(p, drop_len)).collect();
        let casters = gpu.as_ref().map(|g| {
            (
                bvh_common::baseline_raycaster(g, &s.base),
                GpuRaycaster::new(g, &s.flat),
            )
        });
        for (kind, rays, query) in [
            ("primary (closest)", &primary, Query::Closest),
            ("incoherent (closest)", &random, Query::Closest),
            ("shadow (any hit)", &shadow, Query::Occluded),
            ("support (down)", &support, Query::Closest),
        ] {
            let n = rays.len();
            let mut out = vec![Hit::MISS; n];
            let mut blocked = vec![false; n];
            let closest = query == Query::Closest;
            let sub = bvh_common::sample(rays);
            let base = median(3, || {
                for (r, o) in sub.iter().zip(out.iter_mut()) {
                    *o = if closest {
                        s.base.closest(r).0
                    } else if s.base.occluded(r) {
                        Hit {
                            prim: 0,
                            ..Hit::MISS
                        }
                    } else {
                        Hit::MISS
                    };
                }
            });
            let (wide1, wide) = if closest {
                (
                    median(5, || s.wide.closest_batch_seq(rays, &mut out)),
                    median(5, || s.wide.closest_batch(rays, &mut out)),
                )
            } else {
                (
                    median(5, || s.wide.occluded_batch_seq(rays, &mut blocked)),
                    median(5, || s.wide.occluded_batch(rays, &mut blocked)),
                )
            };
            let flat = if closest {
                median(5, || s.flat.closest_batch(rays, &mut out))
            } else {
                median(5, || s.flat.occluded_batch(rays, &mut blocked))
            };
            let (gpu_base, gpu_flat) = match (&gpu, &casters) {
                (Some(g), Some((b, f))) => {
                    let bb = b.batch(g, &sub);
                    let fb = f.batch(g, rays);
                    (
                        mrays(sub.len(), median(3, || b.dispatch(g, &bb, query))),
                        mrays(n, median(5, || f.dispatch(g, &fb, query))),
                    )
                }
                _ => ("n/a".into(), "n/a".into()),
            };
            println!(
                "| {} | {kind} | {} | {} | {} | {} | {gpu_base} | {gpu_flat} |",
                bvh_common::label(s.n),
                mrays(sub.len(), base),
                mrays(n, wide1),
                mrays(n, wide),
                mrays(n, flat),
            );
        }
    }

    if let Some(g) = &gpu {
        println!("\n## GPU stackless vs CPU reference (same flat tree)\n");
        println!("| tris | rays | hit/miss disagreements | different triangle, same t (shared edges) | max abs t difference |");
        println!("|---:|---:|---:|---:|---:|");
        for s in &scenes {
            let mut rays = synth::camera_rays(&s.tris, 256, 256);
            rays.extend(synth::random_rays(&s.tris, 65_536, 2));
            let got = GpuRaycaster::new(g, &s.flat).closest(g, &rays);
            let (mut flips, mut ties, mut dt) = (0, 0, 0f32);
            for (r, gh) in rays.iter().zip(&got) {
                let ch = s.flat.closest(r);
                if ch.is_hit() != gh.is_hit() {
                    flips += 1;
                } else if ch.is_hit() {
                    ties += (ch.prim != gh.prim) as usize;
                    dt = dt.max((ch.t - gh.t).abs());
                }
            }
            println!(
                "| {} | {} | {flips} | {ties} | {dt:.2e} |",
                bvh_common::label(s.n),
                rays.len()
            );
        }
    }
}

fn mean_median(v: &mut [usize]) -> String {
    v.sort_unstable();
    let mean = v.iter().sum::<usize>() as f64 / v.len().max(1) as f64;
    format!("{mean:.0}, {}", v.get(v.len() / 2).copied().unwrap_or(0))
}

fn cpu_name() -> String {
    std::fs::read_to_string("/proc/cpuinfo")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("model name"))
                .and_then(|l| l.split(':').nth(1))
                .map(|m| m.trim().to_string())
        })
        .unwrap_or_else(|| "unknown".into())
}
