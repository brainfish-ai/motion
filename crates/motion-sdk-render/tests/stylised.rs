//! Stylised shading: flat/toon materials, outlines, shadow controls and
//! legacy color management.

mod common;

use std::collections::BTreeSet;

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

/// A plain stage: no post effects, no environment, one key light.
fn stage(material: Value, geometry: Value) -> Value {
    json!({
        "camera": {"position": [0, 0, 5], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {"key": {"directional": {"direction": [-0.6, -0.5, -1], "intensity": 3}}}},
        "materials": {"m": material},
        "nodes": {"obj": {"mesh": {"geometry": geometry, "material": "m"}}}
    })
}

fn object_colors(img: &Image) -> BTreeSet<[u8; 4]> {
    let mut set = BTreeSet::new();
    for y in 0..H {
        for x in 0..W {
            let p = img.pixel(x, y);
            if p[0] as u32 + p[1] as u32 + p[2] as u32 > 30 {
                set.insert(p);
            }
        }
    }
    set
}

#[test]
fn flat_shading_is_faceted_and_toon_is_banded() {
    let sphere = json!({"sphere": {"radius": 1.5, "segments": 10}});
    let Some(smooth) = render(
        stage(json!({"color": "#d0d0d0", "roughness": 1}), sphere.clone()),
        0.0,
    ) else {
        return;
    };
    let flat = render(
        stage(
            json!({"color": "#d0d0d0", "shading": "flat"}),
            sphere.clone(),
        ),
        0.0,
    )
    .unwrap();
    let toon = render(
        stage(
            json!({"color": "#d0d0d0", "shading": "toon", "bands": 3}),
            sphere,
        ),
        0.0,
    )
    .unwrap();
    let (s, f, t) = (
        object_colors(&smooth).len(),
        object_colors(&flat).len(),
        object_colors(&toon).len(),
    );
    // Smooth shading varies per pixel; flat shading has one color per facet
    // and toon a handful of bands.
    assert!(f * 2 < s, "flat {f} vs smooth {s}");
    assert!(t <= 4, "toon has {t} colors");
    assert!(t >= 2);
}

#[test]
fn outlines_draw_a_rim_around_the_silhouette() {
    let geo = json!({"box": {"size": [1.5, 1.5, 1.5]}});
    let red = |p: [u8; 4]| p[0] > 200 && p[1] < 40 && p[2] < 40;
    let Some(plain) = render(
        stage(json!({"color": "#ffffff", "unlit": true}), geo.clone()),
        0.0,
    ) else {
        return;
    };
    let outlined = render(
        stage(json!({"color": "#ffffff", "unlit": true, "outline": {"color": "#ff0000", "width": 0.08}}), geo),
        0.0,
    )
    .unwrap();
    let count = |img: &Image| {
        (0..W)
            .flat_map(|x| (0..H).map(move |y| (x, y)))
            .filter(|&(x, y)| red(img.pixel(x, y)))
            .count()
    };
    assert_eq!(count(&plain), 0);
    assert!(count(&outlined) > 40, "{} red pixels", count(&outlined));
    // The face itself stays white: only the rim is red.
    assert_eq!(outlined.pixel(W / 2, H / 2), plain.pixel(W / 2, H / 2));
}

#[test]
fn shadow_strength_zero_matches_no_shadows() {
    let scene = |strength: f32, cast: bool| {
        json!({
            "camera": {"position": [0, 4, 6], "target": [0, 0, 0]},
            "post": {"bloom": 0, "vignette": 0, "msaa": 1},
            "environment": {"reflections": "none"},
            "lighting": {"rig": null, "shadows": {"strength": strength, "softness": 4},
                "lights": {"sun": {"directional": {"direction": [-0.3, -1, -0.2], "intensity": 3, "cast_shadows": cast}}}},
            "materials": {"m": {"color": "#ffffff", "shading": "flat"}},
            "nodes": {
                "floor": {"mesh": {"geometry": {"plane": {"size": [10, 10]}}, "material": "m"}, "transform": {"rotation": [-90, 0, 0]}},
                "box": {"mesh": {"geometry": {"box": {}}, "material": "m"}, "transform": {"position": [0, 0.5, 0]}}
            }
        })
    };
    let Some(none) = render(scene(1.0, false), 0.0) else {
        return;
    };
    let zero = render(scene(0.0, true), 0.0).unwrap();
    let full = render(scene(1.0, true), 0.0).unwrap();
    assert_eq!(none.data, zero.data);
    assert_ne!(none.data, full.data);
}

#[test]
fn legacy_color_management_uses_colors_as_is() {
    let scene = |cm: &str, unlit: bool| {
        let mut s = stage(
            json!({"color": "#336699", "unlit": unlit, "shading": "flat"}),
            json!({"box": {"size": [6, 6, 0.1]}}),
        );
        s["post"]["color_management"] = json!(cm);
        s["environment"]["background"] = json!({"solid": "#808080"});
        s["lighting"]["lights"]["key"] =
            json!({"directional": {"direction": [0, 0, -1], "intensity": 0.5}});
        s
    };
    let Some(legacy_unlit) = render(scene("legacy", true), 0.0) else {
        return;
    };
    let near = |p: [u8; 4], q: [u8; 3]| (0..3).all(|i| p[i].abs_diff(q[i]) <= 1);
    // Unlit colors and the background come out exactly as written.
    assert!(
        near(legacy_unlit.pixel(W / 2, H / 2), [0x33, 0x66, 0x99]),
        "{:?}",
        legacy_unlit.pixel(W / 2, H / 2)
    );
    assert!(near(legacy_unlit.pixel(0, 0), [0x80, 0x80, 0x80]));
    // Lit: light scales the raw value (three.js r128: 0.5 * 0x66 / PI...),
    // which differs from lighting in linear light.
    let legacy = render(scene("legacy", false), 0.0).unwrap();
    let linear = render(scene("linear", false), 0.0).unwrap();
    let (a, b) = (legacy.pixel(W / 2, H / 2), linear.pixel(W / 2, H / 2));
    assert!(a[2] < b[2], "legacy {a:?} vs linear {b:?}");
}
