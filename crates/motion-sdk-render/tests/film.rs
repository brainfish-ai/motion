//! Films: dissolves, time remaps, per-shot post, weather, glow and
//! per-shot texture residency.

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(v: Value) -> Scene {
    let mut base = json!({
        "camera": {"projection": "orthographic", "ortho_height": 4, "position": [0, 0, 5], "target": [0, 0, 0]},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"}
    });
    for (k, x) in v.as_object().unwrap() {
        base[k] = x.clone();
    }
    let s: Scene = serde_json::from_value(base).unwrap();
    let report = motion_sdk_spec::validate_scene(&s, motion_sdk_spec::Mode::Final);
    assert_eq!(report.errors().count(), 0, "{:#?}", report.issues);
    s
}

fn flat(color: &str) -> Value {
    json!({"color": color, "unlit": true})
}

fn card(material: &str) -> Value {
    json!({"mesh": {"geometry": {"plane": {"size": [8, 8]}}, "material": material}})
}

/// Red card in shot 0, blue card in shot 1, cut at 1 s.
fn two_cards(transition: Value) -> Scene {
    scene(json!({
        "materials": {"red": flat("#ff0000"), "blue": flat("#0000ff")},
        "nodes": {"a": card("red"), "b": card("blue")},
        "timeline": {"duration": 2},
        "shots": [
            {"duration": 1, "camera": {}, "nodes": ["a"]},
            {"duration": 1, "camera": {}, "nodes": ["b"], "transition": transition}
        ]
    }))
}

fn rgb(img: &Image) -> [u8; 3] {
    let p = img.pixel(img.width / 2, img.height / 2);
    [p[0], p[1], p[2]]
}

#[test]
fn shots_draw_only_their_own_nodes() {
    let s = two_cards(Value::Null);
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    assert_eq!(rgb(&r.render(0.5, o).unwrap()), [255, 0, 0]);
    assert_eq!(rgb(&r.render(1.5, o).unwrap()), [0, 0, 255]);
    assert_eq!(rgb(&r.render(0.2, o).unwrap()), [255, 0, 0]);
}

