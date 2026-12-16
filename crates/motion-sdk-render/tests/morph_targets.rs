//! glTF morph targets: file weights, clip `weights`
//! channels, `model.morph` and live host overrides.
#![cfg(feature = "models")]

mod common;

use motion_sdk_render::model::{no_morph, Model, PoseCache};
use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;
use serde_json::json;

const QUAD: [[f32; 3]; 4] = [
    [-0.5, -0.5, 0.0],
    [0.5, -0.5, 0.0],
    [0.5, 0.5, 0.0],
    [-0.5, 0.5, 0.0],
];

fn f32s(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|f| f.to_le_bytes()).collect()
}

fn base64(b: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in b.chunks(3) {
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

/// A unit quad facing +z with two morph targets: `lift` raises its top
/// edge by 1 (and tips the normals there toward +y), `push` moves every
/// vertex 1 along +z. The mesh rests at weights [0.5, 0]; clip `open`
/// keys `lift` 0 -> 1 over one second (linear), `node_weights` (when set)
/// puts weights on the node instead, and `interp` picks the clip's
/// interpolation.
fn morph_quad(node_weights: Option<[f32; 2]>, interp: &str) -> String {
    let mut b = f32s(&QUAD.concat());
    b.extend([0u16, 1, 2, 0, 2, 3].iter().flat_map(|i| i.to_le_bytes()));
    let lift = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0];
    let push = [0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0];
    let tip = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0];
    b.extend(f32s(&lift)); // 60
    b.extend(f32s(&push)); // 108
    b.extend(f32s(&tip)); // 156
    b.extend(f32s(&[0.0, 1.0])); // 204
    let keys: Vec<f32> = if interp == "CUBICSPLINE" {
        // in-tangent, value, out-tangent per key (two targets each).
        vec![0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0]
    } else {
        vec![0.0, 0.0, 1.0, 0.0]
    };
    b.extend(f32s(&keys)); // 212
    let len = b.len();
    let mut node = json!({"name": "face", "mesh": 0});
    if let Some(w) = node_weights {
        node["weights"] = json!(w);
    }
    let v3 = |view: usize| json!({"bufferView": view, "componentType": 5126, "count": 4, "type": "VEC3"});
    json!({
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0]}],
        "nodes": [node],
        "meshes": [{
            "name": "Face",
            "weights": [0.5, 0.0],
            "extras": {"targetNames": ["lift", "push"]},
            "primitives": [{
                "attributes": {"POSITION": 0},
                "indices": 1,
                "targets": [{"POSITION": 2, "NORMAL": 4}, {"POSITION": 3}]
            }]
        }],
        "animations": [{
            "name": "open",
            "samplers": [{"input": 5, "output": 6, "interpolation": interp}],
            "channels": [{"sampler": 0, "target": {"node": 0, "path": "weights"}}]
        }],
        "buffers": [{"byteLength": len, "uri": format!("data:application/octet-stream;base64,{}", base64(&b))}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 48},
            {"buffer": 0, "byteOffset": 48, "byteLength": 12},
            {"buffer": 0, "byteOffset": 60, "byteLength": 48},
            {"buffer": 0, "byteOffset": 108, "byteLength": 48},
            {"buffer": 0, "byteOffset": 156, "byteLength": 48},
            {"buffer": 0, "byteOffset": 204, "byteLength": 8},
            {"buffer": 0, "byteOffset": 212, "byteLength": len - 212}
        ],
        "accessors": [
            v3(0),
            {"bufferView": 1, "componentType": 5123, "count": 6, "type": "SCALAR"},
            v3(2), v3(3), v3(4),
            {"bufferView": 5, "componentType": 5126, "count": 2, "type": "SCALAR"},
            {"bufferView": 6, "componentType": 5126, "count": (len - 212) / 4, "type": "SCALAR"}
        ]
    })
    .to_string()
}

fn no_files(uri: &str) -> Result<Vec<u8>, String> {
    Err(format!("unexpected file {uri}"))
}

