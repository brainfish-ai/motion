//! Authoring features (prefabs, repeats, ...) render exactly like the plain
//! scenes they stand for, and stay correct while streamed.

mod common;

use motion_sdk_render::RenderOptions;
use motion_sdk_spec::{Scene, SceneStream};
use serde_json::{json, Value};

fn scene(v: Value) -> Scene {
    serde_json::from_value(v).unwrap()
}

fn base() -> Value {
    json!({
        "camera": {"position": [0, 6, 14], "target": [0, 0, 0]},
        "post": {"bloom": 0, "vignette": 0},
        "materials": {"paint": {"color": "#ffffff", "roughness": 0.8}},
        "nodes": {}
    })
}

#[test]
fn prefab_repeat_renders_like_hand_written_nodes() {
    let mut a = base();
    a["prefabs"] = json!({"car": {
        "params": {"c": "#ff0000"},
        "nodes": {
            "body": {"mesh": {"geometry": {"box": {"size": [2, 1, 4]}}, "material": "paint"}, "color": "=c"},
            "cab": {"parent": "body", "transform": {"position": [0, 0.9, 0]}, "mesh": {"geometry": {"box": {"size": [1.6, 0.8, 2]}}, "material": "paint"}, "color": "#202020"}
        }
    }});
    a["nodes"] = json!({"cars": {"use": "car", "transform": {"position": [-4, 0, 0]}, "repeat": {"count": 3, "step": [4, 0, 0]},
        "params": {"c": "=pick(i, '#ff0000', '#00ff00', '#0000ff')"}}});
    let mut b = base();
    let mut nodes = serde_json::Map::new();
    for (i, c) in ["#ff0000", "#00ff00", "#0000ff"].iter().enumerate() {
        nodes.insert(
            format!("g{i}"),
            json!({"transform": {"position": [-4.0 + 4.0 * i as f32, 0, 0]}}),
        );
        nodes.insert(format!("b{i}"), json!({"parent": format!("g{i}"), "mesh": {"geometry": {"box": {"size": [2, 1, 4]}}, "material": "paint"}, "color": c}));
        nodes.insert(format!("c{i}"), json!({"parent": format!("b{i}"), "transform": {"position": [0, 0.9, 0]}, "mesh": {"geometry": {"box": {"size": [1.6, 0.8, 2]}}, "material": "paint"}, "color": "#202020"}));
    }
    b["nodes"] = Value::Object(nodes);
    let Some(mut ra) = common::renderer(&scene(a.clone())) else {
        return;
    };
    let mut rb = common::renderer(&scene(b)).unwrap();
    let opts = RenderOptions::new(96, 64);
    let ia = ra.render(0.0, opts).unwrap();
    let ib = rb.render(0.0, opts).unwrap();
    assert_eq!(ia.data, ib.data);
    // Red, green and blue cars are all visible.
    let has = |f: &dyn Fn([u8; 4]) -> bool| (0..96).any(|x| (0..64).any(|y| f(ia.pixel(x, y))));
    assert!(has(&|p| p[0] > 150 && p[1] < 60 && p[2] < 60));
    assert!(has(&|p| p[1] > 150 && p[0] < 60 && p[2] < 60));
    assert!(has(&|p| p[2] > 150 && p[0] < 60 && p[1] < 60));

    // Streaming the same scene patch by patch ends at the same pixels.
    let mut st = SceneStream::new();
    let mut rs = common::renderer(st.scene()).unwrap();
    let patches = [
        json!([{"op": "replace", "path": "/camera", "value": a["camera"]}]),
        json!([{"op": "replace", "path": "/post", "value": a["post"]}]),
        json!([{"op": "add", "path": "/nodes/cars", "value": {"use": "car", "repeat": {"count": 1}}}]),
        json!([{"op": "add", "path": "/prefabs/car", "value": a["prefabs"]["car"]}]),
        json!([{"op": "add", "path": "/materials/paint", "value": a["materials"]["paint"]}]),
        json!([{"op": "replace", "path": "/nodes/cars", "value": a["nodes"]["cars"]}]),
    ];
    for p in patches {
        let applied = st
            .apply(&serde_json::from_value::<Vec<_>>(p).unwrap())
            .unwrap();
        rs.sync(st.scene(), &applied.changes);
        rs.render(0.0, opts).unwrap();
    }
    assert_eq!(rs.render(0.0, opts).unwrap().data, ia.data);
}

#[test]
fn path_instances_move_every_frame() {
    let geo = json!({"box": {"size": [1.5, 0.6, 0.8]}});
    let mut a = base();
    a["paths"] = json!({"lane": {"polyline": {"points": [[-6, 0, 0], [6, 0, 0]], "closed": true}}});
    a["nodes"] = json!({"cars": {"mesh": {"geometry": geo, "material": "paint",
        "instances": {"path": {"path": "lane", "count": 3, "spacing": 4, "speed": 1,
            "colors": ["#ff0000", "#00ff00", "#0000ff"]}}}}});
    // At t = 1 the copies are 1, 21 and 17 units along the 24-unit loop.
    let mut b = base();
    b["nodes"] = json!({"cars": {"mesh": {"geometry": geo, "material": "paint", "instances": {"list": [
        {"position": [-5, 0, 0], "rotation": [0, -90, 0], "color": "#ff0000"},
        {"position": [-3, 0, 0], "rotation": [0, 90, 0], "color": "#00ff00"},
        {"position": [1, 0, 0], "rotation": [0, 90, 0], "color": "#0000ff"}]
    }}}});
    let Some(mut ra) = common::renderer(&scene(a)) else {
        return;
    };
    let mut rb = common::renderer(&scene(b)).unwrap();
    let opts = RenderOptions::new(96, 64);
    let ia = ra.render(1.0, opts).unwrap();
    let ib = rb.render(0.0, opts).unwrap();
    let diff = ia
        .data
        .iter()
        .zip(&ib.data)
        .map(|(x, y)| x.abs_diff(*y))
        .max()
        .unwrap();
    assert!(diff <= 2, "max channel difference {diff}");
    // And they have moved by t = 3.
    let ic = ra.render(3.0, opts).unwrap();
    assert_ne!(ia.data, ic.data);
}
