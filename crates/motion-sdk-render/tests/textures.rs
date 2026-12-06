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

/// The quads image with alpha 0, 0.3, 0.8 and 1 in its red, green, blue
/// and white quadrants.
fn graded() -> Image {
    let mut img = quads();
    for px in img.data.chunks_exact_mut(4) {
        px[3] = match px[..3] {
            [255, 0, 0] => 0,
            [0, 255, 0] => 77,
            [0, 0, 255] => 204,
            _ => 255,
        };
    }
    img
}

#[test]
fn alpha_cutoff_drops_pixels_below_it_and_draws_the_rest_opaque() {
    // Blended (no cutoff): blue at alpha 0.8 lets the black through
    // (about 231 after sRGB encoding).
    let s = scene(json!({"map": {"texture": "quads"}}), &graded());
    let Some(mut r) = loaded(&s) else {
        return;
    };
    let blended = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(blended.pixel(8, 56)[2] < 240, "{:?}", blended.pixel(8, 56));
    let s = scene(
        json!({"map": {"texture": "quads"}, "alpha_cutoff": 0.5}),
        &graded(),
    );
    let img = loaded(&s)
        .unwrap()
        .render(0.0, RenderOptions::new(W, H))
        .unwrap();
    assert!(
        close(img.pixel(8, 8), [0, 0, 0]),
        "cut {:?}",
        img.pixel(8, 8)
    );
    assert!(
        close(img.pixel(56, 8), [0, 0, 0]),
        "0.3 is below 0.5 {:?}",
        img.pixel(56, 8)
    );
    assert!(
        img.pixel(8, 56)[2] >= 250,
        "0.8 draws fully opaque {:?}",
        img.pixel(8, 56)
    );
    assert!(close(img.pixel(56, 56), [255, 255, 255]));
}

#[test]
fn cutouts_write_depth_so_order_does_not_matter() {
    // A cut-out card in front of a red wall, listed before or after it: an
    // opaque pixel of the card hides the wall entirely (no blend, no sort).
    let render = |card_first: bool| {
        let card = json!({"transform": {"position": [0, 0, 0]},
            "mesh": {"geometry": {"plane": {"size": [2, 2]}}, "material": "m"}});
        let wall = json!({"transform": {"position": [0, 0, -0.3]},
            "mesh": {"geometry": {"plane": {"size": [4, 4]}}, "material": "red"}});
        let mut nodes = serde_json::Map::new();
        if card_first {
            nodes.insert("card".into(), card);
            nodes.insert("wall".into(), wall);
        } else {
            nodes.insert("wall".into(), wall);
            nodes.insert("card".into(), card);
        }
        let s: Scene = serde_json::from_value(json!({
            "camera": {"position": [0, 0, 0.5], "target": [0, 0, 0], "fov": 90},
            "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
            "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
            "textures": {"quads": {"src": data_uri(&graded())}},
            "materials": {
                "m": {"color": "#ffffff", "unlit": true, "alpha_cutoff": 0.5, "map": {"texture": "quads"}},
                "red": {"color": "#ff0000", "unlit": true}
            },
            "nodes": nodes
        }))
        .unwrap();
        loaded(&s).map(|mut r| r.render(0.0, RenderOptions::new(W, H)).unwrap())
    };
    let Some(a) = render(true) else {
        return;
    };
    let b = render(false).unwrap();
    for img in [&a, &b] {
        assert!(
            close(img.pixel(8, 56), [0, 0, 255]),
            "{:?}",
            img.pixel(8, 56)
        );
        assert!(
            close(img.pixel(8, 8), [255, 0, 0]),
            "wall through the hole {:?}",
            img.pixel(8, 8)
        );
    }
}

#[test]
fn double_sided_draws_the_back_of_a_plane() {
    let make = |double: bool| -> Scene {
        serde_json::from_value(json!({
            // Behind the plane (which faces +z), looking at its back.
            "camera": {"position": [0, 0, -0.5], "target": [0, 0, 0], "fov": 90},
            "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
            "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
            "materials": {"m": {"color": "#ffffff", "unlit": true, "double_sided": double}},
            "nodes": {"p": {"mesh": {"geometry": {"plane": {"size": [2, 2]}}, "material": "m"}}}
        }))
        .unwrap()
    };
    let Some(mut r) = common::renderer(&make(false)) else {
        return;
    };
    let one = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(
        close(one.pixel(32, 32), [0, 0, 0]),
        "back face culled {:?}",
        one.pixel(32, 32)
    );
    let two = common::renderer(&make(true))
        .unwrap()
        .render(0.0, RenderOptions::new(W, H))
        .unwrap();
    assert!(
        close(two.pixel(32, 32), [255, 255, 255]),
        "back face drawn {:?}",
        two.pixel(32, 32)
    );
}

