//! Replays `fixtures/scenarios.json` and compares with `fixtures/expected.json`.
//! The TypeScript preview engine is tested against the same two files.
//! Regenerate with `UPDATE_FIXTURES=1 cargo test -p studio-cmd`.

use serde_json::{Value, json};
use std::path::PathBuf;
use studio_cmd::{Command, Studio, TurnRequest};
use studio_db::seeds;

fn fixtures() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures")
}

fn state(studio: &Studio, error: Option<String>, files: &[Value]) -> Value {
    let snapshot = studio.snapshot();
    let doc = &snapshot.document;
    let main = doc
        .scripts
        .iter()
        .find(|s| s.name == doc.main_script)
        .map(|s| s.source.clone());
    let turn = snapshot.turns.last().map(|t| {
        let checks: Vec<_> = t
            .verify
            .checks
            .iter()
            .filter(|c| c.label != "Check time")
            .collect();
        json!({
            "status": t.status, "label": t.label, "reply": t.reply, "ops": t.ops,
            "diff": t.diff, "added": t.added, "removed": t.removed,
            "passed": t.verify.passed, "clips": t.verify.clips, "checks": checks,
        })
    });
    let mut state = json!({
        "error": error,
        "branch": snapshot.branch,
        "branches": snapshot.branches,
        "undo": snapshot.undo,
        "redo": snapshot.redo,
        "turnStatuses": snapshot.turns.iter().map(|t| json!(t.status)).collect::<Vec<_>>(),
        "turn": turn,
        "objects": doc.objects,
        "materials": doc.materials,
        "post": doc.post,
        "timeline": doc.timeline,
        "environment": doc.environment,
        "activeCamera": doc.active_camera,
        "script": main,
        "diagnostics": snapshot.diagnostics.iter().map(|d| d.line).collect::<Vec<_>>(),
    });
    if !files.is_empty() {
        let sources: Vec<_> = files
            .iter()
            .map(|name| studio.store().script(name.as_str().unwrap()))
            .collect();
        state["files"] = json!(sources);
    }
    state
}

fn run(scenario: &Value) -> Value {
    let project = scenario["project"].as_str().unwrap();
    let mut studio = Studio::open(seeds::load(project).unwrap()).unwrap();
    let files = scenario["files"].as_array().cloned().unwrap_or_default();
    let mut states = vec![state(&studio, None, &files)];
    for step in scenario["steps"].as_array().unwrap() {
        let mut error = None;
        match step["op"].as_str().unwrap() {
            "undo" => {
                studio.undo();
            }
            "redo" => {
                studio.redo();
            }
            "dispatch" => {
                let command: Command = serde_json::from_value(step["command"].clone()).unwrap();
                error = studio
                    .dispatch(command, step["coalesce"].as_str())
                    .err()
                    .map(|e| e.to_string());
            }
            "edit_script" => {
                let file = step["file"].as_str().unwrap().to_string();
                let from = step["replace"][0].as_str().unwrap();
                let to = step["replace"][1].as_str().unwrap();
                let source = studio.store().script(&file).unwrap().replacen(from, to, 1);
                error = studio
                    .dispatch(Command::UpdateSceneScript { file, source }, None)
                    .err()
                    .map(|e| e.to_string());
            }
            "turn" => {
                studio.run_turn(TurnRequest {
                    thread: "thread_brass".into(),
                    prompt: step["prompt"].as_str().unwrap().into(),
                    reply: "Done.".into(),
                    commands: serde_json::from_value(step["commands"].clone()).unwrap(),
                    provider: "local rules".into(),
                    verify_source: "local rules".into(),
                    ..Default::default()
                });
            }
            other => panic!("unknown op {other}"),
        }
        states.push(state(&studio, error, &files));
    }
    json!({ "name": scenario["name"], "states": states })
}

#[test]
fn matches_recorded_behaviour() {
    let read = |name: &str| std::fs::read_to_string(fixtures().join(name)).unwrap();
    let scenarios: Vec<Value> = serde_json::from_str(&read("scenarios.json")).unwrap();
    let actual = Value::Array(scenarios.iter().map(run).collect());
    if std::env::var_os("UPDATE_FIXTURES").is_some() {
        let text = serde_json::to_string_pretty(&actual).unwrap() + "\n";
        std::fs::write(fixtures().join("expected.json"), text).unwrap();
    }
    let expected: Value = serde_json::from_str(&read("expected.json")).unwrap();
    assert_eq!(actual, expected);
}

#[test]
fn seeded_history_is_undoable() {
    let mut studio = Studio::open(seeds::load("architectural-desk-lamp").unwrap()).unwrap();
    assert_eq!(
        studio.snapshot().undo,
        vec!["Bot: Knurled brass dial + key light"]
    );
    studio.undo().unwrap();
    assert_eq!(studio.store().material("brass").unwrap().roughness, 0.42);
    assert_eq!(studio.store().settings.post.ao, None);
    let script = studio.store().script("lamp.scene.ts").unwrap();
    assert!(script.contains("roughness: 0.42"), "{script}");
    assert!(script.contains("pos: [-0.9, 2.7, 1.4]"), "{script}");
    studio.redo().unwrap();
    assert_eq!(studio.store().material("brass").unwrap().roughness, 0.24);
}

#[test]
fn every_template_opens() {
    for template in studio_cmd::templates::TEMPLATES {
        let seed = studio_cmd::templates::from_template(template, "a study", "My Study").unwrap();
        let studio = Studio::open(seed).unwrap();
        assert_eq!(studio.snapshot().document.id, "my-study");
        assert!(studio.verify().passed, "{template}");
    }
}
