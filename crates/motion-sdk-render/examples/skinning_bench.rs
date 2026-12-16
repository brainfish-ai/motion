//! Skinning benchmark: N clip-playing characters rendered headless, posed
//! on the CPU and then on the GPU (the compute pre-pass).
//!
//! ```text
//! WGPU_BACKEND=vulkan cargo run --release -p motion-sdk-render --example skinning_bench -- \
//!     [model.glb] [--clip library:walk] [--counts 1,8,32,64,128] [--frames 60] [--warmup 10] \
//!     [--size 1920x1080] [--png frame.png]
//! ```
//!
//! Per N it reports the mean wall time of a whole frame (prepare, encode,
//! submit, wait for the GPU), CPU and GPU frames interleaved, and
//! estimates the CPU time of pose + upload as `prepare` minus that of the
//! same characters standing still (no per-frame posing at all).

use std::time::{Duration, Instant};

use motion_sdk_render::model::Model;
use motion_sdk_render::{Gpu, Output, RenderOptions, Renderer};
use motion_sdk_spec::Scene;
use serde_json::json;

const SRC: &str = "character.glb";

struct Args {
    model: String,
    clip: Option<String>,
    counts: Vec<usize>,
    frames: usize,
    warmup: usize,
    size: (u32, u32),
    png: Option<String>,
}

fn args() -> Args {
    let mut a = Args {
        model: concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../examples/assets/characters/mannequin.glb"
        )
        .into(),
        clip: None,
        counts: vec![1, 8, 32, 64, 128],
        frames: 60,
        warmup: 10,
        size: (1920, 1080),
        png: None,
    };
    let mut it = std::env::args().skip(1);
    while let Some(arg) = it.next() {
        let mut value = || it.next().unwrap_or_else(|| panic!("{arg} needs a value"));
        match arg.as_str() {
            "--clip" => a.clip = Some(value()),
            "--counts" => {
                a.counts = value()
                    .split(',')
                    .map(|n| n.trim().parse().expect("--counts 1,8,32"))
                    .collect()
            }
            "--frames" => a.frames = value().parse().expect("--frames 60"),
            "--warmup" => a.warmup = value().parse().expect("--warmup 10"),
            "--size" => {
                let v = value();
                let (w, h) = v.split_once('x').expect("--size 1920x1080");
                a.size = (w.parse().expect("width"), h.parse().expect("height"));
            }
            "--png" => a.png = Some(value()),
            _ if arg.starts_with("--") => panic!("unknown option {arg}"),
            _ => a.model = arg,
        }
    }
    a
}

/// `n` characters on a grid, each playing `clip` from its own offset (so
/// no two share a pose), or standing still when `clip` is `None`.
fn scene(n: usize, clip: Option<&str>) -> Scene {
    let cols = (n as f32).sqrt().ceil().max(1.0) as usize;
    let rows = n.div_ceil(cols);
    let gap = 1.3;
    let mut nodes = serde_json::Map::new();
    for i in 0..n {
        let (c, r) = (i % cols, i / cols);
        let x = (c as f32 - (cols - 1) as f32 * 0.5) * gap;
        let z = -(r as f32) * gap;
        let mut model = json!({"src": SRC, "fit": 1.8});
        if let Some(clip) = clip {
            model["animation"] = json!({"clip": clip, "loop": true, "offset": i as f32 * 0.37});
        }
        nodes.insert(
            format!("c{i}"),
            json!({"transform": {"position": [x, 0, z]},
                "mesh": {"geometry": {"model": model}, "material": "clay"}}),
        );
    }
    let width = cols as f32 * gap;
    let depth = rows as f32 * gap;
    nodes.insert(
        "floor".into(),
        json!({"transform": {"position": [0, -0.05, -depth * 0.5 + gap * 0.5]},
            "mesh": {"geometry": {"box": {"size": [width + 2.0, 0.1, depth + 2.0]}}, "material": "floor"}}),
    );
    let reach = width.max(depth).max(2.0);
    serde_json::from_value(json!({
        "camera": {"position": [0, 1.2 + reach * 0.45, reach * 1.1 + 1.5],
            "target": [0, 0.9, -depth * 0.4], "fov": 40},
        "environment": {"background": {"solid": "#1d2024"}},
        "lighting": {"rig": "studio_soft"},
        "materials": {
            "clay": {"color": "#d9a066", "roughness": 0.55},
            "floor": {"color": "#8a8f98", "roughness": 0.9}
        },
        "nodes": nodes,
        "timeline": {"duration": 60}
    }))
    .expect("bench scene")
}

#[derive(Default, Clone, Copy)]
struct Timing {
    frame: Duration,
    prepare: Duration,
}

