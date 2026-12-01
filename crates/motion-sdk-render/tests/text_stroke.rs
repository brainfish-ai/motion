//! Text strokes: a solid outline stamped behind flat text.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(text: Value) -> Scene {
    serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 4},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"yellow": {"color": "#ffe21a", "unlit": true}},
        "timeline": {"duration": 1},
        "nodes": {"t": {"text": text}}
    }))
    .unwrap()
}

/// Pixels that are mostly red with no green (the stroke) and yellow (the letters).
fn count(img: &Image) -> (usize, usize) {
    let px = img.data.chunks(4);
    let red = px.clone().filter(|p| p[0] > 128 && p[1] < 60).count();
    let yellow = px.filter(|p| p[0] > 128 && p[1] > 128).count();
    (red, yellow)
}

#[test]
fn stroke_rings_the_letters_without_covering_them() {
    let plain = scene(json!({"content": "HI", "size": 1, "material": "yellow"}));
    let stroked = scene(json!({"content": "HI", "size": 1, "material": "yellow",
        "stroke": {"color": "#ff0000", "width": 0.1}}));
    let Some(mut r) = common::renderer(&plain) else {
        return;
    };
    let (red0, yellow0) = count(&r.render(0.5, RenderOptions::new(128, 128)).unwrap());
    let mut r = common::renderer(&stroked).unwrap();
    let (red1, yellow1) = count(&r.render(0.5, RenderOptions::new(128, 128)).unwrap());
    assert_eq!(red0, 0);
    assert!(red1 > yellow1 / 4, "stroke {red1} vs letters {yellow1}");
    // The letters stay on top: (almost) as much yellow as without the stroke.
    assert!(yellow1 * 10 >= yellow0 * 9, "{yellow1} vs {yellow0}");
}
