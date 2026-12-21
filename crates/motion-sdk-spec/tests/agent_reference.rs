//! The agent reference `packages/scene/llms.txt` must agree with the
//! validator: every range in its constraints block is accepted at both ends
//! and rejected with `out_of_range` just outside them, every listed value set
//! is exact, each build-gated field sits behind the feature it names (and
//! every gated `post` and shadow field is listed), and any other ```json
//! block is a scene that validates clean.
#![cfg(feature = "authoring")]

use std::path::PathBuf;

use motion_sdk_spec::{validate_str, Mode};
use serde_json::{json, Map, Value};

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn json_blocks(text: &str) -> Vec<Value> {
    text.split("```json\n")
        .skip(1)
        .map(|b| {
            let body = b.split("```").next().unwrap();
            serde_json::from_str(body)
                .unwrap_or_else(|e| panic!("llms.txt json block: {e}\n{body}"))
        })
        .collect()
}

/// `{}` with `value` at `pointer`, creating the objects on the way and
/// merging `with` into the value's parent.
fn scene_with(pointer: &str, value: Value, with: Option<&Value>) -> Value {
    let keys: Vec<&str> = pointer.trim_start_matches('/').split('/').collect();
    let mut doc = json!({});
    let mut at = &mut doc;
    for k in &keys[..keys.len() - 1] {
        at = at
            .as_object_mut()
            .unwrap()
            .entry(*k)
            .or_insert_with(|| Value::Object(Map::new()));
    }
    let parent = at.as_object_mut().unwrap();
    if let Some(Value::Object(w)) = with {
        parent.extend(w.clone());
    }
    parent.insert(keys[keys.len() - 1].to_string(), value);
    doc
}

/// The issue codes the validator reports at exactly `pointer`.
fn codes_at(pointer: &str, value: Value, with: Option<&Value>) -> Vec<String> {
    let scene = scene_with(pointer, value, with).to_string();
    let v = validate_str(&scene, Mode::Final);
    assert!(v.scene.is_some(), "{scene} failed to parse:\n{}", v.report);
    v.report
        .issues
        .iter()
        .filter(|i| i.path == pointer)
        .map(|i| i.code.clone())
        .collect()
}

fn num(v: f64, integer: bool) -> Value {
    if integer {
        json!(v as i64)
    } else {
        json!(v)
    }
}

fn check_ranges(ranges: &[Value]) -> usize {
    let mut probes = 0;
    for r in ranges {
        let pointer = r["pointer"].as_str().unwrap();
        let with = r.get("with");
        let integer = r["integer"].as_bool().unwrap_or(false);
        let accept = |v: f64| {
            let codes = codes_at(pointer, num(v, integer), with);
            assert!(
                codes.is_empty(),
                "{pointer} = {v} should be accepted, got {codes:?}"
            );
        };
        let reject = |v: f64| {
            let codes = codes_at(pointer, num(v, integer), with);
            assert!(
                codes.iter().any(|c| c == "out_of_range"),
                "{pointer} = {v} should be out_of_range, got {codes:?}"
            );
        };
        if let Some(gt) = r["gt"].as_f64() {
            reject(gt);
            accept(gt + 0.01);
            probes += 2;
            continue;
        }
        let (min, max) = (r["min"].as_f64().unwrap(), r["max"].as_f64().unwrap());
        let step = if integer {
            1.0
        } else {
            ((max - min) * 0.01).max(0.001)
        };
        accept(min);
        accept(max);
        reject(max + step);
        probes += 3;
        // Unsigned fields can't go below 0: that is a type error, not a range one.
        if !(integer && min - step < 0.0) {
            reject(min - step);
            probes += 1;
        }
    }
    probes
}

fn check_values(sets: &[Value]) {
    for s in sets {
        let pointer = s["pointer"].as_str().unwrap();
        let values: Vec<i64> = s["values"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_i64().unwrap())
            .collect();
        for &v in &values {
            assert!(
                codes_at(pointer, json!(v), None).is_empty(),
                "{pointer} = {v} should be accepted"
            );
        }
        let hi = *values.iter().max().unwrap();
        for v in 0..=hi + 1 {
            if !values.contains(&v) {
                let codes = codes_at(pointer, json!(v), None);
                assert!(
                    codes.iter().any(|c| c == "out_of_range"),
                    "{pointer} = {v} should be rejected, got {codes:?}"
                );
            }
        }
    }
}

/// `(field, feature)` for every field of `pub struct name` in `src`, with
/// the `#[cfg(feature = "...")]` that gates it, if any.
fn struct_fields(src: &str, name: &str) -> Vec<(String, Option<String>)> {
    let start = src
        .find(&format!("pub struct {name} {{"))
        .unwrap_or_else(|| panic!("no struct {name}"));
    let body = &src[start..];
    let body = &body[..body.find("\n}").unwrap()];
    let mut out = Vec::new();
    let mut gate = None;
    for line in body.lines().skip(1).map(str::trim) {
        if let Some(f) = line.strip_prefix("#[cfg(feature = \"") {
            gate = Some(f.split('"').next().unwrap().to_string());
        } else if let Some(f) = line.strip_prefix("pub ") {
            out.push((f.split(':').next().unwrap().to_string(), gate.take()));
        } else if !(line.starts_with("#[") || line.starts_with("///")) {
            gate = None;
        }
    }
    out
}

fn check_builds(builds: &Map<String, Value>) {
    let src = std::fs::read_to_string(root().join("crates/motion-sdk-spec/src/light.rs")).unwrap();
    let mut listed = Vec::new();
    for (feature, pointers) in builds {
        for p in pointers.as_array().unwrap() {
            listed.push(p.as_str().unwrap().to_string());
            let p = p.as_str().unwrap();
            let (owner, field) = p.rsplit_once('/').unwrap();
            let name = match owner {
                "/post" => "PostFx",
                "/lighting/shadows" => "Shadows",
                other => panic!("builds: no struct known for {other}"),
            };
            let gate = struct_fields(&src, name)
                .into_iter()
                .find(|(f, _)| f == field)
                .unwrap_or_else(|| panic!("{p}: no field `{field}` in {name}"))
                .1;
            assert_eq!(
                gate.as_deref(),
                Some(feature.as_str()),
                "{p} is gated by {gate:?}, llms.txt says `{feature}`"
            );
        }
    }
    for (owner, name) in [("/post", "PostFx"), ("/lighting/shadows", "Shadows")] {
        for (field, gate) in struct_fields(&src, name) {
            if let Some(gate) = gate {
                let p = format!("{owner}/{field}");
                assert!(
                    listed.contains(&p),
                    "{p} needs the `{gate}` feature but llms.txt doesn't list it"
                );
            }
        }
    }
}

#[test]
fn llms_txt_matches_the_validator() {
    let text = std::fs::read_to_string(root().join("packages/scene/llms.txt")).unwrap();
    let mut constraints = 0;
    for block in json_blocks(&text) {
        if let Some(ranges) = block.get("ranges") {
            constraints += 1;
            let probes = check_ranges(ranges.as_array().unwrap());
            assert!(
                probes > 60,
                "expected the full constraints table, probed {probes}"
            );
            check_values(block["values"].as_array().unwrap());
            check_builds(block["builds"].as_object().unwrap());
        } else {
            let v = validate_str(&block.to_string(), Mode::Final);
            assert!(
                v.report.issues.is_empty(),
                "llms.txt scene has issues:\n{}",
                v.report
            );
        }
    }
    assert_eq!(constraints, 1, "llms.txt has one constraints block");
}
