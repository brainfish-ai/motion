//! Image textures: maps, UV transforms, alpha and emissive maps.

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions, Renderer};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 64;
const H: u32 = 64;

/// Base64 of a PNG of `img`, as a data URI.
fn data_uri(img: &Image) -> String {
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

/// Four 16px quadrants: red, green / blue, white (top row first).
fn quads() -> Image {
    let mut data = Vec::new();
    for y in 0..32 {
        for x in 0..32 {
            data.extend_from_slice(match (x < 16, y < 16) {
                (true, true) => &[255, 0, 0, 255],
                (false, true) => &[0, 255, 0, 255],
                (true, false) => &[0, 0, 255, 255],
                (false, false) => &[255, 255, 255, 255],
            });
        }
    }
    Image {
        width: 32,
        height: 32,
        data,
    }
}

/// An unlit white plane filling the view, with `material` merged in.
fn scene(material: Value, texture: &Image) -> Scene {
    let mut m = json!({"color": "#ffffff", "unlit": true});
    m.as_object_mut()
        .unwrap()
        .extend(material.as_object().unwrap().clone());
    serde_json::from_value(json!({
        "camera": {"position": [0, 0, 0.5], "target": [0, 0, 0], "fov": 90},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "textures": {"quads": {"src": data_uri(texture)}},
        "materials": {"m": m},
        "nodes": {"p": {"mesh": {"geometry": {"plane": {"size": [2, 2]}}, "material": "m"}}}
    }))
    .unwrap()
}

fn loaded(scene: &Scene) -> Option<Renderer> {
    let mut r = common::renderer(scene)?;
    assert_eq!(r.missing_textures().len(), 1);
    let errors = r.load_textures(scene, Path::new("."));
    assert!(errors.is_empty(), "{errors:?}");
    assert!(r.missing_textures().is_empty());
    Some(r)
}

fn close(p: [u8; 4], want: [u8; 3]) -> bool {
    (0..3).all(|i| (p[i] as i32 - want[i] as i32).abs() <= 24)
}

#[test]
fn map_is_upright_and_unloaded_maps_draw_plain() {
    let s = scene(json!({"map": {"texture": "quads"}}), &quads());
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let plain = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(
        close(plain.pixel(8, 8), [255, 255, 255]),
        "plain until loaded"
    );
    let mut r = loaded(&s).unwrap();
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(
        close(img.pixel(8, 8), [255, 0, 0]),
        "top left red {:?}",
        img.pixel(8, 8)
    );
    assert!(
        close(img.pixel(56, 8), [0, 255, 0]),
        "top right green {:?}",
        img.pixel(56, 8)
    );
    assert!(
        close(img.pixel(8, 56), [0, 0, 255]),
        "bottom left blue {:?}",
        img.pixel(8, 56)
    );
    assert!(
        close(img.pixel(56, 56), [255, 255, 255]),
        "bottom right white"
    );
}

#[test]
fn repeat_offset_and_rotation_move_the_image() {
    let s = scene(
        json!({"map": {"texture": "quads", "repeat": [2, 2]}}),
        &quads(),
    );
    let Some(mut r) = loaded(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    // Two tiles each way: red again a half-width to the right.
    assert!(close(img.pixel(4, 4), [255, 0, 0]));
    assert!(
        close(img.pixel(36, 4), [255, 0, 0]),
        "{:?}",
        img.pixel(36, 4)
    );
    let s = scene(
        json!({"map": {"texture": "quads", "offset": [0.5, 0]}}),
        &quads(),
    );
    let img = loaded(&s)
        .unwrap()
        .render(0.0, RenderOptions::new(W, H))
        .unwrap();
    assert!(
        close(img.pixel(8, 8), [0, 255, 0]),
        "shifted {:?}",
        img.pixel(8, 8)
    );
    // 180 degrees: (u, v) -> (-u, -v), which wraps to the opposite corner.
    let s = scene(
        json!({"map": {"texture": "quads", "rotation": 180}}),
        &quads(),
    );
    let img = loaded(&s)
        .unwrap()
        .render(0.0, RenderOptions::new(W, H))
        .unwrap();
    assert!(
        close(img.pixel(8, 8), [255, 255, 255]),
        "rotated {:?}",
        img.pixel(8, 8)
    );
}

#[test]
fn map_alpha_cuts_through() {
    let mut half = quads();
    for px in half.data.chunks_exact_mut(4) {
        if px[..3] == [255, 0, 0] {
            px[3] = 0; // the red quadrant is see-through
        }
    }
    let s = scene(json!({"map": {"texture": "quads"}}), &half);
    let Some(mut r) = loaded(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(
        close(img.pixel(8, 8), [0, 0, 0]),
        "see-through {:?}",
        img.pixel(8, 8)
    );
    assert!(close(img.pixel(56, 8), [0, 255, 0]));
}

#[test]
fn emissive_map_lights_only_its_pixels() {
    let s = scene(
        json!({"unlit": false, "color": "#000000", "emissive": "#ffffff", "emissive_intensity": 8,
               "emissive_map": {"texture": "quads"}}),
        &quads(),
    );
    let Some(mut r) = loaded(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    let tl = img.pixel(8, 8);
    assert!(tl[0] > 200 && tl[1] < 90 && tl[2] < 90, "red glow {tl:?}");
    let tr = img.pixel(56, 8);
    assert!(tr[1] > 200 && tr[0] < 90 && tr[2] < 90, "green glow {tr:?}");
}

/// The quads scene with its texture's `src` swapped for a gradient.
fn gradient_scene(src: &str) -> Scene {
    let mut s = scene(json!({"map": {"texture": "quads"}}), &quads());
    s.textures.get_mut("quads").unwrap().src = src.into();
    s
}

#[test]
fn css_gradients_generate_without_loading() {
    let s = gradient_scene("linear-gradient(90deg, #ff0000, #0000ff)");
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    assert!(r.missing_textures().is_empty(), "gradients need no loading");
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(
        close(img.pixel(2, 32), [255, 0, 0]),
        "{:?}",
        img.pixel(2, 32)
    );
    assert!(
        close(img.pixel(61, 32), [0, 0, 255]),
        "{:?}",
        img.pixel(61, 32)
    );
    let mid = img.pixel(32, 32);
    assert!(mid[0] > 60 && mid[2] > 60, "blended in the middle {mid:?}");

    // Radial fading to transparent: the black background shows at the corners.
    let s = gradient_scene("radial-gradient(#ffffff, #ffffff 30%, #ffffff00 50%)");
    let mut r = common::renderer(&s).unwrap();
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(close(img.pixel(32, 32), [255, 255, 255]));
    assert!(close(img.pixel(2, 2), [0, 0, 0]), "{:?}", img.pixel(2, 2));
}

#[test]
fn gradients_do_not_wrap_at_their_edges() {
    // Pull back so the whole plane (and its edges) is in view at a small
    // size, where filtering reads a coarse mip.
    let mut s = gradient_scene("linear-gradient(90deg, #ff0000, #0000ff)");
    s.camera.position = [0.0, 0.0, 2.0];
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    let lit = |x: u32| (0..H).any(|y| img.pixel(x, y)[0].max(img.pixel(x, y)[2]) > 40);
    let (left, right) = (
        (0..W).find(|&x| lit(x)).unwrap(),
        (0..W).rev().find(|&x| lit(x)).unwrap(),
    );
    let px = |x: u32| img.pixel(x, H / 2);
    // Blue grows left to right; an edge that wrapped would pick up the far
    // side's colour and break that.
    assert!(
        px(left)[2] <= px(left + 1)[2],
        "no blue bleeding onto the red edge: {:?} then {:?}",
        px(left),
        px(left + 1)
    );
    assert!(
        px(right)[0] <= px(right - 1)[0],
        "no red bleeding onto the blue edge: {:?} after {:?}",
        px(right),
        px(right - 1)
    );
}
