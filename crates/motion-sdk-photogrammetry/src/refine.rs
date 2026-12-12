//! The bounded evaluate, decide, correct loop. Each iteration runs the
//! pipeline (a deterministic, cached run like `photogrammetry run`), shows
//! the quality report to a judge, checks the judge's decision against the
//! recipe and applies it: regenerated views get a prompt adjustment and a
//! new attempt number, tuned parameters go into an effective recipe. Every
//! iteration appends one line to `decision_log.jsonl` with the input and
//! output hashes, the report and the decision, so a run can be audited and
//! replayed byte for byte.

use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};

use motion_sdk_spec::Severity;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::decide::{
    Decision, DecisionAction, HistoryEntry, Judge, JudgeInfo, JudgeInput, ReplayJudge, JUDGE_FORMAT,
};
use crate::eval::EvalReport;
use crate::manifest::{FileHash, Input};
use crate::pipeline::{self, RunOptions, Source, StageStatus};
use crate::provider::Adjustment;
use crate::recipe::{self, Provider, Recipe};
use crate::{io_err, sha256_hex, Error};

/// Format tag of each `decision_log.jsonl` line.
pub const DECISION_FORMAT: &str = "motion-sdk-photogrammetry-decision/1";

/// The log, in the output directory.
pub const LOG_FILE: &str = "decision_log.jsonl";

/// How to run the loop.
#[derive(Debug, Clone, Default)]
pub struct RefineOptions {
    /// Output directory (default: the recipe's `output.dir`).
    pub out_dir: Option<PathBuf>,
    /// Ignore the previous manifest on the first iteration.
    pub force: bool,
    /// Overrides the recipe's `refine.max_iterations`.
    pub max_iterations: Option<u32>,
}

/// Corrections accumulated by earlier decisions.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Corrections {
    /// `section.field` (`bake.feather`, `maps.normal_strength`) to the
    /// value set over the recipe.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub params: BTreeMap<String, Value>,
    /// Per image id: the prompt adjustment and attempt the provider gets.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub views: BTreeMap<String, Adjustment>,
}

/// What became of a decision.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// `accept`: the loop stopped with these outputs.
    Accepted,
    /// `abort`: the loop stopped unaccepted.
    Aborted,
    /// The correction was applied; another iteration follows.
    Applied,
    /// A correction on the last allowed iteration: the loop stopped
    /// unaccepted.
    Exhausted,
    /// The decision was invalid (unknown image or stage, bad value, no
    /// change); the loop stopped.
    Rejected,
    /// The judge failed or answered something that isn't a decision.
    JudgeFailed,
}

/// A stage of one iteration's run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct StageRecord {
    pub name: String,
    pub status: StageStatus,
    pub key: String,
}

/// One line of `decision_log.jsonl`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct DecisionRecord {
    pub format: String,
    /// Counts loops appended to the same log, from 1.
    pub session: u32,
    /// 1-based.
    pub iteration: u32,
    pub max_iterations: u32,
    pub judge: JudgeInfo,
    /// The recipe as run (`{out}/refine/recipe.<sha>.json` once parameters
    /// were tuned).
    pub recipe: FileHash,
    /// Corrections in force for this iteration.
    pub corrections: Corrections,
    /// The mesh and every image read, as in the manifest.
    pub inputs: Vec<Input>,
    /// Which stages ran and which were reused.
    pub stages: Vec<StageRecord>,
    pub report: EvalReport,
    /// Absent when the judge failed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision: Option<Decision>,
    pub outcome: Outcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub manifest_sha256: String,
    pub outputs: Vec<FileHash>,
}

/// How a loop ended.
#[derive(Debug, Clone)]
pub struct RefineReport {
    pub outcome: Outcome,
    pub session: u32,
    pub iterations: u32,
    pub out_dir: PathBuf,
    pub log: PathBuf,
    /// The last iteration's report.
    pub eval: EvalReport,
    pub records: Vec<DecisionRecord>,
}

impl RefineReport {
    pub fn accepted(&self) -> bool {
        self.outcome == Outcome::Accepted
    }
}

/// The stage a `tune_stage` names, as the recipe section it changes.
fn section(stage: &str) -> Option<&'static str> {
    match stage {
        "albedo" | "bake" => Some("bake"),
        "maps" => Some("maps"),
        "wrinkles" | "wrinkle" => Some("wrinkles"),
        s if s.starts_with("wrinkle:") => Some("wrinkles"),
        _ => None,
    }
}

