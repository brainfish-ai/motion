//! Mixing glTF clips: weighted blend layers, additive layers and crossfades
//! when a model's clip changes.
#![cfg(feature = "models")]

mod common;

use glam::Vec3;
use motion_sdk_render::model::{no_morph, Layer, Model, Playback, PoseCache};
use motion_sdk_render::RenderOptions;
use motion_sdk_spec::{Scene, SceneStream};
use serde_json::json;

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

fn no_files(uri: &str) -> Result<Vec<u8>, String> {
    Err(format!("unexpected file {uri}"))
}

/// A two-bone arm (a 0.2 wide strip from y = 0 to 2, the top row on the
/// "elbow" at y = 1) with two 1 s clips: "left" turns the elbow +90 degrees
/// about z, "right" turns it -90.
fn arm() -> String {
    let f = |v: &[f32]| v.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
    let mut b = f(&[
        -0.1, 0.0, 0.0, 0.1, 0.0, 0.0, -0.1, 1.0, 0.0, 0.1, 1.0, 0.0, -0.1, 2.0, 0.0, 0.1, 2.0, 0.0,
    ]);
    for i in [0u16, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4] {
        b.extend(i.to_le_bytes());
    }
    b.extend([0u8, 1, 0, 0].repeat(6));
    for row in [0, 0, 1, 1, 2, 2] {
        b.extend(f(match row {
            0 => &[1.0, 0.0, 0.0, 0.0],
            1 => &[0.5, 0.5, 0.0, 0.0],
            _ => &[0.0, 1.0, 0.0, 0.0],
        }));
    }
    b.extend(f(&glam::Mat4::IDENTITY.to_cols_array()));
    b.extend(f(
        &glam::Mat4::from_translation(Vec3::new(0.0, -1.0, 0.0)).to_cols_array()
    ));
    b.extend(f(&[0.0, 1.0]));
    let h = std::f32::consts::FRAC_1_SQRT_2;
    b.extend(f(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, h, h]));
    b.extend(f(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -h, h]));
    assert_eq!(b.len(), 416);
    let view = |o: usize, l: usize| json!({"buffer": 0, "byteOffset": o, "byteLength": l});
    let clip = |name: &str, out: usize| {
        json!({"name": name, "samplers": [{"input": 5, "output": out}],
            "channels": [{"sampler": 0, "target": {"node": 2, "path": "rotation"}}]})
    };
    json!({
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0, 1]}],
        "nodes": [
            {"name": "arm", "mesh": 0, "skin": 0},
            {"name": "shoulder", "children": [2]},
            {"name": "elbow", "translation": [0, 1, 0]}
        ],
        "meshes": [{"name": "Arm", "primitives": [{"attributes":
            {"POSITION": 0, "JOINTS_0": 2, "WEIGHTS_0": 3}, "indices": 1}]}],
        "skins": [{"joints": [1, 2], "inverseBindMatrices": 4}],
        "animations": [clip("left", 6), clip("right", 7)],
        "buffers": [{"byteLength": 416,
            "uri": format!("data:application/octet-stream;base64,{}", base64(&b))}],
        "bufferViews": [view(0, 72), view(72, 24), view(96, 24), view(120, 96),
            view(216, 128), view(344, 8), view(352, 32), view(384, 32)],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 6, "type": "VEC3"},
            {"bufferView": 1, "componentType": 5123, "count": 12, "type": "SCALAR"},
            {"bufferView": 2, "componentType": 5121, "count": 6, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5126, "count": 6, "type": "VEC4"},
            {"bufferView": 4, "componentType": 5126, "count": 2, "type": "MAT4"},
            {"bufferView": 5, "componentType": 5126, "count": 2, "type": "SCALAR"},
            {"bufferView": 6, "componentType": 5126, "count": 2, "type": "VEC4"},
            {"bufferView": 7, "componentType": 5126, "count": 2, "type": "VEC4"}
        ]
    })
    .to_string()
}

/// Where the arm's top-right vertex ends up for `play`.
fn top(m: &Model, play: Playback<'_>) -> Vec3 {
    let mut out = Vec::new();
    m.posed_changed(
        None,
        None,
        play,
        &no_morph,
        &mut PoseCache::default(),
        &mut out,
        None,
    );
    Vec3::from(out[5].position)
}

