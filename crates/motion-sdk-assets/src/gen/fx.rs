//! Practical light props (lanterns, candles) that carry their own point
//! light, and weather presets that set the node's `weather`.

use serde_json::json;

use super::{glow, mat, Output, Params};
use crate::math::*;

fn flame(m: &mut crate::mesh::Mesh, base: [f64; 3], h: f64, segs: usize) {
    let r = h * 0.28;
    let profile: Vec<(f64, f64)> = (0..=8)
        .map(|i| {
            let t = i as f64 / 8.0;
            // Teardrop: round bottom, pointed tip.
            let w = sin(PI * pow(t, 0.7)) * pow(1.0 - t, 0.35);
            (r * w, h * t)
        })
        .collect();
    m.lathe("flame", &Xf::at(base), &profile, segs);
}

pub fn lantern(p: &Params) -> Output {
    let style = p.s("style", "iron");
    let warm = p.s("light", "#ffb45a");
    let intensity = p.f("intensity", 1.6);
    let segs = p.seg(16);
    let mut o = Output::model();
    match style.as_str() {
        "paper" => {
            let r = p.f("radius", 0.22);
            let h = r * 1.7;
            o.slot_tint("paper", glow("#ffe0b0", &p.s("color", "#ff7a3a"), 1.6))
                .slot("frame", mat("#2a1d14", 0.7, 0.0));
            let m = &mut o.mesh;
            let ribs = p.count(10);
            let profile: Vec<(f64, f64)> = (0..=ribs)
                .map(|i| {
                    let t = i as f64 / ribs as f64;
                    let w = 0.18 + 0.82 * sin(PI * t);
                    (r * w, h * t)
                })
                .collect();
            m.lathe("paper", &Xf::at([0.0, 0.0, 0.0]), &profile, segs);
            for y in [0.0, h] {
                m.cylinder(
                    "frame",
                    &Xf::at([0.0, y - 0.012, 0.0]),
                    r * 0.2,
                    r * 0.2,
                    0.024,
                    segs,
                );
            }
            m.rod("frame", [0.0, h, 0.0], [0.0, h + 0.18, 0.0], 0.004, 6);
            m.torus(
                "frame",
                &Xf::at([0.0, h + 0.2, 0.0]).of(&Xf::rot_x(90.0)),
                0.02,
                0.004,
                12,
                6,
            );
            o.point_light(&warm, intensity * 0.8, [0.0, h * 0.5, 0.0], 6.0);
        }
        _ => {
            let w = p.f("width", 0.16);
            let h = w * 1.6;
            o.slot("iron", mat("#1d1f22", 0.5, 0.7))
                .slot("glass", json!({ "color": "#fff3dc", "roughness": 0.05, "metalness": 0.0, "opacity": 0.35, "emissive": warm, "emissive_intensity": 0.6 }))
                .slot("wax", mat("#f1e7d2", 0.6, 0.0))
                .slot("flame", glow("#fff2c8", "#ffb347", 6.0));
            let m = &mut o.mesh;
            let base = 0.03;
            m.slab("iron", [0.0, 0.0, 0.0], [w, base, w]);
            let (gy0, gy1) = (base, base + h);
            m.slab("glass", [0.0, gy0, 0.0], [w * 0.86, h, w * 0.86]);
            let k = w * 0.47;
            for (x, z) in [(-k, -k), (k, -k), (k, k), (-k, k)] {
                m.block("iron", [x, (gy0 + gy1) * 0.5, z], [0.012, h, 0.012]);
            }
            m.slab("iron", [0.0, gy1, 0.0], [w * 1.04, 0.015, w * 1.04]);
            m.cylinder(
                "iron",
                &Xf::at([0.0, gy1 + 0.015, 0.0]),
                w * 0.6,
                w * 0.08,
                w * 0.45,
                4,
            );
            m.torus(
                "iron",
                &Xf::at([0.0, gy1 + 0.015 + w * 0.45 + w * 0.32, 0.0]).of(&Xf::rot_x(90.0)),
                w * 0.3,
                0.006,
                segs,
                6,
            );
            let ch = h * 0.42;
            m.cylinder(
                "wax",
                &Xf::at([0.0, base, 0.0]),
                w * 0.17,
                w * 0.16,
                ch,
                segs,
            );
            flame(m, [0.0, base + ch + 0.004, 0.0], w * 0.32, segs);
            o.point_light(&warm, intensity, [0.0, base + ch + w * 0.15, 0.0], 7.0);
        }
    }
    o
}

