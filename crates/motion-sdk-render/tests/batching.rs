//! Static 2D shapes that share a material merge into one draw, and look the
//! same as when drawn one by one.

mod common;

use motion_sdk_core::NodeOverride;
use motion_sdk_render::{Image, RenderOptions, Renderer};
use motion_sdk_spec::Scene;
use serde_json::{json, Map, Value};

const S: u32 = 96;
const N: usize = 48;

/// An 8x6 grid of `N` distinct rounded rectangles in an orthographic view. Rows alternate
/// the `red` and `blue` materials, the red ones are tinted green by a node
/// color, and some sit on a higher layer. With `unique`, each circle
/// gets a material of its own (differing only in a property unlit ignores), so nothing can merge.
fn scene(unique: bool) -> Scene {
    let mut materials = Map::new();
    let mut nodes = Map::new();
    for i in 0..N {
        let (col, row) = ((i % 8) as f32, (i / 8) as f32);
        let base = if row as usize % 2 == 0 { "red" } else { "blue" };
        let hex = if base == "red" { "#ff0000" } else { "#0000ff" };
        let material = if unique {
            materials.insert(format!("m{i}"), json!({"color": hex, "unlit": true}));
            format!("m{i}")
        } else {
            materials.insert(base.into(), json!({"color": hex, "unlit": true}));
            base.into()
        };
        let mut node = json!({
            "layer": i % 2,
            "transform": {"position": [-2.8 + col * 0.8, -2.5 + row, 0], "rotation": [0, 0, (i * 7) as f32]},
            "mesh": {"geometry": {"shape": {"rect": [0.4 + i as f32 * 0.005, 0.4], "radius": 0.1}}, "material": material, "cast_shadows": false}
        });
        if base == "red" {
            node["color"] = json!("#00ff00");
        }
        nodes.insert(format!("n{i}"), node);
    }
    serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 6},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": materials,
        "nodes": Value::Object(nodes)
    }))
    .unwrap()
}

fn diff(a: &Image, b: &Image) -> usize {
    (0..S)
        .flat_map(|y| (0..S).map(move |x| (x, y)))
        .filter(|&(x, y)| a.pixel(x, y) != b.pixel(x, y))
        .count()
}

fn draw(r: &mut Renderer) -> Image {
    r.render(0.0, RenderOptions::new(S, S)).unwrap()
}

#[test]
fn shapes_sharing_a_material_draw_once_and_look_the_same() {
    let (batched, single) = (scene(false), scene(true));
    let (Some(mut a), Some(mut b)) = (common::renderer(&batched), common::renderer(&single)) else {
        return;
    };
    let (img_a, img_b) = (draw(&mut a), draw(&mut b));
    // One draw for the tinted reds, one for the blues.
    assert_eq!(a.stats().draw_calls, 2, "{:?}", a.stats());
    assert_eq!(b.stats().draw_calls, N as u32, "{:?}", b.stats());
    let bad = diff(&img_a, &img_b);
    assert!(bad <= 4, "{bad} pixels differ from the unbatched render");
    // The first circle is a tinted red (green), the ninth a blue one.
    let (g, bl) = (img_a.pixel(3, 88), img_a.pixel(3, 72));
    assert!(g[1] > 200 && g[0] < 60, "tinted shape is green {g:?}");
    assert!(bl[2] > 200 && bl[1] < 60, "plain shape is blue {bl:?}");
}

#[test]
fn a_member_moved_at_runtime_falls_back_to_single_draws() {
    let (batched, single) = (scene(false), scene(true));
    let (Some(mut a), Some(mut b)) = (common::renderer(&batched), common::renderer(&single)) else {
        return;
    };
    draw(&mut a);
    assert_eq!(a.stats().draw_calls, 2, "{:?}", a.stats());
    for r in [&mut a, &mut b] {
        let i = r.evaluator().graph().index_of("n10").unwrap();
        r.evaluator_mut().overrides_mut().set(
            i,
            Some(NodeOverride {
                position: [0.0, 2.9, 0.0].into(),
                rotation: [0.0; 3].into(),
                scale: [1.0; 3].into(),
            }),
        );
    }
    let (img_a, img_b) = (draw(&mut a), draw(&mut b));
    assert!(a.stats().draw_calls > 20, "{:?}", a.stats());
    let bad = diff(&img_a, &img_b);
    assert!(bad <= 4, "{bad} pixels differ from the unbatched render");
    // And back in place, the batch draws again.
    let i = a.evaluator().graph().index_of("n10").unwrap();
    a.evaluator_mut().overrides_mut().set(i, None);
    draw(&mut a);
    assert_eq!(a.stats().draw_calls, 2, "{:?}", a.stats());
}

