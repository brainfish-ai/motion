//! A light on the eye (a hand-held torch) makes the half vector equal the
//! view vector, so rounding can push v·h just past 1. Schlick's
//! `pow(1 - v·h, 5)` of a negative base is NaN, which bloom spreads into
//! white blobs with black holes across the floor.

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;
use serde_json::json;

const W: u32 = 160;
const H: u32 = 90;

#[test]
fn light_on_the_eye_shades_the_floor_without_holes() {
    let eye = [0.0, 1.6, 0.0];
    let scene: Scene = serde_json::from_value(json!({
        "camera": {"position": eye, "target": [0, 0, -12], "fov": 70, "far": 600},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {
            "torch": {"point": {"intensity": 4, "position": eye, "range": 40}}
        }},
        "post": {"bloom": 0.25, "vignette": 0, "grain": 0, "msaa": 1},
        "materials": {"sand": {"color": "#c8b090", "roughness": 0.9}},
        "nodes": {
            "floor": {"transform": {"rotation": [-90, 0, 0]},
                "mesh": {"geometry": {"plane": {"size": [1400, 1400]}}, "material": "sand"}}
        }
    }))
    .unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    // The floor fills the lower half; lit sand falls off smoothly with
    // distance, so every pixel there is a dim warm grey, never black or white.
    for y in H * 3 / 5..H {
        for x in 0..W {
            let [r, g, b, _] = img.pixel(x, y);
            let peak = r.max(g).max(b);
            assert!(peak > 2 && peak < 250, "pixel ({x}, {y}) = {r},{g},{b}");
        }
    }
}
