//! Building parts: modular facades, doors, windows, roofs, bridges, fences
//! and stairs.

use serde_json::{json, Value};

use super::{glow, mat, mat_surface, Output, Params};
use crate::math::*;
use crate::mesh::Mesh;

fn iron() -> Value {
    mat_surface("#1d2124", 0.45, 0.6, "noise", 0.25)
}

fn glass(lit: bool) -> Value {
    if lit {
        glow("#ffe2b0", "#ffb257", 2.2)
    } else {
        json!({"color": "#1d2833", "roughness": 0.04, "metalness": 0.35, "clearcoat": 1.0})
    }
}

/// Window glass with a room behind it: see-through, so the `room` picture
/// shows (dimmed by day, glowing when `lit`).
fn pane(lit: bool) -> Value {
    if lit {
        json!({"color": "#2a2a2c", "roughness": 0.04, "metalness": 0.3, "clearcoat": 1.0, "opacity": 0.3})
    } else {
        json!({"color": "#1d2833", "roughness": 0.03, "metalness": 0.3, "clearcoat": 1.0, "opacity": 0.62})
    }
}

/// The picture behind the glass (`materials/window-rooms` or
/// `materials/shop-interiors`), lit from inside at night.
fn room(lit: bool) -> Value {
    if lit {
        json!({"color": "#ffffff", "roughness": 0.9, "metalness": 0.0, "emissive": "#ffe1b8", "emissive_intensity": 0.7, "emissive_map": {"texture": "albedo"}})
    } else {
        json!({"color": "#ffffff", "roughness": 0.9, "metalness": 0.0})
    }
}

/// Lit rooms on the `materials/window-rooms` sheet, cropped inside their
/// own glazing bars.
const ROOMS: [[f64; 4]; 2] = [[0.34, 0.05, 0.65, 0.43], [0.34, 0.52, 0.6, 0.93]];

/// A flat picture facing +z over `rect` at `z`, showing `[u0, v0, u1, v1]`
/// of its sheet.
fn picture(
    m: &mut Mesh,
    slot: &str,
    [x0, y0, x1, y1]: [f64; 4],
    z: f64,
    [u0, v0, u1, v1]: [f64; 4],
) {
    m.quad_uv(
        slot,
        [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]],
        [[u0, v1], [u1, v1], [u1, v0], [u0, v0]],
        false,
    );
}

/// `tile` stretched a little so a whole number of repeats spans `span`.
fn fit(tile: f64, span: f64) -> f64 {
    span / (span / tile).round().max(1.0)
}

/// A slot material with its texture repeat fitted to a `w` by `h` panel.
fn fitted(mut m: Value, tile: f64, w: f64, h: f64) -> Value {
    m["tile"] = json!([fit(tile, w), fit(tile, h)].map(|v| (v * 1e4).round() / 1e4));
    m
}

/// Dressed stone: soft blotches, little bump (the `rock` pattern reads as
/// rubble at building scale).
fn stone(color: &str) -> Value {
    json!({
        "color": color, "roughness": 0.85, "metalness": 0.0,
        "surface": { "pattern": "noise", "scale": 0.35, "color": shade(color, 0.82), "contrast": 0.3, "bump": 0.2 },
    })
}

/// `#rrggbb` scaled toward black by `k`.
fn shade(hex: &str, k: f64) -> String {
    let c = u32::from_str_radix(hex.trim_start_matches('#'), 16).unwrap_or(0x808080);
    let ch = |s: u32| (((c >> s) & 0xff) as f64 * k).round().clamp(0.0, 255.0) as u32;
    format!("#{:02x}{:02x}{:02x}", ch(16), ch(8), ch(0))
}

/// Axis-aligned box between two corners (skipped when flat).
fn bx(m: &mut Mesh, slot: &str, lo: V3, hi: V3) {
    let size = sub(hi, lo).map(f64::abs);
    if size.iter().all(|s| *s > 1e-6) {
        m.block(slot, lerp(lo, hi, 0.5), size);
    }
}

/// A box from `a` to `b`, `w` wide toward `side` and `t` thick.
fn beam(m: &mut Mesh, slot: &str, a: V3, b: V3, side: V3, (w, t): (f64, f64)) {
    let z = norm(sub(b, a));
    let x = norm(sub(side, mul(z, dot(side, z))));
    let y = cross(z, x);
    m.cuboid(
        slot,
        &Xf::basis(x, y, z, lerp(a, b, 0.5)),
        [w, t, len(sub(b, a))],
    );
}

/// An outline drawn in a side plane, `(u, y)` with `u` running toward -z
/// from `z0`, extruded across x from `x0` by `thick`.
fn side_profile(m: &mut Mesh, slot: &str, outline: &[[f64; 2]], (x0, z0): (f64, f64), thick: f64) {
    let xf = Xf::basis(
        [0.0, 0.0, -1.0],
        [0.0, 1.0, 0.0],
        [1.0, 0.0, 0.0],
        [x0, 0.0, z0],
    );
    m.extrude(slot, &xf, outline, thick);
}

/// A curved band (part of a ring) in the XY plane around `c`, between
/// radii `r0` and `r1` and angles `a0` to `a1` degrees, from `z0` to `z1`.
fn arc_band(
    m: &mut Mesh,
    slot: &str,
    c: [f64; 2],
    (r0, r1): (f64, f64),
    (z0, z1): (f64, f64),
    (a0, a1): (f64, f64),
    segs: usize,
) {
    let segs = segs.max(1);
    let at = |r: f64, i: usize| {
        let a = rad(lerpf(a0, a1, i as f64 / segs as f64));
        [c[0] + r * cos(a), c[1] + r * sin(a)]
    };
    let mut pts: Vec<[f64; 2]> = (0..=segs).map(|i| at(r1, i)).collect();
    pts.extend((0..=segs).rev().map(|i| at(r0, i)));
    m.extrude(slot, &Xf::at([0.0, 0.0, z0]), &pts, z1 - z0);
}

/// Wedge stones round an arch, the middle one (when `n` is odd) a
/// taller keystone.
fn voussoirs(
    m: &mut Mesh,
    slot: &str,
    c: [f64; 2],
    (r0, r1): (f64, f64),
    z: (f64, f64),
    (a0, a1): (f64, f64),
    n: usize,
) {
    let gap = 0.7;
    for i in 0..n {
        let b0 = lerpf(a0, a1, i as f64 / n as f64) + gap * 0.5;
        let b1 = lerpf(a0, a1, (i + 1) as f64 / n as f64) - gap * 0.5;
        let ro = if n % 2 == 1 && i == n / 2 {
            r1 + (r1 - r0) * 0.3
        } else {
            r1
        };
        arc_band(m, slot, c, (r0, ro), z, (b0, b1), 2);
    }
}

/// A glazed sash: a frame `fw` wide round a pane split into `cols` by
/// `rows` lights by glazing bars, `depth` deep forward from `z`.
fn glazed(
    m: &mut Mesh,
    slot: &str,
    [x0, y0, x1, y1]: [f64; 4],
    (z, depth): (f64, f64),
    (fw, cols, rows): (f64, usize, usize),
) {
    let zf = z + depth;
    let fb = fw * 1.4;
    bx(m, slot, [x0, y0, z], [x0 + fw, y1, zf]);
    bx(m, slot, [x1 - fw, y0, z], [x1, y1, zf]);
    bx(m, slot, [x0 + fw, y0, z], [x1 - fw, y0 + fb, zf]);
    bx(m, slot, [x0 + fw, y1 - fw, z], [x1 - fw, y1, zf]);
    let (gx0, gy0, gx1, gy1) = (x0 + fw, y0 + fb, x1 - fw, y1 - fw);
    bx(
        m,
        "glass",
        [gx0, gy0, z + depth * 0.35],
        [gx1, gy1, z + depth * 0.5],
    );
    let bw = 0.022;
    for i in 1..cols {
        let x = lerpf(gx0, gx1, i as f64 / cols as f64);
        bx(
            m,
            slot,
            [x - bw * 0.5, gy0, z + depth * 0.2],
            [x + bw * 0.5, gy1, z + depth * 0.8],
        );
    }
    for j in 1..rows {
        let y = lerpf(gy0, gy1, j as f64 / rows as f64);
        bx(
            m,
            slot,
            [gx0, y - bw * 0.5, z + depth * 0.2],
            [gx1, y + bw * 0.5, z + depth * 0.8],
        );
    }
}

/// A sliding sash window in its box frame, the frame's face at `zf`.
fn sash_window(m: &mut Mesh, [x0, y0, x1, y1]: [f64; 4], zf: f64, (cols, rows): (usize, usize)) {
    let fw = 0.07;
    let zb = zf - 0.14;
    bx(m, "frame", [x0, y0, zb], [x0 + fw, y1, zf]);
    bx(m, "frame", [x1 - fw, y0, zb], [x1, y1, zf]);
    bx(m, "frame", [x0, y1 - fw, zb], [x1, y1, zf]);
    bx(
        m,
        "frame",
        [x0 - 0.02, y0 - 0.03, zb],
        [x1 + 0.02, y0 + 0.03, zf + 0.03],
    );
    let (ix0, ix1, iy0, iy1) = (x0 + fw, x1 - fw, y0 + 0.03, y1 - fw);
    let mid = (iy0 + iy1) * 0.5;
    glazed(
        m,
        "frame",
        [ix0, mid - 0.02, ix1, iy1],
        (zf - 0.12, 0.045),
        (0.05, cols, rows),
    );
    glazed(
        m,
        "frame",
        [ix0, iy0, ix1, mid + 0.02],
        (zf - 0.07, 0.045),
        (0.05, cols, rows),
    );
}

