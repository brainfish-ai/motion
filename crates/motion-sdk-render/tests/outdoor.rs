//! Outdoor worlds: hemisphere lights, vertex wind on blades and height fog.
#![cfg(feature = "outdoor")]

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const S: u32 = 64;

fn draw(v: Value, t: f64) -> Option<Image> {
    let s: Scene = serde_json::from_value(v).unwrap();
    let mut r = common::renderer(&s)?;
    Some(r.render(t, RenderOptions::new(S, S)).unwrap())
}

fn post() -> Value {
    json!({"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1})
}

#[test]
fn hemisphere_light_is_sky_above_and_ground_below() {
    let Some(img) = draw(
        json!({
            "camera": {"position": [0, 0, 4], "target": [0, 0, 0]},
            "post": post(),
            "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
            "lighting": {"rig": null, "lights": {"hemi": {"hemisphere": {"sky": "#00ff00", "ground": "#ff0000", "intensity": 1}}}},
            "materials": {"m": {"color": "#ffffff", "roughness": 1, "metalness": 0}},
            "nodes": {"ball": {"mesh": {"geometry": {"sphere": {"radius": 1}}, "material": "m"}}}
        }),
        0.0,
    ) else {
        return;
    };
    let lit: Vec<u32> = (0..S)
        .filter(|&y| img.pixel(S / 2, y)[..3].iter().any(|&c| c > 8))
        .collect();
    let (y0, y1) = (lit[0], lit[lit.len() - 1]);
    assert!(y1 - y0 > 8, "ball rows {y0}..{y1}");
    let (top, bottom) = (img.pixel(S / 2, y0 + 2), img.pixel(S / 2, y1 - 2));
    assert!(top[1] > top[0] + 20, "top {top:?}");
    assert!(bottom[0] > bottom[1] + 20, "bottom {bottom:?}");
}

#[test]
fn wind_bends_blades_over_time_only_when_on() {
    let scene = |wind: bool| {
        json!({
            "camera": {"position": [0, 1, 5], "target": [0, 1, 0]},
            "post": post(),
            "environment": {"background": {"solid": "#000000"}, "reflections": "none", "wind": {"amount": 1.0, "speed": 1.0}},
            "materials": {"m": {"color": "#ffffff", "unlit": true, "double_sided": true}},
            "nodes": {"blade": {"mesh": {"geometry": {"blade": {"width": 1, "height": 2}}, "material": "m", "wind": wind}}}
        })
    };
    let diff = |a: &Image, b: &Image| {
        (0..S)
            .flat_map(|y| (0..S).map(move |x| (x, y)))
            .filter(|&(x, y)| a.pixel(x, y) != b.pixel(x, y))
            .count()
    };
    let Some(calm) = draw(scene(false), 0.0) else {
        return;
    };
    let calm_later = draw(scene(false), 1.3).unwrap();
    let windy = draw(scene(true), 0.0).unwrap();
    let windy_later = draw(scene(true), 1.3).unwrap();
    assert_eq!(diff(&calm, &calm_later), 0);
    assert!(diff(&calm, &windy) > 20, "{}", diff(&calm, &windy));
    assert!(
        diff(&windy, &windy_later) > 20,
        "{}",
        diff(&windy, &windy_later)
    );
}

#[test]
fn height_fog_pools_denser_near_the_floor() {
    // Outdoor fog: aerial density always applies; valley mist (height +
    // height_falloff) adds optical depth denser near the floor, so the
    // bottom of a black wall picks up more white haze than the top.
    let scene = |fog: Value| {
        json!({
            "camera": {"position": [0, 1, 10], "target": [0, 1, 9]},
            "post": post(),
            "environment": {"background": {"solid": "#000000"}, "reflections": "none", "fog": fog},
            "materials": {"m": {"color": "#000000", "roughness": 1, "metalness": 0}},
            "nodes": {"wall": {"transform": {"position": [0, 0, -40]}, "mesh": {"geometry": {"plane": {"size": [80, 80]}}, "material": "m"}}}
        })
    };
    let Some(valley) = draw(
        scene(json!({"density": 0.002, "color": "#ffffff", "height": -5, "height_falloff": 8})),
        0.0,
    ) else {
        return;
    };
    let (high, low) = ((S / 2, 4), (S / 2, S - 5));
    let (top, bottom) = (
        valley.pixel(high.0, high.1)[0],
        valley.pixel(low.0, low.1)[0],
    );
    assert!(
        bottom > top + 25,
        "valley mist denser at floor: top={top} bottom={bottom}"
    );
    assert!(bottom > 40, "floor should show haze: {bottom}");
}

#[cfg(feature = "shader-graph")]
#[test]
fn custom_post_pass_preserves_sky_alpha() {
    let Some(img) = draw(
        json!({
            "camera": {"position": [0, 1, 5], "target": [0, 1, 0]},
            "post": {
                "bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1,
                "passes": [{"name": "tint", "order": 10, "wgsl": "color = color * vec3<f32>(1.01, 1.0, 0.99);"}]
            },
            "environment": {
                "background": {"sky": {"zenith": "#2244aa", "horizon": "#ffaa66", "ground": "#332211"}},
                "reflections": "sky"
            },
            "materials": {"m": {"color": "#ffffff"}},
            "nodes": {"floor": {"transform": {"position": [0, -2, 0], "rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [4, 4]}}, "material": "m"}}}
        }),
        0.0,
    ) else {
        return;
    };
    let sky = img.pixel(S / 2, 2);
    assert!(
        sky[2] > sky[0] + 40 && sky[2] > 100,
        "sky zenith should stay blue, not flat grey: {sky:?}"
    );
}

#[test]
fn static_instance_cache_invalidates_when_node_moves() {
    let scene_val = json!({
        "camera": {"position": [0, 2, 6], "target": [0, 0, 0]},
        "post": post(),
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": "studio_soft"},
        "materials": {
            "w": {"color": "#103040", "water": {"waves": 0.0, "scale": 4, "speed": 0, "reflect": 1}},
            "b": {"color": "#ff4040", "unlit": true}
        },
        "nodes": {
            "lake": {"transform": {"position": [0, -1, 0], "rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [10, 10]}}, "material": "w"}},
            "box": {"transform": {"position": [-1.5, 0.5, 0]}, "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}, "material": "b"}}
        },
        "timeline": {
            "duration": 2.0,
            "tracks": {
                "move": {"target": "box", "property": "position", "keyframes": [{"t": 0.0, "value": [-1.5, 0.5, 0]}, {"t": 1.0, "value": [1.5, 0.5, 0]}]}
            }
        }
    });
    let scene: Scene = serde_json::from_value(scene_val).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let a0 = r.render(0.0, RenderOptions::new(S, S)).unwrap();
    let a1 = r.render(0.0, RenderOptions::new(S, S)).unwrap();
    let b = r.render(1.0, RenderOptions::new(S, S)).unwrap();
    assert_eq!(
        a0.data, a1.data,
        "cached static frame must match bit-for-bit"
    );
    let moved = a0.data.iter().zip(&b.data).filter(|(x, y)| x != y).count();
    assert!(
        moved > 50,
        "moving node must invalidate static cache: {moved}"
    );
}
