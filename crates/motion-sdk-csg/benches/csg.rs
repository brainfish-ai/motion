//! Criterion suite: the 32-part CAD-style suite (whole suite and per part)
//! and the dense, coplanar and N-ary stress meshes, each run sequentially,
//! in parallel and, where it finishes in reasonable time, through the BSP
//! baseline (the Rust port of `packages/scene/src/model/csg.ts`).
//!
//! ```text
//! cargo bench -p motion-sdk-csg --bench csg
//! cargo bench -p motion-sdk-csg --bench csg -- stress/   # one group
//! ```
//!
//! `examples/csg_report.rs` prints the same scenes as tables with the
//! watertight check, totals and geomeans.

#[path = "support/scenes.rs"]
mod scenes;

use criterion::{BenchmarkId, Criterion};
use motion_sdk_csg::{Options, Parallelism};
use std::hint::black_box;
use std::time::Duration;

/// Stress cases the BSP baseline finishes in well under a second.
const BSP_STRESS: &[&str] = &["coplanar boxes 10k", "64-way difference (flush)"];

fn modes() -> [(&'static str, Options); 2] {
    [
        (
            "sequential",
            Options {
                parallelism: Parallelism::Sequential,
                ..Options::default()
            },
        ),
        ("parallel", Options::default()),
    ]
}

fn cad(c: &mut Criterion) {
    let suite = scenes::cad_suite();
    let mut g = c.benchmark_group("cad-suite");
    g.sample_size(10).measurement_time(Duration::from_secs(4));
    for (mode, opts) in modes() {
        g.bench_function(mode, |b| {
            b.iter(|| {
                for case in &suite {
                    black_box(case.expr.eval(&opts));
                }
            })
        });
    }
    g.bench_function("bsp", |b| {
        b.iter(|| {
            for case in &suite {
                black_box(case.expr.eval_bsp());
            }
        })
    });
    g.finish();

    let mut g = c.benchmark_group("cad");
    g.sample_size(10).measurement_time(Duration::from_secs(1));
    for case in &suite {
        for (mode, opts) in modes() {
            g.bench_with_input(BenchmarkId::new(mode, &case.name), &case.expr, |b, e| {
                b.iter(|| black_box(e.eval(&opts)))
            });
        }
        g.bench_with_input(BenchmarkId::new("bsp", &case.name), &case.expr, |b, e| {
            b.iter(|| black_box(e.eval_bsp()))
        });
    }
    g.finish();
}

fn stress(c: &mut Criterion) {
    let mut g = c.benchmark_group("stress");
    g.sample_size(10).measurement_time(Duration::from_secs(3));
    for case in scenes::stress() {
        for (mode, opts) in modes() {
            g.bench_with_input(BenchmarkId::new(mode, &case.name), &case.expr, |b, e| {
                b.iter(|| black_box(e.eval(&opts)))
            });
        }
        if BSP_STRESS.contains(&case.name.as_str()) {
            g.bench_with_input(BenchmarkId::new("bsp", &case.name), &case.expr, |b, e| {
                b.iter(|| black_box(e.eval_bsp()))
            });
        }
    }
    g.finish();
}

fn main() {
    // The BSP baseline recurses once per tree level.
    std::thread::Builder::new()
        .stack_size(1 << 30)
        .spawn(|| {
            let mut c = Criterion::default().configure_from_args();
            cad(&mut c);
            stress(&mut c);
            c.final_summary();
        })
        .expect("bench thread")
        .join()
        .expect("benches");
}
