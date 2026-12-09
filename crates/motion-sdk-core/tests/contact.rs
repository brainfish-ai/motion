//! `overlap` / `contact` state-machine triggers (the `contact` feature).
#![cfg(feature = "contact")]

use motion_sdk_core::Evaluator;
use motion_sdk_spec::{InputEvent, Scene};
use serde_json::{json, Value};

fn scene(v: Value) -> Scene {
    serde_json::from_value(v).unwrap()
}

fn state(e: &Evaluator, machine: &str) -> String {
    e.machines()
        .iter()
        .find(|m| m.name == machine)
        .unwrap()
        .current_state()
        .to_string()
}

/// Evaluate at 60 fps up to `until` and return the first frame time the
/// machine left `from`.
fn first_change(e: &mut Evaluator, machine: &str, from: &str, until: f64) -> Option<f64> {
    let mut k = 0;
    loop {
        let t = k as f64 / 60.0;
        if t > until {
            return None;
        }
        e.evaluate(t);
        if state(e, machine) != from {
            return Some(t);
        }
        k += 1;
    }
}

/// A box slides along x from -5 to 5 over 2 s through a unit box at x = 0.
fn sliding(trigger: Value, wall: Value) -> Scene {
    scene(json!({
        "timeline": {"duration": 2, "loop": "once", "tracks": {
            "slide": {"target": "mover", "property": "position", "keyframes": [
                {"t": 0, "value": [-5, 0, 0], "easing": "linear"}, {"t": 2, "value": [5, 0, 0]}]}
        }},
        "nodes": {
            "mover": {"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}},
            "wall": wall
        },
        "state_machines": {"game": {
            "initial": "run",
            "states": {"run": {}, "hit": {}},
            "transitions": [{"from": "run", "to": "hit", "trigger": trigger}]
        }}
    }))
}

#[test]
fn overlap_fires_when_a_keyframed_box_reaches_another() {
    let s = sliding(
        json!({"overlap": {"a": "mover", "b": "wall"}}),
        json!({"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}}),
    );
    let mut e = Evaluator::new(&s);
    let t = first_change(&mut e, "game", "run", 2.0).expect("never hit");
    // Faces meet when the mover's centre reaches x = -1, at t = 0.8.
    assert!((0.8..0.84).contains(&t), "hit at {t}");
}

#[test]
fn contact_fires_inside_its_distance_and_overlap_does_not() {
    let wall = json!({"mesh": {"geometry": {"sphere": {"radius": 0.5}}}, "transform": {"position": [0, 3, 0]}});
    // Passes 2 m above the wall's centre: 1 m clear of it.
    let mut s = sliding(
        json!({"contact": {"a": "mover", "b": "wall", "distance": 1.1}}),
        wall.clone(),
    );
    s.nodes.get_mut("mover").unwrap().transform.position = [0.0, 1.0, 0.0];
    let fix = |s: &mut Scene| {
        for tr in s.timeline.tracks.values_mut() {
            for k in tr.keyframes.iter_mut() {
                if let motion_sdk_spec::AnimValue::Vec3(v) = &mut k.value {
                    v[1] = 1.0;
                }
            }
        }
    };
    fix(&mut s);
    let mut e = Evaluator::new(&s);
    assert!(first_change(&mut e, "game", "run", 2.0).is_some());

    let mut s = sliding(
        json!({"overlap": {"a": "mover", "b": "wall"}}),
        wall.clone(),
    );
    fix(&mut s);
    let mut e = Evaluator::new(&s);
    assert_eq!(first_change(&mut e, "game", "run", 2.0), None);

    let mut s = sliding(
        json!({"contact": {"a": "mover", "b": "wall", "distance": 0.5}}),
        wall,
    );
    fix(&mut s);
    let mut e = Evaluator::new(&s);
    assert_eq!(first_change(&mut e, "game", "run", 2.0), None);
}

#[test]
fn a_hidden_node_does_not_collide() {
    let s = sliding(
        json!({"overlap": {"a": "mover", "b": "wall"}}),
        json!({"mesh": {"geometry": {"box": {}}}, "visible": false}),
    );
    let mut e = Evaluator::new(&s);
    assert_eq!(first_change(&mut e, "game", "run", 2.0), None);
}

#[test]
fn children_count_and_explicit_body_shapes_win() {
    // The wall is an empty group; its child carries an explicit 3 m sphere
    // collider around a tiny mesh.
    let mut s = sliding(json!({"overlap": {"a": "mover", "b": "wall"}}), json!({}));
    let child: motion_sdk_spec::Node = serde_json::from_value(json!({
        "parent": "wall",
        "mesh": {"geometry": {"box": {"size": [0.1, 0.1, 0.1]}}},
        "body": {"type": "static", "shape": {"sphere": {"radius": 3}}}
    }))
    .unwrap();
    s.nodes.insert("core".into(), child);
    let mut e = Evaluator::new(&s);
    let t = first_change(&mut e, "game", "run", 2.0).unwrap();
    // Sphere of 3 reached by the box face at centre x = -3.5: t = 0.3.
    assert!((0.3..0.34).contains(&t), "hit at {t}");
}

/// Crates ride a path toward a player who switches lanes by key.
fn lanes(collider: Option<Value>) -> Scene {
    let mut inst = json!({"path": "lane", "count": 1, "speed": 10});
    if let Some(c) = collider {
        inst["collider"] = c;
    }
    scene(json!({
        "timeline": {"duration": 4, "loop": "loop"},
        "paths": {"lane": {"polyline": {"points": [[0, 0.5, -20], [0, 0.5, 20]], "closed": false}}},
        "nodes": {
            "player": {"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "transform": {"position": [0, 0.5, 4]}},
            "crates": {"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}, "instances": {"path": inst}}}
        },
        "state_machines": {
            "lane": {"initial": "mid", "states": {
                "mid": {"set": [{"target": "player", "property": "position", "value": [0, 0.5, 4]}]},
                "left": {"set": [{"target": "player", "property": "position", "value": [-3, 0.5, 4]}]}
            }, "transitions": [{"from": "mid", "to": "left", "trigger": {"key": {"key": "ArrowLeft"}}, "duration": 0}]},
            "game": {"initial": "run", "states": {"run": {}, "hit": {}}, "transitions": [
                {"from": "run", "to": "hit", "trigger": {"overlap": {"a": "player", "b": "crates"}}},
                {"from": "hit", "to": "run", "trigger": {"after": {"seconds": 1}}}
            ]}
        }
    }))
}

#[test]
fn path_copies_hit_through_their_collider() {
    let mut e = Evaluator::new(&lanes(Some(json!({"box": {"size": [1, 1, 1]}}))));
    let t = first_change(&mut e, "game", "run", 4.0).expect("the crate never hit");
    // Copy starts at z = -20 at 10 m/s; faces meet at z = 3: t = 2.3.
    assert!((2.3..2.34).contains(&t), "hit at {t}");
}

#[test]
fn path_copies_without_a_collider_are_not_tested() {
    let mut e = Evaluator::new(&lanes(None));
    assert_eq!(first_change(&mut e, "game", "run", 4.0), None);
}

#[test]
fn state_sets_move_the_collider_too() {
    // Dodge into the left lane before the crate arrives: no hit.
    let mut e = Evaluator::new(&lanes(Some(json!({"box": {"size": [1, 1, 1]}}))));
    e.evaluate(0.0);
    e.send(&InputEvent::Key("ArrowLeft"), 1.0);
    assert_eq!(first_change(&mut e, "game", "run", 3.9), None);
    assert_eq!(state(&e, "lane"), "left");
}

#[test]
fn same_frame_times_give_the_same_hits() {
    let run = || {
        let mut e = Evaluator::new(&lanes(Some(json!({"sphere": {"radius": 0.6}}))));
        let mut log = Vec::new();
        for k in 0..(8 * 60) {
            let t = k as f64 / 60.0;
            e.evaluate(t);
            let s = state(&e, "game");
            if log
                .last()
                .map(|(_, l): &(f64, String)| l != &s)
                .unwrap_or(true)
            {
                log.push((t, s));
            }
        }
        log
    };
    let a = run();
    assert_eq!(a, run());
    // Hit, recover after 1 s, hit again on the next lap of the 4 s loop.
    assert_eq!(a.iter().filter(|(_, s)| s == "hit").count(), 2, "{a:?}");
}

#[cfg(feature = "physics")]
#[test]
fn contact_sees_a_baked_ball_resting_on_a_block_and_overlap_does_not() {
    let make = |trigger: Value| {
        scene(json!({
            "timeline": {"duration": 3, "loop": "once"},
            "physics": {"gravity": [0, -9.81, 0], "ground": -10},
            "nodes": {
                "ball": {"mesh": {"geometry": {"sphere": {"radius": 0.25}}}, "transform": {"position": [0, 2, 0]}, "body": {"bounce": 0}},
                "block": {"mesh": {"geometry": {"box": {"size": [2, 1, 2]}}}, "body": {"type": "static"}}
            },
            "state_machines": {"game": {"initial": "air", "states": {"air": {}, "landed": {}},
                "transitions": [{"from": "air", "to": "landed", "trigger": trigger}]}}
        }))
    };
    let mut e = Evaluator::new(&make(json!({"contact": {"a": "ball", "b": "block"}})));
    let t = first_change(&mut e, "game", "air", 3.0).expect("contact never fired");
    // Free fall of 1.25 m takes about 0.5 s.
    assert!((0.4..0.7).contains(&t), "landed at {t}");
    // The solver keeps the resting ball out of the block, so a strict overlap
    // (deeper than the solver's slop) does not fire after it settles.
    let mut e = Evaluator::new(&make(json!({"overlap": {"a": "ball", "b": "block"}})));
    let o = first_change(&mut e, "game", "air", 3.0);
    assert!(o.is_none() || o.unwrap() >= t, "overlap at {o:?}");
}
