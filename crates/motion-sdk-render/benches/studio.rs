//! Studio 4-view sheet latency, scene already collected and uploaded:
//! one render pass with four viewports against four separate passes into
//! four textures (stitched on the CPU), and the software fallback. Each
//! GPU sample includes submission, readback and labels.
//!
//! `cargo bench -p motion-sdk-render --bench studio` (set `WGPU_BACKEND` to
//! pick a GPU).

use std::hint::black_box;

use criterion::{criterion_group, criterion_main, Criterion};
use motion_sdk_render::studio::{self, SceneMeshes, Strategy, StudioOptions, StudioRenderer};
use motion_sdk_render::Gpu;
use motion_sdk_spec::Scene;

/// A handful of props on a floor (tests/studio.rs uses the same set).
fn props() -> serde_json::Value {
    serde_json::json!({
      "materials": {"red": {"color": "#d83a2e"}, "teal": {"color": "#2a9d8f", "metalness": 0.6}},
      "nodes": {
        "floor": {"mesh": {"geometry": {"plane": {"size": [6, 6]}}}, "transform": {"rotation": [-90, 0, 0]}},
        "box": {"mesh": {"geometry": {"box": {}}, "material": "red"}, "transform": {"position": [-1, 0.5, 0], "rotation": [0, 30, 0]}},
        "ball": {"mesh": {"geometry": {"sphere": {"radius": 0.6}}, "material": "teal"}, "transform": {"position": [1, 0.6, 0.3]}},
        "ring": {"mesh": {"geometry": {"torus": {}}}, "transform": {"position": [0, 1.6, -0.6], "rotation": [90, 0, 0], "scale": [0.6, 0.6, 0.6]}},
        "posts": {"mesh": {"geometry": {"cylinder": {}}, "instances": {"grid": {"count": [3, 1, 1], "spacing": [1.5, 1, 1]}}}, "transform": {"position": [0, 0.5, -1.8], "scale": [0.2, 1, 0.2]}}
      }
    })
}

/// 10,648 instanced cubes plus 200 spheres (the `frame` bench's stress
/// scene, without its camera and lights).
fn stress() -> serde_json::Value {
    let mut nodes = serde_json::Map::new();
    nodes.insert(
        "cubes".into(),
        serde_json::json!({"mesh": {"geometry": {"box": {"size": [0.1, 0.1, 0.1]}}, "material": "preset:glossy_plastic",
            "instances": {"grid": {"count": [22, 22, 22], "spacing": [0.3, 0.3, 0.3]}}}}),
    );
    for i in 0..200 {
        let a = i as f32 * 0.31;
        nodes.insert(
            format!("s{i}"),
            serde_json::json!({"transform": {"position": [a.cos() * 6.0, (i as f32 * 0.07) - 7.0, a.sin() * 6.0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.2}}, "material": if i % 2 == 0 { "preset:chrome" } else { "preset:gold" }}}),
        );
    }
    serde_json::json!({ "nodes": nodes })
}

fn bench(c: &mut Criterion) {
    let gpu = match Gpu::shared() {
        Ok(g) => {
            eprintln!("studio bench on {}", g.describe());
            Some(g)
        }
        Err(e) => {
            eprintln!("no GPU ({e}); software fallback only");
            None
        }
    };
    for (name, json) in [("props", props()), ("stress", stress())] {
        let scene: Scene = serde_json::from_value(json).unwrap();
        let meshes = SceneMeshes::collect(&scene, 0.0, None);
        c.bench_function(&format!("studio/{name}/collect"), |b| {
            b.iter(|| SceneMeshes::collect(black_box(&scene), 0.0, None))
        });
        let mut r = gpu.clone().map(|g| {
            let mut r = StudioRenderer::new(g, 4);
            r.upload(&meshes);
            r
        });
        for size in [512u32, 1024] {
            let opts = StudioOptions {
                width: size,
                height: size,
                ..Default::default()
            };
            let views = studio::views(&meshes, &opts);
            let mut g = c.benchmark_group(format!(
                "studio/{name}_{}k_tris/{size}px",
                meshes.triangles() / 1000
            ));
            g.sample_size(20);
            if let Some(r) = r.as_mut() {
                for (label, strategy) in [
                    ("gpu_single_pass", Strategy::SinglePass),
                    ("gpu_four_passes", Strategy::SeparatePasses),
                ] {
                    g.bench_function(label, |b| {
                        b.iter(|| r.render(black_box(&views), &opts, strategy).unwrap())
                    });
                }
            }
            g.bench_function("cpu_fallback", |b| {
                b.iter(|| studio::cpu::render(black_box(&meshes), &views, &opts))
            });
            g.finish();
        }
    }
}

criterion_group!(benches, bench);
criterion_main!(benches);
