//! Dynamic text: counters, scrambles and swaps re-lay out as they change.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(text: Value) -> Scene {
    serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 4},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "timeline": {"duration": 3},
        "nodes": {"t": {"text": text}}
    }))
    .unwrap()
}

/// Lit pixels.
fn ink(img: &Image) -> usize {
    img.data.chunks(4).filter(|p| p[0] > 128).count()
}

#[test]
fn counter_grows_as_it_counts() {
    let s = scene(json!({"content": "$0", "size": 0.5,
        "dynamic": {"counter": {"to": 1000000, "prefix": "$", "separator": ",", "duration": 1}}}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let start = r.render(0.0, RenderOptions::new(128, 64)).unwrap();
    let end = r.render(2.0, RenderOptions::new(128, 64)).unwrap();
    assert!(
        ink(&end) > ink(&start) * 3,
        "{} vs {}",
        ink(&end),
        ink(&start)
    );
}

#[test]
fn swaps_and_scrambles_change_the_glyphs() {
    let s = scene(json!({"content": "I", "size": 0.5,
        "dynamic": {"swap": {"words": ["I", "WWWW"], "every": 1}}}));
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    let a = r.render(0.5, RenderOptions::new(128, 64)).unwrap();
    let b = r.render(1.5, RenderOptions::new(128, 64)).unwrap();
    assert!(ink(&b) > ink(&a) * 3);

    let s = scene(json!({"content": "......", "size": 0.5,
        "dynamic": {"scramble": {"duration": 1, "charset": "M"}}}));
    let mut r = common::renderer(&s).unwrap();
    let busy = r.render(0.0, RenderOptions::new(128, 64)).unwrap();
    let settled = r.render(2.0, RenderOptions::new(128, 64)).unwrap();
    assert!(
        ink(&busy) > ink(&settled) * 2,
        "{} vs {}",
        ink(&busy),
        ink(&settled)
    );
}