/// A round-headed window: glazing bars below the springing line `ys`, a
/// fan of bars in the arch above, the frame's face at `zf`.
fn arched_window(m: &mut Mesh, [x0, y0, x1, ys]: [f64; 4], zf: f64, cols: usize, segs: usize) {
    let fw = 0.07;
    let zb = zf - 0.14;
    let (cx, r) = ((x0 + x1) * 0.5, (x1 - x0) * 0.5);
    bx(m, "frame", [x0, y0, zb], [x0 + fw, ys, zf]);
    bx(m, "frame", [x1 - fw, y0, zb], [x1, ys, zf]);
    bx(
        m,
        "frame",
        [x0 - 0.02, y0 - 0.03, zb],
        [x1 + 0.02, y0 + 0.03, zf + 0.03],
    );
    arc_band(
        m,
        "frame",
        [cx, ys],
        (r - fw, r),
        (zb, zf),
        (0.0, 180.0),
        segs,
    );
    let gr = r - fw;
    let gy = y0 + 0.03;
    let mut outline = vec![[cx - gr, gy], [cx + gr, gy]];
    outline.extend((0..=segs).map(|i| {
        let a = PI * i as f64 / segs as f64;
        [cx + gr * cos(a), ys + gr * sin(a)]
    }));
    m.extrude("glass", &Xf::at([0.0, 0.0, zf - 0.1]), &outline, 0.012);
    let (bw, z0, z1) = (0.022, zf - 0.105, zf - 0.065);
    for i in 1..cols {
        let x = lerpf(cx - gr, cx + gr, i as f64 / cols as f64);
        bx(m, "frame", [x - bw * 0.5, gy, z0], [x + bw * 0.5, ys, z1]);
    }
    let rows = (((ys - gy) / (gr * 2.0 / cols as f64)).round() as usize).max(1);
    for j in 1..rows {
        let y = lerpf(gy, ys, j as f64 / rows as f64);
        bx(
            m,
            "frame",
            [cx - gr, y - bw * 0.5, z0],
            [cx + gr, y + bw * 0.5, z1],
        );
    }
    bx(
        m,
        "frame",
        [cx - gr, ys - 0.03, z0 - 0.01],
        [cx + gr, ys + 0.03, z1 + 0.01],
    );
    arc_band(
        m,
        "frame",
        [cx, ys],
        (0.07, 0.11),
        (z0, z1),
        (0.0, 180.0),
        8,
    );
    let spokes = cols + 2;
    for k in 1..spokes {
        let a = PI * k as f64 / spokes as f64;
        let (c, s) = (cos(a), sin(a));
        m.bar(
            "frame",
            [cx + 0.1 * c, ys + 0.1 * s, (z0 + z1) * 0.5],
            [cx + gr * c, ys + gr * s, (z0 + z1) * 0.5],
            bw,
            z1 - z0,
        );
    }
}

/// A wall slab with one rectangular opening.
fn holed_wall(
    m: &mut Mesh,
    slot: &str,
    [x0, y0, x1, y1]: [f64; 4],
    [hx0, hy0, hx1, hy1]: [f64; 4],
    (z0, z1): (f64, f64),
) {
    bx(m, slot, [x0, y0, z0], [x1, hy0, z1]);
    bx(m, slot, [x0, hy1, z0], [x1, y1, z1]);
    bx(m, slot, [x0, hy0, z0], [hx0, hy1, z1]);
    bx(m, slot, [hx1, hy0, z0], [x1, hy1, z1]);
}

/// Modular facade panel, one bay wide and one storey high, front face on
/// z = 0, tiling side by side and stacking. `style`: `brick`, `stucco` or
/// `shopfront`; `lit` makes the glass glow for night scenes.
pub fn facade(p: &Params) -> Output {
    let style = p.s("style", "brick");
    let w = p.f("width", 3.0);
    let h = p.f("height", if style == "shopfront" { 3.6 } else { 3.2 });
    let lit = p.b("lit", false);
    let mut o = Output::model();
    let back = match style.as_str() {
        "stucco" => {
            facade_stucco(p, &mut o, w, h, lit);
            "stucco"
        }
        "shopfront" => {
            facade_shopfront(p, &mut o, w, h, lit);
            "wall"
        }
        _ => {
            facade_brick(p, &mut o, w, h, lit);
            "mortar"
        }
    };
    // The pivot centres the footprint, so thicken the wall behind until the
    // face sits the same distance in front of it in every style: bays of
    // different styles then line up when tiled and stacked.
    let front = o.mesh.bounds().1[2];
    bx(
        &mut o.mesh,
        back,
        [-w * 0.5, 0.0, -2.0 * FACE - front],
        [w * 0.5, h, -0.3],
    );
    o
}

/// How far a facade's wall face sits in front of its pivot.
const FACE: f64 = 0.12;

fn facade_brick(p: &Params, o: &mut Output, w: f64, h: f64, lit: bool) {
    let yellow = p.s("brick", "red") == "yellow";
    o.slot_like(
        "brick",
        "brick",
        fitted(mat("#8c4a34", 0.9, 0.0), 1.15, w, h),
    )
    .textured(if yellow {
        "materials/brick-yellow"
    } else {
        "materials/brick-red"
    })
    .slot("mortar", mat_surface("#b3aa9c", 0.95, 0.0, "gravel", 0.01))
    .slot_like("stone", "stone", stone("#cdc5b3"))
    .textured("materials/limestone")
    .slot("frame", mat("#ece8de", 0.45, 0.0))
    .textured("materials/paint-wood")
    .slot("glass", pane(lit))
    .slot("room", room(lit))
    .textured("materials/window-rooms");
    let mut rng = p.rng();
    let m = &mut o.mesh;
    let (x0, x1) = (-w * 0.5, w * 0.5);
    let nc = ((h / 0.075).round() as usize).max(12);
    let ch = h / nc as f64;
    let course = |y: f64| (y / ch).round() * ch;
    let band = 2.0 * ch;
    let ww = p.f("window_width", 1.1).min(w - 0.6);
    let sill = course(p.f("sill", 0.9));
    let head = course(p.f("head", 2.6)).min(h - 4.0 * ch);
    let lintel = 3.0 * ch;
    let (hx0, hx1) = (-ww * 0.5, ww * 0.5);
    holed_wall(
        m,
        "brick",
        [x0, band, x1, h],
        [hx0, sill, hx1, head],
        (-0.3, 0.0),
    );
    bx(m, "stone", [x0, 0.0, -0.1], [x1, band - 0.004, 0.025]);
    bx(
        m,
        "stone",
        [x0, band - 0.035, -0.1],
        [x1, band - 0.004, 0.04],
    );
    bx(
        m,
        "stone",
        [hx0 - 0.1, head, -0.1],
        [hx1 + 0.1, head + lintel, 0.02],
    );
    bx(
        m,
        "stone",
        [hx0 - 0.08, sill - ch, -0.14],
        [hx1 + 0.08, sill, 0.06],
    );
    sash_window(m, [hx0, sill, hx1, head], -0.1, (3, 2));
    let pick = ROOMS[rng.below(2)];
    picture(m, "room", [hx0, sill, hx1, head], -0.29, pick);
}

