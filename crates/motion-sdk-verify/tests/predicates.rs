//! Each predicate passes on a scene that does the thing and fails, with the
//! right code and a usable hint, on one that doesn't.

use motion_sdk_verify::{verify_str, FailureCode, VerifyReport};
use serde_json::{json, Value};

/// A 16:9 orthographic 2D stage, 16 x 9 world units, 2 seconds long.
fn stage(nodes: Value, tracks: Value) -> String {
    json!({
        "canvas": { "width": 1600, "height": 900, "fps": 30 },
        "camera": { "projection": "orthographic", "ortho_height": 9, "position": [0, 0, 10] },
        "materials": { "red": { "color": "#ff0000", "unlit": true }, "blue": { "color": "#0000ff", "unlit": true } },
        "nodes": nodes,
        "timeline": { "duration": 2, "tracks": tracks }
    })
    .to_string()
}

fn dot(x: f32, y: f32) -> Value {
    json!({ "transform": { "position": [x, y, 0] }, "mesh": { "geometry": { "shape": { "circle": 0.5 } }, "material": "red" } })
}

fn key(target: &str, property: &str, keys: Value) -> Value {
    let keyframes: Vec<Value> = keys
        .as_array()
        .unwrap()
        .iter()
        .map(|k| json!({ "t": k[0], "value": k[1] }))
        .collect();
    json!({ "target": target, "property": property, "keyframes": keyframes })
}

fn run(scene: &str, checks: Value) -> VerifyReport {
    verify_str(scene, &json!({ "checks": checks }).to_string())
}

fn codes(r: &VerifyReport) -> Vec<FailureCode> {
    r.failures.iter().map(|f| f.code).collect()
}

/// Ball slides from x=-4 to x=4 over the first second, then rests.
fn slide() -> String {
    stage(
        json!({ "ball": dot(-4.0, 0.0), "wall": dot(6.0, 0.0) }),
        json!({ "slide": key("ball", "position", json!([[0, [-4, 0, 0]], [1, [4, 0, 0]]])) }),
    )
}

#[test]
fn moves_passes_and_catches_the_wrong_way() {
    let s = slide();
    let ok = run(
        &s,
        json!([{ "moves": { "node": "ball", "direction": "right", "during": [0, 1] } }]),
    );
    assert!(ok.ok, "{}", ok.to_text());
    let bad = run(
        &s,
        json!([{ "moves": { "node": "ball", "direction": "left", "during": [0, 1] } }]),
    );
    assert_eq!(codes(&bad), [FailureCode::MovedWrongWay]);
    let f = &bad.failures[0];
    assert_eq!(f.window, Some([0.0, 1.0]));
    assert!(f.message.contains("moved right by 8.00"), "{}", f.message);
    assert!(f.hint.contains("world -x"), "{}", f.hint);
    let still = run(
        &s,
        json!([{ "moves": { "node": "ball", "direction": "right", "during": [1, 2] } }]),
    );
    assert_eq!(codes(&still), [FailureCode::MovedTooLittle]);
    assert!(
        still.failures[0].hint.contains("no motion"),
        "{}",
        still.failures[0].hint
    );
    let short = run(
        &s,
        json!([{ "moves": { "node": "ball", "direction": "up", "min_distance": 1 } }]),
    );
    assert_eq!(codes(&short), [FailureCode::MovedTooLittle]);
}

#[test]
fn stays_still_and_position() {
    let s = slide();
    assert!(
        run(
            &s,
            json!([{ "stays_still": { "node": "ball", "during": [1, 2] } }])
        )
        .ok
    );
    let r = run(
        &s,
        json!([{ "stays_still": { "node": "ball", "during": [0.5, 2] } }]),
    );
    assert_eq!(codes(&r), [FailureCode::NotStill]);
    assert!(
        run(
            &s,
            json!([{ "position": { "node": "ball", "value": [4, 0] } }])
        )
        .ok
    );
    assert!(
        run(
            &s,
            json!([{ "position": { "node": "ball", "value": [0, 0], "at": 0.5 } }])
        )
        .ok
    );
    let r = run(
        &s,
        json!([{ "position": { "node": "ball", "value": [3, 1] } }]),
    );
    assert_eq!(codes(&r), [FailureCode::WrongPosition]);
    assert_eq!(r.failures[0].at, Some(2.0));
    assert!(
        r.failures[0].hint.contains("[-1.00, 1.00, 0.00]"),
        "{}",
        r.failures[0].hint
    );
}

