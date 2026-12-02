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
