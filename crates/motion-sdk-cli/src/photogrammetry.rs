//! `motion-sdk photogrammetry`: bake a head mesh and calibrated portrait
//! views into a rigged head asset pack (albedo, detail normal, roughness,
//! thickness, lip mask and expression wrinkle deltas).

use std::path::PathBuf;
use std::process::ExitCode;

use motion_sdk_photogrammetry::pipeline::{self, RunOptions, StageStatus};
use motion_sdk_photogrammetry::{fixture, recipe, schemas, Error};
use motion_sdk_spec::{Issue, Severity};

use crate::BoxError;

#[derive(clap::Subcommand)]
pub enum PhotogrammetryCommand {
    /// Run a recipe: generate missing views (with a `command` provider),
    /// fit the cameras, bake the maps and wrinkle deltas, and write the
    /// head pack, scenes and `manifest.json`. Stages whose inputs and
    /// config are unchanged are reused.
    Run {
        recipe: PathBuf,
        /// Output directory (default: the recipe's `output.dir`, relative
        /// to the recipe).
        #[arg(long, short = 'o')]
        output: Option<PathBuf>,
        /// Run every stage, ignoring the previous manifest.
        #[arg(long)]
        force: bool,
        /// Run the view generator again even for images it already made.
        #[arg(long)]
        regenerate: bool,
        /// Print the manifest and stage statuses as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Check a recipe without running it; prints issues with JSON Pointer
    /// paths and suggested fixes.
    Validate {
        recipe: PathBuf,
        /// Print the issues as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Re-hash an output directory against its `manifest.json` and
    /// validate the written scenes and pack. Exits 1 on any difference.
    Check {
        dir: PathBuf,
        #[arg(long)]
        json: bool,
    },
    /// Write the procedural test head (mesh, rendered views and recipe)
    /// into a directory, to try the pipeline end to end.
    Fixture {
        dir: PathBuf,
        /// Edge of each rendered view in pixels.
        #[arg(long, default_value_t = 384)]
        size: u32,
        /// Map resolution written into the recipe.
        #[arg(long, default_value_t = 256)]
        resolution: u32,
        /// Leave out the expression views.
        #[arg(long)]
        neutral_only: bool,
    },
    /// Print a JSON Schema: the recipe (default), the run manifest or the
    /// head pack.
    Schema {
        #[arg(value_enum, default_value_t = SchemaKind::Recipe)]
        kind: SchemaKind,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, clap::ValueEnum)]
pub enum SchemaKind {
    Recipe,
    Manifest,
    Pack,
}

pub fn run(cmd: PhotogrammetryCommand) -> Result<ExitCode, BoxError> {
    match cmd {
        PhotogrammetryCommand::Run {
            recipe,
            output,
            force,
            regenerate,
            json,
        } => {
            let opts = RunOptions {
                out_dir: output,
                force,
                regenerate,
                ..Default::default()
            };
            let report = match pipeline::run(&recipe, &opts) {
                Ok(r) => r,
                Err(Error::Recipe(issues)) => {
                    print_issues(&issues, json)?;
                    return Ok(ExitCode::FAILURE);
                }
                Err(e) => return Err(e.into()),
            };
            if json {
                let stages: Vec<_> = report
                    .stages
                    .iter()
                    .map(|(name, status)| serde_json::json!({ "name": name, "status": status }))
                    .collect();
                let out = serde_json::json!({
                    "out_dir": report.out_dir,
                    "stages": stages,
                    "warnings": report.warnings,
                    "manifest": report.manifest,
                });
                println!("{}", serde_json::to_string_pretty(&out)?);
            } else {
                for issue in &report.warnings {
                    eprintln!("{issue}");
                }
                for (name, status) in &report.stages {
                    let s = match status {
                        StageStatus::Ran => "ran",
                        StageStatus::Cached => "cached",
                    };
                    println!("{s:>6}  {name}");
                }
                let name = &report.manifest.name;
                println!(
                    "wrote {} ({} outputs): {name}.pack.json, {name}.scene.json",
                    report.out_dir.display(),
                    report.manifest.outputs.len()
                );
            }
            Ok(ExitCode::SUCCESS)
        }
        PhotogrammetryCommand::Validate { recipe, json } => {
            let text = std::fs::read_to_string(&recipe)
                .map_err(|e| format!("{}: {e}", recipe.display()))?;
            let issues = match recipe::parse(&text) {
                Ok(r) => r.check(),
                Err(issues) => issues,
            };
            print_issues(&issues, json)?;
            let failed = issues.iter().any(|i| i.severity == Severity::Error);
            if !json && issues.is_empty() {
                println!("ok");
            }
            Ok(if failed {
                ExitCode::FAILURE
            } else {
                ExitCode::SUCCESS
            })
        }
        PhotogrammetryCommand::Check { dir, json } => {
            let report = pipeline::check(&dir)?;
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                for f in &report.changed {
                    println!("changed  {f}");
                }
                for f in &report.missing {
                    println!("missing  {f}");
                }
                for i in &report.scene_issues {
                    println!("{i}");
                }
                if let Some(e) = &report.pack_error {
                    println!("pack: {e}");
                }
                if report.ok() {
                    println!("ok: {} outputs match the manifest", report.files);
                }
            }
            Ok(if report.ok() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        PhotogrammetryCommand::Fixture {
            dir,
            size,
            resolution,
            neutral_only,
        } => {
            if !(64..=2048).contains(&size) {
                return Err("--size takes 64 to 2048 pixels".into());
            }
            let opts = fixture::Options {
                image_size: size,
                resolution,
                expressions: !neutral_only,
            };
            let recipe = fixture::write(&dir, &opts)?;
            println!(
                "wrote {}; run `motion-sdk photogrammetry run {}`",
                dir.display(),
                recipe.display()
            );
            Ok(ExitCode::SUCCESS)
        }
        PhotogrammetryCommand::Schema { kind } => {
            let file = match kind {
                SchemaKind::Recipe => "photogrammetry-recipe.schema.json",
                SchemaKind::Manifest => "photogrammetry-manifest.schema.json",
                SchemaKind::Pack => "head-pack.schema.json",
            };
            let (_, schema) = schemas()
                .into_iter()
                .find(|(n, _)| *n == file)
                .ok_or("schema missing")?;
            println!("{}", serde_json::to_string_pretty(&schema)?);
            Ok(ExitCode::SUCCESS)
        }
    }
}

fn print_issues(issues: &[Issue], json: bool) -> Result<(), BoxError> {
    if json {
        println!("{}", serde_json::to_string_pretty(issues)?);
    } else {
        for issue in issues {
            eprintln!("{issue}");
        }
    }
    Ok(())
}
