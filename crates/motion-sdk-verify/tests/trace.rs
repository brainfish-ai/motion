//! `motion-sdk verify --trace` data: unit checks on the sampled values, and
//! the committed traces of the custom-check benchmark
//! (examples/verify/custom/, read by packages/scene/test/custom.test.ts).
//! Regenerate them with `UPDATE_TRACE=1 cargo test -p motion-sdk-verify --test trace`.

use std::path::PathBuf;

use motion_sdk_verify::{trace_str, TraceData};
use serde_json::Value;

fn dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples/verify/custom")
}

fn read(p: PathBuf) -> String {
    std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("{}: {e}", p.display()))
}

const SCENE: &str = r##"{
  "canvas": {"width": 1280, "height": 720, "fps": 30},
  "camera": {"projection": "orthographic", "ortho_height": 9, "position": [0, 0, 10]},
  "materials": {"red": {"color": "#ff0000", "unlit": true}},
  "nodes": {
    "box": {"mesh": {"geometry": {"shape": {"rect": [1, 1]}}, "material": "red"}},
    "fade": {"transform": {"position": [0, 3, 0]}, "mesh": {"geometry": {"shape": {"rect": [1, 1]}}, "material": "red"}}
  },
  "timeline": {"duration": 1, "loop": "once", "tracks": {
    "slide": {"target": "box", "property": "position",
      "keyframes": [{"t": 0, "value": [-2, 0, 0]}, {"t": 1, "value": [2, 0, 0]}]},
    "out": {"target": "fade", "property": "opacity",
      "keyframes": [{"t": 0, "value": 1}, {"t": 1, "value": 0}]}
  }}
}"##;

#[test]
fn trace_samples_every_node() {
    let t = trace_str(SCENE, 10, None).unwrap();
    assert_eq!(t.fps, 10);
    assert_eq!(t.times.len(), 11);
    assert_eq!(t.times[0], 0.0);
    assert_eq!(*t.times.last().unwrap(), 1.0);
    let b = &t.nodes["box"];
    assert_eq!(b.position[0], [-2.0, 0.0, 0.0]);
    assert!((b.position[5][0]).abs() < 1e-3);
    assert!((b.position[10][0] - 2.0).abs() < 1e-3);
    assert_eq!(b.color[0], [1.0, 0.0, 0.0]);
    assert_eq!(b.opacity[0], 1.0);
    let bounds = b.bounds[5].unwrap();
    assert!(bounds[0] < 0.5 && bounds[2] > 0.5 && bounds[1] < 0.5 && bounds[3] > 0.5);
    assert!(
        b.bounds[0].unwrap()[2] < b.bounds[10].unwrap()[0],
        "moves right on screen"
    );
    let f = &t.nodes["fade"];
    assert_eq!(f.opacity[0], 1.0);
    assert!((f.opacity[5] - 0.5).abs() < 1e-3);
    assert!(
        f.bounds[0].unwrap()[3] < 0.5,
        "above the middle: y from the top"
    );
    assert!((f.frame_height[0] - 9.0).abs() < 1e-3);
}

#[test]
fn trace_filters_nodes_and_names_unknown_ones() {
    let t = trace_str(SCENE, 10, Some(&["box".to_string()])).unwrap();
    assert_eq!(t.nodes.keys().collect::<Vec<_>>(), ["box"]);
    let e = trace_str(SCENE, 10, Some(&["bx".to_string()])).unwrap_err();
    assert!(e.contains("`bx`") && e.contains("`box`"), "{e}");
}

fn close(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => {
            (x.as_f64().unwrap() - y.as_f64().unwrap()).abs() <= 2e-3
        }
        (Value::Array(x), Value::Array(y)) => {
            x.len() == y.len() && x.iter().zip(y).all(|(a, b)| close(a, b))
        }
        (Value::Object(x), Value::Object(y)) => {
            x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| close(v, w)))
        }
        _ => a == b,
    }
}

#[test]
fn committed_custom_benchmark_traces_are_current() {
    let tasks: Vec<Value> = serde_json::from_str(&read(dir().join("tasks.json"))).unwrap();
    assert!(tasks.len() >= 3);
    let update = std::env::var_os("UPDATE_TRACE").is_some();
    for t in &tasks {
        let name = t["task"].as_str().unwrap();
        let nodes: Vec<String> = serde_json::from_value(t["nodes"].clone()).unwrap();
        let d = dir().join(name);
        for (scene, out) in [
            ("scene.json", "scene.trace.json"),
            ("wrong.json", "wrong.trace.json"),
        ] {
            let data: TraceData = trace_str(&read(d.join(scene)), 30, Some(&nodes))
                .unwrap_or_else(|e| panic!("{name}/{scene}: {e}"));
            let fresh = serde_json::to_value(&data).unwrap();
            let path = d.join(out);
            if update {
                std::fs::write(&path, serde_json::to_string(&fresh).unwrap() + "\n").unwrap();
                continue;
            }
            let committed: Value = serde_json::from_str(&read(path)).unwrap();
            assert!(
                close(&fresh, &committed),
                "{name}/{out} is stale: run UPDATE_TRACE=1 cargo test -p motion-sdk-verify --test trace"
            );
        }
    }
}