/// One frame at `t`: (whole frame, prepare alone).
fn frame(r: &mut Renderer, t: f64, opts: RenderOptions) -> Timing {
    let start = Instant::now();
    r.prepare(t, opts);
    let prepared = Instant::now();
    let commands = r.encode_commands();
    let gpu = r.gpu().clone();
    gpu.queue.submit(Some(commands));
    gpu.device
        .poll(motion_sdk_render::wgpu::PollType::Wait {
            submission_index: None,
            timeout: None,
        })
        .expect("poll");
    Timing {
        frame: start.elapsed(),
        prepare: prepared - start,
    }
}

/// Mean timings over `frames` frames after `warmup`, for each mode in
/// `modes` (GPU skinning off / on). Modes alternate frame by frame, in
/// turn order, so drift in the machine's speed hits them alike.
fn run(
    r: &mut Renderer,
    opts: RenderOptions,
    (warmup, frames): (usize, usize),
    modes: &[bool],
) -> Vec<Timing> {
    let mut total = vec![Timing::default(); modes.len()];
    for k in 0..warmup + frames {
        let t = k as f64 / 30.0;
        for j in 0..modes.len() {
            let m = (j + k) % modes.len();
            r.set_gpu_skinning(modes[m]);
            let f = frame(r, t, opts);
            if k >= warmup {
                total[m].frame += f.frame;
                total[m].prepare += f.prepare;
            }
        }
    }
    let n = frames.max(1) as u32;
    total
        .iter()
        .map(|t| Timing {
            frame: t.frame / n,
            prepare: t.prepare / n,
        })
        .collect()
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1e3
}

fn main() {
    let a = args();
    let bytes = std::fs::read(&a.model).unwrap_or_else(|e| panic!("{}: {e}", a.model));
    let model = Model::parse(&bytes, &mut |uri| Err(format!("{uri}: use a .glb")))
        .unwrap_or_else(|e| panic!("{}: {e}", a.model));
    let clip = a
        .clip
        .clone()
        .or_else(|| {
            let names = model.clip_names();
            names
                .iter()
                .find(|n| **n == "Walk_Loop")
                .or_else(|| names.iter().find(|n| n.contains("Walk")))
                .or(names.first())
                .map(|n| n.to_string())
        })
        .unwrap_or_else(|| "library:walk".into());
    let gpu = Gpu::new().expect("a GPU adapter");
    let opts = RenderOptions::new(a.size.0, a.size.1);
    let rest = model.select(None, None);
    println!("adapter: {}", gpu.describe());
    println!(
        "cpu cores: {}",
        std::thread::available_parallelism().map_or(0, |n| n.get())
    );
    println!(
        "model: {} ({} vertices, {} triangles, {} clips), clip `{clip}`",
        a.model,
        rest.vertices.len(),
        model.triangle_count(),
        model.clip_names().len()
    );
    println!(
        "{}x{}, {} frames after {} warm-up\n",
        a.size.0, a.size.1, a.frames, a.warmup
    );
    println!("| N | CPU skinning ms/frame | GPU skinning ms/frame | speedup | CPU pose+upload ms | GPU pose+upload ms |");
    println!("|---:|---:|---:|---:|---:|---:|");
    for &n in &a.counts {
        let make = |clip: Option<&str>| {
            let s = scene(n, clip);
            let mut r = Renderer::with_gpu(gpu.clone(), &s, Output::Headless);
            r.insert_model(&s, SRC, model.clone());
            r
        };
        let still = run(
            &mut make(None),
            opts,
            (a.warmup.min(3), a.frames.min(20)),
            &[false],
        )[0];
        let mut r = make(Some(&clip));
        let on_gpu = r.gpu_skinning();
        let modes: &[bool] = if on_gpu { &[false, true] } else { &[false] };
        let t = run(&mut r, opts, (a.warmup, a.frames), modes);
        let (cpu, gpu_t) = (t[0], *t.last().unwrap_or(&t[0]));
        r.set_gpu_skinning(true);
        if n == a.counts[0] && on_gpu {
            let frame = r.render(1.0, opts).expect("render");
            r.set_gpu_skinning(false);
            let reference = r.render(1.0, opts).expect("render");
            if let Some(d) = frame.diff(&reference) {
                eprintln!(
                    "N = {n}, GPU vs CPU pixels: mean {:.4}, max {}, outliers {:.5}",
                    d.mean, d.max, d.outliers
                );
            }
            if let Some(path) = &a.png {
                frame.save_png(path).expect("png");
            }
        }
        let posing = |t: Timing| ms(t.prepare.saturating_sub(still.prepare));
        println!(
            "| {n} | {:.2} | {} | {} | {:.2} | {} |",
            ms(cpu.frame),
            if on_gpu {
                format!("{:.2}", ms(gpu_t.frame))
            } else {
                "n/a (no compute)".into()
            },
            if on_gpu {
                format!(
                    "{:.2}x",
                    cpu.frame.as_secs_f64() / gpu_t.frame.as_secs_f64()
                )
            } else {
                "-".into()
            },
            posing(cpu),
            if on_gpu {
                format!("{:.2}", posing(gpu_t))
            } else {
                "-".into()
            },
        );
    }
}
