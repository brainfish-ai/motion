//! Lights that ride on nodes: a spot and a point light parented to a moving
//! cart light the floor where the cart is, not where the light was declared.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 128;
const H: u32 = 96;

/// Looking straight down at a dark floor; `cart` slides from x = -4 to 4.
fn scene(light: Value) -> Value {
    json!({
        "camera": {"position": [0, 14, 0.01], "target": [0, 0, 0], "fov": 50},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {"l": light}},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "materials": {"floor": {"color": "#ffffff", "roughness": 1}},
        "nodes": {
            "floor": {"transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [40, 40]}}, "material": "floor"}},
            "cart": {}
        },
        "timeline": {"duration": 1, "tracks": {"slide": {"target": "cart", "property": "position",
            "keyframes": [{"t": 0, "value": [-4, 0, 0], "easing": "linear"}, {"t": 1, "value": [4, 0, 0]}]}}}
    })
}

/// Brightest red in the left and right thirds of the image.
fn sides(img: &Image) -> (f32, f32) {
    let peak = |x0: u32, x1: u32| {
        (0..H)
            .flat_map(|y| (x0..x1).map(move |x| (x, y)))
            .map(|(x, y)| img.pixel(x, y)[0])
            .max()
            .unwrap_or(0) as f32
    };
    (peak(0, W / 3), peak(W * 2 / 3, W))
}

fn check(light: Value) {
    let scene: Scene = serde_json::from_value(scene(light)).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let start = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    let end = r.render(0.9, RenderOptions::new(W, H)).unwrap();
    let ((sl, sr), (el, er)) = (sides(&start), sides(&end));
    assert!(sl > sr + 40.0, "starts lighting the left: {sl} vs {sr}");
    assert!(er > el + 40.0, "ends lighting the right: {el} vs {er}");
}

#[test]
fn spot_light_follows_its_parent() {
    check(
        json!({"spot": {"intensity": 40, "position": [0, 3, 0], "target": [0, 0, 0], "angle": 30, "parent": "cart"}}),
    );
}

#[test]
fn point_light_follows_its_parent() {
    check(
        json!({"point": {"intensity": 20, "position": [0, 1.5, 0], "range": 5, "parent": "cart"}}),
    );
}
