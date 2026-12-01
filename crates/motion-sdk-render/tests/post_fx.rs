mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;

/// A hot orb at the origin on black, a grey card beside it and a thin white
/// post nearer the camera, with `post` merged over a neutral base (no
/// vignette, grain or bloom).
fn scene(post: &str) -> Scene {
    scene_with(post, |_| {})
}

fn scene_with(post: &str, tweak: impl Fn(&mut serde_json::Value)) -> Scene {
    let json = r##"{"camera": {"position": [0, 0, 6], "fov": 40},
            "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
            "lighting": {"rig": "studio_soft"},
            "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1, "tone_mapping": "aces"},
            "materials": {
                "hot": {"preset": "neon", "emissive_intensity": 20},
                "grey": {"color": "#808080", "roughness": 0.8},
                "check": {"unlit": true, "color": "#ffffff"}
            },
            "nodes": {
                "orb": {"mesh": {"geometry": {"sphere": {"radius": 0.3}}, "material": "hot"}},
                "near": {"transform": {"position": [-1.2, -0.8, 3]}, "mesh": {"geometry": {"box": {"size": [0.08, 0.6, 0.08]}}, "material": "check"}},
                "card": {"transform": {"position": [1.4, -0.8, 0]}, "mesh": {"geometry": {"box": {"size": [0.8, 0.8, 0.1]}}, "material": "grey"}}
            }}"##;
    let mut v: serde_json::Value = serde_json::from_str(json).unwrap();
    let extra: serde_json::Value =
        serde_json::from_str(&format!("{{{}}}", post.trim_start_matches(','))).unwrap();
    for (k, x) in extra.as_object().unwrap() {
        v["post"][k] = x.clone();
    }
    tweak(&mut v);
    serde_json::from_value(v).unwrap()
}

fn render(post: &str) -> Option<Image> {
    render_scene(&scene(post))
}

fn render_scene(s: &Scene) -> Option<Image> {
    let mut r = common::renderer(s)?;
    Some(r.render(0.0, RenderOptions::new(160, 120)).unwrap())
}

/// A long lens (depth of field is physical: wide lenses keep most things
/// sharp), with the near post moved back into view.
fn tele(post: &str) -> Option<Image> {
    render_scene(&scene_with(post, |v| {
        v["camera"]["fov"] = 16.into();
        v["nodes"]["near"]["transform"]["position"] = serde_json::json!([-0.25, -0.2, 3]);
    }))
}

fn luma(p: [u8; 4]) -> f32 {
    0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32
}

/// Mean luma of the upper half ring at `r` pixels around the orb (clear of
/// the card and the post).
fn ring(img: &Image, r: f32) -> f32 {
    let n = 48;
    (0..n)
        .map(|i| {
            let a = i as f32 / n as f32 * std::f32::consts::PI;
            let x = (80.0 + a.cos() * r) as u32;
            let y = (60.0 - a.sin() * r) as u32;
            luma(img.pixel(x, y))
        })
        .sum::<f32>()
        / n as f32
}

