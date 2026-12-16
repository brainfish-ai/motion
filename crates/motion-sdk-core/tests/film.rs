//! Film playback: shot-owned nodes and time remaps (the `film` feature).
#![cfg(feature = "film")]

use motion_sdk_core::{Evaluator, FrameState};
use motion_sdk_spec::Scene;
use serde_json::json;

fn film() -> Scene {
    serde_json::from_value(json!({
        "nodes": {
            "fox": {},
            "tail": {"parent": "fox"},
            "star": {},
            "ground": {}
        },
        "timeline": {"duration": 4, "tracks": {"go": {"target": "ground", "property": "position",
            "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 4, "value": [4, 0, 0]}]}}},
        "shots": [
            {"duration": 2, "nodes": ["fox"], "remap": {"reverse": true}},
            {"duration": 2, "nodes": ["star"], "remap": {"freeze": 0.5}}
        ]
    }))
    .unwrap()
}

fn shown(e: &Evaluator, f: &FrameState, id: &str) -> bool {
    f.world_visible[e.graph().index_of(id).unwrap() as usize]
}

fn x(e: &Evaluator, f: &FrameState, id: &str) -> f32 {
    f.world[e.graph().index_of(id).unwrap() as usize].w_axis.x
}

#[test]
fn shots_show_only_their_nodes_and_remap_time() {
    let s = film();
    let mut e = Evaluator::new(&s);
    let mut f = FrameState::default();
    e.evaluate_into(0.5, &mut f);
    assert!(shown(&e, &f, "fox") && shown(&e, &f, "tail") && shown(&e, &f, "ground"));
    assert!(!shown(&e, &f, "star"));
    // Reversed: half a second in shows the action at 1.5 s.
    assert!((x(&e, &f, "ground") - 1.5).abs() < 1e-4);
    let a = e.film_active().unwrap();
    assert_eq!(a.shot, 0);
    assert!((a.camera - 1.5).abs() < 1e-9);

    e.evaluate_into(3.5, &mut f);
    assert!(!shown(&e, &f, "fox") && !shown(&e, &f, "tail") && shown(&e, &f, "star"));
    // Frozen half a second into shot 1.
    assert!((x(&e, &f, "ground") - 2.5).abs() < 1e-4);

    // A dissolve pass renders shot 0 past its end.
    e.set_film_shot(Some(0));
    e.evaluate_into(2.2, &mut f);
    assert!(shown(&e, &f, "fox") && !shown(&e, &f, "star"));
    assert!(x(&e, &f, "ground").abs() < 1e-4, "held at the start");
    e.set_film_shot(None);
    e.evaluate_into(2.2, &mut f);
    assert!(shown(&e, &f, "star"));
}
