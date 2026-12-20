//! Keeps the docs site (apps/docs) honest:
//! - every example scene on the site validates clean in final mode;
//! - every validator code has a case in `reference/error-cases.json`;
//! - `reference/errors.json` holds the real message and fix for each case.
//!   Regenerate it with `UPDATE_DOCS=1 cargo test -p motion-sdk-spec --test docs`.
#![cfg(feature = "authoring")]

use std::{collections::BTreeSet, path::PathBuf};

use motion_sdk_spec::{validate_str, Mode, SceneStream};
use serde_json::{json, Map, Value};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read(path: &PathBuf) -> String {
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

#[test]
fn docs_examples_validate_without_issues() {
    let dir = root().join("apps/docs/examples");
    let mut n = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "json") {
            let v = validate_str(&read(&path), Mode::Final);
            assert!(
                v.report.is_clean(),
                "{} has issues:\n{}",
                path.display(),
                v.report
            );
            n += 1;
        }
    }
    assert!(n >= 20, "expected the docs examples in {}", dir.display());
}

/// Every issue code the validator can emit, scraped from the source.
fn emitted_codes() -> BTreeSet<String> {
    let mut codes = BTreeSet::new();
    let mut files = Vec::new();
    let mut dirs = vec![PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("src")];
    while let Some(dir) = dirs.pop() {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                dirs.push(path);
            } else {
                files.push(path);
            }
        }
    }
    for path in files {
        let text = read(&path);
        let lines: Vec<&str> = text.lines().collect();
        for (i, line) in lines.iter().enumerate() {
            let t = line.trim();
            // `.error(` / `.warn(` / `.push(sev,` with the code on the same or next line,
            // `code: "x".into()`, and the `("code", fix)` tuples of structural errors.
            let candidates = [
                t.split_once(".error(").map(|x| x.1),
                t.split_once(".warn(").map(|x| x.1),
                t.split_once(".push(sev,").map(|x| x.1),
                t.strip_prefix("code: "),
            ];
            for c in candidates.into_iter().flatten() {
                let c = c.trim();
                let c = if c.is_empty() {
                    lines.get(i + 1).map_or("", |l| l.trim())
                } else {
                    c
                };
                if let Some(code) = literal(c) {
                    codes.insert(code);
                }
            }
            if t == "(" {
                if let Some(code) = lines.get(i + 1).and_then(|l| literal(l.trim())) {
                    codes.insert(code);
                }
            }
        }
    }
    codes
}

/// A leading `"snake_case"` string literal.
fn literal(s: &str) -> Option<String> {
    let rest = s.strip_prefix('"')?;
    let end = rest.find('"')?;
    let word = &rest[..end];
    let ok = word.contains('_') || ["unused", "cycle"].contains(&word);
    (ok && word.chars().all(|c| c.is_ascii_lowercase() || c == '_')).then(|| word.to_string())
}

#[test]
fn every_error_code_is_documented() {
    let dir = root().join("apps/docs/reference");
    let cases: Map<String, Value> =
        serde_json::from_str(&read(&dir.join("error-cases.json"))).unwrap();
    let codes = emitted_codes();
    assert!(codes.len() >= 40, "scraped too few codes: {codes:?}");
    let missing: Vec<_> = codes.iter().filter(|c| !cases.contains_key(*c)).collect();
    assert!(
        missing.is_empty(),
        "codes missing from apps/docs/reference/error-cases.json: {missing:?}"
    );

    let mut out = Map::new();
    for (code, case) in &cases {
        let description = case["description"].as_str().expect("description");
        let entry = if case.get("player_only").is_some_and(|v| v == true) {
            json!({
                "description": description,
                "severity": "error",
                "player_only": true,
                "path": case.get("path").cloned().unwrap_or(json!("")),
                "message": case["message"],
                "suggested_fix": case["suggested_fix"],
            })
        } else if let Some(patch) = case.get("patch").and_then(Value::as_str) {
            let report = SceneStream::new()
                .apply_str(patch)
                .expect_err("patch should fail");
            let issue = report
                .issues
                .iter()
                .find(|i| &i.code == code)
                .expect("patch_failed issue");
            let issue = serde_json::to_value(issue).unwrap();
            json!({
                "description": description,
                "severity": issue["severity"],
                "mode": "streaming",
                "patch": patch,
                "path": issue["path"],
                "message": issue["message"],
                "suggested_fix": issue["suggested_fix"],
            })
        } else {
            let scene = case["scene"].as_str().expect("scene");
            let mode = if case["mode"] == "streaming" {
                Mode::Streaming
            } else {
                Mode::Final
            };
            let v = validate_str(scene, mode);
            let issue = v
                .report
                .issues
                .iter()
                .find(|i| &i.code == code)
                .unwrap_or_else(|| panic!("case `{code}` does not produce it:\n{}", v.report));
            let issue = serde_json::to_value(issue).unwrap();
            json!({
                "description": description,
                "severity": issue["severity"],
                "mode": case["mode"],
                "scene": scene,
                "path": issue["path"],
                "message": issue["message"],
                "suggested_fix": issue["suggested_fix"],
            })
        };
        out.insert(code.clone(), entry);
    }
    let text = serde_json::to_string_pretty(&Value::Object(out)).unwrap() + "\n";
    let path = dir.join("errors.json");
    if std::env::var_os("UPDATE_DOCS").is_some() {
        std::fs::write(&path, &text).unwrap();
    } else {
        assert_eq!(
            std::fs::read_to_string(&path).unwrap_or_default(),
            text,
            "apps/docs/reference/errors.json is stale; run UPDATE_DOCS=1 cargo test -p motion-sdk-spec --test docs"
        );
    }
}
