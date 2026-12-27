//! # motion-sdk
//!
//! Command line for Motion SDK scenes.
//!
//! ```text
//! motion-sdk validate scene.json [--final] [--json]
//! motion-sdk verify scene.json checks.json [--json]          # expected motion
//! motion-sdk verify scene.json --trace [--nodes a,b]         # sampled timeline
//! motion-sdk render scene.json --export x_square             # MP4/GIF/PNG sequence per the export
//! motion-sdk render scene.json --preset tiktok -o reel.mp4   # any preset, no export entry needed
//! motion-sdk render scene.json --t 1.5 -o out.png            # one frame
//! motion-sdk studio scene.json -o sheet.png                  # front/right/top/3/4 sheet
//! motion-sdk glb scene.json -o scene.glb                     # evaluated scene as glTF
//! motion-sdk lipsync line.wav --scene scene.json --track line --target hero -o scene.json
//! motion-sdk assets search lamp post                         # the asset library
//! motion-sdk plugins                                         # installed plugins
//! motion-sdk worker                                          # warm JSON-RPC over stdio
//! motion-sdk img2scene compare scene.json ref.png            # a plugin command
//! ```
//!
//! Plugins are executables named `motion-sdk-<name>` next to this binary or
//! on `PATH` (the way `cargo` and `git` find subcommands): `motion-sdk
//! <name> ...` runs `motion-sdk-<name> ...` with the same arguments, stdio
//! and exit code, and `MOTION_SDK_BIN` set to this binary.

mod assets;
mod film;
mod inspect;
mod lipsync;

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use clap::{Parser, Subcommand};
use motion_sdk_export::gif::Dither;
use motion_sdk_export::mp4::VideoEncoder;
use motion_sdk_export::{ExportOptions, FrameRenderer};
use motion_sdk_render::Renderer;
use motion_sdk_spec::{
    validate_str, ExportFormat, ExportPreset, ExportTarget, Framing, Mode, MotionBlur, Scene,
};

