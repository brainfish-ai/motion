//! The decision gate between two runs of the refine loop. A judge reads the
//! quality report (plus the contact sheet and maps, by path) and answers
//! with one action: accept, regenerate named views, tune one stage's
//! parameters, or abort. The built-in rules are deterministic; an agent
//! plugs in as a command that reads a [`JudgeInput`] on stdin and writes a
//! [`Decision`] on stdout.

use std::collections::BTreeMap;
use std::io::Write;
use std::process::{Command, Stdio};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::eval::{Check, CheckKind, EvalReport};
use crate::Error;

/// Format tag of the judge input.
pub const JUDGE_FORMAT: &str = "motion-sdk-photogrammetry-judge/1";

/// What to do next. Single-key objects: `{"accept": {}}`,
/// `{"regenerate_views": {...}}`, `{"tune_stage": {...}}`,
/// `{"abort": {...}}` (CamelCase keys are accepted too).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum DecisionAction {
    /// Keep this run's outputs and stop.
    #[serde(alias = "Accept")]
    Accept {},
    /// Ask the provider for these images again (view ids, or
    /// `<expression>_<view>` for expression images); every other image is
    /// reused. Needs a `command` provider.
    #[serde(alias = "RegenerateViews")]
    RegenerateViews {
        view_ids: Vec<String>,
        /// Per image id: text added to the recipe's prompt.
        #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
        prompt_adjustments: BTreeMap<String, String>,
    },
    /// Change parameters of one stage and rerun it and what depends on it:
    /// `albedo` takes `bake` fields, `maps` takes `maps` fields, `wrinkles`
    /// takes `wrinkles` fields (`feather` or `bake.feather`).
    #[serde(alias = "TuneStage")]
    TuneStage {
        stage: String,
        param_overrides: BTreeMap<String, Value>,
    },
    /// Stop without accepting.
    #[serde(alias = "Abort")]
    Abort { reason: String },
}

impl DecisionAction {
    pub fn name(&self) -> &'static str {
        match self {
            DecisionAction::Accept {} => "accept",
            DecisionAction::RegenerateViews { .. } => "regenerate_views",
            DecisionAction::TuneStage { .. } => "tune_stage",
            DecisionAction::Abort { .. } => "abort",
        }
    }
}

/// A judge's answer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Decision {
    pub action: DecisionAction,
    /// Why, for the decision log.
    #[serde(default)]
    pub rationale: String,
}

/// An earlier iteration of the same loop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct HistoryEntry {
    pub iteration: u32,
    /// Ids of the checks that failed.
    pub failed: Vec<String>,
    pub action: DecisionAction,
}

/// What a judge is shown after each run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct JudgeInput {
    pub format: String,
    /// 1-based.
    pub iteration: u32,
    pub max_iterations: u32,
    /// Absolute output directory.
    pub out_dir: String,
    pub report: EvalReport,
    /// Absolute paths: `report`, `contact_sheet`, `manifest`, `pack`,
    /// `albedo`, `coverage`, `normal_detail`, `roughness`, `thickness`,
    /// `lip_mask`, `wrinkle_<expression>_normal` and `_albedo`.
    pub files: BTreeMap<String, String>,
    /// Image ids `regenerate_views` may name (images the provider
    /// generates); empty with a `local` provider.
    pub regenerable: Vec<String>,
    /// Current parameters of each stage `tune_stage` may name.
    pub tunable: BTreeMap<String, Value>,
    pub history: Vec<HistoryEntry>,
}

/// Who decided, as recorded in the decision log.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum JudgeInfo {
    /// The built-in deterministic rules.
    Rules {},
    /// An external program (stdin `JudgeInput`, stdout `Decision`).
    Command { program: String, args: Vec<String> },
}

pub trait Judge {
    fn info(&self) -> JudgeInfo;
    fn decide(&mut self, input: &JudgeInput) -> Result<Decision, Error>;
}

