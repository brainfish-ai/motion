//! Eyes (`materials.<id>.eye`) and tear films (`materials.<id>.tear`): an
//! iris seen through a refracting cornea, its catchlights, the dished iris
//! lit from the side away from the light, the lids' shade and a tear line
//! that glints without casting a shadow; the cornea's own sharp lobe,
//! catchlights shaped and sized like their sources, warm light under the
//! sclera and the lashes' shadow.
#![cfg(feature = "face")]

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 128;
const H: u32 = 128;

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

fn keep(img: &Image, name: &str) {
    if let Some(dir) = std::env::var_os("MOTION_SDK_TEST_OUT") {
        let dir = Path::new(&dir);
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join(format!("{name}.png")), img.encode_png()).unwrap();
    }
}

/// An eye texture: white sclera, a blue-grey iris of radius 0.25 (UV)
/// with radial fibres, a black pupil of radius 0.09.
fn eye_texture() -> String {
    let n = 128u32;
    let data = (0..n)
        .flat_map(|y| {
            (0..n).flat_map(move |x| {
                let (u, v) = (
                    (x as f32 + 0.5) / n as f32 - 0.5,
                    (y as f32 + 0.5) / n as f32 - 0.5,
                );
                let r = (u * u + v * v).sqrt();
                let fibre = 0.85 + 0.15 * (v.atan2(u) * 40.0).sin();
                if r < 0.09 {
                    [5, 5, 6, 255]
                } else if r < 0.25 {
                    [
                        (70.0 * fibre) as u8,
                        (105.0 * fibre) as u8,
                        (135.0 * fibre) as u8,
                        255,
                    ]
                } else {
                    [232, 226, 220, 255]
                }
            })
        })
        .collect();
    data_uri(&Image {
        width: n,
        height: n,
        data,
    })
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

/// A 2 cm square of eye facing the camera at `camera`, lit along `light`.
fn eye(camera: [f32; 3], material: Value, light: [f32; 3]) -> Option<Image> {
    eye_at(camera, material, light, 3.0)
}

fn eye_at(camera: [f32; 3], material: Value, light: [f32; 3], intensity: f32) -> Option<Image> {
    let mut m = json!({"color": "#ffffff", "map": {"texture": "eye"}, "roughness": 0.4});
    m.as_object_mut()
        .unwrap()
        .extend(material.as_object().unwrap().clone());
    if let Some(iris) = m.pointer_mut("/eye/iris") {
        iris["radius"] = json!(0.25);
    }
    render(json!({
        "camera": {"position": camera, "target": [0, 0, 0], "fov": 40, "near": 0.001},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#606060"}, "reflections": "none"},
        "lighting": {"rig": null,
            "lights": {"key": {"directional": {"direction": light, "intensity": intensity}}}},
        "textures": {"eye": {"src": eye_texture()}},
        "materials": {"m": m},
        "nodes": {"eye": {"mesh": {"geometry": {"plane": {"size": [0.02, 0.02]}}, "material": "m"}}}
    }))
}

fn lum(p: [u8; 4]) -> f64 {
    0.2126 * p[0] as f64 + 0.7152 * p[1] as f64 + 0.0722 * p[2] as f64
}

/// Centroid of the pupil (the darkest pixels near the middle).
fn pupil(img: &Image) -> (f64, f64) {
    let (mut sx, mut sy, mut n) = (0.0, 0.0, 0.0);
    for y in H / 4..3 * H / 4 {
        for x in W / 4..3 * W / 4 {
            if lum(img.pixel(x, y)) < 65.0 {
                sx += x as f64;
                sy += y as f64;
                n += 1.0;
            }
        }
    }
    assert!(n > 10.0, "no pupil");
    (sx / n, sy / n)
}

const KEY: [f32; 3] = [0.3, -0.3, -1.0];

#[test]
fn the_iris_sits_behind_the_cornea() {
    let side = [0.016, 0.0, 0.02];
    let at = |depth: f32| {
        eye(
            side,
            json!({"eye": {"iris": {"depth": depth}, "cornea": {"roughness": 0.3}}}),
            KEY,
        )
    };
    let Some(flat) = at(0.0) else {
        return;
    };
    let deep = at(0.12).unwrap();
    keep(&flat, "eye_flat");
    keep(&deep, "eye_deep");
    let (a, b) = (pupil(&flat), pupil(&deep));
    // Seen from the right, the view bends into the eye and meets the iris
    // further left than where it entered, so a recessed pupil shows to
    // the right of a painted-on one.
    assert!(b.0 > a.0 + 1.5, "pupil {a:?} vs {b:?}");
    // Head-on there is no shift.
    let front = |depth: f32| {
        eye(
            [0.0, 0.0, 0.03],
            json!({"eye": {"iris": {"depth": depth}, "cornea": {"roughness": 0.3}}}),
            KEY,
        )
        .unwrap()
    };
    let (c, d) = (pupil(&front(0.0)), pupil(&front(0.12)));
    assert!(
        (c.0 - d.0).abs() < 0.75 && (c.1 - d.1).abs() < 0.75,
        "{c:?} vs {d:?}"
    );
}

#[test]
fn the_cornea_catches_the_light() {
    let toward = [0.15, -0.15, -1.0];
    let Some(wet) = eyeball(json!({}), toward, 1.0) else {
        return;
    };
    keep(&wet, "eye_catchlight");
    let all = || (0..H).flat_map(|y| (0..W).map(move |x| (x, y)));
    let peak = all().map(|(x, y)| lum(wet.pixel(x, y))).fold(0.0, f64::max);
    let white = lum(wet.pixel(W / 2 - 12, H / 2 + 12));
    assert!(peak > white + 50.0, "catchlight {peak} over {white}");
    // A small bright point, not a sheen over the eye.
    let ball = all().filter(|&(x, y)| lum(wet.pixel(x, y)) > 8.0).count();
    let bright = all()
        .filter(|&(x, y)| lum(wet.pixel(x, y)) > white + 25.0)
        .count();
    assert!(
        bright > 0 && bright * 50 < ball,
        "{bright} bright of {ball}"
    );
    // A rougher cornea spreads it wider and dimmer.
    let dull = eyeball(json!({"cornea": {"roughness": 0.25}}), toward, 1.0).unwrap();
    let dull_peak = all()
        .map(|(x, y)| lum(dull.pixel(x, y)))
        .fold(0.0, f64::max);
    assert!(dull_peak < peak - 5.0, "{dull_peak} vs {peak}");
}

/// Mean luminance of the iris (its blue pixels) left and right of the
/// pupil, leaving out the pupil.
fn iris_sides(img: &Image) -> (f64, f64) {
    let (cx, _) = pupil(img);
    let (mut l, mut nl, mut r, mut nr) = (0.0, 0.0, 0.0, 0.0);
    for y in H / 4..3 * H / 4 {
        for x in W / 4..3 * W / 4 {
            let p = img.pixel(x, y);
            let v = lum(p);
            if v < 65.0 || (p[2] as i32) < p[0] as i32 + 20 {
                continue;
            }
            if (x as f64) < cx {
                l += v;
                nl += 1.0;
            } else {
                r += v;
                nr += 1.0;
            }
        }
    }
    assert!(nl > 4.0 && nr > 4.0, "no iris");
    (l / nl, r / nr)
}

#[test]
fn the_dished_iris_lights_away_from_the_light() {
    // Light from the left (travelling +x): a dished iris catches it on
    // the far, right side of its bowl.
    let from_left = [0.8, 0.0, -1.0];
    let at = |concavity: f32| {
        eye(
            [0.0, 0.0, 0.03],
            json!({"eye": {"iris": {"concavity": concavity, "depth": 0.0}, "cornea": {"roughness": 0.4}}}),
            from_left,
        )
    };
    let Some(flat) = at(0.0) else {
        return;
    };
    let dished = at(1.0).unwrap();
    keep(&dished, "eye_dished");
    let (fl, fr) = iris_sides(&flat);
    let (dl, dr) = iris_sides(&dished);
    assert!(
        dr / dl > (fr / fl) * 1.1,
        "flat {fl}/{fr}, dished {dl}/{dr}"
    );
}

/// A 2.4 cm white eyeball (`eye` its eye block) lit along `light`.
fn eyeball(eye: Value, light: [f32; 3], intensity: f32) -> Option<Image> {
    eyeball_lit(
        eye,
        json!({"key": {"directional": {"direction": light, "intensity": intensity}}}),
        [235, 232, 228],
    )
}

/// A 2.4 cm eyeball of colour `rgb` (`eye` its eye block) under `lights`.
fn eyeball_lit(eye: Value, lights: Value, rgb: [u8; 3]) -> Option<Image> {
    let white = {
        let img = Image {
            width: 4,
            height: 4,
            data: (0..16)
                .flat_map(|_| [rgb[0], rgb[1], rgb[2], 255])
                .collect(),
        };
        data_uri(&img)
    };
    render(json!({
        "camera": {"position": [0, 0, 0.035], "target": [0, 0, 0], "fov": 40, "near": 0.001},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": lights},
        "textures": {"white": {"src": white}},
        "materials": {"m": {"color": "#ffffff", "map": {"texture": "white"}, "eye": eye}},
        "nodes": {"ball": {"mesh": {"geometry": {"sphere": {"radius": 0.012, "segments": 64}}, "material": "m"}}}
    }))
}

/// Mean linear luminance (0..1) of a band of rows around `y`, over the
/// middle columns.
fn row_band(img: &Image, y: u32) -> f64 {
    let lin = |c: u8| (c as f64 / 255.0).powf(2.2);
    let mut s = 0.0;
    for yy in y - 2..=y + 2 {
        for x in W / 2 - 6..W / 2 + 6 {
            let p = img.pixel(x, yy);
            s += 0.2126 * lin(p[0]) + 0.7152 * lin(p[1]) + 0.0722 * lin(p[2]);
        }
    }
    s / 60.0
}

#[test]
fn the_lids_shade_the_top_of_the_eye() {
    let front = [0.0, 0.0, -1.0];
    let Some(open) = eyeball(json!({"lid": {"occlusion": 0, "lower": 0}}), front, 2.0) else {
        return;
    };
    let shaded = eyeball(json!({"lid": {"occlusion": 0.3}}), front, 2.0).unwrap();
    keep(&shaded, "eye_lid");
    // Rows across the ball's upper part (screen y grows downward), a
    // fifth of its radius in from its top edge.
    let edge = (0..H / 2)
        .find(|&y| lum(open.pixel(W / 2, y)) > 8.0)
        .unwrap();
    let top = edge + (H / 2 - edge) / 5 + 2;
    let mid = H / 2;
    let ratio = |img: &Image| row_band(img, top) / row_band(img, mid);
    let (o, s) = (ratio(&open), ratio(&shaded));
    assert!(s < o * 0.82, "open {o}, shaded {s}");
    assert!(s > o * 0.6, "too dark: open {o}, shaded {s}");
    // No band or halo: brightness falls smoothly from the middle up.
    let mut last = row_band(&shaded, mid);
    for y in (top..mid).rev().step_by(3) {
        let b = row_band(&shaded, y);
        assert!(
            b <= last * 1.03,
            "brightens toward the lid at row {y}: {b} after {last}"
        );
        last = b;
    }
}

/// A tear line: a 2 cm by 2 mm strip, `tear` on a dark material, over a
/// white floor that takes the key light's shadow.
fn tear_scene(tear: Option<Value>) -> Value {
    let mut nodes = json!({
        "floor": {"transform": {"position": [0, 0, -0.01]},
            "mesh": {"geometry": {"plane": {"size": [0.1, 0.1]}}, "material": "floor"}}
    });
    if tear.is_some() {
        nodes["tear"] =
            json!({"mesh": {"geometry": {"plane": {"size": [0.02, 0.003]}}, "material": "tear"}});
    }
    json!({
        "camera": {"position": [0, 0, 0.04], "target": [0, 0, 0], "fov": 40, "near": 0.001},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null,
            "lights": {"key": {"directional": {"direction": [0.0, -0.05, -1.0], "intensity": 2, "cast_shadows": true}}}},
        "materials": {
            "floor": {"color": "#808080", "roughness": 0.9},
            "tear": {"color": "#808080", "tear": tear.unwrap_or(json!({}))}
        },
        "nodes": nodes
    })
}

