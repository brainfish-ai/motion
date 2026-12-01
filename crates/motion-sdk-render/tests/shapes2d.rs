//! 2D vector shapes, layers and gradients under an orthographic camera.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const S: u32 = 64;

/// A 4x4-unit orthographic view of `nodes` on black, unlit.
fn render(nodes: Value) -> Option<Image> {
    let scene: Scene = serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 4},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "textures": {"sky": {"src": "linear-gradient(90deg, #ff0000, #0000ff)"}},
        "materials": {
            "red": {"color": "#ff0000", "unlit": true},
            "blue": {"color": "#0000ff", "unlit": true},
            "glass_red": {"color": "#ff0000", "unlit": true, "opacity": 0.8},
            "glass_green": {"color": "#00ff00", "unlit": true, "opacity": 0.8},
            "grad": {"color": "#ffffff", "unlit": true, "map": {"texture": "sky"}}
        },
        "nodes": nodes
    }))
    .unwrap();
    let mut r = common::renderer(&scene)?;
    let img = r.render(0.0, RenderOptions::new(S, S)).unwrap();
    if let Some(p) = std::env::var_os("SHAPES_DUMP") {
        img.save_png(p).unwrap();
    }
    Some(img)
}

/// Pixel at world `(x, y)` in the 4x4 view.
fn at(img: &Image, x: f32, y: f32) -> [u8; 4] {
    let px = ((x / 4.0 + 0.5) * S as f32) as u32;
    let py = ((0.5 - y / 4.0) * S as f32) as u32;
    img.pixel(px.min(S - 1), py.min(S - 1))
}

fn near(p: [u8; 4], want: [u8; 3]) -> bool {
    (0..3).all(|i| (p[i] as i32 - want[i] as i32).abs() <= 40)
}

#[test]
fn layers_stack_shapes_and_strokes_leave_holes() {
    let Some(img) = render(json!({
        "card": {"mesh": {"geometry": {"shape": {"rect": [3, 2], "radius": 0.4}}, "material": "red"}},
        "dot": {"layer": 1, "mesh": {"geometry": {"shape": {"circle": 0.5}}, "material": "blue"}},
        "ring": {"layer": 2, "transform": {"position": [1.4, 1.4, 0]},
                 "mesh": {"geometry": {"shape": {"circle": 0.5, "stroke": 0.15}}, "material": "blue"}}
    })) else {
        return;
    };
    assert!(
        near(at(&img, 0.0, 0.0), [0, 0, 255]),
        "dot on top of the card"
    );
    assert!(near(at(&img, 1.0, 0.0), [255, 0, 0]), "card around the dot");
    assert!(
        near(at(&img, 1.45, -0.95), [0, 0, 0]),
        "rounded corner cut away"
    );
    assert!(near(at(&img, 1.4, 1.4), [0, 0, 0]), "stroke has a hole");
    assert!(near(at(&img, 1.9, 1.4), [0, 0, 255]), "stroke edge");
}

#[test]
fn transparent_layers_sort_by_layer_not_distance() {
    // Green sits farther sideways from the camera axis but on a higher layer.
    let Some(img) = render(json!({
        "a": {"layer": 1, "mesh": {"geometry": {"shape": {"rect": [2, 2]}}, "material": "glass_red"}},
        "b": {"layer": 2, "transform": {"position": [1, 0, 0]},
              "mesh": {"geometry": {"shape": {"rect": [2, 2]}}, "material": "glass_green"}}
    })) else {
        return;
    };
    let p = at(&img, 0.5, 0.0);
    assert!(p[1] > p[0], "green over red in the overlap {p:?}");
}

#[test]
fn gradients_fill_a_polygon_by_its_bounds() {
    let Some(img) = render(json!({
        "shard": {"mesh": {"geometry": {"shape": {"polygon": [[-1.8, -1], [1.8, -1], [0, 1.5]]}}, "material": "grad"}}
    })) else {
        return;
    };
    let (l, r) = (at(&img, -1.5, -0.9), at(&img, 1.5, -0.9));
    assert!(l[0] > 180 && l[2] < 80, "left end red {l:?}");
    assert!(r[2] > 180 && r[0] < 80, "right end blue {r:?}");
    assert!(near(at(&img, -1.5, 1.2), [0, 0, 0]), "outside the triangle");
}

#[test]
fn text_draws_over_see_through_shapes_in_flat_views() {
    let Some(img) = render(json!({
        "glass": {"mesh": {"geometry": {"shape": {"rect": [4, 4]}}, "material": "glass_red"}},
        "label": {"layer": 1, "text": {"content": "M", "size": 3.0, "material": "blue"}}
    })) else {
        return;
    };
    // Somewhere in the glyph the blue shows unmixed: the glass (layer 0)
    // is under the text, not blended over it.
    let clean = (0..S)
        .flat_map(|y| (0..S).map(move |x| (x, y)))
        .map(|(x, y)| img.pixel(x, y))
        .any(|p| p[2] > 200 && p[0] < 60);
    assert!(clean, "text is on top of the see-through shape");
}

#[test]
fn clips_mask_descendants_and_text() {
    let Some(img) = render(json!({
        "window": {"transform": {"position": [-1, 0, 0]}, "clip": {"rect": [1, 1]}},
        "fill": {"parent": "window", "mesh": {"geometry": {"shape": {"rect": [3, 3]}}, "material": "red"}},
        "label": {"parent": "window", "transform": {"position": [0, 0, 0.1]},
                  "text": {"content": "WWWWWW", "size": 0.8}}
    })) else {
        return;
    };
    assert!(near(at(&img, -1.0, 0.3), [255, 0, 0]) || at(&img, -1.0, 0.3)[0] > 200);
    assert!(near(at(&img, -1.0, 1.2), [0, 0, 0]), "fill clipped above");
    assert!(
        near(at(&img, 0.2, 0.0), [0, 0, 0]),
        "text and fill clipped right {:?}",
        at(&img, 0.2, 0.0)
    );
}

#[test]
fn tracks_draw_a_stroke_on_with_trim() {
    let scene: Scene = serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 4},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"red": {"color": "#ff0000", "unlit": true}},
        "nodes": {"ring": {"mesh": {"geometry": {"shape": {"circle": 1.5, "stroke": 0.2, "trim": [0, 0.25]}}, "material": "red"}}},
        "timeline": {"duration": 2, "loop": "once", "tracks": {
            "draw": {"target": "ring", "property": "trim_end",
                "keyframes": [{"t": 0, "value": 0}, {"t": 2, "value": 1}]}
        }}
    }))
    .unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let ink = |r: &mut motion_sdk_render::Renderer, t: f64| {
        let img = r.render(t, RenderOptions::new(S, S)).unwrap();
        (0..S * S)
            .filter(|i| img.pixel(i % S, i / S)[0] > 128)
            .count()
    };
    let (start, half, full) = (ink(&mut r, 0.0), ink(&mut r, 1.0), ink(&mut r, 2.0));
    assert_eq!(start, 0, "nothing drawn at trim_end 0");
    assert!(half > 0 && full > 0);
    let k = half as f32 / full as f32;
    assert!(
        (0.4..0.6).contains(&k),
        "half drawn at t=1: {half} of {full}"
    );
    // Scrubbing back undoes it (the mesh rebuilds whenever the trim changes).
    assert_eq!(ink(&mut r, 0.0), 0);
}
