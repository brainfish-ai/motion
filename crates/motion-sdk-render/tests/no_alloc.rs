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