#[derive(Parser)]
#[command(
    name = "motion-sdk",
    version,
    about = "Validate and render Motion SDK scenes",
    after_help = "Plugins: `motion-sdk <plugin> ...` runs the `motion-sdk-<plugin>` executable found next to this binary or on PATH. `motion-sdk plugins` lists them."
)]
struct Cli {
    /// Threads for parallel work: loading textures and models, encoding
    /// frames, asset builds and scene checks. Default: one per core (or
    /// `RAYON_NUM_THREADS`). Output does not depend on it.
    #[arg(long, global = true, value_name = "N")]
    jobs: Option<usize>,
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
    /// Expand prefabs, repeats and SVG drawings into plain nodes: the
    /// canonical scene the browser player loads (prefabs on the lean player;
    /// expanded SVG shapes still need the authoring bundle). The output
    /// is a player artifact: it validates (generated ids like `lamps.3.bulb`
    /// and `pip#arm` are allowed), but edit the original.
    Expand {
        scene: PathBuf,
        /// Output file (default: stdout).
        #[arg(long, short = 'o')]
        output: Option<PathBuf>,
    },
    /// Check a scene against expected motion (moves right, ends at, appears
    /// before, stays in frame, ...) on the evaluated timeline, without a
    /// GPU. Prints each failure with expected versus actual and a fix hint;
    /// exits 1 when any check fails.
    Verify {
        scene: PathBuf,
        /// The checks document (`{"checks": [...]}`); not used with `--trace`.
        #[arg(required_unless_present = "trace")]
        checks: Option<PathBuf>,
        /// Print the machine-readable report.
        #[arg(long)]
        json: bool,
        /// Timeline samples per second (overrides the document's `fps`).
        #[arg(long)]
        fps: Option<u32>,
        /// Print the sampled timeline as JSON instead (world position,
        /// rotation, scale, opacity, color and screen bounds per node and
        /// sample), for custom checks.
        #[arg(long, conflicts_with_all = ["checks", "json"])]
        trace: bool,
        /// With `--trace`: only these node ids (comma separated; default all).
        #[arg(long, value_delimiter = ',')]
        nodes: Vec<String>,
    },
    /// Self-check a scene on the CPU, without a GPU: mesh topology
    /// (watertight, holes, flipped faces, components, volume), placement
    /// (floating, sunk, clipping, near gaps, broken transforms) and camera
    /// (framing, coverage, centre ray, occlusion, lighting). Every
    /// diagnostic names a node, a JSON Pointer, a code and a fix; exits 1
    /// on errors (and on warnings with `--strict`).
    Check {
        scene: PathBuf,
        /// Print the machine-readable report.
        #[arg(long)]
        json: bool,
        /// Scene time in seconds for placement and framing.
        #[arg(long, default_value_t = 0.0)]
        t: f64,
        /// Nodes that must be well framed, with their children (comma
        /// separated): warnings when out of frame, cropped, tiny or blocked.
        #[arg(long, value_delimiter = ',')]
        focus: Vec<String>,
        /// Exit 1 on warnings too.
        #[arg(long)]
        strict: bool,
    },
    /// Film tools: `film lint scene.json [--render]` checks a film's edit
    /// and staging (screen direction, remaps, dissolves, continuity, void,
    /// depth of field, gliding, cropping, static shots, sparkles,
    /// occlusion) and prints each issue with a fix.
    #[command(subcommand)]
    Film(film::FilmCommand),
    /// Render headless: a whole export (MP4, GIF, PNG sequence) or one PNG frame.
    Render(Box<RenderArgs>),
    /// A 2x2 inspection sheet of the scene at one time: front, right and
    /// top orthographic views and a 3/4 perspective, framed on its bounds
    /// and clay-lit. One GPU pass, or the software renderer without a GPU.
    Studio(inspect::StudioArgs),
    /// Write the scene at one time as a binary glTF (`.glb`): every drawn
    /// mesh and instance with its world transform and material.
    Glb(inspect::GlbArgs),
    /// Mouth cues (visemes) for a voice recording, for `timeline.lipsync`:
    /// printed as JSON, or written into a scene's track with `--scene`.
    /// Runs Rhubarb Lip Sync when it is installed, else a built-in
    /// estimator.
    Lipsync(lipsync::LipsyncArgs),
    /// The asset library: props, buildings, plants, characters, skies and
    /// effects that scenes place with `{"asset": "<category>/<name>"}`.
    /// Search it before modelling from primitives.
    Assets {
        #[command(subcommand)]
        command: assets::AssetsCommand,
    },
    /// List installed plugins: `motion-sdk-<name>` executables next to this
    /// binary and on PATH, runnable as `motion-sdk <name> ...`.
    Plugins {
        /// Print `[{"name", "path"}]` as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Stay running and answer newline-delimited JSON-RPC on stdin/stdout
    /// (open, patch, verify, render, raycast, ...), keeping the GPU, scenes
    /// and built geometry warm between calls. Exits when stdin closes.
    Worker {
        /// Never open a GPU device; `render` answers with an error.
        #[arg(long)]
        cpu: bool,
        /// Skip the warm-up render that compiles pipelines at start.
        #[arg(long)]
        no_warmup: bool,
        /// MiB of cached geometry and BVHs kept after no scene uses them.
        #[arg(long, default_value_t = 512, value_name = "MIB")]
        cache_mb: usize,
        /// Sessions kept at once; the least recently used closes beyond it.
        #[arg(long, default_value_t = 16, value_name = "N")]
        max_sessions: usize,
    },
    #[command(external_subcommand)]
    Plugin(Vec<OsString>),
}

#[derive(clap::Args)]
struct RenderArgs {
    scene: PathBuf,
    /// Render this named entry of `exports` (its format decides the output).
    #[arg(long)]
    export: Option<String>,
    /// Use a preset directly (x_16x9, x_1x1, x_9x16, x_gif, linkedin,
    /// instagram_reel, tiktok, slide_16x9, ...).
    #[arg(long, conflicts_with = "export")]
    preset: Option<String>,
    /// Render one PNG frame at this time instead of the whole export.
    #[arg(long, short = 't')]
    t: Option<f64>,
    /// Output file (directory for png-sequence). Default:
    /// `<scene>-<export>.<ext>` next to the scene, or out.png for one frame.
    #[arg(long, short = 'o')]
    output: Option<PathBuf>,
    /// Override the format: mp4, gif, png-sequence, png.
    #[arg(long)]
    format: Option<String>,
    /// Override width in pixels. Given alone, the height keeps the
    /// target's aspect.
    #[arg(long)]
    width: Option<u32>,
    /// Override height in pixels. Given alone, the width keeps the
    /// target's aspect.
    #[arg(long)]
    height: Option<u32>,
    /// Override frames per second.
    #[arg(long)]
    fps: Option<u32>,
    /// Override the start time in seconds.
    #[arg(long)]
    start: Option<f64>,
    /// Override the number of seconds to export.
    #[arg(long)]
    duration: Option<f64>,
    /// Crop to fill instead of keeping the whole design visible.
    #[arg(long)]
    cover: bool,
    /// Motion blur: subframes averaged per frame (2-64).
    #[arg(long, value_name = "SAMPLES")]
    motion_blur: Option<u32>,
    /// Shutter as a fraction of the frame interval (with --motion-blur).
    #[arg(long, default_value_t = 0.5)]
    shutter: f64,
    /// Enable progressive path tracing for physically accurate rendering.
    #[cfg(feature = "path-trace")]
    #[arg(long)]
    path_trace: bool,
    /// Render backend mode: raster (default) or pathtrace.
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "MODE", default_value = "raster")]
    render_mode: String,
    /// Path trace samples per pixel (with --path-trace or --render-mode pathtrace).
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "SAMPLES", default_value_t = 256)]
    pt_samples: u32,
    /// Path trace max light bounces.
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "BOUNCES", default_value_t = 8)]
    pt_bounces: u32,
    /// Enable AOV-guided denoising for path-traced frames.
    #[cfg(feature = "path-trace")]
    #[arg(long, default_value_t = true, action = clap::ArgAction::Set)]
    pt_denoise: bool,
    /// Denoiser backend: auto (OIDN if available, else A-Trous), oidn, atrous, or none.
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "BACKEND", default_value = "auto")]
    pt_denoiser: String,
    /// Thin-lens aperture radius in scene units (0 = pinhole).
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "RADIUS", default_value_t = 0.0)]
    pt_aperture: f32,
    /// Focus distance in scene units (defaults to camera target distance).
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "DIST")]
    pt_focus_distance: Option<f32>,
    /// Enable volumetric height-fog scattering and light shafts.
    #[cfg(feature = "path-trace")]
    #[arg(long, default_value_t = true, action = clap::ArgAction::Set)]
    pt_volumetrics: bool,
    /// Override fog density for volumetric path tracing.
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "DENSITY")]
    pt_fog_density: Option<f32>,
    /// Exposure adjustment in EV stops for path-traced output.
    #[cfg(feature = "path-trace")]
    #[arg(
        long,
        value_name = "STOPS",
        default_value_t = 0.0,
        allow_hyphen_values = true
    )]
    pt_exposure: f32,
    /// Filmic tone mapping curve for path-traced output: agx, aces, or neutral.
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "CURVE", default_value = "agx")]
    pt_tone_mapping: String,
    /// Compute device for path tracing: auto, gpu, or cpu.
    #[cfg(feature = "path-trace")]
    #[arg(long, value_name = "DEVICE", default_value = "auto")]
    pt_device: String,
    /// MP4 encoder: auto (built-in OpenH264), openh264, ffmpeg (libx264 on PATH).
    #[arg(long, default_value = "auto")]
    encoder: VideoEncoder,
    /// GIF dithering: ordered (default), fs (Floyd-Steinberg), none.
    #[arg(long, default_value = "ordered")]
    dither: Dither,
    /// GIF palette size (2-255; default from quality).
    #[arg(long)]
    gif_colors: Option<u16>,
    /// Fail if a seamless-loop export does not loop cleanly.
    #[arg(long)]
    require_seamless: bool,
    /// Skip the seamless-loop check.
    #[arg(long, conflicts_with = "require_seamless")]
    no_loop_check: bool,
    /// Synchronized ControlNet previz output: quad (2x2 clay/depth/normal/pose),
    /// clay, depth, normal, pose, overlay, all, or comma-separated list.
    #[arg(long, value_name = "MODE")]
    controlnet: Option<String>,
    /// Studio clay lighting mood for --controlnet: studio, void, rembrandt, noir, overhead.
    #[arg(long, default_value = "studio", value_name = "MOOD")]
    controlnet_mood: String,
    /// Depth range for --controlnet: matte (actors in the bright band, set
    /// receding below them) or raw (one ramp by camera distance).
    #[arg(long, default_value = "matte", value_name = "MODE")]
    controlnet_depth: String,
    /// Render a fast storyboard contact-sheet PNG (default 3x3) instead of a
    /// single frame or video.
    #[arg(long)]
    contact_sheet: bool,
    /// Contact-sheet grid columns (with --contact-sheet).
    #[arg(long, default_value_t = 3, value_name = "N")]
    sheet_cols: u32,
    /// Contact-sheet grid rows (with --contact-sheet).
    #[arg(long, default_value_t = 3, value_name = "N")]
    sheet_rows: u32,
    /// Contact-sheet tile width in pixels (with --contact-sheet).
    #[arg(long, default_value_t = 480, value_name = "PX")]
    tile_width: u32,
}