/// The default judge: deterministic rules over the report.
///
/// 1. Everything passes: accept.
/// 2. Image failures (clipping, shading, shadows, sharpness, resolution,
///    expression delta, wrinkle SNR, and exposure or white balance beyond
///    what exposure matching corrects): regenerate those images with a
///    prompt adjustment per failure, or abort naming them when the
///    provider can't (or already tried twice).
/// 3. Stage failures: turn on exposure matching, then Poisson blending,
///    then widen the feather (seams); raise the detail normal strength
///    (pores). One stage per iteration.
/// 4. Anything else (coverage, holes, lip mask): abort with what to fix.
#[derive(Debug, Clone, Copy, Default)]
pub struct RuleJudge;

/// How many times a regenerated image may come back failing before the
/// rules give up on it.
const MAX_ATTEMPTS: usize = 2;

fn phrase(c: &Check) -> String {
    match c.check {
        CheckKind::Clipping => {
            "correct exposure with no clipped highlights or crushed shadows".into()
        }
        CheckKind::Exposure => "exposure matching the reference view".into(),
        CheckKind::WhiteBalance => "neutral white balance matching the reference view".into(),
        CheckKind::Shading => "flat, even, shadowless lighting".into(),
        CheckKind::Shadows => "no cast shadows, soft even fill light".into(),
        CheckKind::Sharpness => "sharp focus with no blur".into(),
        CheckKind::Resolution => "higher resolution with the head filling the frame".into(),
        CheckKind::ExpressionDelta => format!(
            "a clearly visible peak {} expression",
            c.expression.as_deref().unwrap_or("facial")
        ),
        CheckKind::WrinkleSnr => "the same camera, framing and lighting as the neutral view".into(),
        _ => String::new(),
    }
}

fn param<'a>(input: &'a JudgeInput, stage: &str, field: &str) -> Option<&'a Value> {
    input.tunable.get(stage).and_then(|v| v.get(field))
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

/// The first stage tune the failures call for that isn't in place yet.
fn tune(
    input: &JudgeInput,
    failed: &[&Check],
) -> Option<(String, BTreeMap<String, Value>, String)> {
    let has = |k: CheckKind| failed.iter().find(|c| c.check == k);
    let set = |stage: &str, pairs: Vec<(&str, Value)>, why: String| {
        let changed: BTreeMap<String, Value> = pairs
            .into_iter()
            .filter(|(k, v)| param(input, stage, k) != Some(v))
            .map(|(k, v)| (k.to_string(), v))
            .collect();
        (!changed.is_empty()).then(|| (stage.to_string(), changed, why))
    };
    let matching = param(input, "albedo", "exposure_match").and_then(Value::as_bool);
    let exposure = failed.iter().find(|c| {
        matches!(c.check, CheckKind::Exposure | CheckKind::WhiteBalance)
            && c.params.iter().any(|p| p == "bake.exposure_match")
    });
    if let Some(c) = exposure {
        if let Some(t) = set(
            "albedo",
            vec![("exposure_match", Value::Bool(true))],
            format!("{} fails with exposure matching off", c.id),
        ) {
            return Some(t);
        }
    }
    if let Some(c) = has(CheckKind::SeamEnergy) {
        let why = |what: &str| format!("{} ({:.2} > {:.2}): {what}", c.id, c.value, c.threshold);
        if matching == Some(false) {
            return set(
                "albedo",
                vec![("exposure_match", Value::Bool(true))],
                why("match exposures"),
            );
        }
        if param(input, "albedo", "blend").and_then(Value::as_str) == Some("feather") {
            return set(
                "albedo",
                vec![("blend", Value::from("poisson"))],
                why("stitch in the gradient domain"),
            );
        }
        let feather = param(input, "albedo", "feather")
            .and_then(Value::as_f64)
            .unwrap_or(0.03);
        let iters = param(input, "albedo", "poisson_iterations")
            .and_then(Value::as_u64)
            .unwrap_or(64);
        if feather < 0.12 {
            return set(
                "albedo",
                vec![
                    (
                        "feather",
                        Value::from(round3((feather * 2.0).clamp(0.01, 0.12))),
                    ),
                    ("poisson_iterations", Value::from((iters * 2).min(512))),
                ],
                why("widen the feather and solve longer"),
            );
        }
    }
    if let Some(c) = has(CheckKind::PoreEnergy) {
        let ns = param(input, "maps", "normal_strength")
            .and_then(Value::as_f64)
            .unwrap_or(6.0);
        let ps = param(input, "maps", "pore_strength")
            .and_then(Value::as_f64)
            .unwrap_or(0.6);
        let next = round3((ns * 1.5).clamp(6.0, 100.0));
        return set(
            "maps",
            vec![
                ("normal_strength", Value::from(next)),
                (
                    "pore_strength",
                    Value::from(round3((ps + 0.3).clamp(0.6, 4.0))),
                ),
            ],
            format!(
                "{} ({:.4} < {:.4}): strengthen the detail normal",
                c.id, c.value, c.threshold
            ),
        );
    }
    None
}