/// The scene of `nodes` on black, one pixel per 1/16 unit.
fn flat(nodes: Value) -> Scene {
    serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 6},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"red": {"color": "#ff0000", "unlit": true}},
        "timeline": {"duration": 2, "tracks": {
            "slide": {"target": "right", "property": "position", "keyframes": [
                {"t": 0, "value": [1.5, 0, 0]}, {"t": 1, "value": [1.5, 1.5, 0]}
            ]}
        }},
        "nodes": nodes
    }))
    .unwrap()
}

/// `cols` x 4 rectangles over the whole view, one SVG unit per pixel, in a
/// group with `group` attributes.
fn svg(cols: usize, paint: &str, group: &str) -> Scene {
    let w = S as usize / cols;
    let rects: String = (0..cols * 4)
        .map(|i| {
            let (x, y) = (i % cols * w + 3, i / cols * 24 + 3);
            format!(
                "<rect x='{x}' y='{y}' width='{}' height='18' {paint}/>",
                w - 6
            )
        })
        .collect();
    let src = format!(
        "<svg viewBox='0 0 {S} {S}'><clipPath id='c'><rect x='20' y='28' width='50' height='40'/></clipPath>\
         <g id='art' {group}>{rects}</g></svg>"
    );
    flat(json!({"right": {}, "d": {"svg": {"src": src, "width": 6}}}))
}

/// A clipped SVG group draws in one call and matches the unclipped drawing
/// inside the clip rect, with only background outside it.
fn assert_svg_clipped(cols: usize, paint: &str) {
    let (clipped, open) = (
        svg(cols, paint, "clip-path='url(#c)'"),
        svg(cols, paint, ""),
    );
    let (Some(mut a), Some(mut b)) = (common::renderer(&clipped), common::renderer(&open)) else {
        return;
    };
    let (img, full) = (draw(&mut a), draw(&mut b));
    assert_eq!(a.stats().draw_calls, 1, "{:?}", a.stats());
    let (mut inside, mut hidden) = (0, 0);
    for (x, y) in (0..S).flat_map(|y| (0..S).map(move |x| (x, y))) {
        let (got, open) = (img.pixel(x, y), full.pixel(x, y));
        let lit = open[..3] != [0; 3];
        if (20..70).contains(&x) && (28..68).contains(&y) {
            assert_eq!(got, open, "inside the clip at {x},{y}");
            inside += lit as u32;
        } else {
            assert_eq!(got[..3], [0; 3], "outside the clip at {x},{y}");
            hidden += lit as u32;
        }
    }
    assert!(inside > 500 && hidden > 500, "{inside} in, {hidden} out");
}

#[test]
fn a_batched_fill_only_svg_group_keeps_its_clip() {
    assert_svg_clipped(4, "fill='#ff0000'");
}

#[test]
fn a_batched_fill_and_stroke_svg_group_keeps_its_clip() {
    assert_svg_clipped(2, "fill='#ff0000' stroke='#0000ff' stroke-width='4'");
}

/// Shapes sharing a material but not a clip batch apart, each masked by its
/// own region, which follows its node.
#[test]
fn each_clip_region_batches_apart_and_follows_its_node() {
    let mut nodes = Map::new();
    for (id, x) in [("left", -1.5), ("right", 1.5)] {
        nodes.insert(
            id.into(),
            json!({"transform": {"position": [x, 0, 0]}, "clip": {"rect": [1, 1]}}),
        );
        for i in 0..16 {
            let (cx, cy) = ((i % 4) as f32, (i / 4) as f32);
            nodes.insert(format!("{id}{i}"), json!({
                "parent": id,
                "transform": {"position": [cx * 0.75 - 1.125, cy * 0.75 - 1.125, 0]},
                "mesh": {"geometry": {"shape": {"rect": [0.75, 0.75]}}, "material": "red", "cast_shadows": false}
            }));
        }
    }
    let Some(mut r) = common::renderer(&flat(Value::Object(nodes))) else {
        return;
    };
    for (t, right) in [(0.0, 40..56), (1.0, 16..32)] {
        let img = r.render(t, RenderOptions::new(S, S)).unwrap();
        assert_eq!(r.stats().draw_calls, 2, "{:?}", r.stats());
        for (x, y) in (0..S).flat_map(|y| (0..S).map(move |x| (x, y))) {
            let lit = (16..32).contains(&x) && (40..56).contains(&y)
                || (64..80).contains(&x) && right.contains(&y);
            assert_eq!(img.pixel(x, y)[0] > 200, lit, "t {t} at {x},{y}");
        }
    }
}