fn top_y(v: &[motion_sdk_render::geometry::Vertex]) -> f32 {
    v[2].position[1]
}

#[test]
fn reads_targets_names_and_file_weights() {
    let m = Model::parse(morph_quad(None, "LINEAR").as_bytes(), &mut no_files).unwrap();
    assert!(m.has_morph(None));
    assert_eq!(m.morph_targets(None), [["lift", "push"]]);
    // Rests at the mesh's weights: `lift` half on.
    let rest = m.select(None, None);
    assert!((top_y(&rest.vertices) - 1.0).abs() < 1e-6);
    assert_eq!(rest.vertices[0].position, [-0.5, -0.5, 0.0]);
    // Node weights win over the mesh's.
    let m = Model::parse(
        morph_quad(Some([0.0, 1.0]), "LINEAR").as_bytes(),
        &mut no_files,
    )
    .unwrap();
    let rest = m.select(None, None);
    assert!((top_y(&rest.vertices) - 0.5).abs() < 1e-6);
    assert!(rest
        .vertices
        .iter()
        .all(|v| (v.position[2] - 1.0).abs() < 1e-6));
}

#[test]
fn overrides_by_name_or_index_and_blend_normals() {
    let m = Model::parse(morph_quad(None, "LINEAR").as_bytes(), &mut no_files).unwrap();
    let by_name = |n: &str, _: usize| (n == "lift").then_some(1.0);
    let lifted = m.select_morphed(None, None, &by_name);
    assert!((top_y(&lifted.vertices) - 1.5).abs() < 1e-6);
    // The top normals tip toward +y by the target's NORMAL offset.
    let n = lifted.vertices[2].normal;
    assert!(n[1] > 0.6 && n[2] > 0.6, "{n:?}");
    assert_eq!(lifted.vertices[0].normal, [0.0, 0.0, 1.0]);
    let by_index = |_: &str, k: usize| (k == 1).then_some(0.25);
    let pushed = m.select_morphed(None, None, &by_index);
    assert!((pushed.vertices[0].position[2] - 0.25).abs() < 1e-6);
    assert!(
        (top_y(&pushed.vertices) - 1.0).abs() < 1e-6,
        "lift keeps the file's 0.5"
    );
}

#[test]
fn clip_weights_channels_animate_and_overrides_win() {
    let m = Model::parse(morph_quad(None, "LINEAR").as_bytes(), &mut no_files).unwrap();
    let clip = m.clip(Some("open")).unwrap();
    assert!((m.clip_duration(clip) - 1.0).abs() < 1e-6);
    let mut out = Vec::new();
    for (t, y) in [(0.0, 0.5), (0.25, 0.75), (0.5, 1.0), (1.0, 1.5), (3.0, 1.5)] {
        m.posed(None, None, clip, t, false, &mut out);
        assert!((top_y(&out) - y).abs() < 1e-5, "t {t}: {}", top_y(&out));
    }
    // Only changed weights re-upload; an override beats the clip.
    let (mut cache, mut ranges) = (PoseCache::default(), Vec::new());
    out.clear();
    m.posed_changed(
        None,
        None,
        (clip, 0.5, false).into(),
        &no_morph,
        &mut cache,
        &mut out,
        Some(&mut ranges),
    );
    assert_eq!(ranges, [(0, 4)]);
    ranges.clear();
    m.posed_changed(
        None,
        None,
        (clip, 0.5, false).into(),
        &no_morph,
        &mut cache,
        &mut out,
        Some(&mut ranges),
    );
    assert!(ranges.is_empty(), "same weights, nothing to upload");
    let shut = |n: &str, _: usize| (n == "lift").then_some(0.0);
    m.posed_changed(
        None,
        None,
        (clip, 0.5, false).into(),
        &shut,
        &mut cache,
        &mut out,
        Some(&mut ranges),
    );
    assert_eq!(ranges, [(0, 4)]);
    assert!((top_y(&out) - 0.5).abs() < 1e-6);
}