#[test]
fn bloom_radius_widens_the_halo() {
    let Some(tight) = render(r#", "bloom": 1, "bloom_radius": 0"#) else {
        return;
    };
    let wide = render(r#", "bloom": 1, "bloom_radius": 1"#).unwrap();
    // The orb is ~12 px across; far out, only a wide halo reaches.
    let (t, w) = (ring(&tight, 30.0), ring(&wide, 30.0));
    assert!(
        w > t + 2.0,
        "wide halo reaches further: tight {t}, wide {w}"
    );
}

#[test]
fn bloom_threshold_keeps_midtones_clean() {
    let Some(low) = render(r#", "bloom": 1, "bloom_threshold": 0"#) else {
        return;
    };
    let high = render(r#", "bloom": 1, "bloom_threshold": 8"#).unwrap();
    // Next to the grey card (not emissive): a zero threshold blooms it.
    let near_card = |img: &Image| luma(img.pixel(108, 89));
    assert!(
        near_card(&low) > near_card(&high) + 1.0,
        "{} vs {}",
        near_card(&low),
        near_card(&high)
    );
}

#[test]
fn mist_lifts_the_dark_frame_without_bloom() {
    let Some(clear) = render("") else {
        return;
    };
    let misty = render(r#", "mist": 1"#).unwrap();
    let (c, m) = (ring(&clear, 16.0), ring(&misty, 16.0));
    assert!(c < 1.0, "black stays black: {c}");
    assert!(m > c + 2.0, "mist spreads a haze: {m}");
}

#[test]
fn exposure_scales_brightness_in_stops() {
    let Some(base) = render("") else {
        return;
    };
    let up = render(r#", "exposure": 1"#).unwrap();
    let down = render(r#", "exposure": -1"#).unwrap();
    let card = |img: &Image| luma(img.pixel(108, 76));
    let (b, u, d) = (card(&base), card(&up), card(&down));
    assert!(u > b + 10.0 && d < b - 10.0, "down {d}, base {b}, up {u}");
}

#[test]
fn grade_saturation_and_white_balance() {
    let Some(base) = render("") else {
        return;
    };
    let mono = render(r#", "grade": {"saturation": 0}"#).unwrap();
    let warm = render(r#", "grade": {"temperature": 1}"#).unwrap();
    // The orb's neon is strongly coloured; zero saturation makes it grey.
    let spread = |p: [u8; 4]| {
        let (mx, mn) = (p[0].max(p[1]).max(p[2]), p[0].min(p[1]).min(p[2]));
        mx - mn
    };
    let halo = |img: &Image| img.pixel(80, 60);
    assert!(
        spread(halo(&base)) > 20,
        "neon is saturated: {:?}",
        halo(&base)
    );
    assert!(
        spread(halo(&mono)) <= 3,
        "graded to grey: {:?}",
        halo(&mono)
    );
    let card = |img: &Image| img.pixel(108, 76);
    let (b, w) = (card(&base), card(&warm));
    assert!(
        (w[0] as i32 - w[2] as i32) > (b[0] as i32 - b[2] as i32) + 10,
        "warmer: {b:?} -> {w:?}"
    );
}

/// Pixels on a row through the near post that are neither the white post
/// nor the black behind it: its edge width.
fn post_edge(img: &Image) -> usize {
    (38..62)
        .filter(|&x| (24.0..200.0).contains(&luma(img.pixel(x, 75))))
        .count()
}

#[test]
fn dof_blurs_what_is_out_of_focus() {
    let Some(sharp) = tele("") else {
        return;
    };
    // Focus on the orb (6 m away); the post at 3 m is out of focus.
    let soft = tele(r#", "dof": {"focus": "orb", "aperture": 1.4}"#).unwrap();
    let (s, b) = (post_edge(&sharp), post_edge(&soft));
    assert!(s <= 2, "the post renders sharp: {s} edge px");
    assert!(b >= 4, "defocused, its edges soften: {b} edge px");
    // The focused orb keeps its centre.
    let c = |img: &Image| luma(img.pixel(80, 60));
    assert!(
        (c(&sharp) - c(&soft)).abs() < 12.0,
        "{} vs {}",
        c(&sharp),
        c(&soft)
    );

    // Focusing at the post's distance instead keeps it sharp.
    let near = tele(r#", "dof": {"distance": 3, "aperture": 1.4}"#).unwrap();
    assert!(post_edge(&near) <= 2, "{}", post_edge(&near));
}

/// Luma variance over the grey card (pixels 102..116 x 70..84).
#[cfg(feature = "stylise")]
fn card_variance(img: &Image) -> f32 {
    let px: Vec<f32> = (70..84)
        .flat_map(|y| (102..116).map(move |x| (x, y)))
        .map(|(x, y)| luma(img.pixel(x, y)))
        .collect();
    let mean = px.iter().sum::<f32>() / px.len() as f32;
    px.iter().map(|l| (l - mean).powi(2)).sum::<f32>() / px.len() as f32
}

#[cfg(feature = "stylise")]
#[test]
fn stylise_hatches_shadows_and_paper_tints_black() {
    let Some(plain) = render("") else { return };
    let hatched =
        render(r#""stylise": {"hatch": 1, "hatch_threshold": 0.9, "hatch_scale": 4}"#).unwrap();
    assert!(
        card_variance(&hatched) > card_variance(&plain) + 50.0,
        "hatch {} vs {}",
        card_variance(&hatched),
        card_variance(&plain)
    );
    // Paper lifts the black background to a warm, uneven tint.
    let paper = render(r#""stylise": {"paper": 1}"#).unwrap();
    let [r, g, b, _] = paper.pixel(20, 20);
    let [r0, ..] = plain.pixel(20, 20);
    assert!(r > r0 && r >= b, "paper {r} {g} {b}");
    // Off by default: an empty stylise block changes nothing.
    let off = render(r#""stylise": {}"#).unwrap();
    assert_eq!(off.pixel(110, 77), plain.pixel(110, 77));
}

#[cfg(feature = "stylise")]
#[test]
fn light_shafts_stream_from_bright_areas() {
    let Some(plain) = render("") else { return };
    let rays =
        render(r#""rays": {"from": [0.5, 0.5], "strength": 3, "length": 0.9, "threshold": 0.5}"#)
            .unwrap();
    // Above the orb, toward the top of the frame, away from the source.
    assert!(
        ring(&rays, 26.0) > ring(&plain, 26.0) + 2.0,
        "{} vs {}",
        ring(&rays, 26.0),
        ring(&plain, 26.0)
    );
}

#[test]
fn additive_blend_brightens_what_is_behind() {
    let base = |blend: &str| {
        render_scene(&scene_with("", |v| {
            v["materials"]["glow"] =
                serde_json::json!({"unlit": true, "color": "#402010", "blend": blend});
            v["nodes"]["glow"] = serde_json::json!({"transform": {"position": [1.4, -0.8, 0.2]},
                "mesh": {"geometry": {"box": {"size": [0.4, 0.4, 0.05]}}, "material": "glow"}});
        }))
    };
    let Some(normal) = base("normal") else { return };
    let add = base("add").unwrap();
    let card = render("").unwrap();
    // Normal covers the card with a dark brown; add brightens the grey card.
    assert!(luma(normal.pixel(110, 77)) < luma(card.pixel(110, 77)));
    assert!(luma(add.pixel(110, 77)) > luma(card.pixel(110, 77)));
}