impl Judge for RuleJudge {
    fn info(&self) -> JudgeInfo {
        JudgeInfo::Rules {}
    }

    fn decide(&mut self, input: &JudgeInput) -> Result<Decision, Error> {
        let report = &input.report;
        if report.passed {
            return Ok(Decision {
                action: DecisionAction::Accept {},
                rationale: format!("all {} checks pass", report.checks.len()),
            });
        }
        let failed: Vec<&Check> = report.failures().collect();

        // Images only new pictures can fix.
        let mut images: BTreeMap<String, (Vec<String>, Vec<String>)> = BTreeMap::new();
        for c in &failed {
            let targets: Vec<String> = match (&c.image, c.check) {
                (Some(img), _) if c.params.is_empty() => vec![img.clone()],
                (None, CheckKind::WrinkleSnr) => report
                    .checks
                    .iter()
                    .filter(|x| x.expression == c.expression && x.view_id.is_some())
                    .filter_map(|x| x.image.clone())
                    .fold(Vec::new(), |mut v, i| {
                        if !v.contains(&i) {
                            v.push(i);
                        }
                        v
                    }),
                _ => continue,
            };
            for t in targets {
                let e = images.entry(t).or_default();
                let p = phrase(c);
                if !p.is_empty() && !e.0.contains(&p) {
                    e.0.push(p);
                }
                e.1.push(c.id.clone());
            }
        }
        if !images.is_empty() {
            let attempts = |id: &str| {
                input
                    .history
                    .iter()
                    .filter(|h| {
                        matches!(&h.action, DecisionAction::RegenerateViews { view_ids, .. } if view_ids.iter().any(|v| v == id))
                    })
                    .count()
            };
            let (go, stuck): (Vec<_>, Vec<_>) = images
                .iter()
                .partition(|(id, _)| input.regenerable.contains(id) && attempts(id) < MAX_ATTEMPTS);
            if stuck.is_empty() {
                let view_ids: Vec<String> = go.iter().map(|(id, _)| (*id).clone()).collect();
                let prompt_adjustments = go
                    .iter()
                    .map(|(id, (p, _))| ((*id).clone(), p.join(", ")))
                    .collect();
                let why: Vec<String> = go.iter().flat_map(|(_, (_, ids))| ids.clone()).collect();
                return Ok(Decision {
                    action: DecisionAction::RegenerateViews {
                        view_ids,
                        prompt_adjustments,
                    },
                    rationale: format!("new images needed: {}", why.join(", ")),
                });
            }
            let list: Vec<String> = stuck
                .iter()
                .map(|(id, (_, ids))| {
                    let why = if input.regenerable.contains(id) {
                        format!("still failing after {MAX_ATTEMPTS} regenerations")
                    } else {
                        "not generated by the provider".into()
                    };
                    format!("{id} ({}; {why})", ids.join(", "))
                })
                .collect();
            return Ok(Decision {
                action: DecisionAction::Abort {
                    reason: format!("replace these images: {}", list.join("; ")),
                },
                rationale: "image failures the loop can't fix".into(),
            });
        }

        if let Some((stage, param_overrides, why)) = tune(input, &failed) {
            return Ok(Decision {
                action: DecisionAction::TuneStage {
                    stage,
                    param_overrides,
                },
                rationale: why,
            });
        }

        let reasons: Vec<String> = failed
            .iter()
            .map(|c| format!("{}: {}", c.id, c.message))
            .collect();
        Ok(Decision {
            action: DecisionAction::Abort {
                reason: reasons.join("; "),
            },
            rationale: "no correction the rules know of".into(),
        })
    }
}