fn main() -> ExitCode {
    let cli = Cli::parse();
    if let Some(n) = cli.jobs {
        if let Err(e) = rayon::ThreadPoolBuilder::new()
            .num_threads(n.max(1))
            .build_global()
        {
            eprintln!("warning: --jobs {n}: {e}");
        }
    }
    match run(cli) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("error: {e}");
            ExitCode::FAILURE
        }
    }
}

type BoxError = Box<dyn std::error::Error>;

fn run(cli: Cli) -> Result<ExitCode, BoxError> {
    match cli.command {
        Command::Validate {
            scene,
            final_mode,
            json,
        } => {
            let (text, issues) = read_scene_checked(&scene)?;
            let mode = if final_mode {
                Mode::Final
            } else {
                Mode::Streaming
            };
            let mut v = validate_str(&text, mode);
            v.report.issues.extend(issues);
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
        Command::Check {
            scene,
            json,
            t,
            focus,
            strict,
        } => {
            let text = read_scene(&scene)?;
            let base = scene.parent().unwrap_or(Path::new("."));
            let meshes = |g: &motion_sdk_spec::Geometry| {
                motion_sdk_render::geometry::triangles(g, base).map(|(positions, indices)| {
                    motion_sdk_verify::TriangleMesh { positions, indices }
                })
            };
            let opts = motion_sdk_verify::SelfCheckOptions { t, focus };
            let report = motion_sdk_verify::self_check_str(&text, &meshes, &opts);
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                print!("{}", report.to_text());
            }
            let failed = !report.ok || (strict && report.summary.warnings > 0);
            Ok(if failed {
                ExitCode::FAILURE
            } else {
                ExitCode::SUCCESS
            })
        }
        Command::Expand { scene, output } => {
            let text = read_scene(&scene)?;
            let v = validate_str(&text, Mode::Final);
            let Some(parsed) = v.renderable() else {
                for issue in v.report.errors() {
                    eprintln!("{issue}");
                }
                return Ok(ExitCode::FAILURE);
            };
            let mut out = serde_json::to_value(parsed.expanded().as_ref())?;
            if let Some(obj) = out.as_object_mut() {
                // Leave no template keys for the loader's authoring sniff.
                obj.remove("prefabs");
            }
            let json = serde_json::to_string(&out)?;
            match output {
                Some(path) => std::fs::write(path, json + "\n")?,
                None => println!("{json}"),
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Verify {
            scene,
            checks,
            json,
            fps,
            trace,
            nodes,
        } => {
            let text = read_scene(&scene)?;
            if let Some(fps) = fps {
                if !(1..=1000).contains(&fps) {
                    return Err("--fps takes 1 to 1000 samples per second".into());
                }
            }
            if trace {
                let only = (!nodes.is_empty()).then_some(nodes.as_slice());
                let data = motion_sdk_verify::trace_str(&text, fps.unwrap_or(60), only)?;
                println!("{}", serde_json::to_string(&data)?);
                return Ok(ExitCode::SUCCESS);
            }
            if !nodes.is_empty() {
                return Err("--nodes only applies with --trace".into());
            }
            let checks = checks.ok_or("a checks file is required without --trace")?;
            let mut checks_text = std::fs::read_to_string(&checks)
                .map_err(|e| format!("checks file {}: {e}", checks.display()))?;
            if let Some(fps) = fps {
                if let Ok(mut doc) = serde_json::from_str::<serde_json::Value>(&checks_text) {
                    if let Some(obj) = doc.as_object_mut() {
                        obj.insert("fps".into(), fps.into());
                    }
                    checks_text = serde_json::to_string(&doc)?;
                }
            }
            let report = motion_sdk_verify::verify_str(&text, &checks_text);
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                print!("{}", report.to_text());
            }
            Ok(if report.ok {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        Command::Film(cmd) => film::run(cmd),
        Command::Render(args) => render(*args),
        Command::Studio(args) => inspect::studio(args),
        Command::Glb(args) => inspect::glb(args),
        Command::Lipsync(args) => lipsync::run(args),
        Command::Assets { command } => assets::run(command),
        Command::Plugins { json } => {
            let found = plugins();
            if json {
                let list: Vec<_> = found
                    .iter()
                    .map(|(name, path)| serde_json::json!({ "name": name, "path": path }))
                    .collect();
                println!("{}", serde_json::to_string_pretty(&list)?);
            } else if found.is_empty() {
                println!("no plugins found (executables named motion-sdk-<name> next to this binary or on PATH)");
            } else {
                for (name, path) in &found {
                    println!("{name}\t{}", path.display());
                }
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Worker {
            cpu,
            no_warmup,
            cache_mb,
            max_sessions,
        } => {
            let opts = motion_sdk_worker::Options {
                gpu: !cpu,
                warmup: !no_warmup,
                cache_bytes: cache_mb << 20,
                max_sessions: max_sessions.max(1),
            };
            let loader: motion_sdk_worker::Loader = Box::new(|doc, base| {
                let (any, assets) = needs_prepare(doc);
                if !any {
                    return Ok(Vec::new());
                }
                prepare_doc(doc, base, assets).map_err(|e| e.to_string())
            });
            let mut worker = motion_sdk_worker::Worker::new(opts, loader);
            eprintln!("motion-sdk worker: ready {}", worker.info());
            motion_sdk_worker::serve(&mut worker, std::io::stdin().lock(), std::io::stdout())?;
            Ok(ExitCode::SUCCESS)
        }
        Command::Plugin(args) => run_plugin(args),
    }
}

const PLUGIN_PREFIX: &str = "motion-sdk-";

/// Directories searched for plugins: this binary's own, then `PATH`.
fn plugin_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(dir) = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(Path::to_path_buf))
    {
        dirs.push(dir);
    }
    if let Some(path) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path));
    }
    dirs
}

fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// A plugin name from a file name: `motion-sdk-<name>` (plus `.exe` on
/// Windows), with `<name>` lowercase letters, digits and dashes.
fn plugin_name(file: &str) -> Option<&str> {
    let file = file
        .strip_suffix(std::env::consts::EXE_SUFFIX)
        .unwrap_or(file);
    let name = file.strip_prefix(PLUGIN_PREFIX)?;
    let ok = !name.is_empty()
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-');
    ok.then_some(name)
}

/// Installed plugins, first found wins, sorted by name.
fn plugins() -> Vec<(String, PathBuf)> {
    let mut found: Vec<(String, PathBuf)> = Vec::new();
    for dir in plugin_dirs() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let file = entry.file_name();
            let Some(name) = file.to_str().and_then(plugin_name) else {
                continue;
            };
            let path = entry.path();
            if !found.iter().any(|(n, _)| n == name) && is_executable(&path) {
                found.push((name.to_string(), path));
            }
        }
    }
    found.sort();
    found
}