/// The top-right vertex with the elbow turned `deg` degrees about z.
fn bent(deg: f32) -> Vec3 {
    let a = deg.to_radians();
    Vec3::new(0.1 * a.cos() - a.sin(), 1.0 + 0.1 * a.sin() + a.cos(), 0.0)
}

fn layer(clip: usize, time: f32, weight: f32, additive: bool) -> Layer {
    Layer {
        clip,
        time,
        looped: false,
        weight,
        additive,
    }
}

#[test]
fn blend_layers_move_toward_their_pose_by_weight() {
    let m = Model::parse(arm().as_bytes(), &mut no_files).unwrap();
    let (left, right) = (
        m.clip(Some("left")).unwrap(),
        m.clip(Some("right")).unwrap(),
    );
    fn play(clip: usize, layers: &[Layer]) -> Playback<'_> {
        Playback {
            clip,
            time: 1.0,
            looped: false,
            layers,
            bones: &[],
        }
    }
    assert!(top(&m, play(left, &[])).distance(bent(90.0)) < 1e-4);
    // Weight 1 is the layer's pose; a quarter of the way from +90 to -90 is +45.
    let full = top(&m, play(left, &[layer(right, 1.0, 1.0, false)]));
    assert!(full.distance(bent(-90.0)) < 1e-4, "{full}");
    let quarter = top(&m, play(left, &[layer(right, 1.0, 0.25, false)]));
    assert!(quarter.distance(bent(45.0)) < 1e-3, "{quarter}");
    // Weight 0, and clips the file doesn't have, change nothing.
    assert!(top(&m, play(left, &[layer(right, 1.0, 0.0, false)])).distance(bent(90.0)) < 1e-4);
    assert!(top(&m, play(left, &[layer(99, 1.0, 1.0, false)])).distance(bent(90.0)) < 1e-4);
}

#[test]
fn additive_layers_add_their_motion() {
    let m = Model::parse(arm().as_bytes(), &mut no_files).unwrap();
    let (left, right) = (
        m.clip(Some("left")).unwrap(),
        m.clip(Some("right")).unwrap(),
    );
    // 45 degrees of "left" plus 45 more added on top.
    let p = top(
        &m,
        Playback {
            clip: left,
            time: 0.5,
            looped: false,
            layers: &[layer(left, 0.5, 1.0, true)],
            bones: &[],
        },
    );
    assert!(p.distance(bent(90.0)) < 1e-3, "{p}");
    // Half of "right"'s -90 over the rest pose (no main clip).
    let p = top(
        &m,
        Playback {
            clip: usize::MAX,
            time: 0.0,
            looped: false,
            layers: &[layer(right, 1.0, 0.5, true)],
            bones: &[],
        },
    );
    assert!(p.distance(bent(-45.0)) < 1e-3, "{p}");
}

