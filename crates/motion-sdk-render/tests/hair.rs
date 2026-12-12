//! Hair (`materials.<id>.hair`, `geometry.hair`): strand grooms drawn as
//! camera-facing ribbons with fibre shading, and soft-edged hair cards
//! (`alpha_to_coverage`) with MSAA or a dither without it; per-strand
//! roughness, light scattered deep inside a groom and soft root occlusion.
#![cfg(feature = "face")]

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 160;
const H: u32 = 160;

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

/// Saves `img` under `$MOTION_SDK_TEST_OUT` (when set) for a look.
fn keep(img: &Image, name: &str) {
    if let Some(dir) = std::env::var_os("MOTION_SDK_TEST_OUT") {
        let dir = Path::new(&dir);
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(format!("{name}.png")), img.encode_png()).unwrap();
    }
}

fn render(scene: Value) -> Option<Image> {
    let v =
        motion_sdk_spec::validate::validate_value(&scene, motion_sdk_spec::validate::Mode::Final);
    assert_eq!(v.report.errors().count(), 0, "{:?}", v.report.issues);
    let scene: Scene = serde_json::from_value(scene).unwrap();
    let mut r = common::renderer(&scene)?;
    let errors = r.load_textures(&scene, Path::new("."));
    assert!(errors.is_empty(), "{errors:?}");
    Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
}

fn lum(p: [u8; 4]) -> f64 {
    0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64
}

/// A sheet of `n` strands hanging 6 cm from y = 0.03 across 4 cm, waved a
/// little in depth (a fraction of a degree, so the highlights stay where
/// the cuticle puts them).
fn sheet(n: usize, seed: u32) -> Value {
    let strands: Vec<Value> = (0..n)
        .map(|i| {
            let x = -0.02 + 0.04 * (i as f32 + 0.5) / n as f32;
            let k = (i as f32 * 2.399).sin() * 0.001;
            let points: Vec<[f32; 3]> = (0..6)
                .map(|j| {
                    let t = j as f32 / 5.0;
                    [
                        x + k * t,
                        0.03 - 0.06 * t,
                        0.0002 * (t * 6.0 + i as f32).sin(),
                    ]
                })
                .collect();
            json!({"points": points})
        })
        .collect();
    json!({"hair": {"strands": strands, "radius": 0.00006, "seed": seed}})
}

fn hair_scene(geometry: Value, hair: Value, light: [f32; 3], msaa: u32, background: &str) -> Value {
    json!({
        "camera": {"position": [0, 0, 0.07], "target": [0, 0, 0], "fov": 40, "near": 0.001},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": msaa},
        "environment": {"background": {"solid": background}, "reflections": "none"},
        "lighting": {"rig": null,
            "lights": {"key": {"directional": {"direction": light, "intensity": 3}}}},
        "materials": {"h": {"color": "#ffffff", "hair": hair}},
        "nodes": {"groom": {"mesh": {"geometry": geometry, "material": "h"}}}
    })
}

/// Pixels that differ from the background colour.
fn covered(img: &Image, bg: [u8; 4]) -> usize {
    (0..H)
        .flat_map(|y| (0..W).map(move |x| (x, y)))
        .filter(|&(x, y)| {
            let p = img.pixel(x, y);
            (0..3).any(|c| (p[c] as i32 - bg[c] as i32).abs() > 3)
        })
        .count()
}

const FRONT: [f32; 3] = [0.0, -0.3, -1.0];

#[test]
fn strands_draw_as_lit_ribbons() {
    let Some(img) = render(hair_scene(
        sheet(600, 1),
        json!({"melanin": 0.35}),
        FRONT,
        4,
        "#000000",
    )) else {
        return;
    };
    keep(&img, "strands");
    // The sheet covers most of the middle of the frame...
    let n = covered(&img, [0, 0, 0, 255]);
    assert!(n > (W * H / 5) as usize, "{n} pixels");
    // ...and nothing outside it.
    for y in 0..H {
        assert_eq!(img.pixel(4, y)[0], 0);
    }
    // Brown hair: more red than blue.
    let mut s = [0.0f64; 3];
    for y in H / 4..3 * H / 4 {
        for x in W / 4..3 * W / 4 {
            let p = img.pixel(x, y);
            for c in 0..3 {
                s[c] += p[c] as f64;
            }
        }
    }
    assert!(s[0] > s[2] * 1.3, "{s:?}");
}

