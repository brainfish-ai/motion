//! Rigid bodies (the `physics` feature).
#![cfg(feature = "physics")]

use glam::{Quat, Vec3};
use motion_sdk_core::Evaluator;
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(nodes: Value, extra: Value) -> Scene {
    let mut v = json!({"timeline": {"duration": 6, "loop": "once"}, "nodes": nodes});
    if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
        for (k, x) in e {
            o.insert(k.clone(), x.clone());
        }
    }
    serde_json::from_value(v).unwrap()
}

fn pos(e: &mut Evaluator, id: &str, t: f64) -> Vec3 {
    let i = e.graph().index_of(id).unwrap() as usize;
    e.evaluate(t).world[i].w_axis.truncate()
}

fn rot(e: &mut Evaluator, id: &str, t: f64) -> Quat {
    let i = e.graph().index_of(id).unwrap() as usize;
    e.evaluate(t).world[i].to_scale_rotation_translation().1
}

#[test]
fn a_dropped_ball_bounces_and_comes_to_rest() {
    let s = scene(
        json!({"ball": {"transform": {"position": [0, 5, 0]},
            "mesh": {"geometry": {"sphere": {"radius": 0.5}}},
            "body": {"bounce": 0.7}}}),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    assert_eq!(pos(&mut e, "ball", 0.0), Vec3::new(0.0, 5.0, 0.0));
    // Free fall: 5 - g t^2 / 2 at 0.5 s.
    let y = pos(&mut e, "ball", 0.5).y;
    assert!((y - (5.0 - 9.81 * 0.125)).abs() < 0.05, "{y}");
    // It hits the floor about 0.96 s in, then bounces back up a fair way.
    let peak = (100..300)
        .map(|k| pos(&mut e, "ball", k as f64 * 0.01).y)
        .fold(0.0, f32::max);
    assert!(peak > 1.5, "bounced to {peak}");
    // Resting on the floor by the end, never through it.
    let end = pos(&mut e, "ball", 6.0).y;
    assert!((end - 0.5).abs() < 0.03, "{end}");
    let lowest = (0..600)
        .map(|k| pos(&mut e, "ball", k as f64 * 0.01).y)
        .fold(9.0, f32::min);
    assert!(lowest > 0.4, "sank to {lowest}");
}

#[test]
fn a_tumbling_box_settles_flat() {
    let s = scene(
        json!({"crate": {"transform": {"position": [0, 3, 0], "rotation": [30, 20, 40]},
            "mesh": {"geometry": {"box": {"size": [1, 0.5, 0.8]}}},
            "body": {"bounce": 0.1}}}),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    let p = pos(&mut e, "crate", 6.0);
    // Lying on some face: its centre is half of one of its sizes up.
    let rests = [0.5f32, 0.25, 0.4].iter().any(|h| (p.y - h).abs() < 0.04);
    assert!(rests, "resting height {}", p.y);
    // Some local axis points straight up.
    let q = rot(&mut e, "crate", 6.0);
    let up = [Vec3::X, Vec3::Y, Vec3::Z]
        .map(|a| (q * a).dot(Vec3::Y).abs())
        .into_iter()
        .fold(0.0, f32::max);
    assert!(up > 0.99, "{up}");
}

#[test]
fn bodies_collide_and_static_walls_stop_them() {
    let s = scene(
        json!({
            "ball": {"transform": {"position": [-4, 0.5, 0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.5}}},
                "body": {"velocity": [6, 0, 0], "mass": 4, "friction": 0.1}},
            "crate": {"transform": {"position": [0, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}},
            "wall": {"transform": {"position": [4, 1, 0]},
                "mesh": {"geometry": {"box": {"size": [0.5, 2, 4]}}}, "body": {"type": "static"}}
        }),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    // The ball knocks the crate along +x.
    let x = pos(&mut e, "crate", 2.0).x;
    assert!(x > 0.5, "crate pushed to {x}");
    // Nothing passes through the wall, and the wall never moves.
    for k in 0..60 {
        let t = k as f64 * 0.1;
        assert!(pos(&mut e, "crate", t).x < 4.0 - 0.25 - 0.45, "at {t}");
        assert!(pos(&mut e, "ball", t).x < 4.0 - 0.25 - 0.45, "at {t}");
    }
    assert_eq!(pos(&mut e, "wall", 3.0), Vec3::new(4.0, 1.0, 0.0));
}

#[test]
fn keyed_until_release_then_keeps_its_speed() {
    let s = scene(
        json!({"rock": {"transform": {"position": [0, 3, 0]},
            "mesh": {"geometry": {"sphere": {"radius": 0.2}}}, "body": {"start": 1}}}),
        json!({"timeline": {"duration": 6, "loop": "once", "tracks": {"throw": {"target": "rock",
            "property": "position", "keyframes": [
                {"t": 0, "value": [0, 3, 0], "easing": "linear"}, {"t": 1, "value": [2, 3, 0]}]}}}}),
    );
    let mut e = Evaluator::new(&s);
    // Before release it follows its keys exactly.
    assert!((pos(&mut e, "rock", 0.5) - Vec3::new(1.0, 3.0, 0.0)).length() < 1e-4);
    // After, it flies on at 2 m/s while falling.
    let p = pos(&mut e, "rock", 1.4);
    assert!((p.x - 2.8).abs() < 0.05, "{p}");
    assert!(p.y < 3.0 - 0.6 && p.y > 3.0 - 0.9, "{p}");
}

#[test]
fn a_stack_stays_standing_and_results_are_deterministic() {
    let mut nodes = serde_json::Map::new();
    for k in 0..4 {
        nodes.insert(
            format!("c{k}"),
            json!({"transform": {"position": [0, 0.5 + k as f32, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}}),
        );
    }
    let s = scene(Value::Object(nodes), json!({}));
    let mut a = Evaluator::new(&s);
    let mut b = Evaluator::new(&s);
    let top = pos(&mut a, "c3", 6.0);
    assert!((top - Vec3::new(0.0, 3.5, 0.0)).length() < 0.08, "{top}");
    for t in [0.3, 2.0, 5.5] {
        assert_eq!(pos(&mut a, "c2", t), pos(&mut b, "c2", t));
    }
}

#[test]
fn a_shattered_wall_holds_then_bursts_into_chunks() {
    let s = scene(
        json!({"wall": {"transform": {"position": [0, 1, 0]},
            "mesh": {"geometry": {"box": {"size": [2, 2, 0.4]}}},
            "shatter": {"start": 1, "pieces": [2, 2, 1], "speed": 5, "from": [0, 0, -1]}}}),
        json!({}),
    );
    let ex = s.expanded();
    let chunks: Vec<&String> = ex.nodes.keys().filter(|k| k.contains(".chunk.")).collect();
    assert_eq!(chunks.len(), 4);
    assert!(
        ex.nodes["wall"].mesh.is_none(),
        "the whole wall gives way to chunks"
    );
    let mut e = Evaluator::new(&s);
    // Before the blow the chunks tile the wall.
    assert!(ex.nodes["wall.chunk.0"].visible && ex.nodes["wall.chunk.0"].opacity == 1.0);
    let c0 = pos(&mut e, "wall.chunk.0", 0.5);
    assert!((c0 - Vec3::new(-0.5, 0.5, 0.0)).length() < 1e-4, "{c0}");
    // After, they fly away from the blow (+z) and land on the floor.
    let mut sum_z = 0.0;
    for k in 0..4 {
        let p = pos(&mut e, &format!("wall.chunk.{k}"), 5.5);
        assert!(p.y < 0.6, "chunk {k} at {p}");
        sum_z += p.z;
    }
    assert!(sum_z / 4.0 > 1.0, "mean z {}", sum_z / 4.0);
}

#[test]
fn a_sleeping_pile_wakes_when_hit() {
    let mut nodes = serde_json::Map::new();
    nodes.insert(
        "ball".into(),
        json!({"transform": {"position": [-6, 0.5, 0]},
            "mesh": {"geometry": {"sphere": {"radius": 0.5}}},
            "body": {"mass": 30, "velocity": [8, 0, 0], "start": 2}}),
    );
    for k in 0..3 {
        nodes.insert(
            format!("c{k}"),
            json!({"transform": {"position": [k as f32 * 1.01, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}}),
        );
    }
    nodes.insert(
        "top".into(),
        json!({"transform": {"position": [0.5, 1.5, 0]},
            "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}}),
    );
    let s = scene(Value::Object(nodes), json!({}));
    let mut e = Evaluator::new(&s);
    // Asleep and still before the hit.
    assert_eq!(pos(&mut e, "c0", 1.5), pos(&mut e, "c0", 1.9));
    // The heavy ball ploughs on, shoving the row and the crate on top.
    let ball = pos(&mut e, "ball", 3.5).x;
    assert!(ball > 0.0, "ball stopped at {ball}");
    assert!(pos(&mut e, "c0", 3.5).x > 1.0, "{}", pos(&mut e, "c0", 3.5));
    assert!(pos(&mut e, "top", 4.0) != pos(&mut e, "top", 1.9));
}
