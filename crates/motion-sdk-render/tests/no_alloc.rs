//! The per-frame CPU path (evaluate, cull, batch, text animation, particles)
//! must not allocate once warmed up.

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

fn allocations(f: impl FnOnce()) -> u64 {
    allocation_counter::measure(f).count_total
}

#[test]
fn frame_preparation_is_allocation_free() {
    assert!(
        allocations(|| drop(std::hint::black_box(Vec::<u8>::with_capacity(64)))) > 0,
        "allocation counter is active"
    );
    for example in ["viral-x-loop", "slide-hero", "interactive-state-machine"] {
        let path = format!(
            "{}/../../examples/{example}.json",
            env!("CARGO_MANIFEST_DIR")
        );
        let scene: Scene = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let Some(mut r) = common::renderer(&scene) else {
            return;
        };
        let opts = RenderOptions::new(320, 180);
        r.prepare(0.0, opts); // warm up targets and scratch buffers
        let n = allocations(|| {
            for i in 0..120 {
                r.prepare_cpu(i as f64 / 30.0, opts);
            }
        });
        assert_eq!(n, 0, "{example}: {n} allocations in 120 prepared frames");
    }
}

#[test]
fn water_frames_are_allocation_free() {
    let scene: Scene = serde_json::from_str(
        r#"{"materials": {"w": {"water": {}}}, "nodes": {
            "sea": {"transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [50, 50]}}, "material": "w"}},
            "box": {"transform": {"position": [0, 1, 0]}, "mesh": {"geometry": {"box": {}}}}
        }}"#,
    )
    .unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(320, 180);
    r.prepare(0.0, opts);
    let n = allocations(|| {
        for i in 0..60 {
            r.prepare_cpu(i as f64 / 30.0, opts);
        }
    });
    assert_eq!(n, 0, "{n} allocations in 60 prepared water frames");
}

#[test]
fn trail_particles_are_allocation_free() {
    let scene: Scene = serde_json::from_str(
        r#"{"nodes": {
            "car": {"particles": {"preset": "spray", "count": 300, "trail": true, "direction": [-1, 0, 0]}}
        }, "timeline": {"duration": 4, "tracks": {"drive": {"target": "car", "property": "position",
            "keyframes": [{"t": 0, "value": [-4, 0, 0]}, {"t": 4, "value": [4, 0, 0]}]}}}}"#,
    )
    .unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(320, 180);
    r.prepare(0.0, opts);
    let n = allocations(|| {
        for i in 0..60 {
            r.prepare_cpu(i as f64 / 30.0, opts);
        }
    });
    assert_eq!(n, 0, "{n} allocations in 60 prepared frames with a trail");
}

#[test]
fn rig_frames_are_allocation_free() {
    // Two-bone IK on a planted goal, an attach, and a FABRIK tail with an
    // aim and a limit: solved every frame without allocating.
    let mut scene: Scene = serde_json::from_str(
        &std::fs::read_to_string(format!(
            "{}/../../examples/verify/feet-stay-planted/scene.json",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap(),
    )
    .unwrap();
    let tail: Scene = serde_json::from_str(
        r#"{"nodes": {
            "t0": {"transform": {"position": [3, 2, 0]}},
            "t1": {"parent": "t0", "transform": {"position": [0.5, 0, 0]}},
            "t2": {"parent": "t1", "transform": {"position": [0.5, 0, 0]}},
            "t3": {"parent": "t2", "transform": {"position": [0.5, 0, 0]},
                   "ik": {"target": "bait", "chain": 3}, "constrain": [{"limit": {"rotation": [-40, 40]}}]},
            "bait": {"transform": {"position": [4, 3, 0]}},
            "eye": {"transform": {"position": [-3, 2, 0]}, "constrain": [{"aim": {"at": "bait"}}],
                    "mesh": {"geometry": {"shape": {"circle": 0.3}}, "material": "red"}}
        }}"#,
    )
    .unwrap();
    scene.nodes.extend(tail.nodes);
    scene.timeline.tracks.insert(
        "bait".into(),
        serde_json::from_str(
            r#"{"target": "bait", "property": "position", "keyframes": [{"t": 0, "value": [4, 3, 0]}, {"t": 2, "value": [2, 1, 0]}]}"#,
        )
        .unwrap(),
    );
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(320, 180);
    r.prepare(0.0, opts);
    let n = allocations(|| {
        for i in 0..120 {
            r.prepare_cpu(i as f64 / 60.0, opts);
        }
    });
    assert_eq!(n, 0, "{n} allocations in 120 prepared rig frames");
}