fn facade_stucco(p: &Params, o: &mut Output, w: f64, h: f64, lit: bool) {
    o.slot_like(
        "stucco",
        "stucco",
        fitted(mat("#e4d8c0", 0.9, 0.0), 2.0, w, h),
    )
    .textured("materials/stucco-cream")
    .slot("trim", mat_surface("#f2ede2", 0.7, 0.0, "stucco", 0.03))
    .textured("materials/limestone")
    .slot("frame", mat("#f4f1ea", 0.45, 0.0))
    .textured("materials/paint-wood")
    .slot("glass", pane(lit))
    .slot_tint("shutter", mat("#34503f", 0.55, 0.0))
    .textured("materials/paint-wood")
    .slot("room", room(lit))
    .textured("materials/window-rooms");
    let pick = ROOMS[p.rng().below(2)];
    let m = &mut o.mesh;
    let (x0, x1) = (-w * 0.5, w * 0.5);
    let ww = p.f("window_width", 1.05).min(w - 1.0);
    let (sill, head) = (p.f("sill", 0.95), p.f("head", 2.55).min(h - 0.55));
    let (hx0, hx1) = (-ww * 0.5, ww * 0.5);
    let a = 0.12;
    holed_wall(
        m,
        "stucco",
        [x0, 0.0, x1, h],
        [hx0, sill, hx1, head],
        (-0.3, 0.0),
    );
    bx(m, "trim", [x0, 0.0, -0.1], [x1, 0.16, 0.035]);
    bx(m, "trim", [x0, 0.16, -0.1], [x1, 0.21, 0.06]);
    // Architrave, frieze and cornice hood over the window.
    bx(m, "trim", [hx0 - a, sill, -0.1], [hx0, head, 0.035]);
    bx(m, "trim", [hx1, sill, -0.1], [hx1 + a, head, 0.035]);
    bx(m, "trim", [hx0 - a, head, -0.1], [hx1 + a, head + a, 0.035]);
    bx(
        m,
        "trim",
        [hx0 - a, head + a, -0.1],
        [hx1 + a, head + a + 0.12, 0.025],
    );
    bx(
        m,
        "trim",
        [hx0 - a - 0.05, head + a + 0.12, -0.1],
        [hx1 + a + 0.05, head + a + 0.17, 0.08],
    );
    bx(
        m,
        "trim",
        [hx0 - a - 0.08, head + a + 0.17, -0.1],
        [hx1 + a + 0.08, head + a + 0.23, 0.12],
    );
    // Sill on two consoles.
    bx(
        m,
        "trim",
        [hx0 - a - 0.04, sill - 0.07, -0.1],
        [hx1 + a + 0.04, sill, 0.09],
    );
    for x in [hx0 - a * 0.5, hx1 + a * 0.5] {
        let console = [
            [-0.07, -0.07],
            [0.06, -0.07],
            [0.06, -0.3],
            [0.02, -0.3],
            [-0.05, -0.12],
        ]
        .map(|[u, y]| [u, sill + y]);
        side_profile(m, "trim", &console, (x - 0.045, 0.0), 0.09);
    }
    sash_window(m, [hx0, sill, hx1, head], -0.1, (3, 2));
    picture(m, "room", [hx0, sill, hx1, head], -0.29, pick);
    if p.b("shutters", true) {
        let sw = ww * 0.5;
        let slats = p.count(((head - sill - 0.16) / 0.05) as usize);
        for side in [-1.0, 1.0] {
            let (sx0, sx1) = if side < 0.0 {
                (hx0 - a - 0.02 - sw, hx0 - a - 0.02)
            } else {
                (hx1 + a + 0.02, hx1 + a + 0.02 + sw)
            };
            let (z0, z1) = (0.005, 0.04);
            bx(m, "shutter", [sx0, sill, z0], [sx0 + 0.05, head, z1]);
            bx(m, "shutter", [sx1 - 0.05, sill, z0], [sx1, head, z1]);
            bx(
                m,
                "shutter",
                [sx0 + 0.05, sill, z0],
                [sx1 - 0.05, sill + 0.08, z1],
            );
            bx(
                m,
                "shutter",
                [sx0 + 0.05, head - 0.08, z0],
                [sx1 - 0.05, head, z1],
            );
            let mid = (sill + head) * 0.5;
            bx(
                m,
                "shutter",
                [sx0 + 0.05, mid - 0.03, z0],
                [sx1 - 0.05, mid + 0.03, z1],
            );
            for i in 0..slats {
                let y = lerpf(sill + 0.1, head - 0.1, (i as f64 + 0.5) / slats as f64);
                if (y - mid).abs() < 0.05 {
                    continue;
                }
                m.cuboid(
                    "shutter",
                    &Xf::at([(sx0 + sx1) * 0.5, y, (z0 + z1) * 0.5]).of(&Xf::rot_x(-40.0)),
                    [sx1 - sx0 - 0.1, 0.05, 0.008],
                );
            }
            bx(
                m,
                "shutter",
                [sx0 + 0.05, sill + 0.08, z0],
                [sx1 - 0.05, head - 0.08, z0 + 0.004],
            );
        }
    }
}

/// The trades on `materials/shop-signs` (one band each, top down) and the
/// interior shown behind the glass on `materials/shop-interiors`.
const SHOPS: [&str; 4] = ["bakery", "books", "flowers", "cafe"];

fn facade_shopfront(p: &Params, o: &mut Output, w: f64, h: f64, lit: bool) {
    let shop = p.s("shop", "bakery");
    let k = SHOPS.iter().position(|s| *s == shop).unwrap_or(0);
    let inside = if k == 1 {
        [0.0, 0.52, 1.0, 1.0]
    } else {
        [0.08, 0.03, 0.92, 0.46]
    };
    o.slot_tint(
        "paint",
        json!({"color": "#1f3a33", "roughness": 0.35, "metalness": 0.0, "clearcoat": 0.4}),
    )
    .textured("materials/paint-wood")
    .slot("gilt", mat("#c9a352", 0.3, 0.9))
    .slot("glass", pane(lit))
    .slot_like("stone", "stone", stone("#a9a397"))
    .textured("materials/granite")
    .slot_like(
        "wall",
        "stucco",
        fitted(mat("#d9cfbd", 0.9, 0.0), 2.0, w, h),
    )
    .textured("materials/stucco-cream")
    .slot(
        "sign",
        json!({"color": "#ffffff", "roughness": 0.45, "metalness": 0.0, "clearcoat": 0.5}),
    )
    .textured("materials/shop-signs")
    .slot("room", room(lit))
    .textured("materials/shop-interiors");
    let m = &mut o.mesh;
    let (x0, x1) = (-w * 0.5, w * 0.5);
    let pil = 0.26;
    let f0 = h - 0.85;
    let (ox0, ox1) = (x0 + pil, x1 - pil);
    bx(m, "wall", [x0, 0.0, -0.3], [x1, h, -0.2]);
    bx(m, "wall", [x0, f0 + 0.64, -0.2], [x1, h, 0.0]);
    for (a, b) in [(x0, ox0), (ox1, x1)] {
        bx(m, "paint", [a, 0.0, -0.2], [b, f0, 0.07]);
        bx(m, "stone", [a, 0.0, -0.2], [b, 0.28, 0.09]);
        bx(
            m,
            "paint",
            [a + 0.04, 0.32, 0.07],
            [b - 0.04, f0 - 0.45, 0.09],
        );
        bx(
            m,
            "paint",
            [a + 0.025, f0 - 0.35, 0.0],
            [b - 0.025, f0 + 0.5, 0.15],
        );
        m.cylinder(
            "paint",
            &Xf::at([a, f0 - 0.35, 0.09]).of(&Xf::rot_z(-90.0)),
            0.07,
            0.07,
            b - a,
            12,
        );
    }
    // Fascia board with gilt edging, then the cornice.
    bx(m, "paint", [ox0, f0, -0.2], [ox1, f0 + 0.5, 0.12]);
    for (y0, y1) in [(f0 + 0.05, f0 + 0.07), (f0 + 0.43, f0 + 0.45)] {
        bx(m, "gilt", [ox0 + 0.05, y0, 0.12], [ox1 - 0.05, y1, 0.13]);
    }
    // The sign board keeps its sheet's 4:1 shape, centred on the fascia.
    let (sh, sw) = (0.34, (0.34 * 4.0_f64).min(ox1 - ox0 - 0.2));
    let kv = k as f64 * 0.25;
    picture(
        m,
        "sign",
        [-sw * 0.5, f0 + 0.08, sw * 0.5, f0 + 0.08 + sh],
        0.123,
        [0.0, kv + 0.006, 1.0, kv + 0.244],
    );
    bx(m, "paint", [x0, f0 + 0.5, -0.2], [x1, f0 + 0.57, 0.16]);
    bx(m, "paint", [x0, f0 + 0.57, -0.2], [x1, f0 + 0.64, 0.2]);
    // Door on the right with its transom light, display window on the left.
    let dw = 0.9_f64.min((ox1 - ox0) * 0.4);
    let (dx0, dx1) = (ox1 - dw, ox1);
    bx(m, "stone", [dx0 - 0.06, 0.0, -0.2], [dx1, 0.12, 0.2]);
    bx(m, "paint", [dx0 - 0.07, 0.0, -0.2], [dx0, f0, 0.03]);
    bx(m, "paint", [dx0, 0.12, -0.14], [dx1, 0.95, -0.09]);
    bx(
        m,
        "paint",
        [dx0 + 0.12, 0.3, -0.09],
        [dx1 - 0.12, 0.8, -0.07],
    );
    glazed(
        m,
        "paint",
        [dx0, 0.95, dx1, 2.32],
        (-0.14, 0.05),
        (0.1, 1, 1),
    );
    bx(m, "paint", [dx0, 2.32, -0.16], [dx1, 2.4, 0.0]);
    glazed(m, "paint", [dx0, 2.4, dx1, f0], (-0.14, 0.05), (0.05, 1, 1));
    bx(
        m,
        "gilt",
        [dx0 + 0.08, 1.0, -0.06],
        [dx0 + 0.1, 1.35, -0.04],
    );
    let (wx0, wx1) = (ox0, dx0 - 0.07);
    picture(m, "room", [wx0, 0.58, wx1, f0], -0.19, inside);
    let back = [
        inside[2] - (inside[2] - inside[0]) * 0.3,
        inside[1],
        inside[2],
        inside[3],
    ];
    picture(m, "room", [dx0, 0.95, dx1, f0], -0.19, back);
    bx(m, "paint", [wx0, 0.0, -0.12], [wx1, 0.58, 0.0]);
    let np = 2;
    for i in 0..np {
        let a = lerpf(wx0 + 0.08, wx1 - 0.08, i as f64 / np as f64) + 0.03;
        let b = lerpf(wx0 + 0.08, wx1 - 0.08, (i + 1) as f64 / np as f64) - 0.03;
        bx(m, "paint", [a, 0.14, 0.0], [b, 0.46, 0.02]);
    }
    bx(m, "paint", [wx0, 0.58, -0.14], [wx1, 0.65, 0.06]);
    glazed(
        m,
        "paint",
        [wx0, 0.65, wx1, 2.32],
        (-0.12, 0.07),
        (0.07, 2, 1),
    );
    bx(m, "paint", [wx0, 2.32, -0.14], [wx1, 2.4, 0.03]);
    glazed(m, "paint", [wx0, 2.4, wx1, f0], (-0.12, 0.06), (0.05, 4, 1));
}