#[test]
fn step_and_cubic_weights() {
    let m = Model::parse(morph_quad(None, "STEP").as_bytes(), &mut no_files).unwrap();
    let mut out = Vec::new();
    m.posed(None, None, 0, 0.9, false, &mut out);
    assert!((top_y(&out) - 0.5).abs() < 1e-6, "step holds the first key");
    let m = Model::parse(morph_quad(None, "CUBICSPLINE").as_bytes(), &mut no_files).unwrap();
    m.posed(None, None, 0, 0.5, false, &mut out);
    // Zero tangents: Hermite 0 -> 1 is 0.5 at the midpoint.
    assert!((top_y(&out) - 1.0).abs() < 1e-5, "{}", top_y(&out));
    m.posed(None, None, 0, 0.25, false, &mut out);
    let smooth = 3.0 * 0.0625 - 2.0 * 0.015625;
    assert!((top_y(&out) - (0.5 + smooth)).abs() < 1e-5);
}

#[test]
fn mismatched_target_is_an_error() {
    let mut doc: serde_json::Value = serde_json::from_str(&morph_quad(None, "LINEAR")).unwrap();
    doc["accessors"][2]["count"] = json!(3);
    let e = Model::parse(doc.to_string().as_bytes(), &mut no_files).unwrap_err();
    assert!(e.contains("morph target"), "{e}");
}