pub fn candle(p: &Params) -> Output {
    let count = p.count(p.u("count", 1) as usize).max(1);
    let holder = p.s("holder", "dish");
    let warm = p.s("light", "#ffae55");
    let segs = p.seg(16);
    let mut o = Output::model();
    o.slot_tint("wax", mat(&p.s("color", "#f3ead8"), 0.55, 0.0))
        .slot("wick", mat("#1a1612", 0.9, 0.0))
        .slot("flame", glow("#fff2c8", "#ffb347", 6.0))
        .slot("holder", mat("#a8834a", 0.35, 0.85));
    let mut lights = Vec::new();
    let m = &mut o.mesh;
    let mut rng = p.rng();
    let base_h = match holder.as_str() {
        "none" => 0.0,
        "stick" => 0.14,
        _ => 0.016,
    };
    match holder.as_str() {
        "stick" => {
            m.lathe(
                "holder",
                &Xf::IDENTITY,
                &[
                    (0.0, 0.0),
                    (0.055, 0.0),
                    (0.055, 0.008),
                    (0.02, 0.03),
                    (0.012, 0.1),
                    (0.022, 0.12),
                    (0.03, 0.135),
                    (0.03, 0.14),
                    (0.0, 0.14),
                ],
                segs,
            );
        }
        "none" => {}
        _ => {
            let r = if count > 1 { 0.16 } else { 0.07 };
            m.lathe(
                "holder",
                &Xf::IDENTITY,
                &[
                    (0.0, 0.0),
                    (r * 0.8, 0.0),
                    (r, 0.012),
                    (r * 1.02, 0.016),
                    (0.0, 0.016),
                ],
                segs,
            );
        }
    }
    for i in 0..count {
        let (x, z, h, r) = if count == 1 {
            (0.0, 0.0, p.f("height", 0.16), p.f("radius", 0.025))
        } else {
            let a = TAU * i as f64 / count as f64 + rng.jitter(0.3);
            let d = if i == 0 { 0.0 } else { 0.09 };
            let a = if i == 0 { 0.0 } else { a };
            (
                d * sin(a),
                d * cos(a),
                rng.range(0.07, 0.2),
                rng.range(0.022, 0.034),
            )
        };
        let y = base_h;
        // Wax with a slightly sunken, melted top.
        m.lathe(
            "wax",
            &Xf::at([x, y, z]),
            &[
                (0.0, 0.0),
                (r, 0.0),
                (r, h * 0.96),
                (r * 0.93, h),
                (r * 0.6, h * 0.985),
                (0.0, h * 0.975),
            ],
            segs,
        );
        let wy = y + h * 0.975;
        m.rod("wick", [x, wy, z], [x + 0.001, wy + 0.012, z], 0.0015, 5);
        flame(m, [x, wy + 0.008, z], 0.035, segs);
        if i == 0 {
            lights.push(wy + 0.03);
        }
    }
    for y in lights {
        o.point_light(
            &warm,
            p.f("intensity", 0.9) * (count as f64).sqrt(),
            [0.0, y, 0.0],
            4.0,
        );
    }
    o
}

pub fn weather(p: &Params) -> Output {
    let preset = p.s("preset", "rain");
    let area = p.f("area", 24.0);
    let mut o = Output::default();
    let w = match preset.as_str() {
        "drizzle" => {
            json!({ "rain": { "intensity": 0.25, "area": [area, area], "wet": 0.5, "wind": [0.3, 0.0, 0.0] } })
        }
        "storm" => {
            json!({ "rain": { "intensity": 2.0, "area": [area, area], "wet": 1.0, "wind": [3.5, 0.0, 1.0] } })
        }
        "snow" => {
            json!({ "snow": { "intensity": 1.0, "area": [area, area], "wind": [0.4, 0.0, 0.2] } })
        }
        "blizzard" => {
            json!({ "snow": { "intensity": 2.0, "area": [area, area], "wind": [4.0, 0.0, 1.5] } })
        }
        "mist" => {
            json!({ "fog": { "intensity": 1.0, "area": [area, area], "color": p.s("color", "#a8b4c8") } })
        }
        _ => {
            json!({ "rain": { "intensity": 1.0, "area": [area, area], "wet": 0.8, "wind": [0.8, 0.0, 0.3] } })
        }
    };
    o.weather = Some(w);
    o
}