/// Image ids the provider generates.
pub fn regenerable(recipe: &Recipe) -> Vec<String> {
    if !matches!(recipe.provider, Provider::Command { .. }) {
        return Vec::new();
    }
    let mut out: Vec<String> = recipe
        .views
        .iter()
        .filter(|v| v.image.is_none())
        .map(|v| v.key())
        .collect();
    for e in &recipe.expressions {
        for ev in e.all_views() {
            if ev.image.is_none() {
                out.push(format!("{}_{}", e.name, ev.view));
            }
        }
    }
    out
}

/// The recipe with `params` set over it, parsed and checked.
fn effective(base: &Value, params: &BTreeMap<String, Value>) -> Result<(String, Recipe), String> {
    let mut v = base.clone();
    for (key, value) in params {
        let (sec, field) = key
            .split_once('.')
            .ok_or_else(|| format!("{key:?} is not `section.field`"))?;
        let root = v.as_object_mut().ok_or("the recipe is not an object")?;
        let s = root
            .entry(sec.to_string())
            .or_insert_with(|| Value::Object(Default::default()));
        let obj = s
            .as_object_mut()
            .ok_or_else(|| format!("/{sec} is not an object"))?;
        obj.insert(field.to_string(), value.clone());
    }
    let text = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())? + "\n";
    let r = recipe::parse(&text).map_err(|i| join_issues(&i))?;
    let errors: Vec<_> = r
        .check()
        .into_iter()
        .filter(|i| i.severity == Severity::Error)
        .collect();
    if !errors.is_empty() {
        return Err(join_issues(&errors));
    }
    Ok((text, r))
}

fn join_issues(issues: &[motion_sdk_spec::Issue]) -> String {
    issues
        .iter()
        .map(|i| i.to_string())
        .collect::<Vec<_>>()
        .join("; ")
}

/// Check a decision and fold it into the corrections.
fn apply(
    action: &DecisionAction,
    corr: &Corrections,
    base: &Value,
    regenerable: &[String],
) -> Result<Corrections, String> {
    let mut next = corr.clone();
    match action {
        DecisionAction::Accept {} | DecisionAction::Abort { .. } => {}
        DecisionAction::RegenerateViews {
            view_ids,
            prompt_adjustments,
        } => {
            if view_ids.is_empty() {
                return Err("regenerate_views names no view".into());
            }
            for id in view_ids {
                if !regenerable.contains(id) {
                    return Err(if regenerable.is_empty() {
                        format!("can't regenerate {id:?}: the provider doesn't generate images")
                    } else {
                        format!(
                            "can't regenerate {id:?}: not a generated image ({})",
                            regenerable.join(", ")
                        )
                    });
                }
            }
            for k in prompt_adjustments.keys() {
                if !view_ids.contains(k) {
                    return Err(format!(
                        "prompt_adjustments names {k:?}, which isn't in view_ids"
                    ));
                }
            }
            for id in view_ids {
                let a = next.views.entry(id.clone()).or_default();
                a.attempt += 1;
                if let Some(p) = prompt_adjustments.get(id) {
                    a.prompt = p.trim().to_string();
                }
            }
        }
        DecisionAction::TuneStage {
            stage,
            param_overrides,
        } => {
            let sec = section(stage).ok_or_else(|| {
                format!("can't tune {stage:?}: tune_stage takes albedo, maps or wrinkles")
            })?;
            if param_overrides.is_empty() {
                return Err("tune_stage has no param_overrides".into());
            }
            for (k, v) in param_overrides {
                let field = match k.split_once('.') {
                    Some((s, f)) if s == sec => f,
                    Some((s, _)) => {
                        return Err(format!(
                            "{k:?} belongs to /{s}, not the {stage} stage (/{sec})"
                        ))
                    }
                    None => k.as_str(),
                };
                next.params.insert(format!("{sec}.{field}"), v.clone());
            }
            let (_, before) = effective(base, &corr.params)?;
            let (_, after) = effective(base, &next.params)?;
            if before == after {
                return Err("the overrides change nothing".into());
            }
        }
    }
    Ok(next)
}

