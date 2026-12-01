//! Extruded 3D text (`text.depth`).
#![cfg(feature = "text3d")]

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;

fn text_scene(depth: f32, animate: &str) -> Scene {
    serde_json::from_str(&format!(
        r##"{{"camera": {{"position": [3, 2, 5], "target": [0, 0, 0]}},
            "environment": {{"background": {{"solid": "#000000"}}}},
            "post": {{"vignette": 0, "bloom": 0}},
            "materials": {{"ink": {{"unlit": true, "color": "#ffffff"}}}},
            "nodes": {{"title": {{"text": {{"content": "HELLO", "size": 0.6, "depth": {depth},
                "material": "ink"{animate}}}}}}}}}"##
    ))
    .unwrap()
}

fn ink(img: &Image) -> usize {
    (0..img.height)
        .flat_map(|y| (0..img.width).map(move |x| (x, y)))
        .filter(|&(x, y)| img.pixel(x, y)[0] > 128)
        .count()
}

#[test]
fn extruded_text_shows_its_sides_from_an_angle() {
    let Some(mut flat) = common::renderer(&text_scene(0.0, "")) else {
        return;
    };
    let mut solid = common::renderer(&text_scene(0.5, "")).unwrap();
    let opts = RenderOptions::new(160, 120);
    let (a, b) = (
        ink(&flat.render(0.0, opts).unwrap()),
        ink(&solid.render(0.0, opts).unwrap()),
    );
    assert!(a > 150, "flat text has ink: {a}");
    // Seen from above and to the side, the walls add a lot of coverage.
    assert!(b as f32 > a as f32 * 1.3, "solid {b} vs flat {a}");
}

#[test]
fn extruded_glyphs_keep_their_entrance() {
    let anim = r#", "animate_in": {"preset": "pop_in", "start": 1, "stagger": 0.1}"#;
    let Some(mut r) = common::renderer(&text_scene(0.4, anim)) else {
        return;
    };
    let opts = RenderOptions::new(160, 120);
    let before = ink(&r.render(0.5, opts).unwrap());
    let during = ink(&r.render(1.15, opts).unwrap());
    let after = ink(&r.render(3.0, opts).unwrap());
    assert_eq!(before, 0, "nothing before the entrance");
    assert!(
        during > 0 && during < after,
        "letters pop in one by one: {during} of {after}"
    );
}

/// Mean row of the lit pixels.
fn ink_row(img: &Image) -> f32 {
    let (mut sum, mut n) = (0.0f32, 0.0f32);
    for y in 0..img.height {
        for x in 0..img.width {
            if img.pixel(x, y)[0] > 128 {
                sum += y as f32;
                n += 1.0;
            }
        }
    }
    sum / n.max(1.0)
}

#[test]
fn dropped_letters_fall_into_place() {
    let anim = r#", "animate_in": {"preset": "drop_in", "start": 0, "stagger": 0}"#;
    let Some(mut r) = common::renderer(&text_scene(0.3, anim)) else {
        return;
    };
    let opts = RenderOptions::new(160, 120);
    let (early, rest) = (r.render(0.15, opts).unwrap(), r.render(2.0, opts).unwrap());
    assert!(ink(&early) > 0);
    assert!(
        ink_row(&early) + 8.0 < ink_row(&rest),
        "{} vs {}",
        ink_row(&early),
        ink_row(&rest)
    );
    // Seeded: the same frame twice is identical.
    let mut t = common::renderer(&text_scene(0.3, &anim.replace("drop_in", "tumble_in"))).unwrap();
    let (a, b) = (t.render(0.2, opts).unwrap(), t.render(0.2, opts).unwrap());
    assert_eq!(a.data, b.data);
}

#[test]
fn dynamic_text_stays_flat_and_keeps_changing() {
    let s: Scene = serde_json::from_str(
        r##"{"camera": {"position": [0, 0, 5]}, "environment": {"background": {"solid": "#000000"}},
            "post": {"vignette": 0, "bloom": 0},
            "materials": {"ink": {"unlit": true, "color": "#ffffff"}},
            "nodes": {"n": {"text": {"content": "8888", "size": 0.6, "depth": 0.3, "material": "ink",
                "dynamic": {"counter": {"from": 0, "to": 1000, "start": 0, "duration": 1}}}}}}"##,
    )
    .unwrap();
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let opts = RenderOptions::new(160, 120);
    let (a, b) = (r.render(0.0, opts).unwrap(), r.render(2.0, opts).unwrap());
    assert!(ink(&a) > 0 && ink(&b) > 0);
    assert_ne!(a.data, b.data, "the counter still counts");
}