#[test]
fn dissolve_blends_both_shots_in_linear_light() {
    let s = two_cards(json!({"dissolve": {"duration": 1}}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    assert_eq!(rgb(&r.render(0.4, o).unwrap()), [255, 0, 0]);
    // Halfway: half of each in linear light is about 188 in sRGB.
    let [red, g, blue] = rgb(&r.render(1.0, o).unwrap());
    assert!((180..=196).contains(&red) && (180..=196).contains(&blue) && g == 0);
    let [red, _, blue] = rgb(&r.render(0.75, o).unwrap());
    assert!(red > blue && blue > 60, "a quarter in: {red} {blue}");
    assert_eq!(rgb(&r.render(1.6, o).unwrap()), [0, 0, 255]);
}

#[test]
fn dip_goes_through_its_colour() {
    let s = two_cards(json!({"dip": {"color": "#ffffff", "duration": 1, "hold": 0.2}}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    assert!(rgb(&r.render(1.0, o).unwrap()).iter().all(|c| *c > 250));
    let [red, g, _] = rgb(&r.render(0.7, o).unwrap());
    assert!(red > 250 && g > 20 && g < 250, "fading up to white: {g}");
    assert_eq!(rgb(&r.render(1.6, o).unwrap()), [0, 0, 255]);
}

/// A white square sliding from x -1.5 to 1.5 over two seconds, in one shot.
fn slide(remap: Value) -> Scene {
    scene(json!({
        "materials": {"white": flat("#ffffff")},
        "nodes": {"sq": {"mesh": {"geometry": {"plane": {"size": [0.5, 0.5]}}, "material": "white"}}},
        "timeline": {"duration": 2, "tracks": {"go": {"target": "sq", "property": "position",
            "keyframes": [{"t": 0, "value": [-1.5, 0, 0], "easing": "linear"}, {"t": 2, "value": [1.5, 0, 0]}]}}},
        "shots": [{"duration": 2, "camera": {}, "remap": remap}]
    }))
}

fn centroid_x(img: &Image) -> f32 {
    let (mut sum, mut n) = (0.0, 0usize);
    for y in 0..img.height {
        for x in 0..img.width {
            if img.pixel(x, y)[0] > 128 {
                sum += x as f32;
                n += 1;
            }
        }
    }
    assert!(n > 0, "square not drawn");
    sum / n as f32 / img.width as f32 - 0.5
}

#[test]
fn time_remaps_freeze_reverse_and_ramp() {
    let o = RenderOptions::new(64, 64);
    let at = |remap: Value, t: f64| {
        let s = slide(remap);
        let mut r = common::renderer(&s)?;
        Some(centroid_x(&r.render(t, o).unwrap()))
    };
    let Some(plain) = at(Value::Null, 0.4) else {
        return;
    };
    assert!(plain < -0.1, "{plain}");
    // Freeze at 0.4 s: the square holds where it was.
    let frozen = at(json!({"freeze": 0.4}), 1.8).unwrap();
    assert!((frozen - plain).abs() < 0.02, "{frozen} vs {plain}");
    // Reversed: early in the shot it is near the end of its slide.
    let back = at(json!({"reverse": true}), 0.4).unwrap();
    assert!((back + plain).abs() < 0.03, "{back} vs {plain}");
    // Half speed: at 0.8 s it shows the 0.4 s pose.
    let slow = at(json!({"speed": 0.5}), 0.8).unwrap();
    assert!((slow - plain).abs() < 0.02, "{slow} vs {plain}");
    // A ramp that reaches the end of the action by 1 s.
    let ramp = at(json!({"keys": [{"t": 0, "source": 0}, {"t": 1, "source": 2, "easing": "ease_in_out_sine"}, {"t": 2, "source": 2}]}), 1.5).unwrap();
    assert!(ramp > 0.15, "{ramp}");
}

#[test]
fn post_overrides_per_shot_and_sequence() {
    let s = scene(json!({
        "materials": {"grey": flat("#808080")},
        "nodes": {"a": card("grey")},
        "timeline": {"duration": 3},
        "sequences": {"night": {"post": {"exposure": -2}}},
        "shots": [
            {"duration": 1, "camera": {}},
            {"duration": 1, "camera": {}, "sequence": "night"},
            {"duration": 1, "camera": {}, "sequence": "night", "post": {"exposure": 1}}
        ]
    }));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    let lum = |r: &mut motion_sdk_render::Renderer, t| rgb(&r.render(t, o).unwrap())[0];
    let (day, night, bright) = (lum(&mut r, 0.5), lum(&mut r, 1.5), lum(&mut r, 2.5));
    assert!(night + 40 < day, "{night} vs {day}");
    assert!(bright > day + 20, "{bright} vs {day}");
}

#[test]
fn post_blends_across_a_dissolve() {
    let s = scene(json!({
        "materials": {"grey": flat("#808080")},
        "nodes": {"a": card("grey")},
        "timeline": {"duration": 2},
        "shots": [
            {"duration": 1, "camera": {}},
            {"duration": 1, "camera": {}, "post": {"exposure": -3}, "transition": {"dissolve": {"duration": 1}}}
        ]
    }));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    let l: Vec<u8> = [0.4, 0.8, 1.2, 1.6]
        .iter()
        .map(|t| rgb(&r.render(*t, o).unwrap())[0])
        .collect();
    assert!(l.windows(2).all(|w| w[0] > w[1]), "{l:?}");
}

#[test]
fn rain_falls_and_splashes() {
    let s = scene(json!({
        "camera": {"position": [0, 2, 8], "target": [0, 1, 0], "fov": 50},
        "materials": {"ground": {"color": "#303438", "roughness": 0.9}},
        "nodes": {
            "ground": {"transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [20, 20]}}, "material": "ground"}},
            "storm": {"weather": {"rain": {"intensity": 1, "wet": 0.8, "area": [10, 10]}}}
        },
        "lighting": {"rig": "moonlight"},
        "timeline": {"duration": 2}
    }));
    let x = s.expanded();
    assert!(x.nodes.contains_key("storm#rain") && x.nodes.contains_key("storm#splashes"));
    assert!(x.materials.keys().any(|k| k.starts_with("ground_wet")));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(96, 64);
    r.prepare(1.0, o);
    assert!(r.stats().particles > 200, "{:?}", r.stats());
    // Streaks show over the dark sky part of the frame.
    let img = r.render(1.0, o).unwrap();
    let lit = (0..img.width)
        .flat_map(|x| (0..20).map(move |y| (x, y)))
        .filter(|(x, y)| img.pixel(*x, *y)[2] > 40)
        .count();
    assert!(lit > 5, "{lit} rain pixels");
}

#[test]
fn glow_brightens_the_rim() {
    let heart = |glow: Value| {
        let mut m = json!({"color": "#200008", "emissive": "#ff3060", "emissive_intensity": 2});
        if !glow.is_null() {
            m["glow"] = glow;
        }
        scene(json!({
            "camera": {"position": [0, 0, 3], "target": [0, 0, 0], "fov": 50},
            "materials": {"heart": m},
            "nodes": {"h": {"mesh": {"geometry": {"sphere": {"radius": 1}}, "material": "heart"}}},
            "timeline": {"duration": 1}
        }))
    };
    let o = RenderOptions::new(64, 64);
    let ring = |s: &Scene| -> Option<(f32, f32)> {
        let mut r = common::renderer(s)?;
        let img = r.render(0.0, o).unwrap();
        let lit = img.data.chunks_exact(4).filter(|p| p[0] > 8).count() as f32;
        let radius = (lit / std::f32::consts::PI).sqrt();
        let (mut edge, mut mid, mut ne, mut nm) = (0.0, 0.0, 0, 0);
        for y in 0..64 {
            for x in 0..64 {
                let d = ((x as f32 - 31.5).powi(2) + (y as f32 - 31.5).powi(2)).sqrt() / radius;
                let red = img.pixel(x, y)[0] as f32;
                if (0.8..0.95).contains(&d) {
                    edge += red;
                    ne += 1;
                } else if d < 0.35 {
                    mid += red;
                    nm += 1;
                }
            }
        }
        Some((edge / ne as f32, mid / nm as f32))
    };
    let Some((edge0, mid0)) = ring(&heart(Value::Null)) else {
        return;
    };
    let (edge1, mid1) = ring(&heart(json!({"rim": 3, "power": 2}))).unwrap();
    assert!(edge1 > edge0 + 15.0, "rim {edge0} -> {edge1}");
    assert!((mid1 - mid0).abs() < 10.0, "centre {mid0} -> {mid1}");
}

#[test]
fn glow_pulses_with_a_heartbeat() {
    let s = scene(json!({
        "camera": {"position": [0, 0, 4], "target": [0, 0, 0], "fov": 40},
        "materials": {"heart": {"color": "#200008", "emissive": "#ff3060", "emissive_intensity": 2,
            "glow": {"pulse": {"bpm": 60, "depth": 0.8}}}},
        "nodes": {"h": {"mesh": {"geometry": {"sphere": {"radius": 1}}, "material": "heart"}}},
        "timeline": {"duration": 2}
    }));
    assert!(s.expanded().timeline.tracks.keys().any(|k| k == "h#glow"));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let o = RenderOptions::new(32, 32);
    let l: Vec<u8> = (0..20)
        .map(|i| rgb(&r.render(i as f64 * 0.05, o).unwrap())[0])
        .collect();
    let (lo, hi) = (l.iter().min().unwrap(), l.iter().max().unwrap());
    assert!(hi - lo > 30, "{l:?}");
}

/// Ball, crate and barrel on a floor, with or without contact shadows.
fn props(contact: bool) -> Scene {
    let shadow = if contact { json!({}) } else { Value::Null };
    let prop = |x: f32, y: f32, geometry: Value, material: &str| {
        let mut n = json!({"transform": {"position": [x, y, 0]},
            "mesh": {"geometry": geometry, "material": material}});
        if contact {
            n["contact_shadow"] = shadow.clone();
        }
        n
    };
    scene(json!({
        "camera": {"position": [0, 3.2, 5.5], "target": [0, 0.3, 0], "fov": 40},
        "environment": {"background": {"solid": "#9fb4c8"}, "reflections": "sky"},
        "lighting": {"rig": "studio_soft"},
        "materials": {
            "floor": {"color": "#b8b2a6", "roughness": 0.9},
            "red": {"color": "#c0392b", "roughness": 0.5},
            "wood": {"color": "#8a5f3c", "roughness": 0.8},
            "metal": {"color": "#5b6770", "roughness": 0.4, "metalness": 0.6}
        },
        "nodes": {
            "floor": {"transform": {"position": [0, -0.05, 0]},
                "mesh": {"geometry": {"box": {"size": [12, 0.1, 8]}}, "material": "floor"}},
            "ball": prop(-1.8, 0.35, json!({"sphere": {"radius": 0.35}}), "red"),
            "crate": prop(0.0, 0.35, json!({"box": {"size": [0.7, 0.7, 0.7]}}), "wood"),
            "barrel": prop(1.8, 0.45, json!({"cylinder": {"radius": 0.3, "height": 0.9}}), "metal")
        },
        "timeline": {"duration": 1}
    }))
}

#[test]
fn contact_shadows_ground_their_props() {
    let o = RenderOptions::new(320, 180);
    let Some(mut r) = common::renderer(&props(true)) else {
        return;
    };
    let with = r.render(0.0, o).unwrap();
    let without = common::renderer(&props(false))
        .unwrap()
        .render(0.0, o)
        .unwrap();
    let luma = |p: [u8; 4]| 0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32;
    let mut darkest = [0.0f32; 3];
    let mut lighter = 0.0f32;
    for y in 0..o.height {
        for x in 0..o.width {
            let d = luma(without.pixel(x, y)) - luma(with.pixel(x, y));
            let third = (x * 3 / o.width) as usize;
            darkest[third] = darkest[third].max(d);
            lighter = lighter.max(-d);
        }
    }
    for (name, d) in ["ball", "crate", "barrel"].iter().zip(darkest) {
        assert!(d >= 35.0, "{name} darkens the floor by only {d} of 255");
    }
    assert!(
        lighter < 1.0,
        "a contact shadow brightened a pixel by {lighter}"
    );
}

/// A wall standing on the ground under ambient light only, one colour for
/// both, with or without `post.occlusion`.
fn wall(occlusion: bool, msaa: u8) -> Scene {
    let mut post =
        json!({"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": msaa});
    if occlusion {
        post["occlusion"] = json!({});
    }
    scene(json!({
        "camera": {"position": [0, 1, 4], "target": [0, 1, 0], "fov": 50},
        "post": post,
        "lighting": {"rig": null, "lights": {"fill": {"ambient": {"intensity": 1.0}}}},
        "materials": {"plaster": {"color": "#a0a0a0", "roughness": 1}},
        "nodes": {
            "ground": {"transform": {"rotation": [-90, 0, 0]},
                "mesh": {"geometry": {"plane": {"size": [30, 30]}}, "material": "plaster"}},
            "wall": {"transform": {"position": [0, 1.5, 0]},
                "mesh": {"geometry": {"box": {"size": [8, 3, 0.4]}}, "material": "plaster"}}
        },
        "timeline": {"duration": 1}
    }))
}

#[test]
fn occlusion_darkens_the_foot_of_a_wall_only() {
    let o = RenderOptions::new(160, 160);
    for msaa in [1, 4] {
        let Some(mut r) = common::renderer(&wall(true, msaa)) else {
            return;
        };
        let with = r.render(0.0, o).unwrap();
        let without = common::renderer(&wall(false, msaa))
            .unwrap()
            .render(0.0, o)
            .unwrap();
        let x = o.width / 2;
        let g = |img: &Image, y: u32| img.pixel(x, y)[1] as f32;
        // The foot of the wall darkens most.
        let foot = (0..o.height)
            .max_by_key(|&y| (g(&without, y) - g(&with, y)) as i32)
            .unwrap();
        let (flat, dark) = (g(&without, foot), g(&with, foot));
        assert!(
            (o.height / 2..o.height * 9 / 10).contains(&foot),
            "msaa {msaa}: darkest row {foot}"
        );
        assert!(dark < 0.85 * flat, "msaa {msaa}: foot {dark} vs {flat}");
        // Open wall and open ground, well over a radius from the crease.
        for y in [o.height / 4, o.height - 2] {
            let (a, b) = (g(&with, y), g(&without, y));
            assert!(
                (a - b).abs() <= 0.03 * b + 1.0,
                "msaa {msaa}: row {y}: {a} vs {b}"
            );
        }
    }
}

/// `examples/film-staging.json`, which uses every staging helper and
/// finish, with its rain's `wet_surfaces` set.
fn staging(surfaces: &str) -> Scene {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/film-staging.json");
    let mut v: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    v["nodes"]["street_rain"]["weather"]["rain"]["wet_surfaces"] = json!(surfaces);
    serde_json::from_value(v).unwrap()
}

#[test]
fn every_staging_helper_validates_and_renders() {
    for surfaces in ["up", "all"] {
        let s = staging(surfaces);
        let report = motion_sdk_spec::validate_scene(&s, motion_sdk_spec::Mode::Final);
        let codes: Vec<&str> = report.issues.iter().map(|i| i.code.as_str()).collect();
        let expected: &[&str] = if surfaces == "all" {
            &["wet_everywhere"]
        } else {
            &[]
        };
        assert_eq!(codes, expected, "{surfaces}: {:#?}", report.issues);
        let x = s.expanded();
        let again = motion_sdk_spec::validate_scene(&x, motion_sdk_spec::Mode::Final);
        assert_eq!(again.errors().count(), 0, "{surfaces}: {:#?}", again.issues);
        for set in ["set_street", "set_park"] {
            let key = format!("{set}_dome");
            assert!(x.materials.contains_key(&key) && x.textures.contains_key(&key));
            assert!(x.nodes.contains_key(&format!("{set}#dome")));
        }
        for lamp in ["street_lamp", "street_lantern"] {
            assert!(x.lighting.lights.contains_key(&format!("{lamp}_practical")));
        }
        for id in ["street_crate", "street_post", "park_trunk", "park_bench"] {
            assert!(x.nodes.contains_key(&format!("{id}#contact")), "{id}");
        }
        for kind in [
            "brick", "stucco", "stone", "planks", "bark", "asphalt", "snow", "grass",
        ] {
            let prefix = format!("finish_{kind}_");
            assert!(x.textures.keys().any(|t| t.starts_with(&prefix)), "{kind}");
        }
        assert!(x.materials["pond"].water.is_some());
        assert!(x.materials.keys().any(|k| k.starts_with("road_wet")));
        assert!(x.timeline.tracks.keys().any(|k| k.ends_with("#glow")));

        let Some(mut r) = common::renderer(&s) else {
            return;
        };
        let o = RenderOptions::new(320, 180);
        for (shot, t) in [(0, 2.0), (1, 6.0)] {
            let img = r.render(t, o).unwrap();
            assert!(
                r.missing_textures().is_empty(),
                "{:?}",
                r.missing_textures()
            );
            let mean = img.data.chunks_exact(4).map(|p| p[1] as f32).sum::<f32>()
                / (o.width * o.height) as f32;
            assert!(mean > 25.0, "{surfaces} shot {shot}: mean green {mean}");
            if let Some(dir) = std::env::var_os("MOTION_SDK_SAVE_RENDERS") {
                img.save_png(
                    Path::new(&dir).join(format!("film-staging-{surfaces}-shot{shot}.png")),
                )
                .unwrap();
            }
        }
    }
}

/// A colour per texture index, distinct across 256.
fn colour(i: usize) -> [u8; 3] {
    [
        (40 + (i * 97) % 200) as u8,
        (40 + (i * 57) % 200) as u8,
        (40 + (i * 31) % 200) as u8,
    ]
}

fn solid_png(c: [u8; 3]) -> String {
    let img = Image {
        width: 4,
        height: 4,
        data: [c[0], c[1], c[2], 255].repeat(16),
    };
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let png = img.encode_png();
    let mut s = String::from("data:image/png;base64,");
    for c in png.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            s.push(if i <= c.len() {
                T[(n >> (18 - 6 * i) & 63) as usize] as char
            } else {
                '='
            });
        }
    }
    s
}

#[test]
fn a_film_maps_225_textures_with_only_the_playing_shots_resident() {
    const SHOTS: usize = 25;
    const PER: usize = 9;
    let (mut textures, mut materials, mut nodes, mut shots) =
        (json!({}), json!({}), json!({}), vec![]);
    for k in 0..SHOTS {
        let mut owned = vec![];
        for j in 0..PER {
            let i = k * PER + j;
            textures[format!("t{i}")] = json!({"src": solid_png(colour(i))});
            materials[format!("m{i}")] =
                json!({"color": "#ffffff", "unlit": true, "map": {"texture": format!("t{i}")}});
            let (x, y) = ((j % 3) as f32 - 1.0, 1.0 - (j / 3) as f32);
            nodes[format!("n{i}")] = json!({
                "transform": {"position": [x * 1.25, y * 1.25, 0]},
                "mesh": {"geometry": {"plane": {"size": [1, 1]}}, "material": format!("m{i}")}
            });
            owned.push(format!("n{i}"));
        }
        let mut shot = json!({"duration": 1, "camera": {}, "nodes": owned});
        if k % 5 == 4 {
            shot["transition"] = json!({"dissolve": {"duration": 0.5}});
        }
        shots.push(shot);
    }
    let s = scene(json!({
        "textures": textures, "materials": materials, "nodes": nodes,
        "shots": shots, "timeline": {"duration": SHOTS}
    }));
    assert_eq!(s.textures.len(), SHOTS * PER);
    assert!(
        motion_sdk_spec::validate_scene(&s, motion_sdk_spec::Mode::Final)
            .issues
            .iter()
            .all(|i| i.code != "texture_budget"),
        "each shot fits"
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    assert!(r.load_textures(&s, Path::new(".")).is_empty());
    assert_eq!(r.resident_textures().0, PER, "only shot 0's textures load");
    let o = RenderOptions::new(96, 96);
    // 24 px per world unit: plane j sits at (48 + 30x, 48 - 30y).
    let check = |r: &mut motion_sdk_render::Renderer, k: usize| {
        let img = r.render(k as f64 + 0.5, o).unwrap();
        assert!(r.take_film_errors().is_empty());
        for j in 0..PER {
            let (x, y) = ((j % 3) as i32 - 1, 1 - (j / 3) as i32);
            let p = img.pixel((48 + 30 * x) as u32, (48 - 30 * y) as u32);
            let want = colour(k * PER + j);
            for c in 0..3 {
                assert!(
                    (p[c] as i32 - want[c] as i32).abs() <= 6,
                    "shot {k} card {j}: {p:?} vs {want:?}"
                );
            }
        }
        let (resident, layers) = r.resident_textures();
        assert!(resident <= 2 * PER, "shot {k}: {resident} resident");
        assert!(layers <= 2 * 32, "shot {k}: {layers} layers");
    };
    for k in 0..SHOTS {
        check(&mut r, k);
    }
    // Back to the start: shot 0's textures load again.
    check(&mut r, 0);
    check(&mut r, 13);
}