/// An external judge: runs `program args...` per iteration with the
/// [`JudgeInput`] JSON on stdin and reads one [`Decision`] JSON from
/// stdout. A non-zero exit or unparseable output stops the loop.
#[derive(Debug, Clone)]
pub struct CommandJudge {
    pub program: String,
    pub args: Vec<String>,
}

impl Judge for CommandJudge {
    fn info(&self) -> JudgeInfo {
        JudgeInfo::Command {
            program: self.program.clone(),
            args: self.args.clone(),
        }
    }

    fn decide(&mut self, input: &JudgeInput) -> Result<Decision, Error> {
        let mut child = Command::new(&self.program)
            .args(&self.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit())
            .spawn()
            .map_err(|e| Error::Input(format!("can't run the judge {:?}: {e}", self.program)))?;
        let text = serde_json::to_string(input).map_err(|e| Error::Input(e.to_string()))?;
        if let Some(mut stdin) = child.stdin.take() {
            // A judge that exits without reading stdin is fine.
            let _ = stdin.write_all(text.as_bytes());
        }
        let out = child
            .wait_with_output()
            .map_err(|e| Error::Input(format!("the judge {:?} failed: {e}", self.program)))?;
        if !out.status.success() {
            return Err(Error::Input(format!(
                "the judge {:?} exited with {}",
                self.program, out.status
            )));
        }
        parse_decision(&String::from_utf8_lossy(&out.stdout))
    }
}

/// Parse a judge's stdout.
pub fn parse_decision(text: &str) -> Result<Decision, Error> {
    serde_json::from_str(text.trim()).map_err(|e| {
        Error::Input(format!(
            "the judge's output is not a decision ({e}); expected e.g. {{\"action\": {{\"accept\": {{}}}}, \"rationale\": \"...\"}}, see schema/photogrammetry-decision.schema.json"
        ))
    })
}

/// Answers with decisions recorded earlier, as the judge that made them.
#[derive(Debug, Clone)]
pub struct ReplayJudge {
    pub info: JudgeInfo,
    pub decisions: Vec<Decision>,
    pub next: usize,
}

impl Judge for ReplayJudge {
    fn info(&self) -> JudgeInfo {
        self.info.clone()
    }