/// A door in its frame and architrave, front facing +z. `style`:
/// `panelled` (six raised panels under a fanlight) or `glazed` (glass
/// lights over a panel, with a transom light); `steps` stone steps.
pub fn door(p: &Params) -> Output {
    let style = p.s("style", "panelled");
    let steps = p.u("steps", 1) as usize;
    let lit = p.b("lit", false);
    let (lw, lh) = (p.f("width", 0.92), p.f("height", 2.1));
    let paint = if style == "glazed" {
        "#7a2320"
    } else {
        "#1e3554"
    };
    let mut o = Output::model();
    o.slot_tint(
        "paint",
        json!({"color": paint, "roughness": 0.3, "metalness": 0.0, "clearcoat": 0.6}),
    )
    .textured("materials/paint-wood")
    .slot("frame", mat("#eeebe3", 0.45, 0.0))
    .textured("materials/paint-wood")
    .slot("glass", glass(lit))
    .slot("brass", mat("#c9a14a", 0.28, 1.0))
    .slot_like("stone", "stone", stone("#bdb6a6"))
    .textured("materials/limestone");
    let segs = p.seg(24);
    let m = &mut o.mesh;
    let rise = 0.17;
    let base = steps as f64 * rise;
    let (x0, x1, y0, y1) = (-lw * 0.5, lw * 0.5, base, base + lh);
    let (fl, cw) = (0.07, 0.11);
    // Lining and architrave up to the head.
    bx(m, "frame", [x0 - fl, y0, -0.16], [x0, y1 + 0.06, 0.0]);
    bx(m, "frame", [x1, y0, -0.16], [x1 + fl, y1 + 0.06, 0.0]);
    bx(m, "frame", [x0, y1, -0.14], [x1, y1 + 0.06, -0.02]);
    bx(
        m,
        "frame",
        [x0 - fl - cw, y0, 0.0],
        [x0 - fl, y1 + 0.06, 0.025],
    );
    bx(
        m,
        "frame",
        [x1 + fl, y0, 0.0],
        [x1 + fl + cw, y1 + 0.06, 0.025],
    );
    for x in [x0 - fl - cw - 0.01, x1 + fl - 0.01] {
        bx(m, "frame", [x, y0, 0.0], [x + cw + 0.02, y0 + 0.22, 0.035]);
    }
    let ys = y1 + 0.06;
    if style == "glazed" {
        let th = 0.42;
        bx(m, "frame", [x0 - fl, ys, -0.16], [x0, ys + th + 0.06, 0.0]);
        bx(m, "frame", [x1, ys, -0.16], [x1 + fl, ys + th + 0.06, 0.0]);
        glazed(
            m,
            "frame",
            [x0, ys, x1, ys + th],
            (-0.12, 0.05),
            (0.05, 3, 1),
        );
        bx(
            m,
            "frame",
            [x0 - fl, ys + th, -0.16],
            [x1 + fl, ys + th + 0.06, 0.0],
        );
        bx(
            m,
            "frame",
            [x0 - fl - cw, ys, 0.0],
            [x0 - fl, ys + th + 0.06, 0.025],
        );
        bx(
            m,
            "frame",
            [x1 + fl, ys, 0.0],
            [x1 + fl + cw, ys + th + 0.06, 0.025],
        );
        let top = ys + th + 0.06;
        bx(
            m,
            "frame",
            [x0 - fl - cw - 0.04, top, -0.16],
            [x1 + fl + cw + 0.04, top + 0.14, 0.04],
        );
        bx(
            m,
            "frame",
            [x0 - fl - cw - 0.08, top + 0.14, -0.16],
            [x1 + fl + cw + 0.08, top + 0.2, 0.09],
        );
    } else {
        let r = lw * 0.5;
        arc_band(
            m,
            "frame",
            [0.0, ys],
            (r, r + fl),
            (-0.16, 0.0),
            (0.0, 180.0),
            segs,
        );
        arc_band(
            m,
            "frame",
            [0.0, ys],
            (r + fl, r + fl + cw),
            (0.0, 0.025),
            (0.0, 180.0),
            segs,
        );
        bx(
            m,
            "frame",
            [-0.07, ys + r + fl - 0.02, 0.0],
            [0.07, ys + r + fl + cw + 0.06, 0.05],
        );
        let gr = r - 0.04;
        let fan: Vec<[f64; 2]> = (0..=segs)
            .map(|i| {
                let a = PI * i as f64 / segs as f64;
                [gr * cos(a), ys + gr * sin(a)]
            })
            .collect();
        m.extrude("glass", &Xf::at([0.0, 0.0, -0.1]), &fan, 0.01);
        arc_band(
            m,
            "frame",
            [0.0, ys],
            (gr, r),
            (-0.12, -0.06),
            (0.0, 180.0),
            segs,
        );
        arc_band(
            m,
            "frame",
            [0.0, ys],
            (0.08, 0.12),
            (-0.11, -0.07),
            (0.0, 180.0),
            8,
        );
        for k in 1..8 {
            let a = PI * k as f64 / 8.0;
            m.bar(
                "frame",
                [0.12 * cos(a), ys + 0.12 * sin(a), -0.09],
                [gr * cos(a), ys + gr * sin(a), -0.09],
                0.018,
                0.035,
            );
        }
    }
    // The leaf.
    let (zb, zf) = (-0.11, -0.055);
    let st = 0.12;
    let rails: Vec<(f64, f64)> = if style == "glazed" {
        vec![(0.0, 0.24), (0.86, 1.02)]
    } else {
        vec![(0.0, 0.24), (0.86, 1.04), (1.6, 1.72), (lh - 0.12, lh)]
    };
    bx(m, "paint", [x0, y0, zb], [x0 + st, y1, zf]);
    bx(m, "paint", [x1 - st, y0, zb], [x1, y1, zf]);
    for (a, b) in &rails {
        bx(m, "paint", [x0 + st, y0 + a, zb], [x1 - st, y0 + b, zf]);
    }
    let panel = |m: &mut Mesh, px0: f64, py0: f64, px1: f64, py1: f64| {
        bx(m, "paint", [px0, py0, zb], [px1, py1, zb + 0.02]);
        bx(
            m,
            "paint",
            [px0 + 0.045, py0 + 0.045, zb + 0.02],
            [px1 - 0.045, py1 - 0.045, zf - 0.005],
        );
    };
    if style == "glazed" {
        panel(m, x0 + st, y0 + 0.24, x1 - st, y0 + 0.86);
        glazed(
            m,
            "paint",
            [x0, y0 + 1.02, x1, y1],
            (zb, zf - zb),
            (st, 2, 3),
        );
    } else {
        let mu = 0.05;
        for (a, b) in [(0.24, 0.86), (1.04, 1.6), (1.72, lh - 0.12)] {
            bx(m, "paint", [-mu, y0 + a, zb], [mu, y0 + b, zf]);
            panel(m, x0 + st, y0 + a, -mu, y0 + b);
            panel(m, mu, y0 + a, x1 - st, y0 + b);
        }
        m.torus(
            "brass",
            &Xf::at([0.0, y0 + 1.42, zf + 0.012]).of(&Xf::rot_x(90.0)),
            0.05,
            0.009,
            p.seg(16),
            6,
        );
        m.sphere(
            "brass",
            &Xf::at([0.0, y0 + 1.47, zf + 0.01]).of(&Xf::scale([0.022; 3])),
            8,
            6,
        );
    }
    m.sphere(
        "brass",
        &Xf::at([x1 - 0.09, y0 + 1.0, zf + 0.04]).of(&Xf::scale([0.03; 3])),
        p.seg(12),
        p.seg(8),
    );
    m.cylinder(
        "brass",
        &Xf::at([x1 - 0.09, y0 + 1.0, zf]).of(&Xf::rot_x(90.0)),
        0.035,
        0.012,
        0.04,
        p.seg(12),
    );
    bx(
        m,
        "brass",
        [-0.14, y0 + 0.92, zf],
        [0.14, y0 + 0.98, zf + 0.008],
    );
    // Steps, each deeper than the one above.
    for i in 0..steps {
        let reach = 0.32 * (steps - i) as f64 + 0.04;
        let half = lw * 0.5 + 0.3 + 0.06 * (steps - i) as f64;
        bx(
            m,
            "stone",
            [-half, i as f64 * rise, -0.18],
            [half, (i + 1) as f64 * rise, reach],
        );
    }
    o
}

