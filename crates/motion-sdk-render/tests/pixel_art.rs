//! `post.pixel_art`: low-resolution rendering drawn as crisp squares, with
//! palette snapping, ordered dither and silhouette outlines.

mod common;

use std::collections::BTreeSet;
use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 96;
const H: u32 = 64;

fn render_at(v: Value, w: u32, h: u32) -> Option<Image> {
    let scene: Scene = serde_json::from_value(v).unwrap();
    let mut r = common::renderer(&scene)?;
    Some(r.render(0.0, RenderOptions::new(w, h)).unwrap())
}

fn render(v: Value) -> Option<Image> {
    render_at(v, W, H)
}

/// A lit sphere on a dark gradient, with `pixel_art` as given.
fn stage(pixel_art: Value) -> Value {
    json!({
        "camera": {"position": [0, 0, 5], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "tone_mapping": "none", "msaa": 1, "pixel_art": pixel_art},
        "environment": {"background": {"solid": "#101820"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {"key": {"directional": {"direction": [-0.6, -0.5, -1], "intensity": 3}}}},
        "materials": {"m": {"color": "#d0a060", "roughness": 0.6}},
        "nodes": {"obj": {"mesh": {"geometry": {"sphere": {"radius": 1.4}}, "material": "m"}}}
    })
}

fn colors(img: &Image) -> BTreeSet<[u8; 3]> {
    let mut set = BTreeSet::new();
    for y in 0..img.height {
        for x in 0..img.width {
            let p = img.pixel(x, y);
            set.insert([p[0], p[1], p[2]]);
        }
    }
    set
}

fn close(a: [u8; 3], b: [u8; 3]) -> bool {
    a.iter().zip(&b).all(|(x, y)| x.abs_diff(*y) <= 1)
}

fn hex(c: &str) -> [u8; 3] {
    let v = u32::from_str_radix(c.trim_start_matches('#'), 16).unwrap();
    [(v >> 16) as u8, (v >> 8) as u8, v as u8]
}

#[test]
fn art_pixels_are_uniform_squares() {
    let Some(img) = render(stage(json!({"size": 4, "levels": 6}))) else {
        return;
    };
    for by in 0..H / 4 {
        for bx in 0..W / 4 {
            let first = img.pixel(bx * 4, by * 4);
            for y in 0..4 {
                for x in 0..4 {
                    assert_eq!(
                        img.pixel(bx * 4 + x, by * 4 + y),
                        first,
                        "block ({bx},{by}) is not one colour"
                    );
                }
            }
        }
    }
    // The scene is not flat: the sphere shades through several steps.
    assert!(colors(&img).len() > 3);
}

#[test]
fn colours_snap_to_the_palette() {
    let palette = ["#101820", "#d0a060", "#604020", "#f0e0c0", "#000000"];
    let Some(img) = render(stage(json!({"size": 2, "palette": palette}))) else {
        return;
    };
    let allowed: Vec<[u8; 3]> = palette.iter().map(|c| hex(c)).collect();
    let used = colors(&img);
    for c in &used {
        assert!(
            allowed.iter().any(|a| close(*a, *c)),
            "{c:?} is not in the palette"
        );
    }
    // The background and the lit sphere both show.
    assert!(used.len() >= 3, "{used:?}");
}

#[test]
fn levels_limit_each_channel() {
    let Some(img) = render(stage(json!({"size": 2, "levels": 3}))) else {
        return;
    };
    let mut per_channel = [BTreeSet::new(), BTreeSet::new(), BTreeSet::new()];
    for c in colors(&img) {
        for i in 0..3 {
            per_channel[i].insert(c[i]);
        }
    }
    assert!(per_channel.iter().all(|s| s.len() <= 3), "{per_channel:?}");
}

#[test]
fn dither_mixes_the_two_nearest_steps() {
    // Two levels turn the shaded sphere into black and white. Without
    // dither the terminator is a hard line; with it the mid tones mix.
    let hard = render(stage(
        json!({"size": 1, "supersample": 1, "levels": 2, "dither": 0}),
    ))
    .unwrap();
    let dith = render(stage(
        json!({"size": 1, "supersample": 1, "levels": 2, "dither": 1}),
    ))
    .unwrap();
    let transitions = |img: &Image| {
        let mut n = 0;
        for y in 0..img.height {
            for x in 1..img.width {
                if img.pixel(x, y) != img.pixel(x - 1, y) {
                    n += 1;
                }
            }
        }
        n
    };
    assert!(
        transitions(&dith) > transitions(&hard) * 2,
        "dither {} vs hard {}",
        transitions(&dith),
        transitions(&hard)
    );
}

#[test]
fn outline_darkens_silhouette_pixels_only() {
    let Some(plain) = render(stage(json!({"size": 4, "outline": 0}))) else {
        return;
    };
    let inked = render(stage(json!({"size": 4, "outline": 1}))).unwrap();
    let luma = |p: [u8; 4]| p[0] as u32 + p[1] as u32 + p[2] as u32;
    let (mut darker, mut other) = (0, 0);
    for y in 0..H {
        for x in 0..W {
            let (a, b) = (plain.pixel(x, y), inked.pixel(x, y));
            if luma(b) < luma(a) {
                darker += 1;
            } else if b != a && luma(a) > 3 * 40 {
                // Only near-black pixels may brighten: the ink keeps a
                // minimum brightness so it still shows on a dark ground.
                other += 1;
            }
        }
    }
    assert!(darker > 0, "no outline drawn");
    assert_eq!(other, 0, "outline only darkens (or lifts near-black ink)");
    // A ring of art pixels, not the whole disc.
    assert!(darker < (W * H) / 4, "{darker} pixels darkened");
    // The frame centre is interior, so it keeps its colour.
    assert_eq!(plain.pixel(W / 2, H / 2), inked.pixel(W / 2, H / 2));
}

#[test]
fn the_pass_is_off_without_pixel_art() {
    let mut off = stage(json!({}));
    off["post"].as_object_mut().unwrap().remove("pixel_art");
    let Some(plain) = render(off) else {
        return;
    };
    // Not blocky: neighbouring pixels differ inside a 4x4 cell.
    let mut varied = false;
    for y in 0..H {
        for x in 0..W - 1 {
            if x / 4 == (x + 1) / 4 && plain.pixel(x, y) != plain.pixel(x + 1, y) {
                varied = true;
            }
        }
    }
    assert!(varied);
}

#[test]
fn resizing_keeps_the_pass_working() {
    let scene: Scene = serde_json::from_value(stage(json!({"size": 4, "levels": 4}))).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let a = r.render(0.0, RenderOptions::new(96, 64)).unwrap();
    let b = r.render(0.0, RenderOptions::new(160, 96)).unwrap();
    let c = r.render(0.0, RenderOptions::new(96, 64)).unwrap();
    assert_eq!((b.width, b.height), (160, 96));
    assert_eq!(a.data, c.data, "same size renders the same pixels");
    // 160 / 4 = 40 art pixels across: blocks stay 4 wide.
    for x in 0..8u32 {
        assert_eq!(b.pixel(x * 4, 40), b.pixel(x * 4 + 3, 40));
    }
}

#[test]
fn supersampled_vote_keeps_borders_in_palette() {
    // With the vote, a border pixel takes one of the two palette colours
    // it straddles; averaging first would land on a third.
    let palette = ["#000000", "#ffffff"];
    let Some(img) = render(stage(
        json!({"size": 4, "supersample": 3, "palette": palette, "vote": true}),
    )) else {
        return;
    };
    for c in colors(&img) {
        assert!(
            close(c, [0, 0, 0]) || close(c, [255, 255, 255]),
            "{c:?} is a third colour"
        );
    }
}

#[test]
fn docs_example_matches_its_golden() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let json = std::fs::read_to_string(root.join("apps/docs/examples/pixel-art.json")).unwrap();
    let scene: Scene = serde_json::from_str(&json).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let actual = r.render(0.0, RenderOptions::new(320, 200)).unwrap();
    let golden_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/golden/pixel-art.png");
    if std::env::var_os("UPDATE_GOLDEN").is_some() || !golden_path.exists() {
        actual.save_png(&golden_path).unwrap();
        eprintln!("wrote {}", golden_path.display());
        return;
    }
    let golden = Image::load_png(&golden_path).unwrap();
    let diff = actual.diff(&golden).expect("same size as golden");
    // Palette snapping turns tiny rasterizer differences into whole-colour
    // flips on a few art pixels, so the outlier budget is wider than the
    // other goldens'.
    assert!(
        diff.mean <= 3.0 && diff.outliers <= 0.03,
        "pixel-art golden: {diff:?}"
    );
}
