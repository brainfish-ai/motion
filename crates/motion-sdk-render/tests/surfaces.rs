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

#[test]
fn rocks_scatter_on_terrain_in_one_draw() {
    let v = json!({
        "camera": {"position": [0, 12, 30], "target": [0, 0, 0], "fov": 50},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "msaa": 1},
        "environment": {"background": {"sky": {}}, "fog": {"density": 0.01}},
        "materials": {"ground": {"color": "#a08060", "roughness": 1}, "rock": {"color": "#605048"}},
        "nodes": {
            "ground": {"mesh": {"geometry": {"terrain": {"size": [80, 80], "resolution": 64, "height": 4, "flat": {"radius": 6}}}, "material": "ground"}},
            "rocks": {"parent": "ground", "mesh": {"geometry": {"icosahedron": {"radius": 0.4}}, "material": "rock",
                "instances": {"on_terrain": {"terrain": "ground", "count": 200, "exclude": [{"center": [0, 0], "radius": 6}], "clump": 0.5}}}}
        }
    });
    let checked = motion_sdk_spec::validate_value(&v, motion_sdk_spec::Mode::Final);
    assert!(checked.report.is_ok(), "{:?}", checked.report);
    let scene: Scene = serde_json::from_value(v).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let opts = RenderOptions::new(W, H);
    let a = r.render(0.0, opts).unwrap();
    let stats = r.stats();
    assert!(stats.instances > 100, "{stats:?}");
    assert!(stats.draw_calls <= 3, "{stats:?}");
    assert_eq!(a.data, r.render(0.0, opts).unwrap().data);
}

/// A lit sphere with `material`.
fn ball(material: Value) -> Value {
    json!({
        "camera": {"position": [0, 0, 4], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {"key": {"directional": {"direction": [-0.5, -0.6, -1], "intensity": 3}}}},
        "materials": {"m": material},
        "nodes": {"ball": {"mesh": {"geometry": {"sphere": {"radius": 1.2}}, "material": "m"}}}
    })
}

fn distinct(img: &Image) -> usize {
    let mut set = std::collections::BTreeSet::new();
    for y in 0..H {
        for x in 0..W {
            set.insert(img.pixel(x, y));
        }
    }
    set.len()
}

#[test]
fn procedural_surfaces_add_detail_deterministically() {
    let plain = json!({"color": "#a08070", "roughness": 0.9});
    let Some(flat) = render(ball(plain), 0.0) else {
        return;
    };
    for pattern in ["noise", "gravel", "rock", "rust", "stucco"] {
        let m = json!({"color": "#a08070", "roughness": 0.9,
            "surface": {"pattern": pattern, "scale": 0.3, "contrast": 0.8, "bump": 1.0}});
        let a = render(ball(m.clone()), 0.0).unwrap();
        assert_eq!(
            a.data,
            render(ball(m.clone()), 0.0).unwrap().data,
            "{pattern}"
        );
        let d = flat.diff(&a).unwrap();
        assert!(d.mean > 1.0, "{pattern} changes the surface: {d:?}");
        let mut seeded = m;
        seeded["surface"]["seed"] = json!(9);
        assert_ne!(
            a.data,
            render(ball(seeded), 0.0).unwrap().data,
            "{pattern} seed"
        );
    }
    // Presets carry a surface too.
    let gravel = render(ball(json!({"preset": "gravel"})), 0.0).unwrap();
    assert!(distinct(&gravel) > distinct(&flat));
}

#[test]
fn surface_materials_batch_with_other_variants() {
    let mut v = ball(json!({"preset": "rock"}));
    v["materials"]["flat"] = json!({"shading": "flat", "color": "#3080ff"});
    v["materials"]["pbr"] = json!({"color": "#ff8030"});
    v["nodes"]["a"] = json!({"mesh": {"geometry": {"box": {}}, "material": "flat"}, "transform": {"position": [-2, 0, 0]}});
    v["nodes"]["b"] = json!({"mesh": {"geometry": {"box": {}}, "material": "pbr"}, "transform": {"position": [2, 0, 0]}});
    let scene: Scene = serde_json::from_value(v).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    // All three variants drew: rock in the middle, blue left, orange right.
    let mid = img.pixel(W / 2, H / 2);
    let left = img.pixel(W / 2 - 30, H / 2);
    let right = img.pixel(W / 2 + 30, H / 2);
    assert!(mid[0] > 20, "{mid:?}");
    assert!(left[2] > left[0], "{left:?}");
    assert!(right[0] > right[2], "{right:?}");
}

#[test]
fn horizon_glow_lights_its_side_of_the_horizon() {
    let sky = |glow: Value| {
        sky_scene(json!({
            "zenith": "#02040a", "horizon": "#0a1020", "ground": "#020304",
            "sun": null, "clouds": null, "haze": 0, "glow": glow
        }))
    };
    // Facing -z (azimuth 0). A glow straight ahead, then one behind.
    let (Some(ahead), Some(behind), Some(none)) = (
        render(
            sky(json!({"azimuth": 0, "width": 60, "intensity": 0.6})),
            0.0,
        ),
        render(
            sky(json!({"azimuth": 180, "width": 60, "intensity": 2})),
            0.0,
        ),
        render(sky(Value::Null), 0.0),
    ) else {
        return;
    };
    let at = |img: &Image, y: u32| img.pixel(W / 2, y);
    let horizon = H / 2 - 1;
    assert!(
        at(&ahead, horizon)[0] > at(&none, horizon)[0] + 60,
        "glow at the horizon ahead: {:?} vs {:?}",
        at(&ahead, horizon),
        at(&none, horizon)
    );
    assert!(
        at(&ahead, horizon)[0] > at(&ahead, horizon)[2],
        "orange by default"
    );
    assert!(
        at(&ahead, 2)[0] < at(&ahead, horizon)[0] / 2,
        "fades with height: {:?}",
        at(&ahead, 2)
    );
    assert!(
        at(&behind, horizon)[0] <= at(&none, horizon)[0] + 2,
        "a glow behind the camera stays out of view: {:?}",
        at(&behind, horizon)
    );
}