#[test]
fn rotates_and_scales() {
    let s = stage(
        json!({ "card": dot(0.0, 0.0) }),
        json!({
            "spin": key("card", "rotation", json!([[0, [0, 0, 0]], [1, [0, 0, 90]]])),
            "grow": key("card", "scale", json!([[0, [1, 1, 1]], [2, [2, 2, 2]]]))
        }),
    );
    let r = run(
        &s,
        json!([
            { "rotates": { "node": "card", "degrees": 90, "during": [0, 1] } },
            { "scales": { "node": "card", "factor": 2 } },
            { "scales": { "node": "card", "to": 2 } }
        ]),
    );
    assert!(r.ok, "{}", r.to_text());
    let r = run(
        &s,
        json!([
            { "rotates": { "node": "card", "degrees": -90 } },
            { "scales": { "node": "card", "factor": 3 } },
            { "scales": { "node": "card" } }
        ]),
    );
    assert_eq!(
        codes(&r),
        [
            FailureCode::WrongRotation,
            FailureCode::WrongScale,
            FailureCode::InvalidChecks
        ]
    );
    assert!(
        r.failures[0].hint.contains("to -90.00"),
        "{}",
        r.failures[0].hint
    );
}

#[test]
fn visibility_fades_and_order() {
    let s = stage(
        json!({ "title": dot(0.0, 2.0), "subtitle": dot(0.0, -2.0) }),
        json!({
            "a": key("title", "opacity", json!([[0, 0], [0.5, 1]])),
            "b": key("subtitle", "opacity", json!([[0, 0], [1, 0], [1.5, 1]]))
        }),
    );
    let ok = run(
        &s,
        json!([
            { "fades_in": { "node": "title", "during": [0, 0.5] } },
            { "visible": { "node": "title", "during": [0.5, 2] } },
            { "hidden": { "node": "subtitle", "during": [0, 1] } },
            { "appears_before": { "node": "title", "other": "subtitle", "gap": 0.5 } },
            { "before": { "node": "title", "other": "subtitle" } }
        ]),
    );
    assert!(ok.ok, "{}", ok.to_text());
    let bad = run(
        &s,
        json!([
            { "fades_out": { "node": "title", "during": [0, 0.5] } },
            { "visible": { "node": "subtitle" } },
            { "hidden": { "node": "title" } },
            { "appears_before": { "node": "subtitle", "other": "title" } },
            { "before": { "node": "subtitle", "other": "title" } }
        ]),
    );
    assert_eq!(
        codes(&bad),
        [
            FailureCode::NotFadingOut,
            FailureCode::NotVisible,
            FailureCode::NotHidden,
            FailureCode::AppearsTooLate,
            FailureCode::MotionOutOfOrder
        ]
    );
    assert_eq!(bad.failures[1].at, Some(0.0));
    let never = run(
        &s,
        json!([{ "before": { "node": "title", "other": "title" } }]),
    );
    assert!(!never.ok);
}

#[test]
fn overlap_side_and_frame() {
    let s = slide();
    let r = run(
        &s,
        json!([
            { "overlaps": { "node": "ball", "other": "wall" } },
            { "does_not_overlap": { "node": "ball", "other": "wall" } },
            { "relative": { "node": "ball", "side": "left_of", "other": "wall" } },
            { "stays_in_frame": { "node": "ball" } },
            { "stays_in_frame": { "node": "wall", "margin": 0.1 } }
        ]),
    );
    // The ball stops at x=4 (radius 0.5) and the wall sits at 6: no contact.
    // The wall's right edge is at 6.5 of 8, inside the frame but in the 10% margin.
    assert_eq!(codes(&r), [FailureCode::NoOverlap, FailureCode::OutOfFrame]);
    assert!(
        r.failures[0].message.contains("closest"),
        "{}",
        r.failures[0].message
    );
    assert!(
        r.failures[1].message.contains("right edge"),
        "{}",
        r.failures[1].message
    );

    let hit = stage(
        json!({ "ball": dot(-4.0, 0.0), "wall": dot(6.0, 0.0) }),
        json!({ "slide": key("ball", "position", json!([[0, [-4, 0, 0]], [2, [10, 0, 0]]])) }),
    );
    let r = run(
        &hit,
        json!([
            { "overlaps": { "node": "ball", "other": "wall" } },
            { "does_not_overlap": { "node": "ball", "other": "wall" } },
            { "relative": { "node": "ball", "side": "left_of", "other": "wall" } },
            { "stays_in_frame": { "node": "ball" } }
        ]),
    );
    assert_eq!(
        codes(&r),
        [
            FailureCode::UnexpectedOverlap,
            FailureCode::WrongSide,
            FailureCode::OutOfFrame
        ]
    );
    assert!(
        r.failures[2].hint.contains("right"),
        "{}",
        r.failures[2].hint
    );
}

