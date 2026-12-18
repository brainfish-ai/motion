//! The evaluate, decide, correct loop on the procedural fixture: a flawed
//! view is caught, regenerated and accepted on the second iteration; tuned
//! parameters rerun only what depends on them; the loop is bounded; bad
//! judges and bad decisions stop it; every run replays bit for bit.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use motion_sdk_photogrammetry::decide::{
    CommandJudge, Decision, DecisionAction, Judge, JudgeInfo, JudgeInput, RuleJudge,
};
use motion_sdk_photogrammetry::fixture;
use motion_sdk_photogrammetry::image::{load, write_srgb, Rgb};
use motion_sdk_photogrammetry::refine::{
    read_decision_log, refine, replay, Outcome, RefineOptions, RefineReport, LOG_FILE,
};
use motion_sdk_photogrammetry::{Error, StageStatus};

fn root() -> PathBuf {
    static ROOT: OnceLock<PathBuf> = OnceLock::new();
    ROOT.get_or_init(|| {
        let dir = Path::new(env!("CARGO_TARGET_TMPDIR"))
            .join("photogrammetry-refine")
            .join(std::process::id().to_string());
        let _ = std::fs::remove_dir_all(&dir);
        dir
    })
    .clone()
}

fn fixture_dir() -> &'static Path {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let dir = root().join("fixture");
        fixture::write(&dir, &fixture::Options::default()).expect("fixture");
        dir
    })
}