fn read_log(path: &Path) -> Result<Vec<DecisionRecord>, Error> {
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(io_err(path, e)),
    };
    text.lines()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty())
        .map(|(i, l)| {
            serde_json::from_str(l)
                .map_err(|e| Error::Input(format!("{}:{}: {e}", path.display(), i + 1)))
        })
        .collect()
}

/// Every record in a decision log.
pub fn read_decision_log(path: &Path) -> Result<Vec<DecisionRecord>, Error> {
    read_log(path)
}

fn append(path: &Path, record: &DecisionRecord) -> Result<(), Error> {
    let line = serde_json::to_string(record).map_err(|e| Error::Input(e.to_string()))?;
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| io_err(path, e))?;
    writeln!(f, "{line}").map_err(|e| io_err(path, e))?;
    f.sync_data().map_err(|e| io_err(path, e))
}

fn absolute(p: &Path) -> String {
    std::path::absolute(p)
        .unwrap_or_else(|_| p.to_path_buf())
        .display()
        .to_string()
}

fn files(out: &Path, recipe: &Recipe) -> BTreeMap<String, String> {
    let mut f = BTreeMap::new();
    let mut add = |k: String, rel: String| {
        f.insert(k, absolute(&out.join(rel)));
    };
    add("report".into(), "eval/report.json".into());
    add("contact_sheet".into(), "eval/contact_sheet.png".into());
    add("manifest".into(), "manifest.json".into());
    add("pack".into(), format!("{}.pack.json", recipe.name));
    for m in [
        "albedo",
        "coverage",
        "normal_detail",
        "roughness",
        "thickness",
        "lip_mask",
    ] {
        add(m.into(), format!("maps/{m}.png"));
    }
    for e in &recipe.expressions {
        for kind in ["normal", "albedo"] {
            add(
                format!("wrinkle_{}_{kind}", e.name),
                format!("maps/wrinkle_{}_{kind}.png", e.name),
            );
        }
    }
    f
}

/// Run the loop on a recipe file.
pub fn refine(
    recipe_path: &Path,
    opts: &RefineOptions,
    judge: &mut dyn Judge,
) -> Result<RefineReport, Error> {
    refine_source(&Source::read(recipe_path)?, opts, judge)
}

