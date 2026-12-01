//! Brush strokes (taper, pressure, along-stroke UVs) and procedural
//! paper / watercolour / bristle textures.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(textures: Value, materials: Value, nodes: Value) -> Scene {
    serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 4},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "textures": textures,
        "materials": materials,
        "timeline": {"duration": 1},
        "nodes": nodes
    }))
    .unwrap()
}

/// Lit pixels in each column band `[x0, x1)` of the image.
fn lit(img: &Image, x0: u32, x1: u32) -> usize {
    (0..img.height)
        .flat_map(|y| (x0..x1).map(move |x| (x, y)))
        .filter(|&(x, y)| img.data[((y * img.width + x) * 4) as usize] > 100)
        .count()
}

#[test]
fn tapered_lines_thin_out_at_their_ends() {
    let s = scene(
        json!({}),
        json!({"ink": {"color": "#ffffff", "unlit": true}}),
        json!({"l": {"mesh": {"geometry": {"shape": {"line": [[-1.6, 0], [0, 0], [1.6, 0]], "stroke": 0.6,
            "taper": [0.5, 0.5]}}, "material": "ink"}}}),
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(0.5, RenderOptions::new(128, 128)).unwrap();
    let (end, mid) = (lit(&img, 16, 24), lit(&img, 60, 68));
    assert!(mid > 0 && end * 2 < mid, "end {end} vs middle {mid}");
}

#[test]
fn patterns_texture_fills_and_dry_brush_breaks_strokes() {
    let s = scene(
        json!({"wash": {"src": "watercolor(0.6)"}, "dry": {"src": "bristle(0.9)"}}),
        json!({"wash": {"color": "#ffffff", "unlit": true, "map": {"texture": "wash"}},
               "dry": {"color": "#ffffff", "unlit": true, "map": {"texture": "dry"}}}),
        json!({"bg": {"mesh": {"geometry": {"shape": {"rect": [4, 2]}}, "material": "wash"},
                      "transform": {"position": [0, 1, 0]}},
               "l": {"mesh": {"geometry": {"shape": {"line": [[-2, -1], [2, -1]], "stroke": 1.0, "pressure": [1]}},
                      "material": "dry"}}}),
    );
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let img = r.render(0.5, RenderOptions::new(128, 128)).unwrap();
    // The wash varies in brightness instead of a flat fill.
    let top: Vec<u8> = (0..128)
        .map(|x| img.data[((32 * 128 + x) * 4) as usize])
        .collect();
    let (lo, hi) = (top.iter().min().unwrap(), top.iter().max().unwrap());
    assert!(hi - lo > 20, "watercolour range {lo}..{hi}");
    // The dry brush has more gaps where it runs out (right) than where it starts.
    let row = |x0: u32, x1: u32| {
        (88..120u32)
            .flat_map(|y| (x0..x1).map(move |x| (x, y)))
            .filter(|&(x, y)| img.data[((y * 128 + x) * 4) as usize] < 40)
            .count()
    };
    assert!(
        row(104, 124) > row(4, 24),
        "gaps start {} end {}",
        row(4, 24),
        row(104, 124)
    );
}