/// A window with frame, glazing and stone sill, front facing +z.
/// `style`: `sash` (six over six under a lintel) or `arched` (round head
/// with a fan of bars in a stone arch); `lit` makes the glass glow.
pub fn window(p: &Params) -> Output {
    let style = p.s("style", "sash");
    let lit = p.b("lit", false);
    let w = p.f("width", 1.0);
    let h = p.f("height", if style == "arched" { 1.9 } else { 1.6 });
    let mut o = Output::model();
    o.slot("frame", mat("#eeebe3", 0.45, 0.0))
        .textured("materials/paint-wood")
        .slot("glass", pane(lit))
        .slot_like("stone", "stone", stone("#cfc7b5"))
        .textured("materials/limestone")
        .slot("room", room(lit))
        .textured("materials/window-rooms");
    let pick = ROOMS[p.rng().below(2)];
    let m = &mut o.mesh;
    let (x0, x1, y0) = (-w * 0.5, w * 0.5, 0.1);
    let top = if style == "arched" {
        y0 + h
    } else {
        y0 + h - 0.07
    };
    picture(m, "room", [x0 + 0.05, y0, x1 - 0.05, top], -0.15, pick);
    bx(m, "stone", [x0 - 0.1, 0.0, -0.18], [x1 + 0.1, y0, 0.07]);
    bx(m, "stone", [x0 - 0.12, 0.0, -0.18], [x1 + 0.12, 0.03, 0.09]);
    if style == "arched" {
        let ys = y0 + h - w * 0.5;
        arched_window(m, [x0, y0, x1, ys], 0.0, 3, p.seg(24));
        let n = p.count(11) | 1;
        voussoirs(
            m,
            "stone",
            [0.0, ys],
            (w * 0.5, w * 0.5 + 0.17),
            (-0.18, 0.03),
            (0.0, 180.0),
            n,
        );
        for (a, b) in [(x0 - 0.2, x0), (x1, x1 + 0.2)] {
            bx(m, "stone", [a, ys - 0.12, -0.18], [b, ys, 0.04]);
        }
    } else {
        sash_window(m, [x0, y0, x1, y0 + h], 0.0, (3, 2));
        let top = y0 + h;
        bx(
            m,
            "stone",
            [x0 - 0.12, top, -0.18],
            [x1 + 0.12, top + 0.2, 0.02],
        );
        m.extrude(
            "stone",
            &Xf::at([0.0, 0.0, 0.02]),
            &[
                [-0.07, top - 0.04],
                [0.07, top - 0.04],
                [0.1, top + 0.24],
                [-0.1, top + 0.24],
            ],
            0.03,
        );
    }
    o
}

/// One roof slope's eave, measured level: `o` is the eave's centre, `n`
/// points level and inward, `run` is the level distance to the ridge.
struct Slope {
    o: V3,
    n: V3,
    run: f64,
}

/// A tiled slope: the tile texture laid along the slope over the underlay,
/// with a tile-thick edge at the eave; `half(r)` is the slope's half
/// length at level distance `r` from the eave (constant for a gable,
/// shrinking toward the hips).
fn tile_slope(m: &mut Mesh, s: &Slope, pitch: f64, half: &dyn Fn(f64) -> f64) {
    let (cp, sp) = (cos(rad(pitch)), sin(rad(pitch)));
    let a = cross(s.n, [0.0, 1.0, 0.0]);
    let d = add(mul(s.n, cp), [0.0, sp, 0.0]);
    let out = cross(a, d);
    let slen = s.run / cp;
    let at =
        |u: f64, along: f64, up: f64| add(add(s.o, mul(a, u)), add(mul(d, along), mul(out, up)));
    let (h0, h1) = (half(0.0), half(s.run).max(0.0));
    let lift = 0.045;
    let mut q = [
        at(-h0, 0.0, lift),
        at(h0, 0.0, lift),
        at(h1, slen, lift),
        at(-h1, slen, lift),
    ];
    let mut uv = [[-h0, 0.0], [h0, 0.0], [h1, -slen], [-h1, -slen]];
    if dot(cross(sub(q[1], q[0]), sub(q[2], q[0])), out) < 0.0 {
        q.swap(1, 3);
        uv.swap(1, 3);
    }
    m.quad_uv("tile", q, uv, false);
    beam(
        m,
        "tile",
        at(-h0, 0.04, 0.03),
        at(h0, 0.04, 0.03),
        d,
        (0.08, 0.03),
    );
    let (h0, h1) = (half(0.0), half(s.run).max(0.0));
    let mut outline = vec![[-h0, 0.0], [h0, 0.0]];
    if h1 > 1e-3 {
        outline.extend([[h1, slen], [-h1, slen]]);
    } else {
        outline.push([0.0, slen]);
    }
    m.extrude("underlay", &Xf::basis(a, d, out, s.o), &outline, 0.03);
}

/// Pitched roof over a `width` by `depth` footprint (ridge along x),
/// tiled, with eaves overhanging the walls. `style`: `gable` (brick gable
/// ends and bargeboards) or `hipped` (four slopes); optional `chimney`.
pub fn roof(p: &Params) -> Output {
    let style = p.s("style", "gable");
    let hipped = style == "hipped";
    let w = p.f("width", 6.0);
    let d = p.f("depth", 5.0).min(w);
    let pitch = p.f("pitch", if hipped { 35.0 } else { 40.0 });
    let ov = p.f("overhang", 0.3);
    let mut o = Output::model();
    let tile = |c: &str| json!({"color": c, "roughness": 0.7, "metalness": 0.0, "surface": {"pattern": "noise", "scale": 0.6, "contrast": 0.2, "bump": 0.1}});
    let tiles = if p.s("tiles", "clay") == "slate" {
        "materials/roof-slate"
    } else {
        "materials/roof-tiles-clay"
    };
    o.slot("tile", tile("#a2513a"))
        .textured(tiles)
        .slot("tile_dark", tile("#7c3b29"))
        .textured(tiles)
        .slot("underlay", mat("#2a2420", 0.9, 0.0))
        .slot("trim", mat("#ebe6da", 0.55, 0.0))
        .textured("materials/paint-wood")
        .slot_like(
            "brick",
            "brick",
            mat_surface("#8a4a35", 0.9, 0.0, "noise", 0.04),
        )
        .textured("materials/brick-red")
        .slot("pot", mat_surface("#b0603c", 0.7, 0.0, "noise", 0.05))
        .slot_like("stone", "stone", stone("#c3bba9"))
        .textured("materials/limestone");
    let m = &mut o.mesh;
    let t = rad(pitch);
    let tan = sin(t) / cos(t);
    let hh = d * 0.5 * tan;
    let ey = -ov * tan;
    let run = d * 0.5 + ov;
    let (hw, hd) = (w * 0.5 + ov, d * 0.5 + ov);
    let fronts = [
        Slope {
            o: [0.0, ey, hd],
            n: [0.0, 0.0, -1.0],
            run,
        },
        Slope {
            o: [0.0, ey, -hd],
            n: [0.0, 0.0, 1.0],
            run,
        },
    ];
    for s in &fronts {
        if hipped {
            tile_slope(m, s, pitch, &|r| hw - r);
        } else {
            tile_slope(m, s, pitch, &|_| hw);
        }
    }
    let ridge_x = if hipped { (w - d) * 0.5 } else { hw };
    m.rod(
        "tile_dark",
        [-ridge_x - 0.02, hh + 0.04, 0.0],
        [ridge_x + 0.02, hh + 0.04, 0.0],
        0.11,
        p.seg(10),
    );
    if hipped {
        for sx in [-1.0, 1.0] {
            let s = Slope {
                o: [sx * hw, ey, 0.0],
                n: [-sx, 0.0, 0.0],
                run,
            };
            tile_slope(m, &s, pitch, &|r| hd - r);
            for sz in [-1.0, 1.0] {
                m.rod(
                    "tile_dark",
                    [sx * hw, ey + 0.05, sz * hd],
                    [sx * ridge_x, hh + 0.04, 0.0],
                    0.09,
                    p.seg(8),
                );
            }
        }
        for sz in [-1.0_f64, 1.0] {
            bx(
                m,
                "trim",
                [-hw, ey - 0.2, sz * hd - 0.025],
                [hw, ey + 0.02, sz * hd + 0.025],
            );
        }
        for sx in [-1.0_f64, 1.0] {
            bx(
                m,
                "trim",
                [sx * hw - 0.025, ey - 0.2, -hd],
                [sx * hw + 0.025, ey + 0.02, hd],
            );
        }
        bx(m, "trim", [-hw, ey - 0.2, -hd], [hw, ey - 0.18, hd]);
    } else {
        for sz in [-1.0_f64, 1.0] {
            bx(
                m,
                "trim",
                [-hw, ey - 0.2, sz * hd - 0.025],
                [hw, ey + 0.02, sz * hd + 0.025],
            );
            bx(
                m,
                "trim",
                [-hw, ey - 0.2, sz.min(0.0) * hd + sz.max(0.0) * d * 0.5],
                [hw, ey - 0.18, sz.max(0.0) * hd + sz.min(0.0) * d * 0.5],
            );
        }
        for sx in [-1.0_f64, 1.0] {
            // Brick gable end, flush with the wall below, and its bargeboards.
            let wx = sx * w * 0.5 - if sx > 0.0 { 0.3 } else { 0.0 };
            m.extrude(
                "brick",
                &Xf::at([wx, 0.0, 0.0]).of(&Xf::rot_y(90.0)),
                &[
                    [-d * 0.5, -0.2],
                    [d * 0.5, -0.2],
                    [d * 0.5, 0.0],
                    [0.0, hh],
                    [-d * 0.5, 0.0],
                ],
                0.3,
            );
            let (cp, sp) = (cos(t), sin(t));
            for sz in [-1.0_f64, 1.0] {
                let lo = [sx * (hw + 0.02), ey - 0.02, sz * hd];
                let hi = [sx * (hw + 0.02), hh + 0.02, 0.0];
                beam(m, "trim", lo, hi, [0.0, cp, sz * sp], (0.24, 0.04));
            }
            bx(
                m,
                "underlay",
                [sx * w * 0.5, ey - 0.02, -hd],
                [sx * hw, ey, hd],
            );
        }
    }
    if p.b("chimney", true) {
        let (cx, cz) = if hipped {
            (w * 0.22, -d * 0.18)
        } else {
            (w * 0.5 - 0.65, 0.0)
        };
        let (cw, cd) = (0.55, 0.85);
        let top = hh + 0.9;
        bx(
            m,
            "brick",
            [cx - cw * 0.5, 0.0, cz - cd * 0.5],
            [cx + cw * 0.5, top, cz + cd * 0.5],
        );
        bx(
            m,
            "stone",
            [cx - cw * 0.5 - 0.05, top, cz - cd * 0.5 - 0.05],
            [cx + cw * 0.5 + 0.05, top + 0.1, cz + cd * 0.5 + 0.05],
        );
        bx(
            m,
            "brick",
            [cx - cw * 0.5 - 0.03, top - 0.25, cz - cd * 0.5 - 0.03],
            [cx + cw * 0.5 + 0.03, top - 0.17, cz + cd * 0.5 + 0.03],
        );
        for k in [-1.0, 1.0] {
            m.lathe(
                "pot",
                &Xf::at([cx, top + 0.1, cz + k * cd * 0.22]),
                &[
                    (0.0, 0.0),
                    (0.12, 0.0),
                    (0.12, 0.0),
                    (0.09, 0.3),
                    (0.11, 0.34),
                    (0.11, 0.38),
                    (0.08, 0.38),
                    (0.08, 0.2),
                ],
                p.seg(12),
            );
        }
    }
    o
}