/// Run the loop on a recipe held in memory.
pub fn refine_source(
    src: &Source,
    opts: &RefineOptions,
    judge: &mut dyn Judge,
) -> Result<RefineReport, Error> {
    let recipe = recipe::parse(&src.text).map_err(Error::Recipe)?;
    let errors: Vec<_> = recipe
        .check()
        .into_iter()
        .filter(|i| i.severity == Severity::Error)
        .collect();
    if !errors.is_empty() {
        return Err(Error::Recipe(errors));
    }
    let base: Value = serde_json::from_str(&src.text).map_err(|e| Error::Input(e.to_string()))?;
    let max = opts.max_iterations.unwrap_or(recipe.refine.max_iterations);
    if !(1..=32).contains(&max) {
        return Err(Error::Input(format!(
            "max_iterations {max} is outside 1 to 32"
        )));
    }
    let out_dir = opts
        .out_dir
        .clone()
        .unwrap_or_else(|| src.dir.join(&recipe.output.dir));
    std::fs::create_dir_all(&out_dir).map_err(|e| io_err(&out_dir, e))?;
    let log = out_dir.join(LOG_FILE);
    let session = read_log(&log)?.iter().map(|r| r.session).max().unwrap_or(0) + 1;
    let regen = regenerable(&recipe);
    let mut corr = Corrections::default();
    let mut history: Vec<HistoryEntry> = Vec::new();
    let mut records = Vec::new();
    let mut force = opts.force;
    for k in 1..=max {
        let (run_src, rec) = if corr.params.is_empty() {
            (src.clone(), recipe.clone())
        } else {
            let (text, r) = effective(&base, &corr.params).map_err(Error::Input)?;
            let sha = sha256_hex(text.as_bytes());
            let rel = format!("refine/recipe.{}.json", &sha[..16]);
            let path = out_dir.join(&rel);
            if let Some(d) = path.parent() {
                std::fs::create_dir_all(d).map_err(|e| io_err(d, e))?;
            }
            std::fs::write(&path, &text).map_err(|e| io_err(&path, e))?;
            (
                Source {
                    text,
                    file: format!("{{out}}/{rel}"),
                    dir: src.dir.clone(),
                },
                r,
            )
        };
        let run = pipeline::run_source(
            &run_src,
            &RunOptions {
                out_dir: Some(out_dir.clone()),
                force,
                regenerate: false,
                adjustments: corr.views.clone(),
            },
        )?;
        force = false;
        let tunable: BTreeMap<String, Value> = [
            ("albedo", serde_json::to_value(&rec.bake)),
            ("maps", serde_json::to_value(&rec.maps)),
            ("wrinkles", serde_json::to_value(&rec.wrinkles)),
        ]
        .into_iter()
        .map(|(k, v)| (k.to_string(), v.unwrap_or(Value::Null)))
        .collect();
        let input = JudgeInput {
            format: JUDGE_FORMAT.into(),
            iteration: k,
            max_iterations: max,
            out_dir: absolute(&out_dir),
            report: run.eval.clone(),
            files: files(&out_dir, &rec),
            regenerable: regen.clone(),
            tunable,
            history: history.clone(),
        };
        let (decision, outcome, error, next) = match judge.decide(&input) {
            Err(e) => (None, Outcome::JudgeFailed, Some(e.to_string()), None),
            Ok(d) => match apply(&d.action, &corr, &base, &regen) {
                Err(msg) => (Some(d), Outcome::Rejected, Some(msg), None),
                Ok(next) => {
                    let outcome = match d.action {
                        DecisionAction::Accept {} => Outcome::Accepted,
                        DecisionAction::Abort { .. } => Outcome::Aborted,
                        _ if k == max => Outcome::Exhausted,
                        _ => Outcome::Applied,
                    };
                    (Some(d), outcome, None, Some(next))
                }
            },
        };
        let keys: BTreeMap<&str, &str> = run
            .manifest
            .stages
            .iter()
            .map(|s| (s.name.as_str(), s.key.as_str()))
            .collect();
        let record = DecisionRecord {
            format: DECISION_FORMAT.into(),
            session,
            iteration: k,
            max_iterations: max,
            judge: judge.info(),
            recipe: run.manifest.recipe.clone(),
            corrections: corr.clone(),
            inputs: run.manifest.inputs.clone(),
            stages: run
                .stages
                .iter()
                .map(|(name, status)| StageRecord {
                    name: name.clone(),
                    status: *status,
                    key: keys.get(name.as_str()).unwrap_or(&"").to_string(),
                })
                .collect(),
            report: run.eval.clone(),
            decision: decision.clone(),
            outcome,
            error,
            manifest_sha256: sha256_hex(run.manifest.to_json().as_bytes()),
            outputs: run.manifest.outputs.clone(),
        };
        append(&log, &record)?;
        records.push(record);
        if let Some(d) = &decision {
            history.push(HistoryEntry {
                iteration: k,
                failed: run.eval.failed.clone(),
                action: d.action.clone(),
            });
        }
        if outcome != Outcome::Applied {
            return Ok(RefineReport {
                outcome,
                session,
                iterations: k,
                out_dir,
                log,
                eval: run.eval,
                records,
            });
        }
        if let Some(n) = next {
            corr = n;
        }
    }
    unreachable!("the last iteration never applies a correction")
}

/// A replay compared with the session it replayed.
#[derive(Debug, Clone)]
pub struct ReplayReport {
    /// The session replayed from the source log.
    pub source_session: u32,
    pub refine: RefineReport,
    /// Everything that came out different (empty: bit-for-bit identical
    /// inputs, reports, decisions and outputs).
    pub differences: Vec<String>,
}

impl ReplayReport {
    pub fn matched(&self) -> bool {
        self.differences.is_empty()
    }
}