#[test]
fn melanin_darkens_and_redness_warms() {
    let mean = |hair: Value| {
        let img = render(hair_scene(sheet(600, 1), hair.clone(), FRONT, 4, "#000000")).unwrap();
        keep(
            &img,
            &format!(
                "mel{}_red{}",
                hair["melanin"],
                hair.get("redness").map_or(0.4, |r| r.as_f64().unwrap())
            ),
        );
        let mut s = [0.0f64; 3];
        for y in H / 4..3 * H / 4 {
            for x in W / 4..3 * W / 4 {
                let p = img.pixel(x, y);
                for c in 0..3 {
                    s[c] += p[c] as f64;
                }
            }
        }
        s
    };
    if common::renderer(&Scene::default()).is_none() {
        return;
    }
    let blond = mean(json!({"melanin": 0.2, "jitter": 0}));
    let black = mean(json!({"melanin": 0.9, "jitter": 0}));
    assert!(blond[1] > black[1] * 2.0, "{blond:?} {black:?}");
    let red = mean(json!({"melanin": 0.4, "redness": 1.0, "jitter": 0}));
    let ash = mean(json!({"melanin": 0.4, "redness": 0.0, "jitter": 0}));
    assert!(red[0] / red[2] > ash[0] / ash[2] * 1.2, "{red:?} {ash:?}");
}

/// The row (of the middle columns) where the sheet is brightest.
fn highlight_row(img: &Image) -> u32 {
    (H / 8..7 * H / 8)
        .max_by_key(|&y| {
            (W / 3..2 * W / 3)
                .map(|x| lum(img.pixel(x, y)) as u64)
                .sum::<u64>()
        })
        .unwrap()
}

#[test]
fn the_cuticle_tilt_moves_the_highlight() {
    let Some(a) = render(hair_scene(
        sheet(600, 1),
        json!({"melanin": 0.8, "shift": -8, "roughness": 0.2, "jitter": 0}),
        [0.0, 0.0, -1.0],
        4,
        "#000000",
    )) else {
        return;
    };
    let b = render(hair_scene(
        sheet(600, 1),
        json!({"melanin": 0.8, "shift": 8, "roughness": 0.2, "jitter": 0}),
        [0.0, 0.0, -1.0],
        4,
        "#000000",
    ))
    .unwrap();
    keep(&a, "shift_neg");
    keep(&b, "shift_pos");
    let (ra, rb) = (highlight_row(&a), highlight_row(&b));
    assert!(ra.abs_diff(rb) >= 4, "highlight rows {ra} and {rb}");
}

#[test]
fn backlit_hair_glows_coloured() {
    // Light from behind passes through the fibres: blond hair glows warm.
    let mut scene = hair_scene(
        sheet(600, 1),
        json!({"melanin": 0.25, "jitter": 0}),
        [0.0, -0.2, 1.0],
        4,
        "#000000",
    );
    scene["lighting"]["lights"]["key"]["directional"]["intensity"] = json!(0.4);
    let Some(img) = render(scene) else {
        return;
    };
    keep(&img, "backlit");
    let mut s = [0.0f64; 3];
    for y in H / 4..3 * H / 4 {
        for x in W / 4..3 * W / 4 {
            let p = img.pixel(x, y);
            for c in 0..3 {
                s[c] += p[c] as f64;
            }
        }
    }
    let px = (W * H / 4) as f64;
    assert!(s[0] / px > 8.0, "{s:?}");
    assert!(s[0] > s[2] * 1.2, "{s:?}");
}

#[test]
fn dense_grooms_shadow_themselves() {
    // A thick block of strands lit from the side: with self shadowing the
    // far side falls darker than without.
    let mut strands = Vec::new();
    for i in 0..40 {
        for j in 0..12 {
            let x = -0.02 + i as f32 * 0.001;
            let z = -0.006 + j as f32 * 0.001;
            strands.push(json!({"points": [[x, 0.03, z], [x, 0.0, z], [x, -0.03, z]]}));
        }
    }
    let g = json!({"hair": {"strands": strands, "radius": 0.00008, "tip": 1}});
    let side = [1.0, 0.0, 0.0];
    let lit = |hair: Value| {
        let mut s = hair_scene(g.clone(), hair, side, 4, "#000000");
        s["lighting"]["lights"]["key"]["directional"]["cast_shadows"] = json!(true);
        render(s)
    };
    let Some(on) = lit(json!({"melanin": 0.3, "jitter": 0})) else {
        return;
    };
    let off = lit(json!({"melanin": 0.3, "jitter": 0, "self_shadow": 0})).unwrap();
    keep(&on, "self_shadow");
    let mean = |img: &Image, x0: u32, x1: u32| -> f64 {
        (H / 3..2 * H / 3)
            .flat_map(|y| (x0..x1).map(move |x| (x, y)))
            .map(|(x, y)| (lum(img.pixel(x, y)) / 255.0).powf(2.2))
            .sum::<f64>()
            / ((x1 - x0) * H / 3) as f64
    };
    // Light travels along +x: the left of the block is lit, its right is
    // in the block's own shade (in linear light).
    let ratio = |img: &Image| {
        mean(img, W / 2 - 30, W / 2 - 18) / mean(img, W / 2 + 18, W / 2 + 30).max(1e-4)
    };
    assert!(
        ratio(&on) > ratio(&off) * 1.3,
        "{} vs {}",
        ratio(&on),
        ratio(&off)
    );
}

