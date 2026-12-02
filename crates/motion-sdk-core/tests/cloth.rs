//! Simulated cloth (`cloth`, with the `physics` feature).
#![cfg(feature = "physics")]

use motion_sdk_core::{ClothFrame, Evaluator, FrameState};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(nodes: Value, duration: f64) -> Scene {
    serde_json::from_value(json!({
        "physics": { "gravity": [0.0, -9.81, 0.0], "ground": 0.0 },
        "timeline": { "duration": duration, "loop": "once" },
        "nodes": nodes
    }))
    .unwrap()
}

fn cloth_at(e: &mut Evaluator, t: f64) -> ClothFrame {
    e.evaluate(t).cloths.into_iter().next().expect("a cloth")
}

#[test]
fn cloth_simulation_is_bit_deterministic_and_scrubbable() {
    let s = scene(
        json!({
            "flag": {
                "transform": { "position": [0, 2.0, 0] },
                "cloth": {
                    "size": [2.0, 1.0],
                    "segments": [10, 6],
                    "preset": "flag",
                    "pins": [{ "edge": "left_edge" }],
                    "wind": { "direction": [1.0, 0.1, 0.2], "strength": 7.0, "turbulence": 0.5 }
                }
            }
        }),
        2.0,
    );
    let mut e1 = Evaluator::new(&s);
    let mut e2 = Evaluator::new(&s);
    for t in [0.0, 0.37, 1.0, 1.75, 2.0] {
        let a = cloth_at(&mut e1, t);
        let b = cloth_at(&mut e2, t);
        assert_eq!(a.positions, b.positions, "mismatch at t={t}");
    }
    // Scrubbing backwards returns exact same frame.
    let f_mid = cloth_at(&mut e1, 1.0);
    let _ = cloth_at(&mut e1, 2.0);
    let f_back = cloth_at(&mut e1, 1.0);
    assert_eq!(f_mid.positions, f_back.positions);
}

#[test]
fn cloth_drapes_over_sphere_and_respects_ground() {
    let s = scene(
        json!({
            "ball": {
                "transform": { "position": [0, 0.6, 0] },
                "mesh": { "geometry": { "sphere": { "radius": 0.6 } } },
                "body": { "type": "static", "shape": { "sphere": { "radius": 0.6 } } }
            },
            "sheet": {
                "transform": { "position": [0, 1.6, 0], "rotation": [-90, 0, 0] },
                "cloth": {
                    "size": [2.0, 2.0],
                    "segments": [12, 12],
                    "preset": "silk",
                    "thickness": 0.02,
                    "self_collide": true
                }
            }
        }),
        2.0,
    );
    let mut e = Evaluator::new(&s);
    let frame = e.evaluate(1.8);
    let c = &frame.cloths[0];
    let world = frame.world[c.node as usize];
    let center_idx = 6 * 13 + 6;
    let center_world = world.transform_point3(glam::Vec3::from(c.positions[center_idx]));

    // Center rests on top of the sphere (radius 0.6 at y=0.6 -> top y=1.2).
    assert!(
        center_world.y >= 1.15 && center_world.y <= 1.35,
        "center should drape on top of sphere, got y={}",
        center_world.y
    );

    // Every vertex stays finite, above ground, and outside the sphere.
    let sphere_c = glam::Vec3::new(0.0, 0.6, 0.0);
    for &p in &c.positions {
        let wp = world.transform_point3(glam::Vec3::from(p));
        assert!(wp.is_finite(), "non-finite vertex {wp}");
        assert!(wp.y >= -0.01, "vertex penetrated ground: {wp}");
        let dist = (wp - sphere_c).length();
        assert!(dist >= 0.58, "vertex penetrated sphere: dist={dist}");
    }

    // Corners fell lower than the center.
    let corner_world = world.transform_point3(glam::Vec3::from(c.positions[0]));
    assert!(
        corner_world.y < center_world.y - 0.3,
        "corners should drape down: corner={} center={}",
        corner_world.y,
        center_world.y
    );
}