fn find_plugin(name: &str) -> Option<PathBuf> {
    let file = format!("{PLUGIN_PREFIX}{name}{}", std::env::consts::EXE_SUFFIX);
    plugin_dirs()
        .into_iter()
        .map(|d| d.join(&file))
        .find(|p| is_executable(p))
}

fn run_plugin(args: Vec<OsString>) -> Result<ExitCode, BoxError> {
    let mut args = args.into_iter();
    let name = args.next().unwrap_or_default();
    let name = name.to_string_lossy();
    let Some(bin) = plugin_name(&format!("{PLUGIN_PREFIX}{name}")).and_then(find_plugin) else {
        // Exit 2 like any other usage error from clap.
        let installed: Vec<_> = plugins().into_iter().map(|(n, _)| n).collect();
        eprintln!(
            "error: unknown command or plugin {name:?}: no `{PLUGIN_PREFIX}{name}` next to motion-sdk or on PATH (commands: validate, expand, verify, film, render, studio, glb, lipsync, assets, plugins, worker; plugins: {})",
            if installed.is_empty() { "none".to_string() } else { installed.join(", ") }
        );
        return Ok(ExitCode::from(2));
    };
    let mut cmd = std::process::Command::new(&bin);
    cmd.args(args);
    if let Ok(me) = std::env::current_exe() {
        cmd.env("MOTION_SDK_BIN", me);
    }
    let status = cmd
        .status()
        .map_err(|e| format!("could not run {}: {e}", bin.display()))?;
    Ok(match status.code() {
        Some(0) => ExitCode::SUCCESS,
        Some(c) => ExitCode::from(u8::try_from(c).unwrap_or(1)),
        None => ExitCode::FAILURE,
    })
}

