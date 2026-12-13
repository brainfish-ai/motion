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
fn height_fog_thins_above_its_height() {
    let scene = |fog: Value| {
        json!({
            "camera": {"position": [0, 0, 10], "target": [0, 0, 9]},
            "post": post(),
            "environment": {"background": {"solid": "#000000"}, "reflections": "none", "fog": fog},
            "materials": {"m": {"color": "#000000", "roughness": 1, "metalness": 0}},
            "nodes": {"wall": {"transform": {"position": [0, 0, -20]}, "mesh": {"geometry": {"plane": {"size": [60, 60]}}, "material": "m"}}}
        })
    };
    let Some(uniform) = draw(scene(json!({"density": 0.05, "color": "#ffffff"})), 0.0) else {
        return;
    };
    let valley = draw(
        scene(json!({"density": 0.05, "color": "#ffffff", "height": 0, "height_falloff": 2})),
        0.0,
    )
    .unwrap();
    let (high, low) = ((S / 2, 3), (S / 2, S - 4));
    assert!(
        uniform.pixel(high.0, high.1)[0] > 150,
        "{:?}",
        uniform.pixel(high.0, high.1)
    );
    assert!(
        uniform.pixel(low.0, low.1)[0] > 150,
        "{:?}",
        uniform.pixel(low.0, low.1)
    );
    assert!(
        valley.pixel(high.0, high.1)[0] < 30,
        "{:?}",
        valley.pixel(high.0, high.1)
    );
    assert!(
        valley.pixel(low.0, low.1)[0] > 150,
        "{:?}",
        valley.pixel(low.0, low.1)
    );
}