#[test]
fn pinned_cloth_follows_animated_carrier_node() {
    let s: Scene = serde_json::from_value(json!({
        "physics": { "gravity": [0.0, -9.81, 0.0], "ground": 0.0 },
        "timeline": {
            "duration": 2.0,
            "loop": "once",
            "tracks": {
                "move_bar": {
                    "target": "bar",
                    "property": "position",
                    "keyframes": [
                        { "t": 0.0, "value": [0.0, 2.0, 0.0] },
                        { "t": 2.0, "value": [3.0, 2.0, 0.0] }
                    ]
                }
            }
        },
        "nodes": {
            "bar": {
                "transform": { "position": [0.0, 2.0, 0.0] }
            },
            "curtain": {
                "transform": { "position": [0.0, 1.5, 0.0] },
                "cloth": {
                    "size": [1.0, 1.0],
                    "segments": [6, 6],
                    "preset": "curtain",
                    "pins": [{ "edge": "top_edge", "node": "bar" }]
                }
            }
        }
    }))
    .unwrap();
    let mut e = Evaluator::new(&s);
    let f0 = e.evaluate(0.0);
    let f1 = e.evaluate(2.0);
    let w0 = f0.world[f0.cloths[0].node as usize];
    let w1 = f1.world[f1.cloths[0].node as usize];
    let top0 = w0.transform_point3(glam::Vec3::from(f0.cloths[0].positions[0]));
    let top1 = w1.transform_point3(glam::Vec3::from(f1.cloths[0].positions[0]));
    assert!(
        (top1.x - top0.x - 3.0).abs() < 0.1,
        "pinned top edge should move +3 on x with carrier: {top0} -> {top1}"
    );
}

#[test]
fn hanging_cloth_resists_gravity_sag_via_long_range_attachments() {
    let s = scene(
        json!({
            "curtain": {
                "transform": { "position": [0, 3.0, 0] },
                "cloth": {
                    "size": [1.0, 2.0],
                    "segments": [6, 16],
                    "preset": "silk",
                    "pins": [{ "edge": "top_edge" }]
                }
            }
        }),
        2.0,
    );
    let mut e = Evaluator::new(&s);
    let f0 = e.evaluate(0.0);
    let f2 = e.evaluate(2.0);
    let c0 = &f0.cloths[0];
    let c2 = &f2.cloths[0];
    let nx = 7usize;
    let bottom_mid = 16 * nx + 3;
    let top_mid = 3;
    let rest_len = (glam::Vec3::from(c0.positions[bottom_mid])
        - glam::Vec3::from(c0.positions[top_mid]))
    .length();
    let hung_len = (glam::Vec3::from(c2.positions[bottom_mid])
        - glam::Vec3::from(c2.positions[top_mid]))
    .length();
    assert!(
        hung_len <= rest_len * 1.03,
        "hanging cloth sagged too much under gravity: rest={rest_len:.3}, hung={hung_len:.3}"
    );
}

#[test]
fn cloth_evaluates_without_allocating_after_warm_up() {
    let s = scene(
        json!({
            "banner": {
                "transform": { "position": [0, 2.0, 0] },
                "cloth": {
                    "size": [1.5, 1.0],
                    "segments": [8, 8],
                    "pins": [{ "edge": "top_corners" }]
                }
            }
        }),
        1.5,
    );
    let mut e = Evaluator::new(&s);
    let mut frame = FrameState::default();
    e.evaluate_into(0.0, &mut frame);
    let ptr = frame.cloths[0].positions.as_ptr();
    for k in 1..30 {
        e.evaluate_into(k as f64 * 0.05, &mut frame);
        assert_eq!(
            ptr,
            frame.cloths[0].positions.as_ptr(),
            "cloth positions buffer reallocated on frame {k}"
        );
    }
}