#[test]
fn tear_lines_glint_fade_and_cast_no_shadow() {
    let Some(bare) = render(tear_scene(None)) else {
        return;
    };
    let wet = render(tear_scene(Some(json!({})))).unwrap();
    keep(&wet, "tear");
    let column = |img: &Image| -> Vec<f64> { (0..H).map(|y| lum(img.pixel(W / 2, y))).collect() };
    let (b, w) = (column(&bare), column(&wet));
    // The film glints...
    let glint = (0..H as usize).map(|y| w[y] - b[y]).fold(0.0, f64::max);
    assert!(glint > 15.0, "glint {glint}");
    // ...and fades out toward its long edges: a broad lobe that covers
    // the strip shows the fade alone.
    let soft = |fade: f32| {
        let img = render(tear_scene(Some(
            json!({"roughness": 0.3, "f0": 0.2, "fade": fade}),
        )))
        .unwrap();
        column(&img)
            .iter()
            .zip(&b)
            .map(|(a, b)| a - b)
            .collect::<Vec<f64>>()
    };
    let (hard, faded) = (soft(0.0), soft(0.5));
    let rows: Vec<usize> = (0..H as usize).filter(|&y| hard[y] > 2.0).collect();
    assert!(rows.len() >= 4, "strip rows {rows:?}");
    let (first, last) = (rows[0], rows[rows.len() - 1]);
    let mid = (first + last) / 2;
    for y in [first, last] {
        assert!(
            faded[y] < hard[y] * 0.6,
            "row {y}: {} vs {}",
            faded[y],
            hard[y]
        );
    }
    assert!(
        faded[mid] > hard[mid] * 0.7,
        "middle: {} vs {}",
        faded[mid],
        hard[mid]
    );
    // The floor just beside the strip is lit as without it: no shadow.
    for dy in [6, 8, 10] {
        let (a, c) = (b[(H / 2 + dy) as usize], w[(H / 2 + dy) as usize]);
        assert!((a - c).abs() < 3.0, "row +{dy}: {a} vs {c}");
    }
}