#[cfg(feature = "face")]
#[test]
fn face_frames_are_allocation_free() {
    // Lipsync curves (crossfaded and dominance), blinks, saccades, head and
    // eye look-at, speech nods and brows, breathing, jaw and lid bones, and the morph weights they write.
    let scene: Scene = serde_json::from_str(
        r#"{"audio": [{"src": "line.wav"}], "nodes": {
            "body": {"mesh": {"geometry": {"model": {"src": "hero.glb"}}}},
            "neck": {"parent": "body", "transform": {"position": [0, 1.5, 0]}},
            "head": {"parent": "neck", "transform": {"position": [0, 0.2, 0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.2}}},
                "face": {"blink": {"lids": ["lid"], "at": [1]}, "breathe": {"node": "body", "lift": 0.01},
                         "eyes": {"nodes": ["eye_l", "eye_r"], "look_at": "$camera"},
                         "head": {"node": "head", "look_at": "fly", "neck": "neck"},
                         "speech": {}}},
            "eye_l": {"parent": "head", "transform": {"position": [0.06, 0.05, 0.15]}},
            "eye_r": {"parent": "head", "transform": {"position": [-0.06, 0.05, 0.15]}},
            "lid": {"parent": "head"},
            "jaw": {"parent": "head"},
            "fly": {"transform": {"position": [2, 2, 3]}}
        }, "timeline": {"duration": 4, "lipsync": {"sing": {"target": "body", "audio": 0, "jaw": {"node": "jaw"},
            "visemes": [{"t": 0, "v": "X"}, {"t": 0.3, "v": "D"}, {"t": 1, "v": "A"}, {"t": 1.1, "v": "F"}, {"t": 2, "v": "X"}]},
            "talk": {"target": "body", "audio": 0, "coarticulation": "dominance",
            "visemes": [{"t": 0, "v": "X"}, {"t": 0.3, "v": "D", "jaw": 0.5, "lead": 0.04}, {"t": 2, "v": "X"}],
            "accents": [{"t": 0.3, "rise": 0.5}, {"t": 1.2}]}}}}"#,
    )
    .unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(320, 180);
    r.prepare(0.0, opts);
    let n = allocations(|| {
        for i in 0..120 {
            r.prepare_cpu(i as f64 / 30.0, opts);
        }
    });
    assert_eq!(n, 0, "{n} allocations in 120 prepared face frames");
}

#[cfg(feature = "face")]
#[test]
fn hair_and_eye_frames_are_allocation_free() {
    // A groom swaying, hair cards, an eye and a tear line: strands are
    // built when the scene loads, never per frame.
    let scene: Scene = serde_json::from_str(
        r#"{"materials": {"hair": {"hair": {}}, "eye": {"eye": {}}, "tear": {"tear": {}},
                "cards": {"hair": {"melanin": 0.3}, "alpha_to_coverage": true}},
            "nodes": {
            "groom": {"mesh": {"geometry": {"hair": {"strands": [
                {"points": [[0, 0, 0], [0, 0.01, 0.002], [0.001, 0.02, 0.004]]},
                {"points": [[0.001, 0, 0], [0.001, 0.012, 0.003]], "melanin": 0.2}]}}, "material": "hair"}},
            "card": {"mesh": {"geometry": {"plane": {"size": [0.02, 0.04]}}, "material": "cards"}},
            "eye": {"mesh": {"geometry": {"sphere": {"radius": 0.012}}, "material": "eye"}},
            "tear": {"mesh": {"geometry": {"plane": {"size": [0.02, 0.002]}}, "material": "tear"}}
        }, "timeline": {"duration": 2, "tracks": {
            "sway": {"target": "groom", "property": "rotation", "keyframes": [{"t": 0, "value": [0, 0, 0]}, {"t": 2, "value": [0, 0, 10]}]},
            "look": {"target": "eye", "property": "rotation", "keyframes": [{"t": 0, "value": [0, -10, 0]}, {"t": 2, "value": [0, 10, 0]}]}
        }}}"#,
    )
    .unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(320, 180);
    r.prepare(0.0, opts);
    let n = allocations(|| {
        for i in 0..120 {
            r.prepare_cpu(i as f64 / 60.0, opts);
        }
    });
    assert_eq!(n, 0, "{n} allocations in 120 prepared hair and eye frames");
}

#[cfg(feature = "face")]
#[test]
fn skin_adds_no_allocations_per_frame() {
    // Wrinkles and the mouth's opening follow blend shapes every frame. A
    // posed glTF model allocates on its own, so this counts the skin's
    // share: the same frames with and without it.
    let frames = |skin: bool| {
        let material = if skin {
            r#"{"skin": {"wrinkles": {"map": {"texture": "w"}}, "mouth": {"open": {"lift": 1}}}}"#
        } else {
            r#"{"roughness": 0.5}"#
        };
        let json = r#"{"materials": {"skin": MATERIAL},
            "textures": {"w": {"src": "w.png"}},
            "nodes": {"face": {"mesh": {"geometry": {"model": {"src": "quad.gltf"}}, "material": "skin"},
                "face": {"blink": {"lids": ["lid"]}}},
            "lid": {"parent": "face"}},
            "audio": [{"src": "line.wav"}],
            "timeline": {"duration": 2, "lipsync": {"talk": {"target": "face", "audio": 0,
                "visemes": [{"t": 0, "v": "X"}, {"t": 0.3, "v": "E"}, {"t": 1, "v": "A"}, {"t": 2, "v": "X"}]}}}}"#
            .replace("MATERIAL", material);
        let scene: Scene = serde_json::from_str(&json).unwrap();
        let mut r = common::renderer(&scene)?;
        r.load_model(&scene, "quad.gltf", common::morph_quad().as_bytes())
            .unwrap();
        let node = r.evaluator().graph().index_of("face").unwrap();
        r.set_morph_weight(node, "mouthSmileLeft", Some(0.5));
        let opts = RenderOptions::new(320, 180);
        r.prepare(0.0, opts);
        Some(allocations(|| {
            for i in 0..120 {
                r.prepare_cpu(i as f64 / 60.0, opts);
            }
        }))
    };
    let Some(plain) = frames(false) else {
        return;
    };
    let skin = frames(true).unwrap();
    assert_eq!(
        skin, plain,
        "skin frames allocate {skin} times, plain {plain}"
    );
}