#[test]
fn cutouts_cast_shadows_with_their_holes() {
    // A horizontal card at y = 1 whose -x half is see-through; light from
    // -x at 45 degrees drops its shadow 1 unit to +x on the floor, and the
    // camera looks straight down (like `shadow_darkens_the_floor_under_a_caster`).
    let mut half = quads();
    for (i, px) in half.data.chunks_exact_mut(4).enumerate() {
        px[3] = if i % 32 < 16 { 0 } else { 255 };
    }
    let make = |cast: bool| -> Scene {
        serde_json::from_value(json!({
            "camera": {"position": [0, 6, 0.01], "target": [0, 0, 0], "fov": 50},
            "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
            "post": {"vignette": 0, "bloom": 0, "msaa": 1},
            "lighting": {"rig_intensity": 0, "lights": {"sun": {"directional": {"direction": [1, -1, 0], "intensity": 3, "cast_shadows": cast}}}},
            "textures": {"quads": {"src": data_uri(&half)}},
            "materials": {"card": {"color": "#ffffff", "alpha_cutoff": 0.5, "double_sided": true, "map": {"texture": "quads"}}},
            "nodes": {
                "floor": {"transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [10, 10]}}, "cast_shadows": false}},
                "card": {"transform": {"position": [-1.5, 1, 0], "rotation": [-90, 0, 0]},
                    "mesh": {"geometry": {"plane": {"size": [1, 1]}}, "material": "card"}}
            }
        }))
        .unwrap()
    };
    let Some(mut lit) = loaded(&make(false)) else {
        return;
    };
    let mut shadowed = loaded(&make(true)).unwrap();
    let opts = RenderOptions::new(96, 96);
    let a = lit.render(0.0, opts).unwrap();
    let b = shadowed.render(0.0, opts).unwrap();
    let d = |x: u32| b.pixel(x, 48)[0] as i32 - a.pixel(x, 48)[0] as i32;
    let row: Vec<i32> = (20..60).map(d).collect();
    // Floor x -0.87 (under the hole) and -0.17 (under the solid half).
    assert!(d(33) > -15, "light through the hole: {row:?}");
    assert!(d(45) < -40, "shadow under the solid half: {row:?}");
}

fn centre(s: &Scene, t: f64) -> [u8; 4] {
    let mut r = loaded(s).unwrap();
    r.render(t, RenderOptions::new(W, H)).unwrap().pixel(32, 32)
}

#[test]
fn flipbook_index_shows_one_cell() {
    // The quadrants as a 2x2 sheet: frames red, green, blue, white.
    let s = scene(
        json!({"map": {"texture": "quads", "flipbook": {"columns": 2, "rows": 2, "by": "index", "frame": 2}}}),
        &quads(),
    );
    if common::renderer(&s).is_none() {
        return;
    }
    let mut r = loaded(&s).unwrap();
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    for (x, y) in [(4, 4), (60, 4), (4, 60), (60, 60), (32, 32)] {
        assert!(
            close(img.pixel(x, y), [0, 0, 255]),
            "({x}, {y}) {:?}",
            img.pixel(x, y)
        );
    }
}

#[test]
fn flipbook_plays_by_time_and_loops() {
    let s = scene(
        json!({"map": {"texture": "quads", "flipbook": {"columns": 2, "rows": 2, "frames": 3, "fps": 2}}}),
        &quads(),
    );
    if common::renderer(&s).is_none() {
        return;
    }
    for (t, want) in [
        (0.1, [255, 0, 0]),
        (0.6, [0, 255, 0]),
        (1.1, [0, 0, 255]),
        // Three frames: the fourth cell (white) is never shown.
        (1.6, [255, 0, 0]),
    ] {
        let p = centre(&s, t);
        assert!(close(p, want), "t={t} {p:?}");
    }
}

#[test]
fn flipbook_by_angle_follows_the_camera_around_the_object() {
    let sheet = |rot: f32| {
        let mut s = scene(
            json!({"double_sided": true, "map": {"texture": "quads", "flipbook": {"columns": 2, "rows": 2, "by": "angle"}}}),
            &quads(),
        );
        s.nodes.get_mut("p").unwrap().transform.rotation = [0.0, rot, 0.0];
        s
    };
    if common::renderer(&sheet(0.0)).is_none() {
        return;
    }
    // Seen from the front: frame 0. Turned half way round: frame 2.
    let front = centre(&sheet(0.0), 0.0);
    assert!(close(front, [255, 0, 0]), "{front:?}");
    let back = centre(&sheet(180.0), 0.0);
    assert!(close(back, [0, 0, 255]), "{back:?}");
    // Turned -60 degrees the camera sits toward the object's +x: a sixth of
    // the way round, nearest frame 1. Turned +60: frame 3.
    let left = centre(&sheet(-60.0), 0.0);
    assert!(close(left, [0, 255, 0]), "{left:?}");
    let right = centre(&sheet(60.0), 0.0);
    assert!(close(right, [255, 255, 255]), "{right:?}");
}

#[cfg(feature = "billboard")]
#[test]
fn billboards_face_the_camera_and_keep_their_angle_frame() {
    let sheet = |rot: f32, billboard: Option<&str>| -> Scene {
        let s = scene(
            json!({"double_sided": true, "map": {"texture": "quads", "flipbook": {"columns": 2, "rows": 2, "by": "angle"}}}),
            &quads(),
        );
        let mut v = serde_json::to_value(s).unwrap();
        v["nodes"]["p"]["transform"] = json!({"rotation": [0, rot, 0]});
        if let Some(b) = billboard {
            v["nodes"]["p"]["mesh"]["billboard"] = json!(b);
        }
        serde_json::from_value(v).unwrap()
    };
    if common::renderer(&sheet(0.0, None)).is_none() {
        return;
    }
    // Turned edge-on to the camera, a plain plane disappears.
    let edge = centre(&sheet(-90.0, None), 0.0);
    assert!(close(edge, [0, 0, 0]), "edge-on: {edge:?}");
    // A billboard still faces the camera and shows the frame for the
    // camera's direction around the node: a quarter turn is frame 1.
    for b in ["spherical", "cylindrical"] {
        let p = centre(&sheet(-90.0, Some(b)), 0.0);
        assert!(close(p, [0, 255, 0]), "{b} at -90: {p:?}");
    }
    let p = centre(&sheet(90.0, Some("spherical")), 0.0);
    assert!(close(p, [255, 255, 255]), "spherical at 90: {p:?}");
    // Facing the camera already, it matches a plain plane.
    assert_eq!(
        centre(&sheet(0.0, Some("spherical")), 0.0),
        centre(&sheet(0.0, None), 0.0)
    );
}

#[test]
fn alpha_map_masks_with_its_red_channel() {
    // White plane, the quadrants as a mask: red and white stay, green and
    // blue (no red) are cut away to the black background.
    let s = scene(
        json!({"alpha_map": {"texture": "quads"}, "alpha_cutoff": 0.5}),
        &quads(),
    );
    let Some(mut r) = loaded(&s) else {
        return;
    };
    let img = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(
        close(img.pixel(8, 8), [255, 255, 255]),
        "{:?}",
        img.pixel(8, 8)
    );
    assert!(close(img.pixel(56, 8), [0, 0, 0]), "{:?}", img.pixel(56, 8));
    assert!(close(img.pixel(8, 56), [0, 0, 0]), "{:?}", img.pixel(8, 56));
    assert!(close(img.pixel(56, 56), [255, 255, 255]));
    // Blended (no cutoff) gives the same split.
    let s = scene(json!({"alpha_map": {"texture": "quads"}}), &quads());
    let img = loaded(&s)
        .unwrap()
        .render(0.0, RenderOptions::new(W, H))
        .unwrap();
    assert!(
        close(img.pixel(8, 8), [255, 255, 255]),
        "{:?}",
        img.pixel(8, 8)
    );
    assert!(close(img.pixel(56, 8), [0, 0, 0]), "{:?}", img.pixel(56, 8));
    // A flipbook on the mask: the green cell has no red, so all of it goes.
    let s = scene(
        json!({"alpha_map": {"texture": "quads", "flipbook": {"columns": 2, "rows": 2, "by": "index", "frame": 1}}, "alpha_cutoff": 0.5}),
        &quads(),
    );
    let p = centre(&s, 0.0);
    assert!(close(p, [0, 0, 0]), "{p:?}");
}

#[test]
fn flipbook_index_switches_with_a_patch() {
    let s = scene(
        json!({"map": {"texture": "quads", "flipbook": {"columns": 2, "rows": 2, "by": "index"}}}),
        &quads(),
    );
    let Some(mut r) = loaded(&s) else {
        return;
    };
    let mut st =
        motion_sdk_spec::SceneStream::from_value(&serde_json::to_value(&s).unwrap()).unwrap();
    let p = r
        .render(0.0, RenderOptions::new(W, H))
        .unwrap()
        .pixel(32, 32);
    assert!(close(p, [255, 0, 0]), "{p:?}");
    let ops = json!([{"op": "add", "path": "/materials/m/map/flipbook/frame", "value": 3}]);
    let applied = st
        .apply(&serde_json::from_value::<Vec<_>>(ops).unwrap())
        .unwrap();
    r.sync(st.scene(), &applied.changes);
    let p = r
        .render(0.0, RenderOptions::new(W, H))
        .unwrap()
        .pixel(32, 32);
    assert!(close(p, [255, 255, 255]), "{p:?}");
}