#[test]
fn the_coat_lobe_sharpens_the_catchlight_over_the_iris() {
    // A small, dim source, so neither highlight clips.
    let at = |coat: Option<f32>| {
        let mut cornea = json!({"roughness": 0.25, "light_size": 0.06});
        if let Some(c) = coat {
            cornea["coat_roughness"] = json!(c);
        }
        eye_at(
            [0.0, 0.0, 0.03],
            json!({"eye": {"cornea": cornea}}),
            KEY,
            0.5,
        )
    };
    let Some(soft) = at(None) else {
        return;
    };
    let coat = at(Some(0.015)).unwrap();
    keep(&coat, "eye_coat");
    // Over the iris, inside the square of eye.
    let iris =
        || (H / 2 - 16..H / 2 + 16).flat_map(|y| (W / 2 - 16..W / 2 + 16).map(move |x| (x, y)));
    let peak = |img: &Image| {
        iris()
            .map(|(x, y)| lum(img.pixel(x, y)))
            .fold(0.0, f64::max)
    };
    assert!(
        peak(&coat) > peak(&soft) * 1.4,
        "{} vs {}",
        peak(&coat),
        peak(&soft)
    );
    // The white, away from the cornea, is untouched.
    for (x, y) in [(6, 6), (W - 6, H - 6), (6, H - 6)] {
        let (a, b) = (lum(soft.pixel(x, y)), lum(coat.pixel(x, y)));
        assert!((a - b).abs() <= 1.0, "({x}, {y}): {a} vs {b}");
    }
}