fn scene(clip: &str, fade: f32) -> Scene {
    serde_json::from_value(json!({
        "camera": {"position": [0, 0, 6], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "materials": {"ink": {"unlit": true, "color": "#ffffff"}},
        "nodes": {"arm": {"mesh": {"geometry": {"model": {"src": "arm.gltf",
            "animation": {"clip": clip, "loop": false, "fade": fade}}}, "material": "ink"}}}
    }))
    .unwrap()
}

/// Lit pixels left and right of the arm's upright column.
fn sides(img: &motion_sdk_render::Image) -> (usize, usize) {
    let count = |xs: std::ops::Range<u32>| {
        (0..img.height)
            .flat_map(|y| xs.clone().map(move |x| (x, y)))
            .filter(|&(x, y)| img.pixel(x, y)[0] > 128)
            .count()
    };
    (count(0..44), count(52..96))
}

#[test]
fn changing_clip_crossfades_over_fade_seconds() {
    let s = scene("left", 0.5);
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "arm.gltf", arm().as_bytes()).unwrap();
    let opts = RenderOptions::new(96, 96);
    let (l, rt) = sides(&r.render(1.0, opts).unwrap());
    assert!(l > 8 && rt == 0, "bent left: {l} / {rt}");
    // Switch to "right" (as a state machine or a click would) at t = 1.
    let mut st = SceneStream::from_value(&serde_json::to_value(&s).unwrap()).unwrap();
    let ops = json!([{"op": "replace", "path": "/nodes/arm/mesh/geometry/model/animation/clip", "value": "right"}]);
    let applied = st
        .apply(&serde_json::from_value::<Vec<_>>(ops).unwrap())
        .unwrap();
    r.sync(st.scene(), &applied.changes);
    // Still the old pose at the switch, halfway (upright) a quarter second
    // later, and fully the new clip once the fade is over.
    let (l0, r0) = sides(&r.render(1.0, opts).unwrap());
    assert!(l0 > 8 && r0 == 0, "at the switch: {l0} / {r0}");
    let (lh, rh) = sides(&r.render(1.25, opts).unwrap());
    assert!(lh < l0 / 2 && rh < l0 / 2, "halfway: {lh} / {rh}");
    let (l1, r1) = sides(&r.render(1.6, opts).unwrap());
    assert!(l1 == 0 && r1 > 8, "after the fade: {l1} / {r1}");

    // The weights are a pure function of scene time: seeking back before
    // the switch shows only the new clip (the old one never returns at full
    // strength), and seeking into the fade again gives the same frame.
    let fresh = |t: f64| {
        let s = scene("right", 0.5);
        let mut r = common::renderer(&s).unwrap();
        r.load_model(&s, "arm.gltf", arm().as_bytes()).unwrap();
        sides(&r.render(t, opts).unwrap())
    };
    let back = sides(&r.render(0.75, opts).unwrap());
    assert_eq!(back, fresh(0.75), "seeking back before the switch");
    assert!(back.0 == 0 && back.1 > 4, "only the new clip: {back:?}");
    let again = sides(&r.render(1.25, opts).unwrap());
    assert_eq!(again, (lh, rh), "seeking into the fade again");
    assert_eq!(sides(&r.render(0.5, opts).unwrap()), fresh(0.5));

    // Without `fade` the switch snaps.
    let s = scene("left", 0.0);
    let mut r = common::renderer(&s).unwrap();
    r.load_model(&s, "arm.gltf", arm().as_bytes()).unwrap();
    r.render(1.0, opts).unwrap();
    let mut st = SceneStream::from_value(&serde_json::to_value(&s).unwrap()).unwrap();
    let ops = json!([{"op": "replace", "path": "/nodes/arm/mesh/geometry/model/animation/clip", "value": "right"}]);
    let applied = st
        .apply(&serde_json::from_value::<Vec<_>>(ops).unwrap())
        .unwrap();
    r.sync(st.scene(), &applied.changes);
    let (l, rt) = sides(&r.render(1.0, opts).unwrap());
    assert!(l == 0 && rt > 8, "snapped: {l} / {rt}");
}

#[test]
fn scene_layers_mix_in_the_renderer() {
    // "left" with "right" blended at half weight: the elbow straightens.
    let mut s = scene("left", 0.0);
    let anim = json!({"clip": "left", "loop": false,
        "layers": [{"clip": "right", "weight": 0.5, "loop": false}]});
    if let motion_sdk_spec::Geometry::Model(m) = &mut s
        .nodes
        .get_mut("arm")
        .unwrap()
        .mesh
        .as_mut()
        .unwrap()
        .geometry
    {
        m.animation = Some(serde_json::from_value(anim).unwrap());
    }
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "arm.gltf", arm().as_bytes()).unwrap();
    let (l, rt) = sides(&r.render(1.0, RenderOptions::new(96, 96)).unwrap());
    assert!(l < 4 && rt < 4, "upright: {l} / {rt}");
}

