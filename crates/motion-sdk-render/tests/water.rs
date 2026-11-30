//! Water: wave normals and a planar reflection of the scene above.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 128;
const H: u32 = 96;

fn render(v: Value, msaa: u32) -> Option<Image> {
    let mut v = v;
    v["post"]["msaa"] = json!(msaa);
    let scene: Scene = serde_json::from_value(v).unwrap();
    let mut r = common::renderer(&scene)?;
    Some(r.render(0.5, RenderOptions::new(W, H)).unwrap())
}

/// A bright pillar standing on a floor, seen from above the floor.
fn pond(floor: Value) -> Value {
    json!({
        "camera": {"position": [0, 2, 8], "target": [0, 0.5, 0], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {"amb": {"ambient": {"color": "#ffffff", "intensity": 0.05}}}},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none"},
        "materials": {
            "floor": floor,
            "lamp": {"color": "#ffffff", "unlit": true}
        },
        "nodes": {
            "floor": {"transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [40, 40]}}, "material": "floor"}},
            "pillar": {"transform": {"position": [0, 1.5, 0]}, "mesh": {"geometry": {"box": {"size": [0.8, 3, 0.8]}}, "material": "lamp"}}
        }
    })
}

/// Brightest pixel in the band just below the pillar's foot (its mirror image).
fn below_foot(img: &Image) -> u8 {
    let mut best = 0;
    for y in (H * 62 / 100)..(H * 85 / 100) {
        for x in (W / 2 - 3)..(W / 2 + 3) {
            best = best.max(img.pixel(x, y)[0]);
        }
    }
    best
}

#[test]
fn still_water_mirrors_what_stands_on_it() {
    let water = json!({"color": "#000000", "roughness": 0.05, "water": {"waves": 0, "reflect": 1}});
    let plain = json!({"color": "#000000", "roughness": 0.05});
    for msaa in [1, 4] {
        let (Some(wet), Some(dry)) = (
            render(pond(water.clone()), msaa),
            render(pond(plain.clone()), msaa),
        ) else {
            return;
        };
        let (a, b) = (below_foot(&wet), below_foot(&dry));
        assert!(
            a > b + 40,
            "msaa {msaa}: the pillar shows in the water: {a} vs {b} without"
        );
        // The reflection sits under the pillar, not beside it.
        let beside = wet.pixel(8, H * 3 / 4)[0];
        assert!(beside + 40 < a, "msaa {msaa}: darker beside it: {beside}");
    }
}

#[test]
fn waves_break_up_the_reflection() {
    let still = json!({"color": "#000000", "roughness": 0.05, "water": {"waves": 0}});
    let rough = json!({"color": "#000000", "roughness": 0.05, "water": {"waves": 1.5, "scale": 1}});
    let (Some(a), Some(b)) = (render(pond(still), 1), render(pond(rough), 1)) else {
        return;
    };
    let diff: u32 = (H * 62 / 100..H * 85 / 100)
        .flat_map(|y| (0..W).map(move |x| (x, y)))
        .map(|(x, y)| a.pixel(x, y)[0].abs_diff(b.pixel(x, y)[0]) as u32)
        .sum();
    assert!(diff > 2000, "waves move the reflection: {diff}");
}
