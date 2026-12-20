//! `motion-sdk glb` (the evaluated scene as a binary glTF) and
//! `motion-sdk studio` (a 2x2 front / right / top / 3/4 inspection sheet).

use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant};

use motion_sdk_export::glb::{self, WriteOptions};
use motion_sdk_render::studio::{self, SceneMeshes, Strategy, StudioOptions, StudioRenderer};
use motion_sdk_render::{Gpu, Image};
use motion_sdk_spec::{validate_str, Mode, Scene};
use serde_json::json;

use crate::BoxError;

#[derive(clap::Args)]
pub struct GlbArgs {
    scene: PathBuf,
    /// Evaluate the timeline at this time in seconds.
    #[arg(long, short = 't', default_value_t = 0.0)]
    t: f64,
    /// Output file. Default: `<scene>.glb` next to the scene.
    #[arg(long, short = 'o')]
    output: Option<PathBuf>,
    /// Writer threads (0: all cores). The bytes are the same for any count.
    #[arg(long, default_value_t = 0)]
    threads: usize,
    /// Also time N more writes of the same document and report them.
    #[arg(long, value_name = "N")]
    bench: Option<u32>,
    /// Print the summary (and timings) as JSON.
    #[arg(long)]
    json: bool,
}

#[derive(clap::Args)]
pub struct StudioArgs {
    scene: PathBuf,
    /// Evaluate the timeline at this time in seconds.
    #[arg(long, short = 't', default_value_t = 0.0)]
    t: f64,
    /// Output PNG. Default: `<scene>-studio.png` next to the scene.
    #[arg(long, short = 'o')]
    output: Option<PathBuf>,
    /// Sheet width in pixels (all four views).
    #[arg(long, default_value_t = 1024)]
    width: u32,
    /// Sheet height in pixels.
    #[arg(long, default_value_t = 1024)]
    height: u32,
    /// Pixels between the views.
    #[arg(long, default_value_t = 2)]
    gutter: u32,
    /// Leave out the view names.
    #[arg(long)]
    no_labels: bool,
    /// Use the software renderer even when a GPU is available.
    #[arg(long)]
    cpu: bool,
    /// GPU strategy: single (one pass, four viewports) or separate (four
    /// passes and textures, stitched on the CPU).
    #[arg(long, default_value = "single", value_parser = ["single", "separate"])]
    strategy: String,
    /// GPU samples per pixel (1 or 4).
    #[arg(long, default_value_t = 4)]
    msaa: u32,
    /// Also time N more sheets and report them.
    #[arg(long, value_name = "N")]
    bench: Option<u32>,
    /// With --bench: time the single pass, the four separate passes and the
    /// software renderer on the same views.
    #[arg(long, requires = "bench")]
    compare: bool,
    /// Print the summary (and timings) as JSON.
    #[arg(long)]
    json: bool,
}

fn load(path: &Path, t: f64) -> Result<(SceneMeshes, Duration), BoxError> {
    let text = crate::read_scene(path)?;
    let v = validate_str(&text, Mode::Final);
    let Some(scene) = v.renderable() else {
        let errors: Vec<String> = v.report.errors().map(|i| i.to_string()).collect();
        return Err(errors.join("\n").into());
    };
    let scene: &Scene = scene;
    let base = path.parent().unwrap_or(Path::new("."));
    let start = Instant::now();
    let meshes = SceneMeshes::collect(scene, t, Some(base));
    let took = start.elapsed();
    for w in &meshes.warnings {
        eprintln!("warning: {w}");
    }
    Ok((meshes, took))
}

fn default_output(scene: &Path, suffix: &str) -> PathBuf {
    let stem = scene
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("scene");
    scene.with_file_name(format!("{stem}{suffix}"))
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1e3
}

/// Median and minimum of `n` runs of `f` after one warm-up run.
fn time(n: u32, mut f: impl FnMut()) -> (f64, f64) {
    f();
    let mut v: Vec<f64> = (0..n.max(1))
        .map(|_| {
            let s = Instant::now();
            f();
            ms(s.elapsed())
        })
        .collect();
    v.sort_by(f64::total_cmp);
    (v[v.len() / 2], v[0])
}