fn recipe_json() -> serde_json::Value {
    let text = std::fs::read_to_string(fixture_dir().join("recipe.json")).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn write_recipe(name: &str, v: &serde_json::Value) -> PathBuf {
    let path = fixture_dir().join(name);
    std::fs::write(&path, serde_json::to_string_pretty(v).unwrap()).unwrap();
    path
}

/// Scale an image's linear light by `gain` (clipping at white).
fn expose(src: &Path, dst: &Path, gain: f32) {
    let mut img = Rgb::from_srgb8(&load(src).unwrap());
    for p in &mut img.px {
        for c in p.iter_mut() {
            *c *= gain;
        }
    }
    std::fs::create_dir_all(dst.parent().unwrap()).unwrap();
    write_srgb(dst, &img).unwrap();
}

fn opts(out: &str) -> RefineOptions {
    RefineOptions {
        out_dir: Some(root().join(out)),
        force: true,
        max_iterations: None,
    }
}

fn status(r: &RefineReport, iteration: usize, stage: &str) -> Option<StageStatus> {
    r.records[iteration]
        .stages
        .iter()
        .find(|s| s.name == stage)
        .map(|s| s.status)
}

/// A generator that hands out the overexposed render of
/// `three_quarter_left` until it is asked again with a prompt adjustment.
fn flawed_recipe() -> PathBuf {
    let dir = fixture_dir();
    let bad = dir.join("views_bad");
    std::fs::create_dir_all(&bad).unwrap();
    for e in std::fs::read_dir(dir.join("views")).unwrap() {
        let p = e.unwrap().path();
        std::fs::copy(&p, bad.join(p.file_name().unwrap())).unwrap();
    }
    expose(
        &dir.join("views/three_quarter_left.png"),
        &bad.join("three_quarter_left.png"),
        2.5,
    );
    let mut v = recipe_json();
    for view in v["views"].as_array_mut().unwrap() {
        view.as_object_mut().unwrap().remove("image");
    }
    for e in v["expressions"].as_array_mut().unwrap() {
        for ev in e["views"].as_array_mut().unwrap() {
            ev.as_object_mut().unwrap().remove("image");
        }
    }
    v["provider"] = serde_json::json!({ "command": {
        "program": "sh",
        "args": [
            "-c",
            r#"if [ -n "$3" ]; then src="$1"; else src="$2"; fi; cp "$src/$4.png" "$5""#,
            "generator",
            dir.join("views").display().to_string(),
            bad.display().to_string(),
            "{adjustment}",
            "{id}",
            "{out}",
        ],
        "prompt": "studio portrait, delit",
    }});
    write_recipe("recipe_flawed.json", &v)
}

#[test]
fn an_overexposed_view_is_regenerated_and_the_loop_converges() {
    let recipe = flawed_recipe();
    let r = refine(&recipe, &opts("out_flawed"), &mut RuleJudge).unwrap();
    for rec in &r.records {
        eprintln!(
            "iteration {}: failed {:?} -> {:?} ({:?})",
            rec.iteration,
            rec.report.failed,
            rec.decision.as_ref().map(|d| d.action.name()),
            rec.outcome
        );
    }
    assert_eq!(r.outcome, Outcome::Accepted);
    assert_eq!(r.iterations, 2);

    // Iteration 1: the clipped view fails, and only it is regenerated.
    let first = &r.records[0];
    assert!(!first.report.passed);
    assert!(first
        .report
        .failed
        .contains(&"clipping:three_quarter_left".to_string()));
    let failing_images: Vec<_> = first
        .report
        .failures()
        .filter_map(|c| c.image.clone())
        .collect();
    assert!(
        failing_images.iter().all(|i| i == "three_quarter_left"),
        "{failing_images:?}"
    );
    let Some(Decision {
        action:
            DecisionAction::RegenerateViews {
                view_ids,
                prompt_adjustments,
            },
        ..
    }) = &first.decision
    else {
        panic!("{:?}", first.decision);
    };
    assert_eq!(view_ids, &["three_quarter_left"]);
    assert!(prompt_adjustments["three_quarter_left"].contains("exposure"));
    assert_eq!(first.outcome, Outcome::Applied);

    // Iteration 2: the one view is generated again, the others are reused,
    // and everything passes.
    let second = &r.records[1];
    assert_eq!(second.corrections.views["three_quarter_left"].attempt, 1);
    let generated: Vec<_> = second
        .stages
        .iter()
        .filter(|s| s.name.starts_with("generate:"))
        .collect();
    assert_eq!(generated.len(), 10);
    for s in generated {
        let want = if s.name == "generate:three_quarter_left" {
            StageStatus::Ran
        } else {
            StageStatus::Cached
        };
        assert_eq!(s.status, want, "{}", s.name);
    }
    assert_eq!(status(&r, 1, "mesh"), Some(StageStatus::Cached));
    assert!(second.report.passed, "{:?}", second.report.failed);
    assert_eq!(
        second.decision.as_ref().map(|d| &d.action),
        Some(&DecisionAction::Accept {})
    );
    assert_eq!(second.outcome, Outcome::Accepted);
    let changed: Vec<_> = first
        .inputs
        .iter()
        .filter(|i| !second.inputs.contains(i))
        .map(|i| i.role.as_str())
        .collect();
    assert_eq!(changed, ["view:three_quarter_left"]);

    // The log is complete: one line per iteration, each with the input and
    // output hashes, the report and the decision.
    let log = root().join("out_flawed").join(LOG_FILE);
    let records = read_decision_log(&log).unwrap();
    assert_eq!(records, r.records);
    assert!(records.iter().all(|x| x.session == 1
        && x.judge == JudgeInfo::Rules {}
        && !x.inputs.is_empty()
        && !x.outputs.is_empty()
        && x.decision.as_ref().is_some_and(|d| !d.rationale.is_empty())));
    let log_text = std::fs::read_to_string(&log).unwrap();
    assert_eq!(log_text.lines().count(), 2);
    assert!(!log_text.contains(&root().display().to_string()));

    // Replaying the log into a fresh directory reproduces it bit for bit.
    let rep = replay(&recipe, &log, None, &opts("out_flawed_replay")).unwrap();
    assert!(rep.matched(), "{:?}", rep.differences);
    let replay_log = root().join("out_flawed_replay").join(LOG_FILE);
    assert_eq!(std::fs::read(&replay_log).unwrap(), log_text.as_bytes());
    for o in &second.outputs {
        let a = std::fs::read(root().join("out_flawed").join(&o.path)).unwrap();
        let b = std::fs::read(root().join("out_flawed_replay").join(&o.path)).unwrap();
        assert!(a == b, "{} differs", o.path);
    }
    eprintln!(
        "replay: {} iterations and {} outputs identical",
        rep.refine.iterations,
        second.outputs.len()
    );
}

#[test]
fn tuning_reruns_only_the_stages_it_affects() {
    let dir = fixture_dir();
    expose(
        &dir.join("views/three_quarter_right.png"),
        &dir.join("views_dim/three_quarter_right.png"),
        1.4,
    );
    let mut v = recipe_json();
    for view in v["views"].as_array_mut().unwrap() {
        if view["angle"] == "three_quarter_right" {
            view["image"] = "views_dim/three_quarter_right.png".into();
        }
    }
    v["bake"] = serde_json::json!({ "exposure_match": false });
    let recipe = write_recipe("recipe_tune.json", &v);
    let r = refine(&recipe, &opts("out_tune"), &mut RuleJudge).unwrap();
    assert_eq!(
        r.outcome,
        Outcome::Accepted,
        "{:#?}",
        r.records[0].report.failed
    );
    assert_eq!(r.iterations, 2);
    let first = &r.records[0];
    assert!(first
        .report
        .failed
        .contains(&"exposure:three_quarter_right".to_string()));
    let Some(DecisionAction::TuneStage {
        stage,
        param_overrides,
    }) = first.decision.as_ref().map(|d| &d.action)
    else {
        panic!("{:?}", first.decision);
    };
    assert_eq!(stage, "albedo");
    assert_eq!(param_overrides["exposure_match"], serde_json::json!(true));

    let second = &r.records[1];
    assert_eq!(
        second.corrections.params["bake.exposure_match"],
        serde_json::json!(true)
    );
    assert!(second.recipe.path.starts_with("{out}/refine/recipe."));
    let tuned = std::fs::read_to_string(
        root()
            .join("out_tune")
            .join(second.recipe.path.trim_start_matches("{out}/")),
    )
    .unwrap();
    assert!(tuned.contains("\"exposure_match\": true"));
    assert_eq!(status(&r, 1, "mesh"), Some(StageStatus::Cached));
    assert_eq!(status(&r, 1, "cameras"), Some(StageStatus::Cached));
    assert_eq!(status(&r, 1, "albedo"), Some(StageStatus::Ran));
    assert_eq!(status(&r, 1, "eval"), Some(StageStatus::Ran));
    assert!(second.report.passed, "{:?}", second.report.failed);
}

/// Always asks for a new map strength, so the loop never accepts.
struct Restless;

impl Judge for Restless {
    fn info(&self) -> JudgeInfo {
        JudgeInfo::Command {
            program: "restless".into(),
            args: Vec::new(),
        }
    }
    fn decide(&mut self, input: &JudgeInput) -> Result<Decision, Error> {
        Ok(Decision {
            action: DecisionAction::TuneStage {
                stage: "maps".into(),
                param_overrides: [(
                    "lip_creases".to_string(),
                    serde_json::json!(0.5 + 0.1 * input.iteration as f64),
                )]
                .into_iter()
                .collect(),
            },
            rationale: "try another crease depth".into(),
        })
    }
}

#[test]
fn the_loop_stops_at_max_iterations() {
    let recipe = fixture_dir().join("recipe.json");
    let o = RefineOptions {
        max_iterations: Some(2),
        ..opts("out_bounded")
    };
    let r = refine(&recipe, &o, &mut Restless).unwrap();
    assert_eq!(r.iterations, 2);
    assert_eq!(r.outcome, Outcome::Exhausted);
    assert_eq!(r.records[0].outcome, Outcome::Applied);
    assert_eq!(r.records[1].outcome, Outcome::Exhausted);
    assert!(r.records.iter().all(|x| x.max_iterations == 2));
    assert_eq!(status(&r, 1, "albedo"), Some(StageStatus::Cached));
    assert_eq!(status(&r, 1, "maps"), Some(StageStatus::Ran));
}

#[test]
fn agent_judges_get_the_report_and_bad_answers_stop_the_loop() {
    let recipe = fixture_dir().join("recipe.json");
    let saved = root().join("judge_input.json");
    std::fs::create_dir_all(root()).unwrap();
    let sh = |script: &str, extra: &[String]| {
        let mut args = vec!["-c".to_string(), script.to_string(), "judge".to_string()];
        args.extend_from_slice(extra);
        CommandJudge {
            program: "sh".into(),
            args,
        }
    };

    // An agent that keeps the input and accepts.
    let mut agent = sh(
        r#"cat > "$1"; echo '{"action": {"accept": {}}, "rationale": "the contact sheet looks right"}'"#,
        &[saved.display().to_string()],
    );
    let r = refine(&recipe, &opts("out_agent"), &mut agent).unwrap();
    assert_eq!(r.outcome, Outcome::Accepted);
    let input: JudgeInput =
        serde_json::from_str(&std::fs::read_to_string(&saved).unwrap()).unwrap();
    assert_eq!(input.iteration, 1);
    assert_eq!(input.max_iterations, 4);
    assert!(input.report.passed);
    assert!(input.regenerable.is_empty());
    assert!(Path::new(&input.files["contact_sheet"]).is_file());
    assert!(Path::new(&input.files["albedo"]).is_file());
    assert!(Path::new(&input.files["wrinkle_smile_normal"]).is_file());
    assert_eq!(input.tunable["albedo"]["feather"], serde_json::json!(0.03));
    assert!(matches!(&r.records[0].judge, JudgeInfo::Command { program, .. } if program == "sh"));

    // Invalid decisions and broken judges stop the loop after one
    // iteration, with the reason in the log.
    let o = |name: &str| RefineOptions {
        force: false,
        ..opts(name)
    };
    let cases: [(CommandJudge, Outcome, &str); 4] = [
        (
            sh(
                r#"echo '{"action": {"regenerate_views": {"view_ids": ["front"]}}}'"#,
                &[],
            ),
            Outcome::Rejected,
            "doesn't generate images",
        ),
        (
            sh(
                r#"echo '{"action": {"tune_stage": {"stage": "maps", "param_overrides": {"normal_strength": 500}}}}'"#,
                &[],
            ),
            Outcome::Rejected,
            "/maps/normal_strength",
        ),
        (
            sh("echo 'looks good to me'", &[]),
            Outcome::JudgeFailed,
            "not a decision",
        ),
        (sh("exit 3", &[]), Outcome::JudgeFailed, "exited"),
    ];
    for (mut judge, want, msg) in cases {
        let r = refine(&recipe, &o("out_agent"), &mut judge).unwrap();
        assert_eq!(r.iterations, 1);
        assert_eq!(r.outcome, want);
        let err = r.records[0].error.clone().unwrap_or_default();
        assert!(err.contains(msg), "{err}");
    }
    // Every session was appended, none rewritten.
    let records = read_decision_log(&root().join("out_agent").join(LOG_FILE)).unwrap();
    let sessions: Vec<u32> = records.iter().map(|r| r.session).collect();
    assert_eq!(sessions, [1, 2, 3, 4, 5]);
    assert!(records[1..]
        .iter()
        .all(|r| r.stages.iter().all(|s| s.status == StageStatus::Cached)));
}