/// A card with alpha falling from 1 at its centre line to 0 at its sides
/// (a lock of hair cards), over a white background.
fn card(msaa: u32, material: Value) -> Option<Image> {
    let (w, h) = (64u32, 8u32);
    let tex = Image {
        width: w,
        height: h,
        data: (0..h)
            .flat_map(|_| {
                (0..w).flat_map(|x| {
                    let a = 1.0 - ((x as f32 + 0.5) / w as f32 - 0.5).abs() * 2.0;
                    [70, 45, 30, (a * 255.0) as u8]
                })
            })
            .collect(),
    };
    let mut m = json!({"color": "#ffffff", "map": {"texture": "lock"}, "roughness": 0.8});
    m.as_object_mut()
        .unwrap()
        .extend(material.as_object().unwrap().clone());
    render(json!({
        "camera": {"position": [0, 0, 1.2], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": msaa},
        "environment": {"background": {"solid": "#ffffff"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {
            "amb": {"ambient": {"color": "#ffffff", "intensity": 0.6}},
            "key": {"directional": {"direction": [0, 0, -1], "intensity": 1}}}},
        "textures": {"lock": {"src": data_uri(&tex)}},
        "materials": {"m": m},
        "nodes": {"card": {"mesh": {"geometry": {"plane": {"size": [0.6, 0.6]}}, "material": "m"}}}
    }))
}

/// Luminance across the middle row.
fn row(img: &Image) -> Vec<f64> {
    (0..W).map(|x| lum(img.pixel(x, H / 2))).collect()
}

#[test]
fn soft_cards_have_soft_edges_without_dark_fringes() {
    let Some(cut) = card(4, json!({"alpha_cutoff": 0.5})) else {
        return;
    };
    let soft = card(4, json!({"alpha_cutoff": 0.5, "alpha_to_coverage": true})).unwrap();
    keep(&cut, "card_cutout");
    keep(&soft, "card_coverage");
    let (c, s) = (row(&cut), row(&soft));
    let inside = s[(W / 2) as usize];
    let between = |r: &[f64]| r.iter().filter(|&&l| l > inside + 8.0 && l < 245.0).count();
    // A hard cut-out jumps from the card to the background; coverage
    // steps through partial samples at each edge.
    assert!(between(&s) >= 2, "{s:?}");
    assert!(
        between(&s) > between(&c),
        "{} vs {}",
        between(&s),
        between(&c)
    );
    // No pixel is darker than the card itself (a dark fringe).
    let darkest = s.iter().cloned().fold(f64::MAX, f64::min);
    assert!(darkest >= inside - 6.0, "fringe {darkest} under {inside}");
    // The soft card keeps the cut-out's width, give or take its ramp.
    let width = |r: &[f64]| r.iter().filter(|&&l| l < 200.0).count() as i64;
    assert!(
        (width(&s) - width(&c)).abs() <= 4,
        "{} vs {}",
        width(&s),
        width(&c)
    );
}

#[test]
fn soft_cards_dither_without_msaa() {
    let Some(soft) = card(1, json!({"alpha_cutoff": 0.5, "alpha_to_coverage": true})) else {
        return;
    };
    keep(&soft, "card_dither");
    // Every pixel is either the card or the background: no blending, so
    // no sorting and no fringe.
    let inside = lum(soft.pixel(W / 2, H / 2));
    let mut mixed = 0;
    for y in H / 4..3 * H / 4 {
        for x in 0..W {
            let l = lum(soft.pixel(x, y));
            if (l - inside).abs() > 6.0 && l < 250.0 {
                mixed += 1;
            }
        }
    }
    assert_eq!(mixed, 0);
}

#[test]
fn hair_cards_take_the_fibre_shading() {
    // Hair on a card: the card's coverage from its map's alpha, the colour
    // from melanin.
    let Some(img) = card(4, json!({"hair": {"melanin": 0.3, "flow": "v"}})) else {
        return;
    };
    keep(&img, "card_hair");
    let mid = img.pixel(W / 2, H / 2);
    assert!(mid[0] > mid[2], "{mid:?}");
    assert!(lum(mid) < 240.0, "{mid:?}");
}

/// Covered pixels, and how many of them `b` draws brighter and darker
/// than `a` by more than 3 levels.
fn changed(a: &Image, b: &Image) -> (usize, usize, usize) {
    let (mut n, mut up, mut down) = (0, 0, 0);
    for (p, q) in a.data.chunks(4).zip(b.data.chunks(4)) {
        let (la, lb) = (lum([p[0], p[1], p[2], 255]), lum([q[0], q[1], q[2], 255]));
        if la > 3.0 {
            n += 1;
            up += usize::from(lb > la + 3.0);
            down += usize::from(lb + 3.0 < la);
        }
    }
    (n, up, down)
}

#[test]
fn roughness_jitter_varies_the_strands() {
    let at = |jitter: f32| {
        render(hair_scene(
            sheet(120, 3),
            json!({"melanin": 0.3, "jitter": 0, "roughness": 0.15, "roughness_jitter": jitter}),
            FRONT,
            4,
            "#000000",
        ))
    };
    let Some(even) = at(0.0) else {
        return;
    };
    let varied = at(0.5).unwrap();
    keep(&varied, "hair_roughness_jitter");
    // Some strands turn glossier, others duller.
    let (n, up, down) = changed(&even, &varied);
    assert!(up + down > n / 15, "{up} + {down} of {n} changed");
    assert!(
        up > n / 200 && down > n / 200,
        "{up} brighter, {down} darker of {n}"
    );
    // Seeded: the same groom renders the same.
    assert_eq!(varied.data, at(0.5).unwrap().data);
}

#[test]
fn multiple_scatter_lifts_light_hair_more_than_dark() {
    let at = |melanin: f32, ms: f32| {
        render(hair_scene(
            sheet(600, 1),
            json!({"melanin": melanin, "multiple_scatter": ms}),
            FRONT,
            4,
            "#000000",
        ))
    };
    let Some(blond) = at(0.15, 0.0) else {
        return;
    };
    let mean = |img: &Image| {
        img.data
            .chunks(4)
            .map(|p| lum([p[0], p[1], p[2], 255]))
            .sum::<f64>()
    };
    let blond_lift = mean(&at(0.15, 1.5).unwrap()) / mean(&blond);
    let dark_lift = mean(&at(0.9, 1.5).unwrap()) / mean(&at(0.9, 0.0).unwrap());
    assert!(blond_lift > 1.1, "blond {blond_lift}");
    assert!(
        blond_lift > dark_lift,
        "blond {blond_lift} vs dark {dark_lift}"
    );
}

#[test]
fn root_occlusion_darkens_the_roots_only() {
    let at = |occ: f32| {
        render(hair_scene(
            sheet(600, 1),
            json!({"melanin": 0.3, "root_occlusion": occ, "root_fade": 0.4}),
            FRONT,
            4,
            "#000000",
        ))
    };
    let Some(bare) = at(0.0) else {
        return;
    };
    let shaded = at(0.8).unwrap();
    keep(&shaded, "hair_root_occlusion");
    let rows = |img: &Image, y0: u32, y1: u32| {
        (y0..y1)
            .flat_map(|y| (W / 4..3 * W / 4).map(move |x| (x, y)))
            .map(|(x, y)| lum(img.pixel(x, y)))
            .sum::<f64>()
    };
    // The sheet runs root (top) to tip (bottom).
    let top = (0..H).find(|&y| rows(&bare, y, y + 1) > 0.0).unwrap();
    let bottom = (0..H).rev().find(|&y| rows(&bare, y, y + 1) > 0.0).unwrap();
    let (rb, rs) = (rows(&bare, top, top + 10), rows(&shaded, top, top + 10));
    let (tb, ts) = (
        rows(&bare, bottom - 20, bottom),
        rows(&shaded, bottom - 20, bottom),
    );
    assert!(rs < rb * 0.75, "roots {rb} -> {rs}");
    assert!((ts / tb - 1.0).abs() < 0.03, "tips {tb} -> {ts}");
    // A soft fade, not a line.
    let step = (top..bottom - 4)
        .step_by(4)
        .map(|y| rows(&shaded, y, y + 4) / rows(&bare, y, y + 4).max(1.0))
        .collect::<Vec<_>>();
    for w in step.windows(2) {
        assert!((w[1] - w[0]).abs() < 0.12, "{step:?}");
    }
}
