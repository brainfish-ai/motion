//! `motion-sdk check`: the CPU self-check on real geometry (the renderer's
//! own builders and glTF reader), its exit codes and its independence from
//! the thread count. No GPU needed.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use serde_json::{json, Value};

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("motion-sdk-check-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn check(dir: &Path, scene: &Value, extra: &[&str]) -> (Output, Value) {
    let path = dir.join("scene.json");
    std::fs::write(&path, scene.to_string()).unwrap();
    let o = Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
        .arg("check")
        .arg(&path)
        .arg("--json")
        .args(extra)
        .output()
        .expect("run motion-sdk");
    let report = serde_json::from_slice(&o.stdout)
        .unwrap_or_else(|e| panic!("{e}: {}", String::from_utf8_lossy(&o.stderr)));
    (o, report)
}

fn scene(nodes: Value) -> Value {
    json!({
        "version": "0.1",
        "canvas": { "width": 640, "height": 360, "fps": 30 },
        "camera": { "position": [0, 2.5, 7], "target": [0, 0.5, 0], "fov": 40 },
        "materials": { "clay": { "color": "#c0a080" } },
        "nodes": {
            "floor": { "mesh": { "geometry": { "plane": { "size": [12, 12] } }, "material": "clay" },
                       "transform": { "rotation": [-90, 0, 0] } }
        }
    })
    .as_object()
    .cloned()
    .map(|mut s| {
        for (k, v) in nodes.as_object().unwrap() {
            s["nodes"].as_object_mut().unwrap().insert(k.clone(), v.clone());
        }
        Value::Object(s)
    })
    .unwrap()
}

fn crate_at(p: [f32; 3]) -> Value {
    json!({ "mesh": { "geometry": { "box": {} }, "material": "clay" }, "transform": { "position": p } })
}

fn codes(r: &Value) -> Vec<String> {
    r["diagnostics"]
        .as_array()
        .unwrap()
        .iter()
        .map(|d| d["code"].as_str().unwrap().to_string())
        .collect()
}

fn diagnostic<'a>(r: &'a Value, code: &str) -> &'a Value {
    r["diagnostics"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["code"] == code)
        .unwrap_or_else(|| panic!("no {code} in {:#}", r["diagnostics"]))
}

fn part<'a>(r: &'a Value, id: &str) -> &'a Value {
    r["parts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["node"] == id)
        .unwrap()
}

#[test]
fn clean_scene_passes_with_metrics() {
    let dir = scratch("clean");
    let ball = json!({ "mesh": { "geometry": { "sphere": { "radius": 0.5 } }, "material": "clay" },
                       "transform": { "position": [1.6, 0.5, 0] } });
    let (o, r) = check(
        &dir,
        &scene(json!({ "crate": crate_at([-0.8, 0.5, 0.0]), "ball": ball })),
        &["--focus", "crate,ball"],
    );
    assert!(o.status.success());
    assert_eq!(r["ok"], true);
    assert!(codes(&r).is_empty(), "{:#}", r["diagnostics"]);
    let c = part(&r, "crate");
    assert_eq!(c["mesh"]["watertight"], true);
    assert_eq!(c["mesh"]["genus"], 0);
    assert_eq!(c["world"]["size"], json!([1.0, 1.0, 1.0]));
    assert_eq!(c["world"]["volume"], 1.0);
    assert_eq!(c["world"]["floating_gap"], 0.0);
    assert_eq!(c["framing"]["in_frame_pct"], 100.0);
    let b = part(&r, "ball");
    assert_eq!(b["mesh"]["watertight"], true);
    let sphere = 4.0 / 3.0 * std::f64::consts::PI * 0.125;
    assert!((b["world"]["volume"].as_f64().unwrap() - sphere).abs() < 0.01);
    assert_eq!(part(&r, "floor")["mesh"]["surface"], true);
    assert_eq!(r["camera"]["center_hit"], "floor");
}

#[test]
fn broken_scenes_fail_with_codes_and_fixes() {
    let dir = scratch("broken");
    let (o, r) = check(
        &dir,
        &scene(
            json!({ "a": crate_at([-0.3, 0.5, 0.0]), "b": crate_at([0.3, 0.5, 0.0]),
                       "hover": crate_at([2.5, 0.58, 0.0]) }),
        ),
        &[],
    );
    assert!(o.status.success(), "warnings alone pass");
    let clip = diagnostic(&r, "clipping");
    assert_eq!((&clip["node"], &clip["other"]), (&json!("a"), &json!("b")));
    let float = diagnostic(&r, "floating");
    assert_eq!(float["node"], "hover");
    assert_eq!(float["other"], "floor");
    assert_eq!(float["patch"][0]["value"], json!([2.5, 0.5, 0.0]));
    assert!(!float["suggested_fix"].as_str().unwrap().is_empty());

    let (strict, _) = check(
        &dir,
        &scene(json!({ "hover": crate_at([0.0, 0.58, 0.0]) })),
        &["--strict"],
    );
    assert_eq!(strict.status.code(), Some(1));

    let mut away = scene(json!({ "a": crate_at([0.0, 0.5, 0.0]) }));
    away["camera"]["target"] = json!([0, 2.5, 30]);
    let (o, r) = check(&dir, &away, &[]);
    assert_eq!(o.status.code(), Some(1));
    assert_eq!(r["ok"], false);
    let d = diagnostic(&r, "nothing_in_frame");
    assert_eq!(d["severity"], "error");
    assert_eq!(d["patch"][0]["path"], "/camera/target");
}