/// Read a scene, inlining `svg.src` and `html.src` file paths (relative to the
/// scene) so the engine only ever sees markup, and resolving library
/// `asset` references. Unresolvable assets are errors.
fn read_scene(path: &std::path::Path) -> Result<String, BoxError> {
    let (text, issues) = read_scene_checked(path)?;
    if issues.is_empty() {
        return Ok(text);
    }
    let lines: Vec<String> = issues.iter().map(|i| i.to_string()).collect();
    Err(lines.join("\n").into())
}

/// [`read_scene`], returning asset resolution issues instead of failing.
fn read_scene_checked(
    path: &std::path::Path,
) -> Result<(String, Vec<motion_sdk_spec::Issue>), BoxError> {
    let text = std::fs::read_to_string(path)?;
    let assets = motion_sdk_assets::resolve::mentions_assets(&text);
    if !text.contains("\"svg\"") && !text.contains("\"html\"") && !assets {
        return Ok((text, Vec::new()));
    }
    let Ok(mut doc) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Ok((text, Vec::new())); // the validator reports the syntax error
    };
    let base = path.parent().unwrap_or(std::path::Path::new("."));
    let issues = prepare_doc(&mut doc, base, assets)?;
    Ok((serde_json::to_string(&doc)?, issues))
}

/// Whether a parsed document has anything [`prepare_doc`] rewrites: `svg`,
/// `html` or `asset` keys, or a library material reference.
fn needs_prepare(v: &serde_json::Value) -> (bool, bool) {
    use serde_json::Value;
    let (mut markup, mut assets) = (false, false);
    let mut stack = vec![v];
    while let Some(v) = stack.pop() {
        match v {
            Value::Object(o) => {
                markup |= o.contains_key("svg") || o.contains_key("html");
                assets |= o.contains_key("asset");
                stack.extend(o.values());
            }
            Value::Array(a) => stack.extend(a),
            Value::String(s) => assets |= s.starts_with("materials/"),
            _ => {}
        }
    }
    (markup || assets, assets)
}

/// Inline `svg.src` / `html.src` files and resolve library `asset`
/// references in a parsed document, relative to `base`.
fn prepare_doc(
    doc: &mut serde_json::Value,
    base: &Path,
    assets: bool,
) -> Result<Vec<motion_sdk_spec::Issue>, BoxError> {
    let mut issues = Vec::new();
    if assets {
        let r = motion_sdk_assets::resolve(
            doc,
            &motion_sdk_assets::Library::locate(),
            &motion_sdk_assets::ResolveOptions {
                relative_to: Some(base.to_path_buf()),
                fetch: true,
                ..Default::default()
            },
        );
        for n in &r.notes {
            eprintln!("note: {n}");
        }
        if !r.used.is_empty() {
            eprintln!(
                "assets: {} from the library, {} bytes",
                r.used.len(),
                r.bytes()
            );
        }
        issues = r.issues;
    }
    let mut nodes: Vec<&mut serde_json::Value> = doc
        .get_mut("nodes")
        .and_then(|n| n.as_object_mut())
        .map(|n| n.values_mut().collect())
        .unwrap_or_default();
    for node in nodes.iter_mut() {
        for (kind, ptr) in [("svg", "/svg/src"), ("html", "/html/src")] {
            let Some(src) = node.pointer_mut(ptr) else {
                continue;
            };
            let Some(file) = src.as_str().filter(|s| !s.trim_start().starts_with('<')) else {
                continue;
            };
            let full = base.join(file);
            let markup = std::fs::read_to_string(&full)
                .map_err(|e| format!("{kind} file {}: {e}", full.display()))?;
            *src = serde_json::Value::String(markup);
        }
    }
    Ok(issues)
}

fn parse_format(s: &str) -> Result<ExportFormat, BoxError> {
    Ok(match s {
        "mp4" => ExportFormat::Mp4,
        "gif" => ExportFormat::Gif,
        "png-sequence" | "png_sequence" | "pngs" => ExportFormat::PngSequence,
        "png" => ExportFormat::Png,
        _ => return Err(format!("unknown format {s:?} (mp4, gif, png-sequence, png)").into()),
    })
}

/// The export target from `--export`/`--preset` plus overrides, and a name
/// for default output files.
#[cfg(feature = "path-trace")]
type TargetResult = Result<
    (
        ExportTarget,
        String,
        Option<motion_sdk_render::PathTraceConfig>,
    ),
    BoxError,
>;
#[cfg(not(feature = "path-trace"))]
type TargetResult = Result<(ExportTarget, String), BoxError>;

