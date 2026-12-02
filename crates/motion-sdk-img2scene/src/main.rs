//! `motion-sdk-img2scene`, run as `motion-sdk img2scene ...`.
//!
//! ```text
//! motion-sdk img2scene compare scene.json reference.png [--t 0] [--sheet sheet.png] [--render render.png]
//! motion-sdk img2scene metrics reference.png render.png [--sheet sheet.png]
//! motion-sdk img2scene info
//! ```
//!
//! `compare` and `metrics` print one JSON report on stdout.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use motion_sdk_img2scene::{
    compare, load_png, render_size, render_still, sheet, Options, MAX_RENDER, NAME,
};
use serde_json::{json, Value};

#[derive(Parser)]
#[command(
    name = "motion-sdk img2scene",
    version,
    about = "img2scene plugin: compare a scene's render with a reference photo"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(clap::Args)]
struct Common {
    /// Write the side-by-side sheet (reference, render, silhouette overlay,
    /// palettes) here. Default: `<scene>-compare.png` next to the scene for
    /// `compare`; none for `metrics`.
    #[arg(long)]
    sheet: Option<PathBuf>,
    /// Backdrop tolerance: CIE76 distance from the backdrop colour above
    /// which a pixel counts as subject.
    #[arg(long, default_value_t = 14.0)]
    tolerance: f32,
}

#[derive(Subcommand)]
enum Command {
    /// Render the scene headless at the reference's size and compare.
    Compare {
        scene: PathBuf,
        reference: PathBuf,
        /// Scene time of the still, in seconds.
        #[arg(long, short = 't', default_value_t = 0.0)]
        t: f64,
        /// Also save the render here.
        #[arg(long)]
        render: Option<PathBuf>,
        /// Longest side of the render (the reference's size, scaled down to fit).
        #[arg(long, default_value_t = MAX_RENDER)]
        max_size: u32,
        #[command(flatten)]
        common: Common,
    },
    /// Compare two images you already have (no GPU needed).
    Metrics {
        reference: PathBuf,
        render: PathBuf,
        #[command(flatten)]
        common: Common,
    },
    /// Print the plugin manifest as JSON.
    Info,
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::FAILURE
        }
    }
}

fn manifest() -> Value {
    json!({
        "name": NAME,
        "version": env!("CARGO_PKG_VERSION"),
        "description": "Rebuild a hard-surface prop from a reference photo as a typed scene, and compare renders with the photo.",
        "bin": "motion-sdk-img2scene",
        "package": "@motion-sdk/plugin-img2scene",
        "skills": ["motion-sdk-img2scene"],
        "commands": [
            { "name": "compare", "usage": "motion-sdk img2scene compare <scene.json> <reference.png> [--t 0] [--sheet out.png] [--render out.png]", "description": "Render the scene at the reference's size and report silhouette IoU, palette ΔE, pHash and next edits as JSON." },
            { "name": "metrics", "usage": "motion-sdk img2scene metrics <reference.png> <render.png> [--sheet out.png]", "description": "Compare two existing images (no GPU)." },
            { "name": "info", "usage": "motion-sdk img2scene info", "description": "Print this manifest." }
        ]
    })
}

fn report(
    reference: (&Path, u32, u32),
    render: (Option<&Path>, u32, u32),
    sheet_path: Option<&Path>,
    metrics: &motion_sdk_img2scene::Metrics,
    extra_warnings: Vec<String>,
) -> Result<Value, Box<dyn std::error::Error>> {
    let mut m = serde_json::to_value(metrics)?;
    if let Some(w) = m.get_mut("warnings").and_then(Value::as_array_mut) {
        w.extend(extra_warnings.into_iter().map(Value::String));
    }
    let mut out = json!({
        "plugin": NAME,
        "reference": { "path": reference.0, "width": reference.1, "height": reference.2 },
        "render": { "path": render.0, "width": render.1, "height": render.2 },
        "sheet": sheet_path,
    });
    if let (Some(o), Some(src)) = (out.as_object_mut(), m.as_object()) {
        for (k, v) in src {
            o.insert(k.clone(), v.clone());
        }
    }
    Ok(out)
}

fn run(cli: Cli) -> Result<(), Box<dyn std::error::Error>> {
    match cli.command {
        Command::Info => {
            println!("{}", serde_json::to_string_pretty(&manifest())?);
        }
        Command::Metrics {
            reference,
            render,
            common,
        } => {
            let a = load_png(&reference)?;
            let b = load_png(&render)?;
            let opts = Options {
                background_tolerance: common.tolerance,
            };
            let analysis = compare(&a, &b, &opts);
            if let Some(p) = &common.sheet {
                sheet(&analysis).save_png(p)?;
            }
            let out = report(
                (&reference, a.width, a.height),
                (Some(&render), b.width, b.height),
                common.sheet.as_deref(),
                &analysis.metrics,
                Vec::new(),
            )?;
            println!("{}", serde_json::to_string_pretty(&out)?);
        }
        Command::Compare {
            scene,
            reference,
            t,
            render,
            max_size,
            common,
        } => {
            if !(16..=4096).contains(&max_size) {
                return Err("--max-size takes 16 to 4096 pixels".into());
            }
            let a = load_png(&reference)?;
            let (w, h) = render_size(&a, max_size);
            let (b, warnings) = render_still(&scene, t, w, h)?;
            if let Some(p) = &render {
                b.save_png(p)?;
            }
            let opts = Options {
                background_tolerance: common.tolerance,
            };
            let analysis = compare(&a, &b, &opts);
            let sheet_path = common.sheet.clone().unwrap_or_else(|| {
                let stem = scene
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "scene".into());
                scene.with_file_name(format!("{stem}-compare.png"))
            });
            sheet(&analysis).save_png(&sheet_path)?;
            let out = report(
                (&reference, a.width, a.height),
                (render.as_deref(), b.width, b.height),
                Some(&sheet_path),
                &analysis.metrics,
                warnings,
            )?;
            println!("{}", serde_json::to_string_pretty(&out)?);
        }
    }
    Ok(())
}