/// Arched footbridge spanning along x, deck rising over the arch.
/// `style`: `stone` (masonry arch with voussoirs and parapets) or `iron`
/// (cast-iron arch ribs, plank deck and railings on stone abutments).
pub fn bridge(p: &Params) -> Output {
    let style = p.s("style", "stone");
    let mut o = Output::model();
    if style == "iron" {
        bridge_iron(p, &mut o);
        return o;
    }
    let l = p.f("length", 12.0);
    let span = p.f("span", 6.0).min(l - 2.0);
    let rise = p.f("rise", 1.8).min(span * 0.5);
    let wd = p.f("width", 2.6);
    o.slot_like("stone", "stone", stone("#a89f8c"))
        .textured("materials/limestone")
        .slot_like("stone_dark", "stone", stone("#8f8676"))
        .textured("materials/granite")
        .slot_like("stone_trim", "stone", stone("#c4bba7"))
        .textured("materials/limestone")
        .slot("mortar", mat("#6c665c", 0.95, 0.0))
        .slot("paving", mat_surface("#7c766d", 0.9, 0.0, "gravel", 0.03))
        .textured("materials/cobbles");
    let mut rng = p.rng();
    let m = &mut o.mesh;
    let segs = p.seg(36);
    let r = (span * span * 0.25 + rise * rise) / (2.0 * rise);
    let cy = rise - r;
    let (deck_end, deck_mid) = (0.3, rise + 0.7);
    let top = |x: f64| deck_end + (deck_mid - deck_end) * (0.5 + 0.5 * cos(PI * x / (l * 0.5)));
    let phi = atan2(span * 0.5, -cy);
    let xs: Vec<f64> = (0..=segs)
        .map(|i| lerpf(-l * 0.5, l * 0.5, i as f64 / segs as f64))
        .collect();
    let mut body = vec![[-l * 0.5, 0.0], [-span * 0.5, 0.0]];
    let arc = p.seg(24);
    for i in 1..arc {
        let f = lerpf(-phi, phi, i as f64 / arc as f64);
        body.push([r * sin(f), cy + r * cos(f)]);
    }
    body.extend([[span * 0.5, 0.0], [l * 0.5, 0.0]]);
    body.extend(xs.iter().rev().map(|&x| [x, top(x)]));
    m.extrude("mortar", &Xf::at([0.0, 0.0, -wd * 0.5]), &body, wd);
    let ring = p.count(19) | 1;
    let a0 = 90.0 - phi * 180.0 / PI;
    voussoirs(
        m,
        "stone_trim",
        [0.0, cy],
        (r - 0.01, r + 0.45),
        (-wd * 0.5 - 0.035, wd * 0.5 + 0.035),
        (a0, 180.0 - a0),
        ring,
    );
    let pt = 0.32;
    let ph = 0.85;
    // Coursed ashlar over both outer faces, cut to the coping line and
    // around the voussoir ring.
    let ring_r = r + 0.47;
    let lower = |x: f64| {
        if x.abs() < ring_r {
            (cy + (ring_r * ring_r - x * x).sqrt()).max(0.0)
        } else {
            0.0
        }
    };
    let upper = |x: f64| top(x) + ph;
    let course = if p.lod == 0 { 0.3 } else { 0.6 };
    let rows = (upper(0.0) / course).ceil() as usize;
    let g = 0.012;
    for sz in [-1.0, 1.0] {
        let z0 = if sz > 0.0 {
            wd * 0.5 - 0.01
        } else {
            -wd * 0.5 - 0.012
        };
        for j in 0..rows {
            let (y0, y1) = (course * j as f64, course * (j + 1) as f64);
            let lo = |u: f64| (y0 + g).max(lower(u) + g);
            let hi = |u: f64| (y1 - g).min(upper(u));
            let ok = |u: f64| hi(u) - lo(u) > 0.03;
            let step = 0.02;
            let n = (l / step).round() as usize;
            let mut spans = Vec::new();
            let mut start: Option<f64> = None;
            for i in 0..=n {
                let u = -l * 0.5 + step * i as f64;
                match (ok(u), start) {
                    (true, None) => start = Some(u),
                    (false, Some(s)) => {
                        spans.push((s, u - step));
                        start = None;
                    }
                    _ => {}
                }
            }
            if let Some(s) = start {
                spans.push((s, l * 0.5));
            }
            for (s, e) in spans {
                let mut a = s;
                let mut first = j % 2 == 1;
                while a < e - 1e-6 {
                    let len_b = if first {
                        rng.range(0.25, 0.45)
                    } else {
                        rng.range(0.5, 0.95)
                    };
                    first = false;
                    let mut b = (a + len_b).min(e);
                    if e - b < 0.2 {
                        b = e;
                    }
                    let (ua, ub) = (a + g * 0.5, b - g * 0.5);
                    let um = (ua + ub) * 0.5;
                    let square = [ua, um, ub]
                        .iter()
                        .all(|&u| lo(u) == y0 + g && hi(u) == y1 - g);
                    let k = if square { 1 } else { 4 };
                    let us: Vec<f64> = (0..=k)
                        .map(|i| lerpf(ua, ub, i as f64 / k as f64))
                        .collect();
                    let mut poly: Vec<[f64; 2]> = us.iter().map(|&u| [u, lo(u)]).collect();
                    poly.extend(us.iter().rev().map(|&u| [u, hi(u).max(lo(u) + 0.005)]));
                    let slot = if rng.f() < 0.3 { "stone_dark" } else { "stone" };
                    m.extrude(slot, &Xf::at([0.0, 0.0, z0]), &poly, 0.022);
                    a = b;
                }
            }
        }
    }
    for sz in [-1.0, 1.0] {
        let z0 = if sz > 0.0 { wd * 0.5 - pt } else { -wd * 0.5 };
        let mut wall: Vec<[f64; 2]> = xs.iter().map(|&x| [x, top(x) - 0.05]).collect();
        wall.extend(xs.iter().rev().map(|&x| [x, top(x) + ph]));
        m.extrude("stone", &Xf::at([0.0, 0.0, z0]), &wall, pt);
        let zc = z0 + pt * 0.5;
        for i in 0..segs {
            let (xa, xb) = (xs[i], xs[i + 1]);
            let a = [xa + 0.006, top(xa) + ph + 0.06, zc];
            let b = [xb - 0.006, top(xb) + ph + 0.06, zc];
            beam(m, "stone_trim", a, b, [0.0, 0.0, 1.0], (pt + 0.08, 0.12));
        }
        for x in [-l * 0.5 + 0.25, l * 0.5 - 0.25] {
            let y = top(x);
            bx(
                m,
                "stone_trim",
                [x - 0.25, 0.0, zc - 0.25],
                [x + 0.25, y + ph + 0.25, zc + 0.25],
            );
            bx(
                m,
                "stone_trim",
                [x - 0.29, y + ph + 0.25, zc - 0.29],
                [x + 0.29, y + ph + 0.33, zc + 0.29],
            );
        }
    }
    let mut path: Vec<[f64; 2]> = xs.iter().map(|&x| [x, top(x) - 0.02]).collect();
    path.extend(xs.iter().rev().map(|&x| [x, top(x) + 0.025]));
    m.extrude(
        "paving",
        &Xf::at([0.0, 0.0, -wd * 0.5 + pt]),
        &path,
        wd - 2.0 * pt,
    );
    o
}