fn target(scene: &Scene, args: &RenderArgs) -> TargetResult {
    let (mut t, name) = if let Some(name) = &args.export {
        let t = scene.exports.get(name).cloned().ok_or_else(|| {
            let names: Vec<_> = scene.exports.keys().map(String::as_str).collect();
            format!("no export named {name:?} (available: {})", names.join(", "))
        })?;
        (t, name.clone())
    } else if let Some(p) = &args.preset {
        let preset = ExportPreset::from_name(p).ok_or_else(|| {
            let names: Vec<_> = ExportPreset::ALL.iter().map(|p| p.name()).collect();
            format!("unknown preset {p:?} (one of: {})", names.join(", "))
        })?;
        let t = ExportTarget {
            preset: Some(preset),
            ..ExportTarget::default()
        };
        (t, p.clone())
    } else {
        (ExportTarget::default(), "export".into())
    };
    if let Some(f) = &args.format {
        t.format = Some(parse_format(f)?);
    }
    // One side given: the other follows the shape the export would have had
    // (preset, export entry or canvas), so `--preset x_1x1 --width 90` is 90x90.
    if args.width.is_some() != args.height.is_some() {
        let base = t.resolve(&scene.canvas, scene.timeline.duration);
        // Only a video needs even sides; a still (`-t`, or no target) does not.
        let named = args.export.is_some() || args.preset.is_some() || args.format.is_some();
        let even = named && args.t.is_none() && matches!(base.format, ExportFormat::Mp4);
        match (args.width, args.height) {
            (Some(w), None) => t.height = Some(scale_side(w, base.height, base.width, even)),
            (None, Some(h)) => t.width = Some(scale_side(h, base.width, base.height, even)),
            _ => {}
        }
    }
    t.width = args.width.or(t.width);
    t.height = args.height.or(t.height);
    t.fps = args.fps.or(t.fps);
    t.duration = args.duration.or(t.duration);
    if let Some(s) = args.start {
        t.start = s;
    }
    if args.cover {
        t.framing = Framing::Cover;
    }
    if let Some(samples) = args.motion_blur {
        if !(2..=64).contains(&samples) {
            return Err("--motion-blur takes 2 to 64 subframes".into());
        }
        t.motion_blur = Some(MotionBlur {
            samples,
            shutter: args.shutter.clamp(0.0, 1.0),
        });
    }
    #[cfg(feature = "path-trace")]
    let path_trace_cfg = {
        let mode = args.render_mode.trim().to_ascii_lowercase();
        let enable_pt = match mode.as_str() {
            "raster" => args.path_trace,
            "pathtrace" | "path-trace" | "path_trace" => true,
            other => {
                return Err(format!(
                    "unknown --render-mode '{other}' (expected raster or pathtrace)"
                )
                .into());
            }
        };
        if enable_pt {
            let denoiser: motion_sdk_render::DenoiserBackend = args.pt_denoiser.parse()?;
            let device: motion_sdk_render::PathTraceDevice = args.pt_device.parse()?;
            let tone_mapping: motion_sdk_render::FilmToneMapping = args.pt_tone_mapping.parse()?;
            Some(motion_sdk_render::PathTraceConfig {
                samples: args.pt_samples.clamp(1, 8192),
                max_bounces: args.pt_bounces.clamp(1, 32),
                denoise: args.pt_denoise,
                denoiser,
                device,
                aperture: args.pt_aperture.max(0.0),
                focus_distance: args.pt_focus_distance,
                volumetrics: args.pt_volumetrics,
                fog_density: args.pt_fog_density,
                exposure: args.pt_exposure,
                tone_mapping,
                ..motion_sdk_render::PathTraceConfig::default()
            })
        } else {
            None
        }
    };
    #[cfg(feature = "path-trace")]
    return Ok((t, name, path_trace_cfg));
    #[cfg(not(feature = "path-trace"))]
    return Ok((t, name));
}

/// `given * num / den` rounded, at least 1 (and even for MP4, which needs
/// even sizes).
fn scale_side(given: u32, num: u32, den: u32, even: bool) -> u32 {
    let exact = f64::from(given) * f64::from(num) / f64::from(den.max(1));
    if even {
        ((exact / 2.0).round() as u32 * 2).max(2)
    } else {
        (exact.round() as u32).max(1)
    }
}

fn default_output(scene_path: &Path, name: &str, format: ExportFormat) -> PathBuf {
    let stem = scene_path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "scene".into());
    let file = match format {
        ExportFormat::Mp4 => format!("{stem}-{name}.mp4"),
        ExportFormat::Gif => format!("{stem}-{name}.gif"),
        ExportFormat::PngSequence => format!("{stem}-{name}-frames"),
        _ => format!("{stem}-{name}.png"),
    };
    scene_path.with_file_name(file)
}

