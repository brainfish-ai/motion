//! Procedural rigs: a mesh `skin` bent by bone nodes.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

/// A 2 m capsule standing on the origin, rigged to "hip" (origin) and
/// "knee" (y = 1). The knee turns 90 degrees about z over the first second.
fn scene(skin: Value) -> Scene {
    serde_json::from_value(json!({
        "camera": {"position": [0, 1, 4], "target": [0, 1, 0], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "materials": {"ink": {"unlit": true, "color": "#ffffff"}},
        "nodes": {
            "hip": {},
            "knee": {"parent": "hip", "transform": {"position": [0, 1, 0]}},
            "leg": {"transform": {"position": [0, 1, 0]},
                "mesh": {"geometry": {"capsule": {"radius": 0.15, "length": 1.7}},
                    "material": "ink", "skin": skin}}
        },
        "timeline": {"duration": 2, "tracks": {"bend": {"target": "knee", "property": "rotation",
            "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"},
                {"t": 1, "value": [0, 0, 90]}, {"t": 2, "value": [0, 0, 90]}]}}}
    }))
    .unwrap()
}

/// Lit pixels in columns `x0..x1`, rows `y0..y1`.
fn lit(img: &Image, (x0, x1): (u32, u32), (y0, y1): (u32, u32)) -> usize {
    (y0..y1)
        .flat_map(|y| (x0..x1).map(move |x| (x, y)))
        .filter(|&(x, y)| img.pixel(x, y)[0] > 128)
        .count()
}

#[test]
fn bones_bend_the_mesh() {
    let s = scene(json!({"bones": ["hip", "knee"]}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let opts = RenderOptions::new(128, 128);
    let straight = r.render(0.0, opts).unwrap();
    let bent = r.render(1.0, opts).unwrap();
    // Upright: nothing left of centre; bent: the shin lies along -x.
    let left = |img: &Image| lit(img, (0, 56), (0, 128));
    let top = |img: &Image| lit(img, (0, 128), (0, 55));
    assert!(lit(&straight, (0, 128), (0, 128)) > 200);
    assert_eq!(left(&straight), 0, "straight at t = 0");
    assert!(top(&straight) > 20, "reaches up at t = 0");
    assert!(left(&bent) > 40, "shin swung left: {} px", left(&bent));
    assert_eq!(top(&bent), 0, "nothing above the knee once bent");
    // The thigh stays put below the blend around the knee.
    let thigh = |img: &Image| lit(img, (56, 72), (78, 90));
    assert_eq!(thigh(&straight), thigh(&bent));
}

#[test]
fn without_valid_bones_it_draws_unbent() {
    let s = scene(json!({"bones": ["nope"]}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let opts = RenderOptions::new(128, 128);
    let a = r.render(0.0, opts).unwrap();
    let b = r.render(1.0, opts).unwrap();
    assert!(lit(&a, (0, 128), (0, 128)) > 200);
    assert_eq!(
        a.diff(&b).unwrap().max,
        0,
        "the knee's motion doesn't reach it"
    );
}
