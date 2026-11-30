//! # motion-sdk
//!
//! Command line for Motion SDK scenes.
//!
//! ```text
//! motion-sdk validate scene.json [--final] [--json]
//! motion-sdk render scene.json --t 1.5 -o out.png [--width 1080 --height 1080] [--export x_square]
//! ```

use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Instant;

use clap::{Parser, Subcommand};
use motion_sdk_render::{RenderOptions, Renderer};
use motion_sdk_spec::{validate_str, Framing, Mode};

#[derive(Parser)]
#[command(
    name = "motion-sdk",
    version,
    about = "Validate and render Motion SDK scenes"
)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Check a scene; prints issues with JSON Pointer paths and suggested fixes.
    Validate {
        scene: PathBuf,
        /// Treat dangling references as errors (finished document).
        #[arg(long = "final")]
        final_mode: bool,
        /// Print the machine-readable report.
        #[arg(long)]
        json: bool,
    },
    /// Render one frame to PNG, headless.
    Render {
        scene: PathBuf,
        /// Time in seconds (default: the export's `frame_time`, else 0).
        #[arg(long, short = 't')]
        t: Option<f64>,
        /// Output PNG path.
        #[arg(long, short = 'o', default_value = "out.png")]
        output: PathBuf,
        /// Use the size and framing of a named entry in `exports`.
        #[arg(long)]
        export: Option<String>,
        /// Override width in pixels (default: export or canvas width).
        #[arg(long)]
        width: Option<u32>,
        /// Override height in pixels.
        #[arg(long)]
        height: Option<u32>,
        /// Crop to fill instead of keeping the whole design visible.
        #[arg(long)]
        cover: bool,
    },
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> Result<ExitCode, Box<dyn std::error::Error>> {
    match cli.command {
        Command::Validate {
            scene,
            final_mode,
            json,
        } => {
            let text = std::fs::read_to_string(&scene)?;
            let mode = if final_mode {
                Mode::Final
            } else {
                Mode::Streaming
            };
            let v = validate_str(&text, mode);
            if json {
                println!("{}", serde_json::to_string_pretty(&v.report)?);
            } else if v.report.issues.is_empty() {
                println!("{}: ok", scene.display());
            } else {
                for issue in &v.report.issues {
                    println!("{issue}");
                }
            }
            Ok(if v.report.is_ok() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Command::Render {
            scene: path,
            t,
            output,
            export,
            width,
            height,
            cover,
        } => {
            let text = std::fs::read_to_string(&path)?;
            let v = validate_str(&text, Mode::Final);
            for issue in v.report.warnings() {
                eprintln!("{issue}");
            }
            let Some(scene) = v.renderable() else {
                for issue in &v.report.issues {
                    eprintln!("{issue}");
                }
                return Ok(ExitCode::FAILURE);
            };
            let mut opts = RenderOptions::new(scene.canvas.width, scene.canvas.height);
            let mut time = t.unwrap_or(0.0);
            if let Some(name) = &export {
                let target = scene.exports.get(name).ok_or_else(|| {
                    let names: Vec<_> = scene.exports.keys().map(String::as_str).collect();
                    format!("no export named {name:?} (available: {})", names.join(", "))
                })?;
                let r = target.resolve(&scene.canvas, scene.timeline.duration);
                opts = RenderOptions {
                    width: r.width,
                    height: r.height,
                    framing: r.framing,
                };
                time = t.or(target.frame_time).unwrap_or(0.0);
            }
            if let Some(w) = width {
                opts.width = w;
            }
            if let Some(h) = height {
                opts.height = h;
            }
            if cover {
                opts.framing = Framing::Cover;
            }
            if opts.width == 0 || opts.height == 0 || opts.width > 8192 || opts.height > 8192 {
                return Err(format!(
                    "size {}x{} out of range (1..=8192)",
                    opts.width, opts.height
                )
                .into());
            }
            let start = Instant::now();
            let mut renderer = Renderer::new(scene)?;
            let init = start.elapsed();
            let image = renderer.render(time, opts)?;
            image.save_png(&output)?;
            let s = renderer.stats();
            eprintln!(
                "{} -> {} ({}x{}, t={time}s) on {} | {} draws, {} instances, {} culled | init {:.0} ms, total {:.0} ms",
                path.display(),
                output.display(),
                opts.width,
                opts.height,
                renderer.gpu().describe(),
                s.draw_calls,
                s.instances,
                s.culled,
                init.as_secs_f64() * 1e3,
                start.elapsed().as_secs_f64() * 1e3,
            );
            Ok(ExitCode::SUCCESS)
        }
    }
}