fn bridge_iron(p: &Params, o: &mut Output) {
    let l = p.f("length", 10.0);
    let wd = p.f("width", 2.0);
    o.slot("iron", iron())
        .textured("materials/iron-painted")
        .slot_like("wood", "wood", mat("#7b5534", 0.75, 0.0))
        .textured("materials/wood-weathered")
        .slot_like("stone", "stone", stone("#a9a08e"))
        .textured("materials/limestone");
    let m = &mut o.mesh;
    let segs = p.seg(28);
    let deck = |x: f64| 1.5 + 0.35 * (1.0 - pow(2.0 * x / l, 2.0));
    let slope = |x: f64| -0.35 * 8.0 * x / (l * l);
    let xs_ = l * 0.5 - 0.35;
    let (spring, crown) = (0.55, deck(0.0) - 0.22);
    let rib = |x: f64| spring + (crown - spring) * (1.0 - pow(x / xs_, 2.0));
    for sx in [-1.0, 1.0] {
        let x0 = sx * l * 0.5;
        let (a, b) = if sx < 0.0 {
            (x0 - 0.7, x0 + 0.45)
        } else {
            (x0 - 0.45, x0 + 0.7)
        };
        bx(
            m,
            "stone",
            [a, 0.0, -wd * 0.5 - 0.25],
            [b, deck(x0) - 0.12, wd * 0.5 + 0.25],
        );
        bx(
            m,
            "stone",
            [a - 0.04, deck(x0) - 0.12, -wd * 0.5 - 0.29],
            [b + 0.04, deck(x0) - 0.04, wd * 0.5 + 0.29],
        );
    }
    let pts = |f: &dyn Fn(f64) -> f64, x0: f64, x1: f64| -> Vec<V3> {
        (0..=segs)
            .map(|i| {
                let x = lerpf(x0, x1, i as f64 / segs as f64);
                [x, f(x), 0.0]
            })
            .collect()
    };
    let rib_pts = pts(&rib, -xs_, xs_);
    let deck_pts = pts(&|x| deck(x) - 0.12, -l * 0.5 + 0.2, l * 0.5 - 0.2);
    for sz in [-1.0, 1.0] {
        let z = sz * (wd * 0.5 - 0.06);
        for path in [&rib_pts, &deck_pts] {
            for w in path.windows(2) {
                beam(
                    m,
                    "iron",
                    [w[0][0], w[0][1], z],
                    [w[1][0], w[1][1], z],
                    [0.0, 0.0, 1.0],
                    (0.07, 0.2),
                );
            }
        }
        // Spandrel: posts with cast rings between rib and deck.
        let bays = p.count(8);
        for i in 0..=bays {
            let x = lerpf(-xs_ + 0.2, xs_ - 0.2, i as f64 / bays as f64);
            bx(
                m,
                "iron",
                [x - 0.03, rib(x), z - 0.03],
                [x + 0.03, deck(x) - 0.2, z + 0.03],
            );
            if i < bays {
                let xm = lerpf(-xs_ + 0.2, xs_ - 0.2, (i as f64 + 0.5) / bays as f64);
                let gap = deck(xm) - 0.22 - rib(xm) - 0.1;
                let rr = (gap * 0.5).min((xs_ - 0.2) / bays as f64 - 0.05);
                if rr > 0.08 {
                    let y = rib(xm) + 0.1 + gap * 0.5;
                    m.torus(
                        "iron",
                        &Xf::at([xm, y, z]).of(&Xf::rot_x(90.0)),
                        rr,
                        0.018,
                        p.seg(16),
                        5,
                    );
                }
            }
        }
        // Railing on the deck edge.
        let z = sz * (wd * 0.5 - 0.03);
        let rail_h = 1.05;
        let posts = p.count(8);
        let (rx0, rx1) = (-l * 0.5 + 0.25, l * 0.5 - 0.25);
        for i in 0..=posts {
            let x = lerpf(rx0, rx1, i as f64 / posts as f64);
            bx(
                m,
                "iron",
                [x - 0.035, deck(x), z - 0.035],
                [x + 0.035, deck(x) + rail_h, z + 0.035],
            );
            m.sphere(
                "iron",
                &Xf::at([x, deck(x) + rail_h + 0.07, z]).of(&Xf::scale([0.05; 3])),
                8,
                6,
            );
        }
        let n = p.count(((rx1 - rx0) / 0.13) as usize);
        for i in 0..n {
            let x = lerpf(rx0, rx1, (i as f64 + 0.5) / n as f64);
            bx(
                m,
                "iron",
                [x - 0.009, deck(x) + 0.08, z - 0.009],
                [x + 0.009, deck(x) + rail_h - 0.05, z + 0.009],
            );
        }
        let rp = |dy: f64| pts(&|x| deck(x) + dy, rx0, rx1);
        for w in rp(0.1).windows(2) {
            beam(
                m,
                "iron",
                [w[0][0], w[0][1], z],
                [w[1][0], w[1][1], z],
                [0.0, 0.0, 1.0],
                (0.025, 0.025),
            );
        }
        for w in rp(rail_h + 0.02).windows(2) {
            beam(
                m,
                "wood",
                [w[0][0], w[0][1], z],
                [w[1][0], w[1][1], z],
                [0.0, 0.0, 1.0],
                (0.09, 0.06),
            );
        }
    }
    let planks = p.count(((l - 0.4) / 0.15) as usize);
    for i in 0..planks {
        let x = lerpf(
            -l * 0.5 + 0.2,
            l * 0.5 - 0.2,
            (i as f64 + 0.5) / planks as f64,
        );
        let ang = atan2(slope(x), 1.0) * 180.0 / PI;
        m.cuboid(
            "wood",
            &Xf::at([x, deck(x) - 0.025, 0.0]).of(&Xf::rot_z(ang)),
            [(l - 0.4) / planks as f64 - 0.012, 0.05, wd + 0.06],
        );
    }
}

/// A fence section along x. `style`: `picket` (painted pointed pickets on
/// two rails between posts) or `iron` (spear-topped railing on a low stone
/// wall with coping).
pub fn fence(p: &Params) -> Output {
    let style = p.s("style", "picket");
    let l = p.f("length", 2.4);
    let mut o = Output::model();
    if style == "iron" {
        let h = p.f("height", 1.0);
        o.slot("iron", iron())
            .textured("materials/iron-painted")
            .slot_like("stone", "stone", stone("#b9b1a0"))
            .textured("materials/limestone");
        let m = &mut o.mesh;
        let (wall, cap) = (0.35, 0.07);
        bx(m, "stone", [-l * 0.5, 0.0, -0.15], [l * 0.5, wall, 0.15]);
        bx(
            m,
            "stone",
            [-l * 0.5, wall, -0.18],
            [l * 0.5, wall + cap, 0.18],
        );
        let y0 = wall + cap;
        let top = y0 + h;
        let spear: [(f64, f64); 6] = [
            (0.0, 0.0),
            (0.014, 0.0),
            (0.014, 0.0),
            (0.026, 0.03),
            (0.0, 0.11),
            (0.0, 0.11),
        ];
        let n = p.count(((l - 0.2) / 0.12).round() as usize);
        for i in 0..n {
            let x = lerpf(-l * 0.5 + 0.1, l * 0.5 - 0.1, (i as f64 + 0.5) / n as f64);
            bx(
                m,
                "iron",
                [x - 0.009, y0, -0.009],
                [x + 0.009, top - 0.08, 0.009],
            );
            m.lathe(
                "iron",
                &Xf::at([x, top - 0.08, 0.0]).of(&Xf::rot_y(45.0)),
                &spear,
                4,
            );
        }
        for (a, b) in [(y0 + 0.07, y0 + 0.1), (top - 0.22, top - 0.18)] {
            bx(
                m,
                "iron",
                [-l * 0.5 + 0.06, a, -0.016],
                [l * 0.5 - 0.06, b, 0.016],
            );
        }
        for x in [-l * 0.5 + 0.06, l * 0.5 - 0.06] {
            bx(m, "iron", [x - 0.03, y0, -0.03], [x + 0.03, top, 0.03]);
            m.lathe(
                "iron",
                &Xf::at([x, top, 0.0]),
                &[
                    (0.0, 0.0),
                    (0.045, 0.0),
                    (0.045, 0.02),
                    (0.045, 0.02),
                    (0.025, 0.05),
                    (0.05, 0.1),
                    (0.035, 0.16),
                    (0.0, 0.2),
                ],
                p.seg(10),
            );
        }
        return o;
    }
    let h = p.f("height", 1.0);
    o.slot_tint("paint", mat("#f1eee6", 0.6, 0.0))
        .textured("materials/paint-wood");
    let m = &mut o.mesh;
    let pw = 0.09;
    for x in [-l * 0.5 + pw * 0.5, l * 0.5 - pw * 0.5] {
        bx(
            m,
            "paint",
            [x - pw * 0.5, 0.0, -0.1],
            [x + pw * 0.5, h + 0.06, -0.01],
        );
        bx(
            m,
            "paint",
            [x - pw * 0.5 - 0.015, h + 0.06, -0.115],
            [x + pw * 0.5 + 0.015, h + 0.09, 0.005],
        );
        m.lathe(
            "paint",
            &Xf::at([x, h + 0.09, -0.055]).of(&Xf::rot_y(45.0)),
            &[(0.0, 0.0), (0.07, 0.0), (0.0, 0.06)],
            4,
        );
    }
    for y in [0.2, h - 0.28] {
        bx(
            m,
            "paint",
            [-l * 0.5 + pw, y, -0.08],
            [l * 0.5 - pw, y + 0.075, -0.035],
        );
    }
    let run = l - 2.0 * pw;
    let n = p.count((run / 0.125).round() as usize).max(2);
    let pk = 0.075;
    for i in 0..n {
        let x = -run * 0.5 + run * (i as f64 + 0.5) / n as f64;
        let outline = [
            [x - pk * 0.5, 0.05],
            [x + pk * 0.5, 0.05],
            [x + pk * 0.5, h - 0.07],
            [x, h],
            [x - pk * 0.5, h - 0.07],
        ];
        m.extrude("paint", &Xf::at([0.0, 0.0, -0.035]), &outline, 0.022);
    }
    o
}

