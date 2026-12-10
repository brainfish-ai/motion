//! Material shader graphs change what the mesh shader draws.

#![cfg(feature = "shader-graph")]

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 128;
const H: u32 = 96;

fn render(v: &Value, t: f64) -> Option<Image> {
    let scene: Scene = serde_json::from_value(v.clone()).unwrap();
    let mut r = common::renderer(&scene)?;
    Some(r.render(t, RenderOptions::new(W, H)).unwrap())
}

fn mean_diff(a: &Image, b: &Image) -> f64 {
    let sum: u64 = a
        .data
        .iter()
        .zip(&b.data)
        .map(|(x, y)| x.abs_diff(*y) as u64)
        .sum();
    sum as f64 / a.data.len() as f64
}

/// An unlit quad filling the middle of the frame, drawn with `material`.
fn quad(material: Value) -> Value {
    json!({
        "camera": {"position": [0, 0, 4], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"m": material},
        "nodes": {"quad": {"mesh": {"geometry": {"plane": {"size": [4, 4]}}, "material": "m"}}}
    })
}

/// A graph whose base colour is `hex` everywhere.
fn solid(hex: &str) -> Value {
    json!({"nodes": {
        "t": {"input": "time"},
        "c": {"color": {"ramp": {"t": "t", "colors": [hex, hex]}}},
        "out": {"output": {"base_color": "c"}}
    }})
}

#[test]
fn example_graphs_change_the_frame() {
    for (name, json) in [
        (
            "lava",
            include_str!("../../../examples/shader-graph-lava.json"),
        ),
        (
            "hologram",
            include_str!("../../../examples/shader-graph-hologram.json"),
        ),
    ] {
        let with: Value = serde_json::from_str(json).unwrap();
        let mut without = with.clone();
        for m in without["materials"].as_object_mut().unwrap().values_mut() {
            m.as_object_mut().unwrap().remove("shader_graph");
        }
        let (Some(a), Some(b)) = (render(&with, 0.5), render(&without, 0.5)) else {
            return;
        };
        let d = mean_diff(&a, &b);
        assert!(d > 1.0, "{name}: the graph changed nothing (mean diff {d})");
    }
}

#[test]
fn graph_outputs_drive_the_material() {
    let Some(img) = render(
        &quad(json!({"color": "#808080", "unlit": true, "shader_graph": solid("#ff0000")})),
        0.0,
    ) else {
        return;
    };
    let p = img.pixel(W / 2, H / 2);
    assert!(
        p[0] > 200 && p[1] < 40 && p[2] < 40,
        "base_color from the graph: {p:?}"
    );

    // UV-driven: the left and right of the quad differ.
    let uv = json!({"nodes": {
        "uv": {"input": "uv"},
        "u": {"math": {"remap": {"value": "uv"}}},
        "hue": {"color": {"hsv": {"h": "u", "s": "u", "v": "u"}}},
        "out": {"output": {"base_color": "hue"}}
    }});
    let img = render(
        &quad(json!({"color": "#808080", "unlit": true, "shader_graph": uv})),
        0.0,
    )
    .unwrap();
    assert_ne!(img.pixel(W / 2 - 30, H / 2), img.pixel(W / 2 + 30, H / 2));

    // Alpha makes an opaque material see-through.
    let clear = json!({"nodes": {
        "t": {"input": "time"},
        "zero": {"math": {"remap": {"value": "t", "to_max": 0}}},
        "out": {"output": {"alpha": "zero"}}
    }});
    let img = render(
        &quad(json!({"color": "#ffffff", "unlit": true, "shader_graph": clear})),
        0.0,
    )
    .unwrap();
    let p = img.pixel(W / 2, H / 2);
    assert!(p[0] < 20, "alpha 0 shows the black background: {p:?}");
}

#[test]
fn every_node_kind_renders() {
    let graph = json!({"nodes": {
        "uv": {"input": "uv"},
        "pos": {"input": "position"},
        "n": {"input": "normal"},
        "v": {"input": "view_dir"},
        "t": {"input": "time"},
        "c": {"input": "vertex_color"},
        "a": {"noise": {"value": {"coord": "pos", "seed": 3}}},
        "b": {"noise": {"perlin": {"coord": "uv", "scale": 4}}},
        "d": {"noise": {"voronoi": {"coord": "pos"}}},
        "e": {"noise": {"fbm": {"coord": "pos", "octaves": 5}}},
        "f": {"math": {"mix": {"a": "a", "b": "b", "t": "d"}}},
        "g": {"math": {"smoothstep": {"edge0": "a", "edge1": "b", "x": "e"}}},
        "h": {"math": {"remap": {"value": "f", "to_min": -1}}},
        "s": {"math": {"sin": {"value": "t"}}},
        "k": {"math": {"mul": {"a": "s", "b": "pos"}}},
        "r": {"fresnel": {"normal": "n", "view_dir": "v", "power": 2}},
        "hsv": {"color": {"hsv": {"h": "g", "s": "h", "v": "r"}}},
        "tex": {"texture": "img", "uv": "uv"},
        "ramp": {"color": {"ramp": {"t": "e", "colors": ["#000000", "#ff8800", "#ffffff"]}}},
        "sum": {"math": {"add": {"a": "hsv", "b": "k"}}},
        "out": {"output": {
            "base_color": "sum", "emissive": "ramp", "roughness": "c",
            "metalness": "tex", "alpha": "g"
        }}
    }});
    let v = json!({
        "textures": {"img": {"src": "linear-gradient(90deg, #000000, #ffffff)"}},
        "materials": {
            "pbr": {"color": "#ffffff", "map": {"texture": "img"}, "shader_graph": graph.clone()},
            "toon": {"shading": "toon", "shader_graph": graph}
        },
        "nodes": {
            "a": {"mesh": {"geometry": {"sphere": {}}, "material": "pbr"}, "transform": {"position": [-1, 0, 0]}},
            "b": {"mesh": {"geometry": {"box": {}}, "material": "toon"}, "transform": {"position": [1, 0, 0]}}
        }
    });
    let Some(img) = render(&v, 1.0) else {
        return;
    };
    assert!(img.data.chunks(4).any(|p| p[0] > 0 || p[1] > 0 || p[2] > 0));
}

#[test]
fn patching_a_graph_rebuilds_the_shader() {
    let doc = quad(json!({"color": "#808080", "unlit": true}));
    let scene: Scene = serde_json::from_value(doc.clone()).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let mut st = motion_sdk_spec::SceneStream::from_value(&doc).unwrap();
    let before = r
        .render(0.0, RenderOptions::new(W, H))
        .unwrap()
        .pixel(W / 2, H / 2);
    for (hex, rgb) in [("#0000ff", 2), ("#00ff00", 1)] {
        let ops = json!([{"op": "add", "path": "/materials/m/shader_graph", "value": solid(hex)}]);
        let applied = st
            .apply(&serde_json::from_value::<Vec<_>>(ops).unwrap())
            .unwrap();
        r.sync(st.scene(), &applied.changes);
        let p = r
            .render(0.0, RenderOptions::new(W, H))
            .unwrap()
            .pixel(W / 2, H / 2);
        assert_ne!(p, before);
        assert!(p[rgb] > 200 && p[0] < 40, "{hex}: {p:?}");
    }
}