/// Bounding box (width, height) of the brightest pixel's patch: the
/// pixels joined to it at least half as bright.
fn bright_box(img: &Image) -> (u32, u32) {
    let all = || (0..H).flat_map(|y| (0..W).map(move |x| (x, y)));
    let start = all()
        .max_by(|a, b| lum(img.pixel(a.0, a.1)).total_cmp(&lum(img.pixel(b.0, b.1))))
        .unwrap();
    let peak = lum(img.pixel(start.0, start.1));
    assert!(peak > 30.0, "no catchlight: {peak}");
    let mut seen = vec![false; (W * H) as usize];
    let mut stack = vec![start];
    let (mut x0, mut x1, mut y0, mut y1) = (W, 0, H, 0);
    while let Some((x, y)) = stack.pop() {
        let i = (y * W + x) as usize;
        if seen[i] || lum(img.pixel(x, y)) < peak * 0.5 {
            continue;
        }
        seen[i] = true;
        x0 = x0.min(x);
        x1 = x1.max(x);
        y0 = y0.min(y);
        y1 = y1.max(y);
        if x > 0 {
            stack.push((x - 1, y));
        }
        if y > 0 {
            stack.push((x, y - 1));
        }
        if x + 1 < W {
            stack.push((x + 1, y));
        }
        if y + 1 < H {
            stack.push((x, y + 1));
        }
    }
    (x1 - x0 + 1, y1 - y0 + 1)
}