#[test]
fn color_follows_tracks_nodes_and_materials() {
    let s = stage(
        json!({ "a": dot(0.0, 0.0), "b": { "color": "#00ff00", "mesh": { "geometry": { "box": {} }, "material": "blue" } } }),
        json!({ "c": { "target": "a", "property": "color", "keyframes": [{ "t": 1, "value": "#ff0000" }, { "t": 2, "value": "#0000ff" }] } }),
    );
    let r = run(
        &s,
        json!([
            { "color": { "node": "a", "value": "#0000ff", "at": 2 } },
            { "color": { "node": "b", "value": "#00ff00" } },
            { "color": { "node": "a", "value": "#ff0000", "during": [1.5, 2] } }
        ]),
    );
    assert_eq!(codes(&r), [FailureCode::WrongColor]);
    assert_eq!(r.failures[0].index, Some(2));
}

#[test]
fn bad_input_is_reported_not_panicked() {
    let s = slide();
    let r = run(
        &s,
        json!([{ "moves": { "node": "bal", "direction": "right" } }]),
    );
    assert_eq!(codes(&r), [FailureCode::UnknownNode]);
    assert!(
        r.failures[0].hint.contains("`ball`"),
        "{}",
        r.failures[0].hint
    );
    let r = run(
        &s,
        json!([{ "visible": { "node": "ball", "during": [1, 0] } }]),
    );
    assert_eq!(codes(&r), [FailureCode::EmptyWindow]);
    let r = verify_str(
        &s,
        r#"{"checks": [{"moves": {"node": "ball", "direction": "sideways"}}]}"#,
    );
    assert_eq!(codes(&r), [FailureCode::InvalidChecks]);
    assert!(
        r.failures[0].message.contains("/checks/0/moves/direction"),
        "{}",
        r.failures[0].message
    );
    let r = verify_str(r#"{"nodes": {"a": {"mesh": {}}}}"#, r#"{"checks": []}"#);
    assert_eq!(codes(&r), [FailureCode::InvalidScene]);
    assert!(!r.ok);
    let empty = verify_str(&s, r#"{"checks": []}"#);
    assert!(empty.ok && empty.checks == 0);
}

#[test]
fn perspective_and_children() {
    // A perspective camera looking down -z; a child rides its parent.
    let s = json!({
        "camera": { "position": [0, 0, 10], "target": [0, 0, 0], "fov": 45 },
        "nodes": {
            "cart": { "transform": { "position": [-2, 0, 0] } },
            "box": { "parent": "cart", "mesh": { "geometry": { "box": {} } } }
        },
        "timeline": { "duration": 1, "tracks": { "go": key("cart", "position", json!([[0, [-2, 0, 0]], [1, [2, 0, -5]]])) } }
    })
    .to_string();
    let r = run(
        &s,
        json!([
            { "moves": { "node": "box", "direction": "right" } },
            { "moves": { "node": "box", "direction": "away" } },
            { "position": { "node": "box", "value": [2, 0, -5] } },
            { "stays_in_frame": { "node": "box" } }
        ]),
    );
    assert!(r.ok, "{}", r.to_text());
}

#[test]
fn report_round_trips_and_codes_are_snake_case() {
    let r = run(
        &slide(),
        json!([{ "moves": { "node": "ball", "direction": "left" } }]),
    );
    let text = serde_json::to_string(&r).unwrap();
    assert!(text.contains("\"code\":\"moved_wrong_way\""), "{text}");
    let back: VerifyReport = serde_json::from_str(&text).unwrap();
    assert_eq!(back, r);
}

/// A two-bone leg from a hip at y=2 whose ankle reaches for `goal`; the
/// goal walks from x=-1 to x=1 over the first second but is planted for
/// [0.2, 0.8]. `spear` is attached to the ankle; `loose` is not.
fn leg() -> String {
    let mut nodes = json!({
        "thigh": { "transform": { "position": [0, 2, 0] } },
        "shin": { "parent": "thigh", "transform": { "position": [0, -1, 0] } },
        "foot": { "parent": "shin", "transform": { "position": [0, -1, 0] }, "ik": { "target": "goal" } },
        "goal": { "plant": [[0.2, 0.8]] },
        "far": { "transform": { "position": [5, 0, 0] } },
        "spear": { "transform": { "position": [0.5, 0, 0] }, "constrain": [{ "attach": { "to": "foot" } }] },
        "loose": dot(0.5, 0.0)
    });
    nodes["spear"]["mesh"] = dot(0.0, 0.0)["mesh"].clone();
    stage(
        nodes,
        json!({ "walk": key("goal", "position", json!([[0, [-1, 0.3, 0]], [1, [1, 0.3, 0]]])) }),
    )
}

#[test]
fn planted_reaches_and_attached() {
    let s = leg();
    let ok = run(
        &s,
        json!([
            { "planted": { "node": "foot", "during": [0.2, 0.8] } },
            { "reaches": { "node": "foot", "target": "goal" } },
            { "attached": { "node": "spear", "to": "foot" } }
        ]),
    );
    assert!(ok.ok, "{}", ok.to_text());
    let bad = run(
        &s,
        json!([
            { "planted": { "node": "foot", "during": [0, 1] } },
            { "reaches": { "node": "foot", "target": "far" } },
            { "attached": { "node": "loose", "to": "foot" } }
        ]),
    );
    assert_eq!(
        codes(&bad),
        [
            FailureCode::FootSlid,
            FailureCode::IkUnreached,
            FailureCode::Drifted
        ]
    );
    let slid = &bad.failures[0];
    assert!(slid.message.contains("px"), "{}", slid.message);
    assert!(slid.hint.contains("plant"), "{}", slid.hint);
    // Pixels follow the canvas: 100 px per world unit here.
    let gap = bad.failures[1].actual["gap_px"].as_f64().unwrap();
    assert!(gap > 250.0 && gap < 700.0, "{gap}");
    assert!(bad.failures[2].hint.contains("attach"));
}

#[test]
fn lifts_measures_the_swing_on_screen() {
    // The goal arcs up 0.5 units between two spots at the same height.
    let mut arc: Value = serde_json::from_str(&leg()).unwrap();
    arc["nodes"]["goal"] = json!({});
    arc["timeline"]["tracks"]["walk"] = key(
        "goal",
        "position",
        json!([[0, [-1, 0.3, 0]], [0.5, [0, 0.8, 0]], [1, [1, 0.3, 0]]]),
    );
    let arc = arc.to_string();
    let swing = |s: &str, min: f64| {
        run(
            s,
            json!([{ "lifts": { "node": "foot", "during": [0, 1], "min": min } }]),
        )
    };
    let ok = swing(&arc, 0.02);
    assert!(ok.ok, "{}", ok.to_text());
    // Too little for 99% of the frame: the report says how far it rose.
    let short = swing(&arc, 0.99);
    assert_eq!(codes(&short), [FailureCode::LowLift]);
    let px = short.failures[0].actual["rise_px"].as_f64().unwrap();
    assert!((px - 50.0).abs() < 2.0, "{px}");
    assert!(
        short.failures[0].hint.contains("lift"),
        "{}",
        short.failures[0].hint
    );
    // A flat swing (no arc) fails at the default.
    let flat = run(
        &leg(),
        json!([{ "lifts": { "node": "foot", "during": [0, 1] } }]),
    );
    assert_eq!(codes(&flat), [FailureCode::LowLift]);
    assert!(
        flat.failures[0].message.contains("px"),
        "{}",
        flat.failures[0].message
    );
}

#[test]
fn rig_walk_example_keeps_its_feet_planted() {
    let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples");
    let read = |f: &str| std::fs::read_to_string(root.join(f)).unwrap();
    let r = verify_str(&read("rig-walk.json"), &read("rig-walk.checks.json"));
    assert!(r.ok, "{}", r.to_text());
    assert!(r.checks >= 20);
}