pub fn glb(args: GlbArgs) -> Result<ExitCode, BoxError> {
    let (meshes, collect) = load(&args.scene, args.t)?;
    let doc = glb::scene_document(&meshes);
    let opts = WriteOptions {
        threads: args.threads,
    };
    let start = Instant::now();
    let bytes = glb::write_with(&doc, opts)?;
    let write = start.elapsed();
    let out = args
        .output
        .unwrap_or_else(|| default_output(&args.scene, ".glb"));
    std::fs::write(&out, &bytes)?;
    let tris = meshes.triangles();
    let unique: usize = meshes.meshes.iter().map(|m| m.triangles.len()).sum();
    let mut summary = json!({
        "output": out.display().to_string(),
        "bytes": bytes.len(),
        "nodes": doc.nodes.len(),
        "meshes": doc.meshes.len(),
        "materials": doc.materials.len(),
        "triangles_drawn": tris,
        "triangles_written": unique,
        "collect_ms": ms(collect),
        "write_ms": ms(write),
    });
    if let Some(n) = args.bench {
        let (median, min) = time(n, || {
            std::hint::black_box(glb::write_with(&doc, opts).unwrap());
        });
        summary["bench"] = json!({
            "runs": n,
            "write_median_ms": median,
            "write_min_ms": min,
            "mb_per_s": bytes.len() as f64 / 1e6 / (median / 1e3),
            "mtris_per_s": unique as f64 / 1e6 / (median / 1e3),
        });
    }
    if args.json {
        println!("{}", serde_json::to_string_pretty(&summary)?);
    } else {
        println!(
            "wrote {} ({} bytes: {} nodes, {} meshes, {} triangles) in {:.2} ms (+{:.2} ms collecting)",
            out.display(),
            bytes.len(),
            doc.nodes.len(),
            doc.meshes.len(),
            unique,
            ms(write),
            ms(collect)
        );
        if let Some(b) = summary.get("bench") {
            println!(
                "write over {} runs: median {:.3} ms, min {:.3} ms, {:.0} MB/s, {:.1} Mtris/s",
                b["runs"], b["write_median_ms"], b["write_min_ms"], b["mb_per_s"], b["mtris_per_s"]
            );
        }
    }
    Ok(ExitCode::SUCCESS)
}

pub fn studio(args: StudioArgs) -> Result<ExitCode, BoxError> {
    if !(16..=8192).contains(&args.width) || !(16..=8192).contains(&args.height) {
        return Err("--width and --height take 16 to 8192 pixels".into());
    }
    let (meshes, collect) = load(&args.scene, args.t)?;
    let opts = StudioOptions {
        width: args.width,
        height: args.height,
        gutter: args.gutter,
        labels: !args.no_labels,
    };
    let views = studio::views(&meshes, &opts);
    let strategy = match args.strategy.as_str() {
        "separate" => Strategy::SeparatePasses,
        _ => Strategy::SinglePass,
    };
    let mut gpu = None;
    if !args.cpu {
        match Gpu::new() {
            Ok(g) => {
                let start = Instant::now();
                let mut r = StudioRenderer::new(g, args.msaa);
                r.upload(&meshes);
                gpu = Some((r, start.elapsed()));
            }
            Err(e) => eprintln!("no GPU ({e}); using the software renderer"),
        }
    }
    let start = Instant::now();
    let img: Image = match gpu.as_mut() {
        Some((r, _)) => r.render(&views, &opts, strategy)?,
        None => studio::cpu::render(&meshes, &views, &opts),
    };
    let first = start.elapsed();
    let out = args
        .output
        .unwrap_or_else(|| default_output(&args.scene, "-studio.png"));
    img.save_png(&out)?;

    let backend = match &gpu {
        Some((r, _)) => format!("{} x{} MSAA", r.gpu().describe(), r.samples()),
        None => "software".to_string(),
    };
    let mut summary = json!({
        "output": out.display().to_string(),
        "width": opts.width,
        "height": opts.height,
        "backend": backend,
        "strategy": if gpu.is_some() { args.strategy.as_str() } else { "cpu" },
        "draws": meshes.draws.len(),
        "triangles": meshes.triangles(),
        "collect_ms": ms(collect),
        "upload_ms": gpu.as_ref().map(|(_, d)| ms(*d)),
        "first_sheet_ms": ms(first),
    });
    if let Some(n) = args.bench {
        let mut runs = serde_json::Map::new();
        let mut record = |name: &str, (median, min): (f64, f64)| {
            runs.insert(name.into(), json!({ "median_ms": median, "min_ms": min }));
        };
        match gpu.as_mut() {
            Some((r, _)) if args.compare => {
                record(
                    "gpu_single_pass",
                    time(n, || {
                        r.render(&views, &opts, Strategy::SinglePass).unwrap();
                    }),
                );
                record(
                    "gpu_four_passes",
                    time(n, || {
                        r.render(&views, &opts, Strategy::SeparatePasses).unwrap();
                    }),
                );
            }
            Some((r, _)) => record(
                if strategy == Strategy::SinglePass {
                    "gpu_single_pass"
                } else {
                    "gpu_four_passes"
                },
                time(n, || {
                    r.render(&views, &opts, strategy).unwrap();
                }),
            ),
            None => {}
        }
        if gpu.is_none() || args.compare {
            record(
                "cpu_fallback",
                time(n, || {
                    std::hint::black_box(studio::cpu::render(&meshes, &views, &opts));
                }),
            );
        }
        summary["bench"] = json!({ "runs": n, "sheet": runs });
    }
    if args.json {
        println!("{}", serde_json::to_string_pretty(&summary)?);
    } else {
        println!(
            "wrote {} ({}x{}, {} triangles, {}) in {:.2} ms (+{:.2} ms collecting)",
            out.display(),
            opts.width,
            opts.height,
            meshes.triangles(),
            summary["backend"].as_str().unwrap_or_default(),
            ms(first),
            ms(collect)
        );
        if let Some(runs) = summary["bench"]["sheet"].as_object() {
            for (name, r) in runs {
                println!(
                    "{name}: median {:.3} ms, min {:.3} ms over {} runs",
                    r["median_ms"].as_f64().unwrap_or_default(),
                    r["min_ms"].as_f64().unwrap_or_default(),
                    summary["bench"]["runs"]
                );
            }
        }
    }
    Ok(ExitCode::SUCCESS)
}