#[test]
fn shaped_catchlights_mirror_their_sources() {
    // A dark eyeball, so the highlight is all there is, under a source
    // 30 cm away, up and to the right.
    let at = |shape: &str, extent: [f32; 2]| {
        eyeball_lit(
            json!({"cornea": {"roughness": 0.02, "catchlight_shape": shape, "light_extent": extent}}),
            json!({"key": {"point": {"position": [0.06, 0.05, 0.3], "intensity": 8}}}),
            [8, 8, 8],
        )
    };
    let Some(wide) = at("rect", [0.4, 0.1]) else {
        return;
    };
    let tall = at("rect", [0.1, 0.4]).unwrap();
    keep(&wide, "eye_catchlight_wide");
    keep(&tall, "eye_catchlight_tall");
    let (ww, wh) = bright_box(&wide);
    let (tw, th) = bright_box(&tall);
    assert!(ww as f64 > wh as f64 * 1.6, "wide softbox {ww}x{wh}");
    assert!(th as f64 > tw as f64 * 1.6, "tall softbox {tw}x{th}");
    // A bigger source makes a bigger catchlight: sized from the light's
    // extent and distance.
    let small = at("round", [0.1, 0.1]).unwrap();
    let big = at("round", [0.3, 0.3]).unwrap();
    keep(&big, "eye_catchlight_round");
    let (sw, sh) = bright_box(&small);
    let (bw, bh) = bright_box(&big);
    assert!(bw > sw + 2 && bh > sh + 2, "{sw}x{sh} vs {bw}x{bh}");
    let (rw, rh) = (bw as f64, bh as f64);
    assert!(rw / rh < 1.5 && rh / rw < 1.5, "round {bw}x{bh}");
}

#[test]
fn the_sclera_carries_warm_light_past_the_terminator() {
    // Light from the left: the terminator runs down the middle.
    let from_left = [1.0, 0.0, 0.0];
    let at = |sclera: Option<Value>| {
        let mut e = json!({"lid": {"occlusion": 0, "lower": 0}});
        if let Some(s) = sclera {
            e["sclera"] = s;
        }
        eyeball(e, from_left, 2.0)
    };
    let Some(plain) = at(None) else {
        return;
    };
    let warm = at(Some(json!({"scatter": 1, "radius": 1}))).unwrap();
    keep(&warm, "eye_sclera");
    keep(&plain, "eye_sclera_plain");
    let sum = |img: &Image, x0: u32, x1: u32| {
        let mut s = [0.0f64; 3];
        for y in H / 2 - 8..H / 2 + 8 {
            for x in x0..x1 {
                let p = img.pixel(x, y);
                for c in 0..3 {
                    s[c] += p[c] as f64;
                }
            }
        }
        s
    };
    // Just past the terminator: brighter, and warmer.
    let (p, w) = (
        sum(&plain, W / 2 + 2, W / 2 + 10),
        sum(&warm, W / 2 + 2, W / 2 + 10),
    );
    assert!(w[0] > p[0] * 1.15, "red {p:?} -> {w:?}");
    assert!(
        w[0] / w[2].max(1.0) > p[0] / p[2].max(1.0) * 1.05,
        "{p:?} -> {w:?}"
    );
    // Facing the light, little changes.
    let (pl, wl) = (sum(&plain, W / 4, W / 4 + 8), sum(&warm, W / 4, W / 4 + 8));
    assert!((wl[1] / pl[1] - 1.0).abs() < 0.12, "{pl:?} vs {wl:?}");
}

#[test]
fn lashes_shade_a_band_under_the_lid() {
    let front = [0.0, 0.0, -1.0];
    let at = |lash: f32| {
        eyeball(
            json!({"lid": {"occlusion": 0, "lower": 0, "lash": lash}}),
            front,
            2.0,
        )
    };
    let Some(bare) = at(0.0) else {
        return;
    };
    let lashed = at(0.6).unwrap();
    keep(&lashed, "eye_lash");
    let edge = (0..H / 2)
        .find(|&y| lum(bare.pixel(W / 2, y)) > 8.0)
        .unwrap();
    let r = (H / 2 - edge) as f64;
    // The lid line (`from`) is the eyeball's equator by default: the band
    // sits just under it, and the lower half of the eye keeps its light.
    let row = |ny: f64| (H as f64 / 2.0 - ny * r) as u32;
    let (b, l) = (row_band(&bare, row(-0.05)), row_band(&lashed, row(-0.05)));
    assert!(l < b * 0.9, "lash band {b} -> {l}");
    let (bm, lm) = (row_band(&bare, row(-0.7)), row_band(&lashed, row(-0.7)));
    assert!((lm / bm - 1.0).abs() < 0.02, "below {bm} vs {lm}");
    // A soft penumbra, no hard line: the shade changes gently row to row.
    let shade = |y: u32| row_band(&lashed, y) / row_band(&bare, y);
    let mut last = shade(row(-0.7));
    for y in (edge + 4..row(-0.7)).rev().step_by(2) {
        let v = shade(y);
        assert!(
            (v - last).abs() < 0.1,
            "hard edge at row {y}: {v} after {last}"
        );
        last = v;
    }
}
