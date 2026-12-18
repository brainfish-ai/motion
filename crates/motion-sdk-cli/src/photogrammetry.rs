//! `motion-sdk photogrammetry`: bake a head mesh and calibrated portrait
//! views into a rigged head asset pack (albedo, detail normal, roughness,
//! thickness, lip mask and expression wrinkle deltas).

use std::io::Read;
use std::path::PathBuf;
use std::process::ExitCode;

use motion_sdk_photogrammetry::decide::{CommandJudge, Judge, JudgeInput, RuleJudge};
use motion_sdk_photogrammetry::eval::EvalReport;
use motion_sdk_photogrammetry::pipeline::{self, RunOptions, StageStatus};
use motion_sdk_photogrammetry::refine::{self, RefineOptions, RefineReport};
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
    /// Run the evaluate, decide, correct loop: run the recipe, show the
    /// quality report to a judge (the built-in rules, or `--agent`), apply
    /// its decision (regenerate views, tune a stage, accept, abort) and
    /// repeat up to `--max-iterations` times. Appends every iteration to
    /// `decision_log.jsonl`. Exits 0 only when a judge accepts.
    Refine {
        recipe: PathBuf,
        /// Output directory (default: the recipe's `output.dir`).
        #[arg(long, short = 'o')]
        output: Option<PathBuf>,
        /// Most iterations (default: the recipe's `refine.max_iterations`,
        /// 4).
        #[arg(long)]
        max_iterations: Option<u32>,
        /// A judge program: gets the judge input JSON on stdin, prints a
        /// decision JSON on stdout. Default: the built-in rules.
        #[arg(long)]
        agent: Option<String>,
        /// An argument for `--agent` (repeat for more).
        #[arg(long = "agent-arg", allow_hyphen_values = true)]
        agent_args: Vec<String>,
        /// Ignore the previous manifest on the first iteration.
        #[arg(long)]
        force: bool,
        /// Print the decision log records as JSON.
        #[arg(long)]
        json: bool,
    },
    /// Run a recipe again with the decisions recorded in a decision log
    /// and check every iteration reproduces the logged hashes, reports and
    /// outcomes. Exits 1 on any difference.
    Replay {
        recipe: PathBuf,
        /// The decision log to replay.
        #[arg(long)]
        log: PathBuf,
        /// The session in the log (default: the last).
        #[arg(long)]
        session: Option<u32>,
        /// Output directory for the replay.
        #[arg(long, short = 'o')]
        output: Option<PathBuf>,
        #[arg(long)]
        json: bool,
    },
    /// Print the quality report (`eval/report.json`) of an output
    /// directory. Exits 1 when a check failed.
    Eval {
        dir: PathBuf,
        #[arg(long)]
        json: bool,
    },
    /// The built-in judge as a filter: reads a judge input JSON on stdin
    /// and prints its decision JSON, the same contract as `--agent`.
    Judge,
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
    /// Print a JSON Schema: the recipe (default), the run manifest, the
    /// head pack, the quality report, the judge input, a decision or a
    /// decision log record.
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
    Eval,
    JudgeInput,
    Decision,
    DecisionLog,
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
                print_eval_summary(&report.eval);
            }
            Ok(ExitCode::SUCCESS)
        }
        PhotogrammetryCommand::Refine {
            recipe,
            output,
            max_iterations,
            agent,
            agent_args,
            force,
            json,
        } => {
            let opts = RefineOptions {
                out_dir: output,
                force,
                max_iterations,
            };
            let mut rules = RuleJudge;
            let mut command;
            let judge: &mut dyn Judge = match agent {
                Some(program) => {
                    command = CommandJudge {
                        program,
                        args: agent_args,
                    };
                    &mut command
                }
                None => &mut rules,
            };
            let report = match refine::refine(&recipe, &opts, judge) {
                Ok(r) => r,
                Err(Error::Recipe(issues)) => {
                    print_issues(&issues, json)?;
                    return Ok(ExitCode::FAILURE);
                }
                Err(e) => return Err(e.into()),
            };
            if json {
                println!("{}", serde_json::to_string_pretty(&report.records)?);
            } else {
                print_refine(&report);
            }
            Ok(if report.accepted() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        PhotogrammetryCommand::Replay {
            recipe,
            log,
            session,
            output,
            json,
        } => {
            let opts = RefineOptions {
                out_dir: output,
                ..Default::default()
            };
            let r = refine::replay(&recipe, &log, session, &opts)?;
            if json {
                let out = serde_json::json!({
                    "session": r.source_session,
                    "replay_session": r.refine.session,
                    "matched": r.matched(),
                    "differences": r.differences,
                    "outcome": r.refine.outcome,
                    "iterations": r.refine.iterations,
                });
                println!("{}", serde_json::to_string_pretty(&out)?);
            } else {
                print_refine(&r.refine);
                if r.matched() {
                    println!(
                        "replay of session {} matches the log bit for bit ({})",
                        r.source_session,
                        iterations(r.refine.iterations)
                    );
                } else {
                    for d in &r.differences {
                        println!("differs  {d}");
                    }
                }
            }
            Ok(if r.matched() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        PhotogrammetryCommand::Eval { dir, json } => {
            let report = pipeline::read_eval(&dir.join("eval/report.json"))?;
            if json {
                println!("{}", serde_json::to_string_pretty(&report)?);
            } else {
                for c in &report.checks {
                    let mark = if c.skipped {
                        "skip"
                    } else if c.passed {
                        "ok"
                    } else {
                        "FAIL"
                    };
                    println!("{mark:>4}  {:<44} {}", c.id, c.message);
                }
                print_eval_summary(&report);
            }
            Ok(if report.passed {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        PhotogrammetryCommand::Judge => {
            let mut text = String::new();
            std::io::stdin().read_to_string(&mut text)?;
            let input: JudgeInput =
                serde_json::from_str(&text).map_err(|e| format!("judge input: {e}"))?;
            let decision = RuleJudge.decide(&input)?;
            println!("{}", serde_json::to_string(&decision)?);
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
                SchemaKind::Eval => "photogrammetry-eval.schema.json",
                SchemaKind::JudgeInput => "photogrammetry-judge-input.schema.json",
                SchemaKind::Decision => "photogrammetry-decision.schema.json",
                SchemaKind::DecisionLog => "photogrammetry-decision-log.schema.json",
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

fn print_eval_summary(report: &EvalReport) {
    let total = report.checks.len();
    if report.passed {
        println!("eval: all {total} checks pass");
    } else {
        println!(
            "eval: {} of {total} checks failed: {}",
            report.failed.len(),
            report.failed.join(", ")
        );
    }
}

fn print_refine(report: &RefineReport) {
    for r in &report.records {
        let ran = r
            .stages
            .iter()
            .filter(|s| s.status == StageStatus::Ran)
            .count();
        let action = r
            .decision
            .as_ref()
            .map(|d| format!("{} ({})", d.action.name(), d.rationale))
            .unwrap_or_else(|| "no decision".into());
        println!(
            "iteration {}: {} stages ran, {} checks failed -> {action}",
            r.iteration,
            ran,
            r.report.failed.len()
        );
        if let Some(e) = &r.error {
            println!("  {e}");
        }
    }
    println!(
        "{:?} after {}; log: {} (session {})",
        report.outcome,
        iterations(report.iterations),
        report.log.display(),
        report.session
    );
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

fn iterations(n: u32) -> String {
    if n == 1 {
        "1 iteration".into()
    } else {
        format!("{n} iterations")
    }
}