/// Run a recipe again with the decisions of one session of a log (the last
/// by default) and compare every iteration's hashes, report and outcome.
/// Generators run again, so a replay is exact when they are deterministic
/// (or their images are still cached in the output directory).
pub fn replay(
    recipe_path: &Path,
    log_path: &Path,
    session: Option<u32>,
    opts: &RefineOptions,
) -> Result<ReplayReport, Error> {
    let all = read_log(log_path)?;
    let want = session
        .or_else(|| all.iter().map(|r| r.session).max())
        .ok_or_else(|| Error::Input(format!("{} has no decisions", log_path.display())))?;
    let old: Vec<DecisionRecord> = all.into_iter().filter(|r| r.session == want).collect();
    let first = old
        .first()
        .ok_or_else(|| Error::Input(format!("{} has no session {want}", log_path.display())))?;
    let decisions: Vec<Decision> = old.iter().map_while(|r| r.decision.clone()).collect();
    let mut judge = ReplayJudge {
        info: first.judge.clone(),
        decisions,
        next: 0,
    };
    let opts = RefineOptions {
        max_iterations: Some(first.max_iterations),
        ..opts.clone()
    };
    let report = refine(recipe_path, &opts, &mut judge)?;
    let mut differences = Vec::new();
    if report.records.len() != old.len() {
        differences.push(format!(
            "{} iterations, the log has {}",
            report.records.len(),
            old.len()
        ));
    }
    for (a, b) in old.iter().zip(&report.records) {
        let it = a.iteration;
        let mut diff = |what: &str, same: bool| {
            if !same {
                differences.push(format!("iteration {it}: {what} differ"));
            }
        };
        diff("recipes", a.recipe == b.recipe);
        diff("corrections", a.corrections == b.corrections);
        diff("inputs", a.inputs == b.inputs);
        diff("reports", a.report == b.report);
        diff("decisions", a.decision == b.decision);
        diff("outcomes", a.outcome == b.outcome && a.error == b.error);
        diff("manifests", a.manifest_sha256 == b.manifest_sha256);
        if a.outputs != b.outputs {
            let changed: Vec<&str> = a
                .outputs
                .iter()
                .filter(|o| !b.outputs.contains(o))
                .map(|o| o.path.as_str())
                .collect();
            differences.push(format!(
                "iteration {it}: outputs differ ({})",
                changed.join(", ")
            ));
        }
    }
    Ok(ReplayReport {
        source_session: want,
        refine: report,
        differences,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Value {
        serde_json::json!({
            "mesh": { "src": "head.glb" },
            "provider": { "command": { "program": "gen" } },
            "views": [ { "angle": "front" }, { "angle": "profile_left", "image": "p.png" } ],
        })
    }

    fn regen() -> Vec<String> {
        regenerable(&recipe::parse(&base().to_string()).unwrap())
    }

    #[test]
    fn only_generated_images_are_regenerable() {
        assert_eq!(regen(), ["front"]);
    }

    #[test]
    fn regenerating_counts_attempts_and_keeps_prompts() {
        let a = DecisionAction::RegenerateViews {
            view_ids: vec!["front".into()],
            prompt_adjustments: [("front".to_string(), "less light".to_string())]
                .into_iter()
                .collect(),
        };
        let c1 = apply(&a, &Corrections::default(), &base(), &regen()).unwrap();
        let b = DecisionAction::RegenerateViews {
            view_ids: vec!["front".into()],
            prompt_adjustments: BTreeMap::new(),
        };
        let c2 = apply(&b, &c1, &base(), &regen()).unwrap();
        assert_eq!(
            c2.views["front"],
            Adjustment {
                prompt: "less light".into(),
                attempt: 2
            }
        );
        let bad = DecisionAction::RegenerateViews {
            view_ids: vec!["profile_left".into()],
            prompt_adjustments: BTreeMap::new(),
        };
        assert!(apply(&bad, &c1, &base(), &regen())
            .unwrap_err()
            .contains("not a generated image"));
    }

    #[test]
    fn tuning_is_validated() {
        let tune = |stage: &str, k: &str, v: Value| DecisionAction::TuneStage {
            stage: stage.into(),
            param_overrides: [(k.to_string(), v)].into_iter().collect(),
        };
        let c = apply(
            &tune("albedo", "bake.feather", 0.06.into()),
            &Corrections::default(),
            &base(),
            &[],
        )
        .unwrap();
        assert_eq!(c.params["bake.feather"], serde_json::json!(0.06));
        let err = |a: &DecisionAction| apply(a, &c, &base(), &[]).unwrap_err();
        assert!(err(&tune("albedo", "feather", 0.06.into())).contains("change nothing"));
        assert!(err(&tune("albedo", "feather", 0.9.into())).contains("/bake/feather"));
        assert!(err(&tune("albedo", "fether", 0.1.into())).contains("fether"));
        assert!(err(&tune("maps", "bake.feather", 0.1.into())).contains("belongs to /bake"));
        assert!(err(&tune("eval", "max_clipped", 1.into())).contains("albedo, maps or wrinkles"));
    }
}