fn scene(model: serde_json::Value) -> Scene {
    let mut model = model;
    model["src"] = "face.gltf".into();
    serde_json::from_value(json!({
        "camera": {"position": [0, 0.5, 6], "target": [0, 0.5, 0], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "materials": {"ink": {"unlit": true, "color": "#ffffff"}},
        "timeline": {"duration": 2},
        "nodes": {"face": {"mesh": {"geometry": {"model": model}, "material": "ink"}}}
    }))
    .unwrap()
}

fn lit(img: &motion_sdk_render::Image) -> usize {
    (0..img.height)
        .flat_map(|y| (0..img.width).map(move |x| (x, y)))
        .filter(|&(x, y)| img.pixel(x, y)[0] > 128)
        .count()
}

#[test]
fn renders_spec_weights_clips_and_live_overrides() {
    let src = morph_quad(None, "LINEAR");
    let opts = RenderOptions::new(96, 96);
    let area = |model: serde_json::Value, t: f64, live: Option<f32>| {
        let s = scene(model);
        let mut r = common::renderer(&s)?;
        r.load_model(&s, "face.gltf", src.as_bytes()).unwrap();
        if let Some(w) = live {
            let node = r.evaluator().graph().index_of("face").unwrap();
            r.set_morph_weight(node, "lift", Some(w));
        }
        Some(lit(&r.render(t, opts).unwrap()))
    };
    let Some(rest) = area(json!({}), 0.0, None) else {
        return;
    };
    let shut = area(json!({"morph": {"lift": 0}}), 0.0, None).unwrap();
    let open = area(json!({"morph": {"0": 1}}), 0.0, None).unwrap();
    // Height 1, 1.5 and 2 for the same width.
    assert!(shut < rest && rest < open, "{shut} {rest} {open}");
    let ratio = open as f32 / shut as f32;
    assert!((1.8..2.2).contains(&ratio), "ratio {ratio}");
    let clip = json!({"animation": {"clip": "open", "loop": false}});
    let start = area(clip.clone(), 0.0, None).unwrap();
    let end = area(clip.clone(), 1.0, None).unwrap();
    assert!(start.abs_diff(shut) * 50 < shut, "{start} vs {shut}");
    assert!(end.abs_diff(open) * 50 < open, "{end} vs {open}");
    // A live weight wins over the clip and `model.morph`.
    let live = area(json!({"morph": {"lift": 1}}), 0.0, Some(0.0)).unwrap();
    assert!(live.abs_diff(shut) * 50 < shut, "{live} vs {shut}");
    let live_clip = area(clip, 0.0, Some(1.0)).unwrap();
    assert!(
        live_clip.abs_diff(open) * 50 < open,
        "{live_clip} vs {open}"
    );
}

#[test]
fn live_overrides_update_between_frames_and_clear() {
    let src = morph_quad(None, "LINEAR");
    let s = scene(json!({}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "face.gltf", src.as_bytes()).unwrap();
    let opts = RenderOptions::new(96, 96);
    let rest = lit(&r.render(0.0, opts).unwrap());
    let node = r.evaluator().graph().index_of("face").unwrap();
    r.set_morph_weight(node, "lift", Some(1.0));
    let open = lit(&r.render(0.0, opts).unwrap());
    r.set_morph_weight(node, "1", Some(0.0));
    r.clear_morph_weights(Some(node));
    let back = lit(&r.render(0.0, opts).unwrap());
    assert!(open > rest + rest / 5, "{open} vs {rest}");
    assert_eq!(back, rest);
}

#[cfg(feature = "gpu-skin")]
#[test]
fn gpu_morph_targets_match_the_cpu() {
    let src = morph_quad(None, "LINEAR");
    let s: Scene = serde_json::from_value(json!({
        "camera": {"position": [1.5, 1.5, 4], "target": [0, 0.5, 0], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": "studio_soft"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "materials": {"clay": {"color": "#c0c0c0", "roughness": 0.4}},
        "nodes": {"face": {"transform": {"rotation": [0, 25, 0]}, "mesh": {"geometry": {"model": {
            "src": "face.gltf", "fit": 1.5, "morph": {"push": 0.4},
            "animation": {"clip": "open", "loop": true}}}, "material": "clay"}}}
    }))
    .unwrap();
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "face.gltf", src.as_bytes()).unwrap();
    if !r.gpu_skinning() {
        assert!(std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none());
        return;
    }
    let node = r.evaluator().graph().index_of("face").unwrap();
    let opts = RenderOptions::new(128, 128);
    let mut areas = Vec::new();
    for (t, live) in [(0.0, None), (0.5, None), (0.9, Some(0.2))] {
        r.set_morph_weight(node, "push", live);
        r.set_gpu_skinning(true);
        let gpu = r.render(t, opts).unwrap();
        r.set_gpu_skinning(false);
        let cpu = r.render(t, opts).unwrap();
        let d = gpu.diff(&cpu).unwrap();
        assert!(d.mean < 0.05 && d.max <= 8, "t {t}: {d:?}");
        areas.push(lit(&gpu));
    }
    assert!(areas[0] < areas[1], "the clip opens it: {areas:?}");
}

#[cfg(feature = "face")]
#[test]
fn lipsync_drives_named_targets_over_time() {
    let src = morph_quad(None, "LINEAR");
    let mut s = scene(json!({}));
    let extra: Scene = serde_json::from_value(json!({
        "audio": [{"src": "line.wav"}],
        "timeline": {"duration": 2, "lipsync": {"sing": {"target": "face", "audio": 0,
            "shapes": {"D": {"lift": 1}},
            "visemes": [{"t": 0, "v": "X"}, {"t": 0.5, "v": "D"}, {"t": 1.5, "v": "X"}]}}}
    }))
    .unwrap();
    s.audio = extra.audio;
    s.timeline = extra.timeline;
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "face.gltf", src.as_bytes()).unwrap();
    let opts = RenderOptions::new(96, 96);
    let shut = lit(&r.render(0.2, opts).unwrap());
    let open = lit(&r.render(1.0, opts).unwrap());
    let ratio = open as f32 / shut as f32;
    assert!(
        (1.8..2.2).contains(&ratio),
        "{shut} -> {open}: ratio {ratio}"
    );
    let node = r.evaluator().graph().index_of("face").unwrap();
    r.set_morph_weight(node, "lift", Some(0.0));
    let live = lit(&r.render(1.0, opts).unwrap());
    assert!(
        live.abs_diff(shut) * 50 < shut,
        "a live weight still wins: {live}"
    );
}
