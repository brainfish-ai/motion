//! Shot transitions: flashes, fades and wipes over cuts.

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(transition: Value) -> Scene {
    serde_json::from_value(json!({
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "timeline": {"duration": 2},
        "shots": [
            {"duration": 1, "camera": {"position": [0, 0, 5]}},
            {"duration": 1, "camera": {"position": [0, 0, 5]}, "transition": transition}
        ]
    }))
    .unwrap()
}

#[test]
fn flash_peaks_at_the_cut() {
    let s = scene(json!({"flash": {"color": "#ffffff", "duration": 0.4}}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    assert!(
        r.render(1.0, o).unwrap().pixel(16, 16)[0] > 240,
        "white at the cut"
    );
    assert!(r.render(1.1, o).unwrap().pixel(16, 16)[0] > 20, "fading");
    assert!(r.render(1.5, o).unwrap().pixel(16, 16)[0] < 5, "gone");
    assert!(r.render(0.5, o).unwrap().pixel(16, 16)[0] < 5, "not yet");
}

#[test]
fn wipe_sweeps_across_then_uncovers() {
    let s = scene(json!({"wipe": {"color": "#ff0000", "duration": 1.0}}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    // Halfway in: the left half is covered.
    let img = r.render(0.75, o).unwrap();
    assert!(img.pixel(4, 16)[0] > 240 && img.pixel(28, 16)[0] < 5);
    // Halfway out: the panel has moved on, leaving the left side clear.
    let img = r.render(1.25, o).unwrap();
    assert!(img.pixel(4, 16)[0] < 5 && img.pixel(28, 16)[0] > 240);
}