/// An open box (no top) as a glTF with its buffer inline.
fn open_box_gltf() -> String {
    let mut pos = Vec::new();
    let mut idx: Vec<u16> = Vec::new();
    let faces: [([f32; 3], [f32; 3], [f32; 3]); 5] = [
        ([1., 0., 0.], [0., 1., 0.], [0., 0., -1.]),
        ([-1., 0., 0.], [0., 1., 0.], [0., 0., 1.]),
        ([0., -1., 0.], [0., 0., 1.], [1., 0., 0.]),
        ([0., 0., 1.], [0., 1., 0.], [1., 0., 0.]),
        ([0., 0., -1.], [0., 1., 0.], [-1., 0., 0.]),
    ];
    for (n, up, right) in faces {
        let base = (pos.len() / 3) as u16;
        for (u, v) in [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)] {
            for k in 0..3 {
                pos.push((n[k] + right[k] * u + up[k] * v) * 0.5);
            }
        }
        idx.extend_from_slice(&[base, base + 1, base + 2, base, base + 2, base + 3]);
    }
    let mut bin: Vec<u8> = pos.iter().flat_map(|f| f.to_le_bytes()).collect();
    let pos_len = bin.len();
    bin.extend(idx.iter().flat_map(|i| i.to_le_bytes()));
    let gltf = json!({
        "asset": { "version": "2.0" },
        "buffers": [{ "byteLength": bin.len(), "uri": format!("data:application/octet-stream;base64,{}", base64(&bin)) }],
        "bufferViews": [
            { "buffer": 0, "byteOffset": 0, "byteLength": pos_len },
            { "buffer": 0, "byteOffset": pos_len, "byteLength": idx.len() * 2 }
        ],
        "accessors": [
            { "bufferView": 0, "componentType": 5126, "count": pos.len() / 3, "type": "VEC3",
              "min": [-0.5, -0.5, -0.5], "max": [0.5, 0.5, 0.5] },
            { "bufferView": 1, "componentType": 5123, "count": idx.len(), "type": "SCALAR" }
        ],
        "meshes": [{ "primitives": [{ "attributes": { "POSITION": 0 }, "indices": 1 }] }],
        "nodes": [{ "mesh": 0 }],
        "scenes": [{ "nodes": [0] }]
    });
    gltf.to_string()
}

fn base64(data: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            if k <= c.len() {
                s.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

#[test]
fn open_model_reports_its_hole() {
    let dir = scratch("open");
    std::fs::write(dir.join("bucket.gltf"), open_box_gltf()).unwrap();
    let bucket = json!({ "mesh": { "geometry": { "model": { "src": "bucket.gltf" } }, "material": "clay" },
                         "transform": { "position": [0, 0.5, 0] } });
    let (_, r) = check(&dir, &scene(json!({ "bucket": bucket })), &[]);
    let d = diagnostic(&r, "open_mesh");
    assert_eq!(d["node"], "bucket");
    assert_eq!(d["at"][1], 1.0, "the hole is on top: {d:#}");
    let m = &part(&r, "bucket")["mesh"];
    assert_eq!(
        (m["watertight"].clone(), m["boundary_edges"].clone()),
        (json!(false), json!(4))
    );
}

#[test]
fn report_does_not_depend_on_jobs() {
    let dir = scratch("jobs");
    let mut nodes = serde_json::Map::new();
    for i in 0..700 {
        let (x, z) = ((i % 35) as f32 * 1.4 - 24.0, (i / 35) as f32 * -1.4);
        let y = if i % 9 == 0 { 0.6 } else { 0.5 };
        nodes.insert(format!("c{i}"), crate_at([x, y, z]));
    }
    let s = scene(Value::Object(nodes));
    let (_, one) = check(&dir, &s, &["--jobs", "1"]);
    let (_, four) = check(&dir, &s, &["--jobs", "4"]);
    assert_eq!(one, four);
    assert!(codes(&one).iter().any(|c| c == "floating"));
}

#[test]
fn built_in_solids_are_closed() {
    let shapes = [
        ("box", json!({ "box": {} }), 0),
        (
            "rounded_box",
            json!({ "rounded_box": { "radius": 0.1 } }),
            0,
        ),
        ("sphere", json!({ "sphere": {} }), 0),
        (
            "cylinder",
            json!({ "cylinder": { "radius": 0.05, "height": 0.12 } }),
            0,
        ),
        ("cone", json!({ "cone": {} }), 0),
        ("capsule", json!({ "capsule": {} }), 0),
        ("icosahedron", json!({ "icosahedron": {} }), 0),
        ("torus", json!({ "torus": {} }), 1),
        ("torus_knot", json!({ "torus_knot": {} }), 1),
    ];
    let mut nodes = serde_json::Map::new();
    for (i, (id, g, _)) in shapes.iter().enumerate() {
        let x = i as f32 * 1.5 - 6.0;
        nodes.insert(
            id.to_string(),
            json!({ "mesh": { "geometry": g, "material": "clay" }, "transform": { "position": [x, 1.5, 0] } }),
        );
    }
    let dir = scratch("solids");
    let (_, r) = check(&dir, &scene(Value::Object(nodes)), &[]);
    for (id, _, genus) in shapes {
        let part = r["parts"]
            .as_array()
            .unwrap()
            .iter()
            .find(|p| p["node"] == id)
            .unwrap();
        let m = &part["mesh"];
        assert_eq!(m["watertight"], true, "{id}: {m}");
        assert_eq!(m["components"], 1, "{id}: {m}");
        assert_eq!(m["genus"], genus, "{id}: {m}");
        assert!(m["volume"].as_f64().unwrap() > 0.0, "{id}: {m}");
    }
}
