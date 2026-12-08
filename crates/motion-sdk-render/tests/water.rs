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

/// A flood draws its water where it is wet and nothing where it is dry.
#[test]
fn a_flood_draws_only_where_there_is_water() {
    // Seen from straight above: a 1 m block of water on the left half of
    // a 10 x 10 basin, an instant in (before it spreads far).
    let v = json!({
        "camera": {"position": [0, 20, 0.01], "target": [0, 0, 0], "fov": 30},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "materials": {"w": {"color": "#ffffff", "unlit": true}},
        "timeline": {"duration": 1, "loop": "once"},
        "nodes": {"basin": {"flood": {"size": [10, 10], "cells": 40, "material": "w",
            "fill": [{"from": [-5, -5], "to": [0, 5], "height": 1}]}}}
    });
    let scene: Scene = serde_json::from_value(v).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    // Image x runs along world x: water on the left, dry on the right.
    let (left, right) = (
        img.pixel(W / 2 - 20, H / 2)[0],
        img.pixel(W / 2 + 20, H / 2)[0],
    );
    assert!(left > 200, "no water drawn: {left}");
    assert!(right < 30, "dry ground drawn as water: {right}");
    // Half a second later it has run across the middle.
    let later = r.render(0.6, RenderOptions::new(W, H)).unwrap();
    assert!(
        later.pixel(W / 2 + 10, H / 2)[0] > 200,
        "the water did not spread"
    );
}

#[test]
fn open_water_fades_out_at_its_rim_instead_of_a_square_edge() {
    // A black sea over a white background, seen from low down. Planes at
    // least 100 units wide are open water and fade out toward their rim;
    // a slightly smaller one keeps its hard edge.
    let sea = |size: f32| {
        json!({
            "camera": {"position": [0, 6, 0], "target": [0, 5.4, -40], "fov": 50},
            "environment": {"background": {"solid": "#ffffff"}, "reflections": "none"},
            "lighting": {"rig": null, "lights": {"amb": {"ambient": {"intensity": 0.2}}}},
            "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none"},
            "materials": {"sea": {"color": "#000000", "water": {"waves": 0, "reflect": 0}}},
            "nodes": {"sea": {"transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [size, size]}}, "material": "sea"}}}
        })
    };
    // Just inside the smaller plane's far edge (about 40 to 50 units out).
    let band = |img: &Image| {
        (57..=60)
            .map(|y| u32::from(img.pixel(W / 2, y)[0]))
            .sum::<u32>()
            / 4
    };
    let Some(open) = render(sea(101.0), 1) else {
        return;
    };
    let pool = render(sea(99.0), 1).unwrap();
    let (o, p) = (band(&open), band(&pool));
    assert!(p < 40, "pool {p}");
    assert!(o > p + 100, "open {o} vs pool {p}");
}
