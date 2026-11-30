//! Native micro-benchmarks: per-frame CPU work, command encoding, a full
//! headless frame, and patch-apply latency.
//!
//! `cargo bench -p motion-sdk-render` (set `WGPU_BACKEND` to pick a GPU).

use std::hint::black_box;

use criterion::{criterion_group, criterion_main, BatchSize, Criterion};
use motion_sdk_render::{RenderOptions, Renderer};
use motion_sdk_spec::{parse_patch, Scene, SceneStream};

fn example(name: &str) -> serde_json::Value {
    let path = format!("{}/../../examples/{name}.json", env!("CARGO_MANIFEST_DIR"));
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// 10,648 instanced cubes (one draw) plus 200 unique-geometry spheres.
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
    serde_json::json!({"camera": {"position": [0, 2, 14]}, "lighting": {"rig": "studio_soft"}, "nodes": nodes,
        "timeline": {"duration": 4, "tracks": {"spin": {"target": "cubes", "property": "rotation",
            "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 4, "value": [0, 360, 0]}]}}}})
}

fn renderer(value: &serde_json::Value) -> Option<(Scene, Renderer)> {
    let scene: Scene = serde_json::from_value(value.clone()).unwrap();
    match Renderer::new(&scene) {
        Ok(r) => Some((scene, r)),
        Err(e) => {
            eprintln!("skipping GPU benches: {e}");
            None
        }
    }
}

fn frame_benches(c: &mut Criterion) {
    let opts = RenderOptions::new(1080, 1080);
    let scenes = [
        ("viral-x-loop", example("viral-x-loop")),
        ("slide-hero", example("slide-hero")),
        ("stress-10k-instances", stress()),
    ];
    for (name, value) in &scenes {
        let Some((_, mut r)) = renderer(value) else {
            return;
        };
        r.prepare(0.0, opts);
        let mut t = 0.0;
        c.bench_function(&format!("prepare_cpu/{name}"), |b| {
            b.iter(|| {
                t = (t + 1.0 / 60.0) % 6.0;
                black_box(r.prepare_cpu(black_box(t), opts))
            })
        });
        // Command recording only (the prepared frame is re-encoded; queued
        // uploads would pile up without submits, so they are excluded).
        r.prepare(1.0, opts);
        c.bench_function(&format!("encode/{name}"), |b| {
            b.iter(|| black_box(r.encode_commands()))
        });
        let stats = r.stats();
        eprintln!("{name}: {stats:?}");
    }
    // End-to-end headless frame (GPU + readback); dominated by the rasterizer.
    let mut group = c.benchmark_group("render_png");
    group.sample_size(10);
    let Some((_, mut r)) = renderer(&scenes[0].1) else {
        return;
    };
    group.bench_function("viral-x-loop/540x540", |b| {
        b.iter(|| black_box(r.render(1.5, RenderOptions::new(540, 540)).unwrap()))
    });
    group.finish();
}

fn patch_benches(c: &mut Criterion) {
    let value = example("viral-x-loop");
    let patch = |i: u32| {
        parse_patch(&format!(
            r#"[{{"op":"replace","path":"/nodes/knot/transform/position","value":[{}, 0, 0]}}]"#,
            i % 7
        ))
        .unwrap()
    };
    c.bench_function("patch_apply/stream", |b| {
        let mut stream = SceneStream::from_value(&value).unwrap();
        let mut i = 0;
        b.iter_batched(
            || {
                i += 1;
                patch(i)
            },
            |p| black_box(stream.apply(&p).unwrap()),
            BatchSize::SmallInput,
        )
    });
    let Some((_, mut r)) = renderer(&value) else {
        return;
    };
    let opts = RenderOptions::new(1080, 1080);
    r.prepare(0.0, opts);
    c.bench_function("patch_apply/stream+sync+prepare", |b| {
        let mut stream = SceneStream::from_value(&value).unwrap();
        let mut i = 0;
        b.iter_batched(
            || {
                i += 1;
                patch(i)
            },
            |p| {
                let applied = stream.apply(&p).unwrap();
                r.sync(stream.scene(), &applied.changes);
                black_box(r.prepare_cpu(1.0, opts))
            },
            BatchSize::SmallInput,
        )
    });
}

criterion_group!(benches, frame_benches, patch_benches);
criterion_main!(benches);