fn render(args: RenderArgs) -> Result<ExitCode, BoxError> {
    let path = &args.scene;
    let text = read_scene(path)?;
    let v = validate_str(&text, Mode::Final);
    for issue in v.report.warnings() {
        eprintln!("{issue}");
    }
    let Some(scene) = v.renderable() else {
        // Warnings were printed above; only the errors are left to show.
        for issue in v.report.errors() {
            eprintln!("{issue}");
        }
        return Ok(ExitCode::FAILURE);
    };
    #[cfg(feature = "path-trace")]
    let (target, name, path_trace_cfg) = target(scene, &args)?;
    #[cfg(not(feature = "path-trace"))]
    let (target, name) = target(scene, &args)?;
    let resolved = target.resolve(&scene.canvas, scene.timeline.duration);
    let (w, h) = (resolved.width, resolved.height);
    if w == 0 || h == 0 || w > 8192 || h > 8192 {
        return Err(format!("size {w}x{h} out of range (1..=8192)").into());
    }
    let named = args.export.is_some() || args.preset.is_some();
    let still = args.t.is_some()
        || !named && args.format.is_none()
        || matches!(
            resolved.format,
            ExportFormat::Png | ExportFormat::Html | ExportFormat::Webm
        );

    let start = Instant::now();
    #[cfg(feature = "path-trace")]
    if let Some(pt) = path_trace_cfg {
        if still
            && !args.contact_sheet
            && args.controlnet.is_none()
            && (!named || matches!(resolved.format, ExportFormat::Png))
        {
            let output = args
                .output
                .clone()
                .unwrap_or_else(|| PathBuf::from("out.png"));
            let time = args.t.or(target.frame_time).unwrap_or(resolved.start);
            let image =
                motion_sdk_render::path_trace_config::render_scene(scene, time as f32, w, h, &pt)?;
            image.save_png(&output)?;
            eprintln!(
                "{} -> {} ({w}x{h}, t={time}s) path-traced ({} spp, {} bounces, device={}, denoise={}, denoiser={}, tm={}) | total {:.0} ms",
                path.display(),
                output.display(),
                pt.samples,
                pt.max_bounces,
                pt.device,
                pt.denoise,
                pt.denoiser,
                pt.tone_mapping,
                start.elapsed().as_secs_f64() * 1000.0
            );
            return Ok(ExitCode::SUCCESS);
        }
    }
    let mut renderer = Renderer::new(scene)?;
    let base = args.scene.parent().unwrap_or(Path::new("."));
    for err in renderer.load_textures(scene, base) {
        eprintln!("warning: {err} (drawing it as plain colour)");
    }
    for err in renderer.load_models(scene, base) {
        eprintln!("warning: {err} (not drawn)");
    }
    for err in renderer.load_splats(scene, base) {
        eprintln!("warning: {err} (not drawn)");
    }
    let init = start.elapsed();

    let cn_mode = match &args.controlnet {
        Some(spec) => Some(motion_sdk_export::controlnet::ControlNetMode::parse(spec)?),
        None => None,
    };
    let cn_mood = motion_sdk_render::controlnet::ClayMood::parse(&args.controlnet_mood)
        .ok_or_else(|| {
            format!(
                "unknown --controlnet-mood {:?} (expected: studio, void, rembrandt, noir, overhead)",
                args.controlnet_mood
            )
        })?;
    let cn_depth = motion_sdk_render::controlnet::DepthMode::parse(&args.controlnet_depth)
        .ok_or_else(|| {
            format!(
                "unknown --controlnet-depth {:?} (expected: matte, raw)",
                args.controlnet_depth
            )
        })?;
    let cn_opts = motion_sdk_render::controlnet::ControlNetOptions {
        mood: cn_mood,
        depth_mode: cn_depth,
        ..Default::default()
    };

    if args.contact_sheet {
        let output = args.output.clone().unwrap_or_else(|| {
            let stem = path
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_else(|| "scene".into());
            path.with_file_name(format!("{stem}-contact-sheet.png"))
        });
        let sb = motion_sdk_export::storyboard::StoryboardOptions {
            cols: args.sheet_cols,
            rows: args.sheet_rows,
            tile_width: args.tile_width,
            controlnet: cn_mode
                .as_ref()
                .and_then(|m| m.passes.first().copied())
                .map(|p| (p, cn_opts)),
            ..Default::default()
        };
        let report = motion_sdk_export::storyboard::export_storyboard(
            &mut renderer,
            scene,
            &resolved,
            &output,
            &sb,
        )?;
        eprintln!(
            "{} -> {} ({}x{} storyboard, {} tiles, {}x{}) on {} | init {:.0} ms, total {:.0} ms",
            path.display(),
            report.output.display(),
            report.cols,
            report.rows,
            report.tiles,
            report.width,
            report.height,
            renderer.gpu().describe(),
            init.as_secs_f64() * 1e3,
            start.elapsed().as_secs_f64() * 1e3,
        );
        return Ok(ExitCode::SUCCESS);
    }

    if let Some(ref cn_mode) = cn_mode {
        if still {
            let output = args
                .output
                .clone()
                .unwrap_or_else(|| PathBuf::from("controlnet.png"));
            let time = args.t.or(target.frame_time).unwrap_or(resolved.start);
            let files = motion_sdk_export::controlnet::render_controlnet_still(
                &mut renderer,
                &resolved,
                time,
                &output,
                cn_mode,
                &cn_opts,
            )?;
            let joined: Vec<String> = files.iter().map(|p| p.display().to_string()).collect();
            eprintln!(
                "{} -> {} (controlnet {:?}, {w}x{h}, t={time}s) on {} | init {:.0} ms, total {:.0} ms",
                path.display(),
                joined.join(", "),
                cn_mode.passes,
                renderer.gpu().describe(),
                init.as_secs_f64() * 1e3,
                start.elapsed().as_secs_f64() * 1e3,
            );
            return Ok(ExitCode::SUCCESS);
        }

        let output = args.output.clone().unwrap_or_else(|| {
            default_output(path, &format!("{name}-controlnet"), resolved.format)
        });
        let opts = ExportOptions {
            duration: None,
            gif_dither: args.dither,
            gif_colors: args.gif_colors,
            encoder: args.encoder,
            verify_loop: Some(false),
            asset_dir: Some(base.to_path_buf()),
            #[cfg(feature = "path-trace")]
            path_trace: path_trace_cfg,
        };
        let report = motion_sdk_export::controlnet::export_controlnet(
            &mut renderer,
            scene,
            &target,
            &output,
            &opts,
            cn_mode,
            &cn_opts,
        )?;
        eprintln!(
            "{} [controlnet {:?}] -> {} | {:?} {}x{} @ {} fps, {} frames ({:.2}s) | {} on {} | {:.1} s total ({:.1} s rendering)",
            path.display(),
            cn_mode.passes,
            report.output.display(),
            report.format,
            report.width,
            report.height,
            report.fps,
            report.frames,
            report.duration,
            report.encoder,
            renderer.gpu().describe(),
            report.elapsed,
            report.render_secs,
        );
        return Ok(ExitCode::SUCCESS);
    }

    if still {
        let output = args
            .output
            .clone()
            .unwrap_or_else(|| PathBuf::from("out.png"));
        let time = args.t.or(target.frame_time).unwrap_or(resolved.start);
        let mut r = resolved.clone();
        r.motion_blur = target.motion_blur;
        let mut frame_renderer =
            FrameRenderer::new(&mut renderer, r).with_captions(&target.captions);
        #[cfg(feature = "path-trace")]
        if let Some(pt) = path_trace_cfg {
            frame_renderer = frame_renderer.with_path_trace(pt);
        }
        let image = frame_renderer.at(time)?;
        image.save_png(&output)?;
        let s = renderer.stats();
        eprintln!(
            "{} -> {} ({w}x{h}, t={time}s) on {} | {} draws, {} instances, {} culled | init {:.0} ms, total {:.0} ms",
            path.display(),
            output.display(),
            renderer.gpu().describe(),
            s.draw_calls,
            s.instances,
            s.culled,
            init.as_secs_f64() * 1e3,
            start.elapsed().as_secs_f64() * 1e3,
        );
        return Ok(ExitCode::SUCCESS);
    }

    let output = args
        .output
        .clone()
        .unwrap_or_else(|| default_output(path, &name, resolved.format));
    let opts = ExportOptions {
        duration: None,
        gif_dither: args.dither,
        gif_colors: args.gif_colors,
        encoder: args.encoder,
        verify_loop: if args.no_loop_check {
            Some(false)
        } else if args.require_seamless {
            Some(true)
        } else {
            None
        },
        asset_dir: Some(base.to_path_buf()),
        #[cfg(feature = "path-trace")]
        path_trace: path_trace_cfg,
    };
    let report = motion_sdk_export::export(&mut renderer, scene, &target, &output, &opts)?;
    match &report.audio {
        Some(motion_sdk_export::AudioOutput::Muxed) => {
            eprintln!("audio: muxed into {}", output.display())
        }
        Some(motion_sdk_export::AudioOutput::Sidecar(wav)) => eprintln!(
            "warning: no ffmpeg on PATH to mux the audio; wrote it to {}",
            wav.display()
        ),
        None => {}
    }
    let bytes = dir_or_file_size(&output);
    eprintln!(
        "{} [{name}] -> {} | {:?} {}x{} @ {} fps, {} frames ({:.2}s){} | {} on {} | {:.1} s total ({:.1} s rendering), {:.2} s per second of video | {}",
        path.display(),
        output.display(),
        report.format,
        report.width,
        report.height,
        report.fps,
        report.frames,
        report.duration,
        target
            .motion_blur
            .map(|m| format!(", motion blur x{}", m.samples))
            .unwrap_or_default(),
        report.encoder,
        renderer.gpu().describe(),
        report.elapsed,
        report.render_secs,
        report.realtime_factor(),
        human_bytes(bytes),
    );
    if report.format == ExportFormat::Gif && bytes > 15 << 20 {
        eprintln!(
            "warning: the GIF is {}; X rejects GIFs over 15 MB (lower --width/--height, --fps or --gif-colors)",
            human_bytes(bytes)
        );
    }
    if let Some(check) = report.loop_check {
        eprintln!("loop: {check}");
        if !check.seamless && args.require_seamless {
            return Ok(ExitCode::FAILURE);
        }
    }
    Ok(ExitCode::SUCCESS)
}

fn dir_or_file_size(p: &Path) -> u64 {
    if p.is_dir() {
        std::fs::read_dir(p)
            .map(|d| {
                d.filter_map(Result::ok)
                    .filter_map(|e| e.metadata().ok())
                    .map(|m| m.len())
                    .sum()
            })
            .unwrap_or(0)
    } else {
        std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)
    }
}

fn human_bytes(b: u64) -> String {
    if b >= 1 << 20 {
        format!("{:.1} MB", b as f64 / (1 << 20) as f64)
    } else {
        format!("{:.1} KB", b as f64 / 1024.0)
    }
}
