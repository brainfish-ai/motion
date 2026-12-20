//! Self-check latency: Tier 1 (mesh topology) and Tier 2 (placement and
//! camera) on generated small, medium and large scenes, on one thread and on
//! the whole pool. Prints median and p95 in milliseconds.
//!
//! `cargo bench -p motion-sdk-verify --bench selfcheck [-- --runs 50]`

use std::time::Instant;

use motion_sdk_spec::{Geometry, Scene};
use motion_sdk_verify::{
    analyze_meshes, self_check_with, MeshAnalysis, SelfCheckOptions, SelfCheckReport, TriangleMesh,
};
use serde_json::{json, Map, Value};

fn uv_sphere(radius: f32, segments: u32) -> TriangleMesh {
    let lon = segments.max(3);
    let lat = (segments / 2).max(2);
    let mut positions = vec![[0.0, radius, 0.0]];
    for i in 1..lat {
        let theta = std::f32::consts::PI * i as f32 / lat as f32;
        for j in 0..lon {
            let phi = std::f32::consts::TAU * j as f32 / lon as f32;
            positions.push([
                radius * theta.sin() * phi.cos(),
                radius * theta.cos(),
                radius * theta.sin() * phi.sin(),
            ]);
        }
    }
    positions.push([0.0, -radius, 0.0]);
    let bottom = positions.len() as u32 - 1;
    let ring = |i: u32, j: u32| 1 + (i - 1) * lon + j % lon;
    let mut indices = Vec::new();
    for j in 0..lon {
        indices.extend([0, ring(1, j + 1), ring(1, j)]);
        indices.extend([bottom, ring(lat - 1, j), ring(lat - 1, j + 1)]);
    }
    for i in 1..lat - 1 {
        for j in 0..lon {
            let (a, b, c, d) = (
                ring(i, j),
                ring(i, j + 1),
                ring(i + 1, j),
                ring(i + 1, j + 1),
            );
            indices.extend([a, b, c, b, d, c]);
        }
    }
    TriangleMesh { positions, indices }
}

fn cuboid(size: [f32; 3]) -> TriangleMesh {
    let h = size.map(|s| s / 2.0);
    let positions = (0..8)
        .map(|i| {
            [
                if i & 1 == 0 { -h[0] } else { h[0] },
                if i & 2 == 0 { -h[1] } else { h[1] },
                if i & 4 == 0 { -h[2] } else { h[2] },
            ]
        })
        .collect();
    #[rustfmt::skip]
    let indices = vec![
        0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4,
        2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5,
    ];
    TriangleMesh { positions, indices }
}

fn meshes(g: &Geometry) -> Result<TriangleMesh, String> {
    match g {
        Geometry::Box { size } => Ok(cuboid(*size)),
        Geometry::Sphere {
            radius, segments, ..
        } => Ok(uv_sphere(*radius, *segments)),
        _ => Err("not generated".into()),
    }
}

/// `parts` props in a grid on a floor, `distinct` of them with their own
/// sphere (so Tier 1 has that many meshes to analyse), with a few floating
/// and a few overlapping so Tier 2 has work to report.
fn scene(parts: usize, distinct: usize, segments: u32) -> Scene {
    let side = (parts as f32).sqrt().ceil() as usize;
    let span = side as f32 * 1.5;
    let mut nodes = Map::new();
    nodes.insert(
        "floor".into(),
        json!({"mesh": {"geometry": {"box": {"size": [span + 4.0, 0.2, span + 4.0]}}},
               "transform": {"position": [0, -0.1, 0]}}),
    );
    for i in 0..parts {
        let (x, z) = (
            (i % side) as f32 * 1.5 - span / 2.0,
            (i / side) as f32 * 1.5 - span / 2.0,
        );
        let lift = if i % 17 == 3 { 0.2 } else { 0.0 };
        let x = if i % 23 == 5 { x - 0.9 } else { x };
        let node = if i < distinct {
            let r = 0.4 + (i % 97) as f32 * 0.001 + (i / 97) as f32 * 0.0001;
            json!({"mesh": {"geometry": {"sphere": {"radius": r, "segments": segments}}},
                   "transform": {"position": [x, r + lift, z]}})
        } else {
            json!({"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}},
                   "transform": {"position": [x, 0.5 + lift, z]}})
        };
        nodes.insert(format!("p{i}"), node);
    }
    let d = span * 0.9 + 4.0;
    serde_json::from_value(json!({
        "camera": {"position": [0, d * 0.7, d], "target": [0, 0, 0], "fov": 45},
        "ground": {"y": 0},
        "nodes": Value::Object(nodes),
    }))
    .expect("bench scene")
}

fn time<T>(runs: usize, mut f: impl FnMut() -> T) -> (f64, f64) {
    let _ = f();
    let mut ms: Vec<f64> = (0..runs)
        .map(|_| {
            let start = Instant::now();
            std::hint::black_box(f());
            start.elapsed().as_secs_f64() * 1e3
        })
        .collect();
    ms.sort_by(f64::total_cmp);
    let at = |q: f64| ms[((ms.len() - 1) as f64 * q).round() as usize];
    (at(0.5), at(0.95))
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let runs = args
        .iter()
        .position(|a| a == "--runs")
        .and_then(|i| args.get(i + 1))
        .and_then(|n| n.parse().ok())
        .unwrap_or(30usize);
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    let one = rayon::ThreadPoolBuilder::new()
        .num_threads(1)
        .build()
        .unwrap();
    let all = rayon::ThreadPoolBuilder::new()
        .num_threads(cores)
        .build()
        .unwrap();
    let opts = SelfCheckOptions::default();

    println!("{cores} cores, {runs} runs each (median / p95 ms)\n");
    println!("| case | parts | meshes | triangles | threads | tier | median | p95 |");
    println!("| --- | ---: | ---: | ---: | ---: | --- | ---: | ---: |");
    let row = |name: &str, s: &Scene, a: &MeshAnalysis, r: &SelfCheckReport| {
        let tris: usize = r
            .parts
            .iter()
            .filter_map(|p| p.mesh.as_ref())
            .map(|m| m.triangles as usize)
            .sum();
        for (threads, pool) in [(1, &one), (cores, &all)] {
            let t1 = pool.install(|| time(runs, || analyze_meshes(s, &meshes)));
            let t2 = pool.install(|| time(runs, || self_check_with(s, a, &opts)));
            for (tier, (med, p95)) in [("1 topology", t1), ("2 spatial + camera", t2)] {
                println!(
                    "| {name} | {} | {} | {tris} | {threads} | {tier} | {med:.3} | {p95:.3} |",
                    r.parts.len(),
                    a.len(),
                );
            }
        }
    };
    for (name, parts, distinct, segments) in [
        ("small", 12, 4, 24),
        ("medium", 300, 100, 32),
        ("large", 3000, 600, 48),
    ] {
        let s = scene(parts, distinct, segments);
        let a = analyze_meshes(&s, &meshes);
        let r = self_check_with(&s, &a, &opts);
        assert!(r.summary.errors + r.summary.warnings > 0 || name == "small");
        row(name, &s, &a, &r);
    }
    for segments in [32, 128] {
        let s = scene(1, 1, segments);
        let a = analyze_meshes(&s, &meshes);
        let r = self_check_with(&s, &a, &opts);
        row(&format!("one sphere/{segments}"), &s, &a, &r);
    }
}