    fn decide(&mut self, _: &JudgeInput) -> Result<Decision, Error> {
        let d = self.decisions.get(self.next).cloned().ok_or_else(|| {
            Error::Input(format!(
                "the log has no decision for iteration {}",
                self.next + 1
            ))
        })?;
        self.next += 1;
        Ok(d)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::eval::{Bound, ContactSheet};

    fn check(id: &str, kind: CheckKind, image: Option<&str>, params: &[&str]) -> Check {
        Check {
            id: id.into(),
            check: kind,
            stage: if image.is_some() { "views" } else { "albedo" }.into(),
            view_id: image.map(str::to_string),
            expression: None,
            image: image.map(str::to_string),
            value: 1.0,
            threshold: 0.5,
            bound: Bound::AtMost,
            passed: false,
            skipped: false,
            params: params.iter().map(|s| s.to_string()).collect(),
            message: "bad".into(),
        }
    }

    fn input(checks: Vec<Check>, regenerable: &[&str]) -> JudgeInput {
        let sheet = ContactSheet {
            path: "eval/contact_sheet.png".into(),
            width: 1,
            height: 1,
            tiles: Vec::new(),
        };
        let mut tunable = BTreeMap::new();
        tunable.insert(
            "albedo".into(),
            serde_json::json!({ "exposure_match": true, "blend": "poisson", "feather": 0.03, "poisson_iterations": 64 }),
        );
        tunable.insert(
            "maps".into(),
            serde_json::json!({ "normal_strength": 6.0, "pore_strength": 0.6 }),
        );
        JudgeInput {
            format: JUDGE_FORMAT.into(),
            iteration: 1,
            max_iterations: 4,
            out_dir: "/tmp/out".into(),
            report: EvalReport::new("head", checks, sheet),
            files: BTreeMap::new(),
            regenerable: regenerable.iter().map(|s| s.to_string()).collect(),
            tunable,
            history: Vec::new(),
        }
    }

    #[test]
    fn decisions_parse_both_spellings() {
        let a = parse_decision(r#"{"action": {"accept": {}}, "rationale": "ok"}"#).unwrap();
        assert_eq!(a.action, DecisionAction::Accept {});
        let b = parse_decision(
            r#"{"action": {"RegenerateViews": {"view_ids": ["front"], "prompt_adjustments": {"front": "less light"}}}}"#,
        )
        .unwrap();
        assert_eq!(b.action.name(), "regenerate_views");
        let c = parse_decision(
            r#"{"action": {"tune_stage": {"stage": "albedo", "param_overrides": {"feather": 0.06}}}}"#,
        )
        .unwrap();
        assert_eq!(c.action.name(), "tune_stage");
        assert!(parse_decision(r#"{"action": "accept"}"#).is_err());
        assert!(parse_decision(r#"{"action": {"retry": {}}}"#).is_err());
    }

    #[test]
    fn rules_regenerate_failing_views_with_prompts() {
        let mut j = RuleJudge;
        let inp = input(
            vec![
                check("clipping:left", CheckKind::Clipping, Some("left"), &[]),
                check("sharpness:left", CheckKind::Sharpness, Some("left"), &[]),
            ],
            &["front", "left"],
        );
        let d = j.decide(&inp).unwrap();
        let DecisionAction::RegenerateViews {
            view_ids,
            prompt_adjustments,
        } = d.action
        else {
            panic!("{d:?}");
        };
        assert_eq!(view_ids, ["left"]);
        assert!(prompt_adjustments["left"].contains("exposure"));
        assert!(prompt_adjustments["left"].contains("sharp focus"));
    }

    #[test]
    fn rules_abort_when_the_provider_cant_regenerate() {
        let inp = input(
            vec![check(
                "clipping:left",
                CheckKind::Clipping,
                Some("left"),
                &[],
            )],
            &[],
        );
        let d = RuleJudge.decide(&inp).unwrap();
        assert!(matches!(&d.action, DecisionAction::Abort { reason } if reason.contains("left")));
    }

    #[test]
    fn rules_tune_seams_step_by_step() {
        let seam = || {
            check(
                "seam_energy:albedo",
                CheckKind::SeamEnergy,
                None,
                &["bake.blend"],
            )
        };
        let mut inp = input(vec![seam()], &[]);
        let d = RuleJudge.decide(&inp).unwrap();
        let DecisionAction::TuneStage {
            stage,
            param_overrides,
        } = d.action
        else {
            panic!("{d:?}");
        };
        assert_eq!(stage, "albedo");
        assert_eq!(param_overrides["feather"], serde_json::json!(0.06));
        assert_eq!(
            param_overrides["poisson_iterations"],
            serde_json::json!(128)
        );
        inp.tunable.get_mut("albedo").unwrap()["feather"] = serde_json::json!(0.12);
        let d = RuleJudge.decide(&inp).unwrap();
        assert_eq!(d.action.name(), "abort");
    }

    #[test]
    fn rules_turn_exposure_matching_on() {
        let mut inp = input(
            vec![check(
                "exposure:left",
                CheckKind::Exposure,
                Some("left"),
                &["bake.exposure_match"],
            )],
            &[],
        );
        inp.tunable.get_mut("albedo").unwrap()["exposure_match"] = serde_json::json!(false);
        let d = RuleJudge.decide(&inp).unwrap();
        assert_eq!(
            d.action,
            DecisionAction::TuneStage {
                stage: "albedo".into(),
                param_overrides: [("exposure_match".to_string(), serde_json::json!(true))]
                    .into_iter()
                    .collect(),
            }
        );
    }

    #[test]
    fn rules_give_up_on_an_image_after_two_tries() {
        let mut inp = input(
            vec![check(
                "clipping:left",
                CheckKind::Clipping,
                Some("left"),
                &[],
            )],
            &["left"],
        );
        let again = DecisionAction::RegenerateViews {
            view_ids: vec!["left".into()],
            prompt_adjustments: BTreeMap::new(),
        };
        for i in 1..=2 {
            inp.history.push(HistoryEntry {
                iteration: i,
                failed: vec!["clipping:left".into()],
                action: again.clone(),
            });
        }
        let d = RuleJudge.decide(&inp).unwrap();
        assert!(
            matches!(&d.action, DecisionAction::Abort { reason } if reason.contains("after 2"))
        );
    }
}
