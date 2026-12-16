#![cfg(feature = "motion-blur")]

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;

/// An unlit box standing still on the left and one sliding right fast on
/// the right (6 units/s), on black under a fixed camera.
fn scene(blur: bool) -> Scene {
    let post = if blur {
        r#""motion_blur": {"shutter": 1, "samples": 24},"#
    } else {
        ""
    };
    let json = format!(
        r##"{{"camera": {{"position": [0, 0, 6], "fov": 40}},
            "environment": {{"background": {{"solid": "#000000"}}, "reflections": "none"}},
            "post": {{{post} "vignette": 0, "grain": 0, "bloom": 0, "msaa": 1}},
            "materials": {{"white": {{"unlit": true, "color": "#ffffff"}}}},
            "nodes": {{
                "still": {{"transform": {{"position": [-1.2, 0, 0]}}, "mesh": {{"geometry": {{"box": {{"size": [0.6, 0.6, 0.6]}}}}, "material": "white"}}}},
                "mover": {{"mesh": {{"geometry": {{"box": {{"size": [0.6, 0.6, 0.6]}}}}, "material": "white"}}}}
            }},
            "timeline": {{"duration": 1, "tracks": {{"slide": {{"target": "mover", "property": "position",
                "keyframes": [{{"t": 0, "value": [0, 0, 0], "easing": "linear"}}, {{"t": 1, "value": [30, 0, 0]}}]}}}}}}}}"##
    );
    serde_json::from_str(&json).unwrap()
}

fn luma(p: [u8; 4]) -> f32 {
    0.2126 * p[0] as f32 + 0.7152 * p[1] as f32 + 0.0722 * p[2] as f32
}

/// Mean luma over columns `x0..x1` of the middle row band.
fn band(img: &Image, x0: u32, x1: u32) -> f32 {
    let mut sum = 0.0;
    let mut n = 0.0;
    for y in 55..65 {
        for x in x0..x1 {
            sum += luma(img.pixel(x, y));
            n += 1.0;
        }
    }
    sum / n
}

/// Leftmost and rightmost lit column of the middle row in `x0..x1`.
fn extent(img: &Image, x0: u32, x1: u32) -> Option<(u32, u32)> {
    let lit: Vec<u32> = (x0..x1).filter(|&x| luma(img.pixel(x, 60)) > 8.0).collect();
    Some((*lit.first()?, *lit.last()?))
}

#[test]
fn moving_nodes_smear_and_still_ones_stay_sharp() {
    let opts = RenderOptions::new(160, 120);
    let Some(mut sharp) = common::renderer(&scene(false)) else {
        return;
    };
    let sharp = sharp.render(0.04, opts).unwrap();
    let mut r = common::renderer(&scene(true)).unwrap();
    let blurred = r.render(0.04, opts).unwrap();

    // The still box: same pixels with and without blur (no first-frame or
    // camera history smear).
    assert!((band(&sharp, 20, 70) - band(&blurred, 20, 70)).abs() < 0.5);

    // The mover: its smear reaches past the sharp silhouette on both sides.
    let (a0, a1) = extent(&sharp, 80, 160).expect("sharp mover visible");
    let (b0, b1) = extent(&blurred, 80, 160).expect("blurred mover visible");
    assert!(
        b0 + 2 < a0 && b1 > a1 + 2,
        "sharp {a0}..{a1}, blurred {b0}..{b1}"
    );
}

/// Linear-light grey at column `x`, averaged over the mover's rows so the
/// blur's per-pixel jitter cancels out.
fn column(img: &Image, x: u32) -> f32 {
    let lin = |v: u8| {
        let v = v as f32 / 255.0;
        if v <= 0.04045 {
            v / 12.92
        } else {
            ((v + 0.055) / 1.055).powf(2.4)
        }
    };
    (54..66).map(|y| lin(img.pixel(x, y)[0])).sum::<f32>() / 12.0
}

#[test]
fn smears_fade_out_smoothly_instead_of_in_copies() {
    let opts = RenderOptions::new(160, 120);
    let Some(mut sharp) = common::renderer(&scene(false)) else {
        return;
    };
    let sharp = sharp.render(0.04, opts).unwrap();
    let mut r = common::renderer(&scene(true)).unwrap();
    let blurred = r.render(0.04, opts).unwrap();
    let (_, edge) = extent(&sharp, 80, 160).expect("sharp mover visible");
    let (_, reach) = extent(&blurred, 80, 160).expect("blurred mover visible");
    let profile: Vec<f32> = (edge..=reach + 1).map(|x| column(&blurred, x)).collect();
    let fade = profile[0] - profile[profile.len() - 1];
    let worst = profile
        .windows(2)
        .map(|w| w[0] - w[1])
        .fold(0.0f32, f32::max);
    // Stacked copies or a cut-off smear show up as one drop carrying most
    // of the fade.
    assert!(fade > 0.2, "{profile:?}");
    assert!(worst < 0.35 * fade, "{profile:?}");
}

#[test]
fn a_frame_looks_the_same_whatever_came_before() {
    let opts = RenderOptions::new(160, 120);
    let Some(mut fresh) = common::renderer(&scene(true)) else {
        return;
    };
    let fresh = fresh.render(0.04, opts).unwrap();
    let mut r = common::renderer(&scene(true)).unwrap();
    r.render(0.5, opts).unwrap();
    let after = r.render(0.04, opts).unwrap();
    assert_eq!(fresh.data, after.data);
}
