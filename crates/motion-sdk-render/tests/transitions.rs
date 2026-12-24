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

/// A white square at the origin on black, seen through an orthographic camera.
fn whip_scene(transition: Value) -> Scene {
    serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "ortho_height": 4, "position": [0, 0, 5], "target": [0, 0, 0]},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"flat": {"color": "#ffffff", "unlit": true}},
        "nodes": {"sq": {"mesh": {"geometry": {"plane": {"size": [1, 1]}}, "material": "flat"}}},
        "timeline": {"duration": 2},
        "shots": [
            {"duration": 1, "camera": {}},
            {"duration": 1, "camera": {}, "transition": transition}
        ]
    }))
    .unwrap()
}

/// Mean x of lit pixels (None when nothing is lit).
fn centroid_x(img: &motion_sdk_render::Image) -> Option<f32> {
    let (mut sum, mut n) = (0.0, 0usize);
    for y in 0..img.height {
        for x in 0..img.width {
            if img.pixel(x, y)[0] > 128 {
                sum += x as f32;
                n += 1;
            }
        }
    }
    (n > 0).then_some(sum / n as f32)
}

#[test]
fn whip_swings_the_camera_across_the_cut() {
    let s = whip_scene(json!({"whip": {"duration": 0.6, "angle": 0, "distance": 0.2}}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(64, 64);
    let still = centroid_x(&r.render(0.3, o).unwrap()).unwrap();
    assert!(
        (still - 31.5).abs() < 1.0,
        "centred before the whip: {still}"
    );
    // Panning right moves the picture left before the cut...
    let leaving = centroid_x(&r.render(0.95, o).unwrap()).unwrap();
    assert!(leaving < still - 4.0, "leaving: {leaving}");
    // ...and the new shot arrives from the right, then settles.
    let arriving = centroid_x(&r.render(1.05, o).unwrap()).unwrap();
    assert!(arriving > still + 4.0, "arriving: {arriving}");
    let settled = centroid_x(&r.render(1.5, o).unwrap()).unwrap();
    assert!((settled - still).abs() < 1.0);
}