/// Stairs climbing toward -z from the front. `style`: `straight` (a timber
/// flight between closed strings, with newels, balusters and handrails) or
/// `stoop` (stone front steps to a landing, cheek walls and iron rails).
pub fn stairs(p: &Params) -> Output {
    let style = p.s("style", "straight");
    let mut o = Output::model();
    if style == "stoop" {
        stoop(p, &mut o);
        return o;
    }
    let n = p.u("steps", 13).max(2) as usize;
    let w = p.f("width", 1.0);
    let (rise, going) = (p.f("rise", 0.18), p.f("going", 0.26));
    o.slot_like(
        "wood",
        "wood",
        json!({"color": "#8a5a36", "roughness": 0.5, "metalness": 0.0, "clearcoat": 0.4}),
    )
    .textured("materials/wood-oak")
    .slot("paint", mat("#ece8de", 0.55, 0.0))
    .textured("materials/paint-wood")
    .slot_like(
        "rail",
        "wood",
        json!({"color": "#4e3020", "roughness": 0.45, "metalness": 0.0, "clearcoat": 0.5}),
    )
    .textured("materials/wood-walnut");
    let m = &mut o.mesh;
    let hw = w * 0.5;
    for i in 0..n {
        let zf = -(i as f64) * going;
        let y = (i + 1) as f64 * rise;
        bx(m, "wood", [-hw, y - 0.035, zf - going], [hw, y, zf + 0.03]);
        bx(
            m,
            "paint",
            [-hw, i as f64 * rise, zf - 0.02],
            [hw, y - 0.035, zf],
        );
    }
    let nose = |u: f64| rise * (1.0 + u / going);
    let ut = n as f64 * going;
    let below = 0.3;
    let ub = (below / rise - 1.0) * going;
    let string = [
        [-0.04, 0.0],
        [ub.max(0.0), 0.0],
        [ut, nose(ut) - below],
        [ut, n as f64 * rise + 0.08],
        [(n - 1) as f64 * going, n as f64 * rise + 0.08],
        [-0.04, nose(-0.04) + 0.08],
    ];
    let st = 0.045;
    for sx in [-1.0, 1.0] {
        let x0 = if sx < 0.0 { -hw - st } else { hw };
        side_profile(m, "paint", &string, (x0, 0.0), st);
        let xc = x0 + st * 0.5;
        let rail = 0.9;
        let nh = n as f64 * rise;
        let (u0, u1) = (0.06, ut - 0.06);
        bx(
            m,
            "paint",
            [xc - 0.05, 0.0, -u0 - 0.05],
            [xc + 0.05, nose(u0) + rail + 0.12, -u0 + 0.05],
        );
        bx(
            m,
            "rail",
            [xc - 0.065, nose(u0) + rail + 0.12, -u0 - 0.065],
            [xc + 0.065, nose(u0) + rail + 0.16, -u0 + 0.065],
        );
        bx(
            m,
            "paint",
            [xc - 0.05, nh - 0.3, -u1 - 0.05],
            [xc + 0.05, nh + rail + 0.12, -u1 + 0.05],
        );
        bx(
            m,
            "rail",
            [xc - 0.065, nh + rail + 0.12, -u1 - 0.065],
            [xc + 0.065, nh + rail + 0.16, -u1 + 0.065],
        );
        beam(
            m,
            "rail",
            [xc, nose(u0) + rail, -u0],
            [xc, nose(u1 - going) + rail, -u1],
            [1.0, 0.0, 0.0],
            (0.07, 0.06),
        );
        let nb = p.count(2 * (n - 1));
        for k in 0..nb {
            let u = lerpf(u0 + 0.08, u1 - 0.08, (k as f64 + 0.5) / nb as f64);
            let yb = nose(u) + 0.08;
            bx(
                m,
                "paint",
                [xc - 0.016, yb, -u - 0.016],
                [xc + 0.016, nose(u) + rail - 0.03, -u + 0.016],
            );
        }
    }
    o
}

fn stoop(p: &Params, o: &mut Output) {
    let n = p.u("steps", 5).max(1) as usize;
    let w = p.f("width", 1.6);
    let (rise, going, landing) = (0.17, 0.3, p.f("landing", 1.1));
    o.slot_like("stone", "stone", stone("#bfb8a8"))
        .textured("materials/limestone")
        .slot_like("cheek", "stone", stone("#a59d8d"))
        .textured("materials/granite")
        .slot("iron", iron())
        .textured("materials/iron-painted");
    let m = &mut o.mesh;
    let hw = w * 0.5;
    let ue = n as f64 * going + landing;
    for i in 0..n {
        let u0 = i as f64 * going;
        let y = (i + 1) as f64 * rise;
        bx(m, "stone", [-hw, 0.0, -ue], [hw, y - 0.04, -u0]);
        bx(
            m,
            "stone",
            [-hw - 0.02, y - 0.04, -ue],
            [hw + 0.02, y, -u0 + 0.03],
        );
    }
    let nh = n as f64 * rise;
    let cap = 0.28;
    let cw = 0.28;
    let us = (n - 1) as f64 * going;
    let cheek = [
        [0.0, 0.0],
        [ue, 0.0],
        [ue, nh + cap],
        [us + going, nh + cap],
        [0.0, rise + cap],
    ];
    let slope_y = |u: f64| {
        if u >= us + going {
            nh + cap
        } else {
            rise + cap + (nh - rise) * (u / (us + going))
        }
    };
    for sx in [-1.0, 1.0] {
        let x0 = if sx < 0.0 { -hw - cw } else { hw };
        side_profile(m, "cheek", &cheek, (x0, 0.0), cw);
        let xc = x0 + cw * 0.5;
        let kink = us + going;
        for (ua, ub) in [(0.0, kink), (kink, ue)] {
            beam(
                m,
                "stone",
                [xc, slope_y(ua) + 0.04, -ua + 0.03],
                [xc, slope_y(ub) + 0.04, -ub],
                [1.0, 0.0, 0.0],
                (cw + 0.06, 0.08),
            );
        }
        let rail = 0.85;
        let top = |u: f64| slope_y(u) + 0.08;
        for u in [0.12, kink, ue - 0.08] {
            bx(
                m,
                "iron",
                [xc - 0.025, top(u), -u - 0.025],
                [xc + 0.025, top(u) + rail + 0.04, -u + 0.025],
            );
        }
        m.sphere(
            "iron",
            &Xf::at([xc, top(0.12) + rail + 0.09, -0.12]).of(&Xf::scale([0.045; 3])),
            10,
            8,
        );
        for (ua, ub) in [(0.12, kink), (kink, ue - 0.08)] {
            beam(
                m,
                "iron",
                [xc, top(ua) + rail, -ua],
                [xc, top(ub) + rail, -ub],
                [1.0, 0.0, 0.0],
                (0.05, 0.035),
            );
            beam(
                m,
                "iron",
                [xc, top(ua) + 0.08, -ua],
                [xc, top(ub) + 0.08, -ub],
                [1.0, 0.0, 0.0],
                (0.02, 0.02),
            );
            let nb = p.count(((ub - ua) / 0.12) as usize).max(1);
            for k in 0..nb {
                let u = lerpf(ua, ub, (k as f64 + 0.5) / nb as f64);
                bx(
                    m,
                    "iron",
                    [xc - 0.008, top(u), -u - 0.008],
                    [xc + 0.008, top(u) + rail, -u + 0.008],
                );
            }
        }
    }
}
