//! Surfaces: procedural sky, terrain and materials.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 96;
const H: u32 = 64;

fn render(v: Value, t: f64) -> Option<Image> {
    let scene: Scene = serde_json::from_value(v).unwrap();
    let mut r = common::renderer(&scene)?;
    Some(r.render(t, RenderOptions::new(W, H)).unwrap())
}

/// An empty scene looking at the horizon along -z, under `sky`.
fn sky_scene(sky: Value) -> Value {
    json!({
        "camera": {"position": [0, 1, 0], "target": [0, 1, -10], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"sky": sky}, "reflections": "none"},
        "nodes": {}
    })
}

fn luma(p: [u8; 4]) -> u32 {
    p[0] as u32 * 3 + p[1] as u32 * 6 + p[2] as u32
}

#[test]
fn sky_has_a_gradient_and_a_sun_where_asked() {
    let sky = json!({
        "zenith": "#2040a0", "horizon": "#ff9060", "ground": "#302020",
        "sun": {"azimuth": 0, "elevation": 5, "size": 4, "glow": 0},
        "clouds": null, "haze": 0
    });
    let Some(img) = render(sky_scene(sky), 0.0) else {
        return;
    };
    let top = img.pixel(10, 0);
    let mid = img.pixel(10, H / 2 - 1);
    let bottom = img.pixel(10, H - 1);
    assert!(top[2] > top[0], "zenith is blue: {top:?}");
    assert!(mid[0] > mid[2], "horizon is orange: {mid:?}");
    assert!(bottom[0] < mid[0], "ground is darker: {bottom:?}");
    // 5 degrees up in a 40 degree view: a quarter of the way to the top.
    let (mut best, mut at) = (0, (0, 0));
    for y in 0..H {
        for x in 0..W {
            let l = luma(img.pixel(x, y));
            if l > best {
                (best, at) = (l, (x, y));
            }
        }
    }
    assert!((at.0 as i32 - W as i32 / 2).abs() <= 2, "sun x {at:?}");
    assert!((at.1 as i32 - 24).abs() <= 2, "sun y {at:?}");
}

#[test]
fn clouds_are_seeded_and_drift() {
    let sky = json!({"sun": null, "clouds": {"coverage": 0.6, "speed": 0.5}});
    let Some(a) = render(sky_scene(sky.clone()), 0.0) else {
        return;
    };
    let b = render(sky_scene(sky.clone()), 0.0).unwrap();
    let later = render(sky_scene(sky.clone()), 2.0).unwrap();
    let clear = render(sky_scene(json!({"sun": null, "clouds": null})), 0.0).unwrap();
    assert_eq!(a.data, b.data, "deterministic");
    assert_ne!(a.data, later.data, "clouds drift");
    assert_ne!(a.data, clear.data, "clouds show");
    let mut other = sky_scene(sky);
    other["seed"] = json!(7);
    assert_ne!(a.data, render(other, 0.0).unwrap().data, "seeded");
}

#[test]
fn fog_defaults_to_the_sky_horizon() {
    let mut v = sky_scene(json!({"horizon": "#ff0000", "sun": null, "clouds": null}));
    v["environment"]["fog"] = json!({"density": 1.0});
    v["camera"]["far"] = json!(500);
    v["materials"] = json!({"m": {"color": "#00ff00"}});
    v["nodes"] = json!({"far": {"mesh": {"geometry": {"box": {"size": [40, 40, 1]}}, "material": "m"}, "transform": {"position": [0, 1, -200]}}});
    let Some(img) = render(v, 0.0) else { return };
    let p = img.pixel(W / 2, H / 2);
    assert!(
        p[0] > 200 && p[1] < 40,
        "fogged to the horizon colour: {p:?}"
    );
}