#[test]
fn model_bones_layer_on_the_playing_clip() {
    // "left" turns the elbow +90; the scene node bound to it is turned -90
    // from its rest, so together the arm stands upright.
    let with_bones = |bones: bool| -> Scene {
        let mut v = serde_json::to_value(scene("left", 0.0)).unwrap();
        v["nodes"]["e"] = json!({"transform": {"position": [0, 1, 0]}});
        v["timeline"] = json!({"duration": 2, "tracks": {"turn": {"target": "e",
            "property": "rotation", "keyframes": [{"t": 0, "value": [0, 0, -90]},
                {"t": 2, "value": [0, 0, -90]}]}}});
        if bones {
            v["nodes"]["arm"]["mesh"]["geometry"]["model"]["bones"] = json!({"elbow": "e"});
        }
        serde_json::from_value(v).unwrap()
    };
    let opts = RenderOptions::new(96, 96);
    let render = |s: &Scene, t: f64| {
        let mut r = common::renderer(s)?;
        r.load_model(s, "arm.gltf", arm().as_bytes()).unwrap();
        Some(sides(&r.render(t, opts).unwrap()))
    };
    let Some((l, rt)) = render(&with_bones(false), 1.0) else {
        return;
    };
    assert!(l > 8 && rt == 0, "the clip alone bends left: {l} / {rt}");
    let (l, rt) = render(&with_bones(true), 1.0).unwrap();
    assert!(l < 4 && rt < 4, "clip + bone: upright {l} / {rt}");
    // At t = 0 the clip is at rest, so only the bone's -90 shows.
    let (l, rt) = render(&with_bones(true), 0.0).unwrap();
    assert!(l == 0 && rt > 8, "bone alone bends right: {l} / {rt}");
}

/// The arm lit and shadowed on a floor, playing "left" (looped) or, with
/// `bones`, driven by a turning scene node instead.
#[cfg(feature = "gpu-skin")]
fn lit_scene(bones: bool) -> Scene {
    let mut model = json!({"src": "arm.gltf", "animation": {"clip": "left", "loop": true}});
    if bones {
        model = json!({"src": "arm.gltf", "bones": {"elbow": "e"}});
    }
    serde_json::from_value(json!({
        "camera": {"position": [2, 1.5, 5], "target": [0, 1, 0], "fov": 40},
        "environment": {"background": {"solid": "#202020"}, "reflections": "none"},
        "lighting": {"rig": "studio_soft"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "materials": {"clay": {"color": "#d08050", "roughness": 0.5}},
        "nodes": {
            "arm": {"transform": {"rotation": [0, 30, 0]},
                "mesh": {"geometry": {"model": model}, "material": "clay"}},
            "floor": {"transform": {"position": [0, -0.05, 0]},
                "mesh": {"geometry": {"box": {"size": [4, 0.1, 4]}}}},
            "e": {"transform": {"position": [0, 1, 0]}}
        },
        "timeline": {"duration": 2, "tracks": {"turn": {"target": "e", "property": "rotation",
            "keyframes": [{"t": 0, "value": [0, 0, 0]}, {"t": 2, "value": [0, 0, -120]}]}}}
    }))
    .unwrap()
}

#[cfg(feature = "gpu-skin")]
#[test]
fn gpu_skinning_matches_the_cpu() {
    for bones in [false, true] {
        let s = lit_scene(bones);
        let Some(mut r) = common::renderer(&s) else {
            return;
        };
        r.load_model(&s, "arm.gltf", arm().as_bytes()).unwrap();
        if !r.gpu_skinning() {
            assert!(
                std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none(),
                "no compute on this device"
            );
            return;
        }
        let opts = RenderOptions::new(160, 120);
        let mut first = None;
        for t in [0.3, 0.7, 1.4] {
            r.set_gpu_skinning(true);
            let gpu = r.render(t, opts).unwrap();
            r.set_gpu_skinning(false);
            let cpu = r.render(t, opts).unwrap();
            let d = gpu.diff(&cpu).unwrap();
            assert!(d.mean < 0.05 && d.max <= 8, "bones {bones}, t {t}: {d:?}");
            let f = first.get_or_insert(gpu.clone());
            if t > 1.0 {
                let moved = gpu.diff(f).unwrap();
                assert!(moved.outliers > 0.002, "the arm moves: {moved:?}");
            }
        }
    }
}

#[cfg(feature = "gpu-skin")]
#[test]
fn gpu_skinned_frames_are_allocation_free() {
    let s = lit_scene(false);
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "arm.gltf", arm().as_bytes()).unwrap();
    let opts = RenderOptions::new(160, 120);
    r.prepare(0.0, opts);
    r.prepare(0.1, opts);
    let n = allocation_counter::measure(|| {
        for i in 0..60 {
            r.prepare_cpu(i as f64 / 30.0, opts);
        }
    })
    .count_total;
    assert_eq!(n, 0, "{n} allocations in 60 skinned frames");
}
