//! Furniture and household props: chairs, tables, beds, bookcases, lamps,
//! cups, books, sofas and house plants.

use serde_json::{json, Value};

use super::{glow, mat, mat_surface, Output, Params};
use crate::math::*;
use crate::mesh::Mesh;

fn wood(color: &str) -> Value {
    mat(color, 0.55, 0.0)
}

/// The library wood closest to `color`: walnut for dark stains, oak
/// otherwise.
fn grain(color: &str) -> &'static str {
    let c = u32::from_str_radix(color.trim_start_matches('#'), 16).unwrap_or(0x8a5a34);
    let l = 0.2126 * ((c >> 16) & 0xff) as f64
        + 0.7152 * ((c >> 8) & 0xff) as f64
        + 0.0722 * (c & 0xff) as f64;
    if l < 70.0 {
        "materials/wood-walnut"
    } else {
        "materials/wood-oak"
    }
}

fn fabric(color: &str) -> Value {
    json!({ "color": color, "roughness": 0.92, "metalness": 0.0, "sheen": 0.6 })
}

const BOOKS: [(&str, &str); 8] = [
    ("book_red", "#8c2b2b"),
    ("book_navy", "#22345a"),
    ("book_green", "#2f5a3c"),
    ("book_ochre", "#b8862f"),
    ("book_cream", "#d6cab0"),
    ("book_black", "#232326"),
    ("book_teal", "#2a6b6e"),
    ("book_plum", "#5a2e4a"),
];

/// A quad wound to face away from `inside`.
fn face(m: &mut Mesh, slot: &str, q: [V3; 4], inside: V3) {
    let n = cross(sub(q[1], q[0]), sub(q[2], q[0]));
    let c = mul(add(add(q[0], q[1]), add(q[2], q[3])), 0.25);
    if dot(n, sub(c, inside)) < 0.0 {
        m.quad(slot, [q[3], q[2], q[1], q[0]], false);
    } else {
        m.quad(slot, q, false);
    }
}

/// A square leg standing on `base`, `bottom` wide at the floor and `top`
/// wide at height `h`, with flat faces.
fn taper(m: &mut Mesh, slot: &str, base: V3, h: f64, bottom: f64, top: f64) {
    let ring = |s: f64, y: f64| -> [V3; 4] {
        let k = s * 0.5;
        let (x, y, z) = (base[0], base[1] + y, base[2]);
        [
            [x - k, y, z - k],
            [x + k, y, z - k],
            [x + k, y, z + k],
            [x - k, y, z + k],
        ]
    };
    let (b, t) = (ring(bottom, 0.0), ring(top, h));
    let mid = add(base, [0.0, h * 0.5, 0.0]);
    for i in 0..4 {
        let j = (i + 1) % 4;
        face(m, slot, [b[i], b[j], t[j], t[i]], mid);
    }
    face(m, slot, t, mid);
    face(m, slot, b, mid);
}

/// A soft cushion: a superellipsoid `size` big centred on `xf`. `round` is
/// the vertical exponent (1 is a plump pillow, small is a box with soft
/// edges) and `square` the footprint's.
fn cushion(
    m: &mut Mesh,
    slot: &str,
    xf: &Xf,
    size: V3,
    (round, square): (f64, f64),
    (segs, rings): (usize, usize),
) {
    let h = mul(size, 0.5);
    // Snap rounding noise (sin(TAU) is not 0) to zero: a small exponent
    // would blow it up into a visible crack along the seam.
    let sp = |c: f64, e: f64| {
        if c.abs() < 1e-9 {
            0.0
        } else if c > 0.0 {
            pow(c, e)
        } else {
            -pow(-c, e)
        }
    };
    let w = segs + 1;
    let mut pos = Vec::with_capacity(w * (rings + 1));
    for j in 0..=rings {
        let th = PI * j as f64 / rings as f64;
        let r = sp(sin(th), round);
        let y = sp(cos(th), round);
        for i in 0..=segs {
            let ph = TAU * i as f64 / segs as f64;
            pos.push([
                h[0] * r * sp(sin(ph), square),
                h[1] * y,
                h[2] * r * sp(cos(ph), square),
            ]);
        }
    }
    let mut tris = Vec::with_capacity(segs * rings * 2);
    for j in 0..rings {
        for i in 0..segs {
            let a = j * w + i;
            tris.push([a, a + w, a + w + 1]);
            tris.push([a, a + w + 1, a + 1]);
        }
    }
    let mut nrm = vec![[0.0; 3]; pos.len()];
    for t in &tris {
        let f = cross(sub(pos[t[1]], pos[t[0]]), sub(pos[t[2]], pos[t[0]]));
        for &k in t {
            nrm[k] = add(nrm[k], f);
        }
    }
    // Weld the seam and the poles so the shading has no cracks.
    for j in 0..=rings {
        let (a, b) = (j * w, j * w + segs);
        let s = add(nrm[a], nrm[b]);
        nrm[a] = s;
        nrm[b] = s;
    }
    for j in [0, rings] {
        let s = (0..w).fold([0.0; 3], |acc, i| add(acc, nrm[j * w + i]));
        for i in 0..w {
            nrm[j * w + i] = s;
        }
    }
    let mk = m.mark(slot);
    let part = m.part(slot);
    let base = part.pos.len() as u32;
    for (q, n) in pos.iter().zip(&nrm) {
        part.vert(*q, norm(*n));
    }
    for t in &tris {
        part.tri(base + t[0] as u32, base + t[1] as u32, base + t[2] as u32);
    }
    m.transform_since(mk, xf);
}

// ---- chairs ----------------------------------------------------------

/// Chair. `style`: `wooden` (dining chair with a slatted back), `armchair`
/// (upholstered) or `stool` (bar stool).
pub fn chair(p: &Params) -> Output {
    match p.s("style", "wooden").as_str() {
        "armchair" => upholstered(p, 1, 0.52, 0.17, "#7d8f6e"),
        "stool" => stool(p),
        _ => dining_chair(p),
    }
}

fn dining_chair(p: &Params) -> Output {
    let seat_h = p.f("seat_height", 0.46);
    let mut o = Output::model();
    o.slot_like("wood", "wood", wood(&p.s("wood", "#7b5232")))
        .textured(grain(&p.s("wood", "#7b5232")));
    let m = &mut o.mesh;
    let (sw, sd, t) = (0.44, 0.42, 0.028);
    let (lx, lz) = (sw * 0.5 - 0.03, sd * 0.5 - 0.03);
    let top = seat_h + 0.46;
    let lean = 0.07;
    let back_z = |y: f64| -lz - lean * ((y - seat_h) / (top - seat_h)).max(0.0);
    let tilt = atan2(lean, top - seat_h) * 180.0 / PI;
    let apron = seat_h - t - 0.035;
    for s in [-1.0, 1.0] {
        let x = s * lx;
        taper(m, "wood", [x, 0.0, lz], seat_h - t, 0.03, 0.038);
        m.bar(
            "wood",
            [x, 0.0, -lz - 0.015],
            [x, seat_h, -lz],
            0.036,
            0.036,
        );
        m.bar(
            "wood",
            [x, seat_h - 0.005, -lz],
            [x, top, back_z(top)],
            0.036,
            0.032,
        );
        m.block("wood", [x, apron, 0.0], [0.02, 0.06, 2.0 * lz]);
        m.block("wood", [x, 0.16, 0.0], [0.018, 0.024, 2.0 * lz]);
    }
    m.block("wood", [0.0, apron, lz], [2.0 * lx, 0.06, 0.02]);
    m.block("wood", [0.0, apron, -lz], [2.0 * lx, 0.06, 0.02]);
    m.block("wood", [0.0, 0.2, 0.0], [2.0 * lx, 0.022, 0.018]);
    m.rounded(
        "wood",
        &Xf::at([0.0, seat_h - t * 0.5, 0.012]),
        [sw + 0.02, t, sd + 0.03],
        0.009,
        2,
    );
    let lean_xf = |y: f64| Xf::at([0.0, y, back_z(y)]).of(&Xf::rot_x(-tilt));
    let (y_lo, y_hi) = (seat_h + 0.2, top - 0.05);
    m.rounded(
        "wood",
        &lean_xf(y_hi),
        [2.0 * lx + 0.03, 0.1, 0.026],
        0.008,
        2,
    );
    m.rounded("wood", &lean_xf(y_lo), [2.0 * lx, 0.035, 0.022], 0.006, 1);
    let n = p.count(3);
    for i in 0..n {
        let x = (i as f64 + 0.5) / n as f64 * 2.0 * lx * 0.8 - lx * 0.8;
        m.bar(
            "wood",
            [x, y_lo, back_z(y_lo)],
            [x, y_hi, back_z(y_hi)],
            0.04,
            0.014,
        );
    }
    o
}

fn stool(p: &Params) -> Output {
    let seat_h = p.f("seat_height", 0.75);
    let mut o = Output::model();
    o.slot_like("wood", "wood", wood(&p.s("wood", "#8a5a34")))
        .textured(grain(&p.s("wood", "#8a5a34")))
        .slot("metal", mat("#1d1f22", 0.4, 0.8));
    let segs = p.seg(28);
    let m = &mut o.mesh;
    let st = 0.045;
    m.lathe(
        "wood",
        &Xf::at([0.0, seat_h - st, 0.0]),
        &[
            (0.0, 0.0),
            (0.16, 0.0),
            (0.175, 0.008),
            (0.182, 0.024),
            (0.176, 0.038),
            (0.16, 0.044),
            (0.0, st),
        ],
        segs,
    );
    let (r_top, r_foot) = (0.12, 0.2);
    let under = seat_h - st;
    for k in 0..4 {
        let a = rad(45.0 + 90.0 * k as f64);
        let (c, s) = (cos(a), sin(a));
        m.rod(
            "metal",
            [r_foot * c, 0.0, r_foot * s],
            [r_top * c, under, r_top * s],
            0.012,
            p.seg(8),
        );
        m.cylinder(
            "metal",
            &Xf::at([r_foot * c, 0.0, r_foot * s]),
            0.016,
            0.014,
            0.012,
            p.seg(8),
        );
    }
    let r_at = |y: f64| r_foot + (r_top - r_foot) * y / under;
    m.torus(
        "metal",
        &Xf::at([0.0, 0.28, 0.0]),
        r_at(0.28),
        0.01,
        segs,
        p.seg(8),
    );
    m.torus(
        "metal",
        &Xf::at([0.0, under - 0.04, 0.0]),
        r_at(under - 0.04),
        0.009,
        segs,
        p.seg(6),
    );
    o
}

/// Sofas and armchairs: a padded base, arms, a back and loose cushions.
fn upholstered(
    p: &Params,
    seats_default: u64,
    seat_w_default: f64,
    arm: f64,
    color: &str,
) -> Output {
    let seats = p.u("seats", seats_default).clamp(1, 5) as usize;
    let seat_w = p.f("seat_width", seat_w_default);
    let d = p.f("depth", if seats == 1 { 0.86 } else { 0.92 });
    let w = seats as f64 * seat_w + 2.0 * arm;
    let mut o = Output::model();
    o.slot_tint("fabric", fabric(&p.s("fabric", color)))
        .textured("materials/fabric-linen")
        .slot_like("wood", "wood", wood("#4a3020"))
        .textured(grain("#4a3020"));
    let res = (p.seg(18), p.seg(10));
    let m = &mut o.mesh;
    let feet = 0.12;
    let deck = feet + 0.26;
    cushion(
        m,
        "fabric",
        &Xf::at([0.0, feet + 0.13, 0.02]),
        [w - 0.06, 0.27, d - 0.06],
        (0.2, 0.1),
        res,
    );
    for s in [-1.0, 1.0] {
        cushion(
            m,
            "fabric",
            &Xf::at([s * (w * 0.5 - arm * 0.5), feet + 0.25, 0.0]),
            [arm, 0.51, d],
            (0.3, 0.18),
            res,
        );
    }
    cushion(
        m,
        "fabric",
        &Xf::at([0.0, feet + 0.37, -d * 0.5 + 0.1]).of(&Xf::rot_x(-5.0)),
        [w - 0.03, 0.74, 0.2],
        (0.25, 0.14),
        res,
    );
    for i in 0..seats {
        let x = -w * 0.5 + arm + seat_w * (i as f64 + 0.5);
        cushion(
            m,
            "fabric",
            &Xf::at([x, deck + 0.07, 0.07]),
            [seat_w - 0.01, 0.15, d - 0.28],
            (0.35, 0.16),
            res,
        );
        cushion(
            m,
            "fabric",
            &Xf::at([x, deck + 0.29, -d * 0.5 + 0.27]).of(&Xf::rot_x(-12.0)),
            [seat_w - 0.02, 0.44, 0.17],
            (0.5, 0.2),
            res,
        );
    }
    for sx in [-1.0, 1.0] {
        for sz in [-1.0, 1.0] {
            taper(
                m,
                "wood",
                [sx * (w * 0.5 - 0.08), 0.0, sz * (d * 0.5 - 0.08)],
                feet,
                0.03,
                0.045,
            );
        }
    }
    o
}

/// Sofa with loose seat and back cushions. `seats` sets the width.
pub fn sofa(p: &Params) -> Output {
    upholstered(p, 3, 0.6, 0.2, "#4f5d73")
}

// ---- tables ----------------------------------------------------------

/// Table. `style`: `dining`, `coffee` (low, with a shelf) or `desk` (with a
/// drawer pedestal).
pub fn table(p: &Params) -> Output {
    let style = p.s("style", "dining");
    let mut o = Output::model();
    let color = match style.as_str() {
        "coffee" => "#a77b50",
        "desk" => "#9b7650",
        _ => "#8a5f3a",
    };
    o.slot_like("wood", "wood", wood(&p.s("wood", color)))
        .textured(grain(&p.s("wood", color)))
        .slot("metal", mat("#b9bcc0", 0.3, 0.9));
    let m = &mut o.mesh;
    match style.as_str() {
        "coffee" => {
            let (l, w, h) = (p.f("length", 1.1), p.f("width", 0.6), p.f("height", 0.42));
            m.rounded(
                "wood",
                &Xf::at([0.0, h - 0.0225, 0.0]),
                [l, 0.045, w],
                0.012,
                2,
            );
            for sx in [-1.0, 1.0] {
                for sz in [-1.0, 1.0] {
                    taper(
                        m,
                        "wood",
                        [sx * (l * 0.5 - 0.07), 0.0, sz * (w * 0.5 - 0.07)],
                        h - 0.045,
                        0.04,
                        0.05,
                    );
                }
            }
            m.rounded(
                "wood",
                &Xf::at([0.0, 0.12, 0.0]),
                [l - 0.14, 0.022, w - 0.14],
                0.005,
                1,
            );
        }
        "desk" => {
            let (l, w, h) = (p.f("length", 1.4), p.f("width", 0.7), p.f("height", 0.75));
            let tt = 0.03;
            let body = h - tt;
            m.rounded(
                "wood",
                &Xf::at([0.0, h - tt * 0.5, 0.0]),
                [l, tt, w],
                0.006,
                2,
            );
            let pw = 0.42;
            let px = l * 0.5 - pw * 0.5 - 0.01;
            m.block("wood", [px, body * 0.5, -0.01], [pw, body, w - 0.06]);
            m.block(
                "wood",
                [-(l * 0.5 - 0.04), body * 0.5, -0.01],
                [0.03, body, w - 0.06],
            );
            m.block(
                "wood",
                [-0.05, body - 0.2, -(w * 0.5 - 0.06)],
                [l - 0.5, 0.36, 0.018],
            );
            let front = (w - 0.06) * 0.5 - 0.01;
            let plinth = 0.04;
            let dh = (body - plinth) / 3.0;
            let handle = |m: &mut Mesh, x: f64, y: f64, z: f64, len_m: f64| {
                m.block("metal", [x, y, z + 0.022], [len_m, 0.01, 0.01]);
                for dx in [-len_m * 0.42, len_m * 0.42] {
                    m.block("metal", [x + dx, y, z + 0.012], [0.01, 0.01, 0.02]);
                }
            };
            for i in 0..3 {
                let yc = plinth + dh * (i as f64 + 0.5);
                m.rounded(
                    "wood",
                    &Xf::at([px, yc, front + 0.009]),
                    [pw - 0.025, dh - 0.012, 0.018],
                    0.004,
                    1,
                );
                handle(m, px, yc + dh * 0.28, front + 0.009, 0.12);
            }
            let dx = -0.12;
            m.rounded(
                "wood",
                &Xf::at([dx, body - 0.045, front + 0.009]),
                [0.5, 0.07, 0.018],
                0.004,
                1,
            );
            m.block("wood", [dx, body - 0.045, front - 0.2], [0.5, 0.07, 0.4]);
            handle(m, dx, body - 0.045, front + 0.009, 0.16);
        }
        _ => {
            let (l, w, h) = (p.f("length", 1.6), p.f("width", 0.9), p.f("height", 0.75));
            let tt = 0.035;
            m.rounded(
                "wood",
                &Xf::at([0.0, h - tt * 0.5, 0.0]),
                [l, tt, w],
                0.008,
                2,
            );
            let (ix, iz) = (l * 0.5 - 0.09, w * 0.5 - 0.09);
            for sx in [-1.0, 1.0] {
                for sz in [-1.0, 1.0] {
                    taper(m, "wood", [sx * ix, 0.0, sz * iz], h - tt, 0.042, 0.068);
                }
            }
            let ay = h - tt - 0.045;
            for s in [-1.0, 1.0] {
                m.block("wood", [0.0, ay, s * iz], [2.0 * ix, 0.09, 0.022]);
                m.block("wood", [s * ix, ay, 0.0], [0.022, 0.09, 2.0 * iz]);
            }
        }
    }
    o
}

// ---- bed -------------------------------------------------------------

/// Bed: wooden frame with headboard and footboard, mattress, pillows and a
/// duvet with a turned-down sheet. `width` is the mattress width.
pub fn bed(p: &Params) -> Output {
    let mw = p.f("width", 1.4);
    let ml = p.f("length", 2.0);
    let mut o = Output::model();
    o.slot_like("wood", "wood", wood(&p.s("wood", "#8a6040")))
        .textured(grain(&p.s("wood", "#8a6040")))
        .slot("mattress", fabric("#e9e5dc"))
        .textured("materials/fabric-cotton")
        .slot("sheet", fabric("#f3f1ea"))
        .textured("materials/fabric-cotton")
        .slot_tint("duvet", fabric(&p.s("duvet", "#7d93ad")))
        .textured("materials/fabric-linen")
        .slot("pillow", fabric("#f1eee6"))
        .textured("materials/fabric-cotton");
    let res = (p.seg(20), p.seg(10));
    let m = &mut o.mesh;
    let rail = 0.3;
    let fw = mw + 0.08;
    let (zh, zf) = (-ml * 0.5 - 0.035, ml * 0.5 + 0.035);
    for s in [-1.0, 1.0] {
        let x = s * (fw * 0.5 - 0.035);
        m.block("wood", [x, 0.55, zh], [0.07, 1.1, 0.07]);
        m.block("wood", [x, 0.225, zf], [0.07, 0.45, 0.07]);
        m.block(
            "wood",
            [s * (fw * 0.5 - 0.02), rail - 0.07, 0.0],
            [0.04, 0.14, ml],
        );
    }
    m.rounded(
        "wood",
        &Xf::at([0.0, 0.73, zh]),
        [fw - 0.07, 0.6, 0.035],
        0.01,
        1,
    );
    m.rounded(
        "wood",
        &Xf::at([0.0, 1.12, zh]),
        [fw + 0.04, 0.05, 0.09],
        0.012,
        2,
    );
    m.rounded(
        "wood",
        &Xf::at([0.0, 0.34, zf]),
        [fw - 0.07, 0.18, 0.03],
        0.008,
        1,
    );
    m.rounded(
        "wood",
        &Xf::at([0.0, 0.47, zf]),
        [fw + 0.02, 0.04, 0.08],
        0.01,
        2,
    );
    m.block("wood", [0.0, rail - 0.02, 0.0], [mw, 0.03, ml]);
    m.rounded(
        "mattress",
        &Xf::at([0.0, rail + 0.11, 0.0]),
        [mw, 0.22, ml],
        0.05,
        3,
    );
    let top = rail + 0.22;
    let dl = ml * 0.7;
    let dz = ml * 0.5 + 0.04 - dl * 0.5;
    cushion(
        m,
        "duvet",
        &Xf::at([0.0, top + 0.05 - 0.17, dz]),
        [mw + 0.1, 0.34, dl],
        (0.2, 0.1),
        res,
    );
    cushion(
        m,
        "sheet",
        &Xf::at([0.0, top + 0.055 - 0.17, dz - dl * 0.5 + 0.08]),
        [mw + 0.11, 0.35, 0.19],
        (0.25, 0.15),
        res,
    );
    let pillows = if mw > 1.1 { 2 } else { 1 };
    for i in 0..pillows {
        let x = if pillows == 1 {
            0.0
        } else {
            (i as f64 - 0.5) * mw * 0.5
        };
        let pw = (mw / pillows as f64 - 0.08).min(0.66);
        cushion(
            m,
            "pillow",
            &Xf::at([x, top + 0.06, -ml * 0.5 + 0.25]).of(&Xf::rot_x(-12.0)),
            [pw, 0.16, 0.42],
            (0.9, 0.22),
            res,
        );
    }
    o
}

// ---- books -----------------------------------------------------------

/// A closed hardcover lying flat under `xf`: `size` is width (spine at -x
/// to fore-edge), thickness and length.
fn closed_book(m: &mut Mesh, xf: &Xf, size: V3, cover: &str, gilt: bool) {
    let [w, th, l] = size;
    let b = 0.003;
    m.cuboid(cover, &xf.of(&Xf::at([0.0, b * 0.5, 0.0])), [w, b, l]);
    m.cuboid(cover, &xf.of(&Xf::at([0.0, th - b * 0.5, 0.0])), [w, b, l]);
    m.rounded(
        cover,
        &xf.of(&Xf::at([-w * 0.5 + 0.004, th * 0.5, 0.0])),
        [0.009, th, l],
        (th * 0.5).min(0.004),
        2,
    );
    m.cuboid(
        "pages",
        &xf.of(&Xf::at([0.0, th * 0.5, 0.0])),
        [w - 0.008, th - 2.0 * b, l - 0.008],
    );
    if gilt {
        for z in [-l * 0.5 + 0.03, l * 0.5 - 0.03] {
            m.cuboid(
                "gilt",
                &xf.of(&Xf::at([-w * 0.5 - 0.0002, th * 0.5, z])),
                [0.002, th * 0.55, 0.007],
            );
        }
    }
}

/// Book. `style`: `single` (one hardcover lying flat, spine to the front)
/// or `stack` (a seeded pile of `count` books).
pub fn book(p: &Params) -> Output {
    let style = p.s("style", "single");
    let mut o = Output::model();
    let spine_front = Xf::rot_y(90.0);
    if style != "stack" {
        o.slot_tint("cover", json!({ "color": p.s("color", "#5e1c24"), "roughness": 0.75, "metalness": 0.0, "sheen": 0.3 }))
.textured("materials/leather")
            .slot("pages", mat("#efe6d0", 0.9, 0.0))
            .slot("gilt", mat("#c9a24a", 0.35, 0.9));
        closed_book(
            &mut o.mesh,
            &spine_front,
            [0.155, 0.03, 0.235],
            "cover",
            true,
        );
        return o;
    }
    let mut rng = p.rng();
    let n = p.u("count", 5).clamp(1, 8) as usize;
    let mut books: Vec<(V3, usize)> = Vec::new();
    let start = rng.below(BOOKS.len());
    for i in 0..n {
        let size = [
            rng.range(0.13, 0.19),
            rng.range(0.018, 0.05),
            rng.range(0.19, 0.27),
        ];
        books.push((size, (start + 3 * i) % BOOKS.len()));
    }
    books.sort_by(|a, b| (b.0[0] * b.0[2]).total_cmp(&(a.0[0] * a.0[2])));
    for (_, c) in &books {
        o.slot(
            BOOKS[*c].0,
            json!({ "color": BOOKS[*c].1, "roughness": 0.75, "metalness": 0.0, "sheen": 0.3 }),
        );
    }
    o.slot("pages", mat("#efe6d0", 0.9, 0.0))
        .slot("gilt", mat("#c9a24a", 0.35, 0.9));
    let mut y = 0.0;
    for (size, c) in &books {
        let yaw = rng.jitter(10.0) + if rng.f() < 0.2 { 180.0 } else { 0.0 };
        let xf = Xf::at([rng.jitter(0.012), y, rng.jitter(0.012)])
            .of(&Xf::rot_y(yaw))
            .of(&spine_front);
        closed_book(&mut o.mesh, &xf, *size, BOOKS[*c].0, rng.f() < 0.7);
        y += size[1];
    }
    o
}

/// Bookcase filled with seeded books: standing runs of varied heights and
/// colours, the odd leaning book and small lying stacks.
pub fn shelf(p: &Params) -> Output {
    let w = p.f("width", 0.9);
    let h = p.f("height", 1.85);
    let d = p.f("depth", 0.32);
    let rows = p.u("shelves", 5).clamp(1, 8) as usize;
    let fill = p.f("fill", 0.85);
    let mut rng = p.rng();
    let mut o = Output::model();
    o.slot_like("wood", "wood", wood(&p.s("wood", "#6e4a2e")))
        .textured(grain(&p.s("wood", "#6e4a2e")));
    for (name, c) in BOOKS {
        o.slot(
            name,
            json!({ "color": c, "roughness": 0.75, "metalness": 0.0, "sheen": 0.3 }),
        );
    }
    o.slot("gilt", mat("#c9a24a", 0.35, 0.9));
    let m = &mut o.mesh;
    let t = 0.02;
    for s in [-1.0, 1.0] {
        m.block("wood", [s * (w * 0.5 - t * 0.5), h * 0.5, 0.0], [t, h, d]);
    }
    m.rounded(
        "wood",
        &Xf::at([0.0, h - t * 0.5, 0.006]),
        [w + 0.024, t, d + 0.012],
        0.004,
        1,
    );
    let plinth = 0.07;
    m.block(
        "wood",
        [0.0, plinth * 0.5, d * 0.5 - 0.02],
        [w - 2.0 * t, plinth, t],
    );
    m.block(
        "wood",
        [0.0, h * 0.5, -d * 0.5 + 0.004],
        [w - 0.002, h, 0.008],
    );
    m.block(
        "wood",
        [0.0, plinth + t * 0.5, 0.0],
        [w - 2.0 * t, t, d - 0.01],
    );
    let floor0 = plinth + t;
    let room = (h - t - floor0 - (rows - 1) as f64 * t) / rows as f64;
    let (x0, x1) = (-w * 0.5 + t + 0.004, w * 0.5 - t - 0.004);
    let front = d * 0.5 - 0.02;
    for i in 0..rows {
        let y = floor0 + i as f64 * (room + t);
        if i > 0 {
            m.block("wood", [0.0, y - t * 0.5, 0.0], [w - 2.0 * t, t, d - 0.01]);
        }
        let end = x0 + (x1 - x0) * clamp(fill + rng.jitter(0.15), 0.3, 1.0);
        let mut x = x0 + rng.range(0.0, 0.02);
        let n = p.count(40);
        for _ in 0..n {
            if rng.f() < 0.06 && end - x > 0.26 {
                let k = 2 + rng.below(3);
                let bw = rng.range(0.16, 0.21);
                let mut yy = y;
                for _ in 0..k {
                    let th = rng.range(0.02, 0.04);
                    let bd = rng.range(0.15, 0.2).min(d - 0.04);
                    let slot = BOOKS[rng.below(BOOKS.len())].0;
                    let xf = Xf::at([x + bw * 0.5, yy + th * 0.5, front - bd * 0.5])
                        .of(&Xf::rot_y(rng.jitter(4.0)));
                    m.cuboid(slot, &xf, [bw, th, bd]);
                    yy += th;
                }
                x += bw + 0.01;
                continue;
            }
            let bt = rng.range(0.018, 0.05);
            let bh = rng.range(0.17, 0.29).min(room - 0.02);
            let bd = rng.range(0.14, 0.22).min(d - 0.04);
            let slot = BOOKS[rng.below(BOOKS.len())].0;
            if x + bt > end {
                let a = rng.range(8.0, 16.0);
                let px = x + bh * sin(rad(a));
                if px + bt * cos(rad(a)) < x1 && rng.f() < 0.6 {
                    let xf = Xf::at([px, y, front - bd * 0.5])
                        .of(&Xf::rot_z(a))
                        .of(&Xf::at([bt * 0.5, bh * 0.5, 0.0]));
                    m.cuboid(slot, &xf, [bt, bh, bd]);
                }
                break;
            }
            m.block(
                slot,
                [x + bt * 0.5, y + bh * 0.5, front - bd * 0.5],
                [bt, bh, bd],
            );
            if rng.f() < 0.35 {
                m.block(
                    "gilt",
                    [x + bt * 0.5, y + bh * 0.84, front + 0.0006],
                    [bt * 0.7, 0.01, 0.0012],
                );
            }
            x += bt + rng.range(0.0, 0.002);
        }
    }
    o
}

// ---- lamps -----------------------------------------------------------

/// Lamp. `style`: `floor` (brass pole with a glowing fabric drum shade) or
/// `desk` (enamelled articulated arm with a cone shade). Both carry a
/// point light at the bulb.
pub fn lamp(p: &Params) -> Output {
    let style = p.s("style", "floor");
    let warm = p.s("light_color", "#ffd49a");
    let segs = p.seg(24);
    let mut o = Output::model();
    if style == "desk" {
        let intensity = p.f("intensity", 2.5);
        o.slot_tint(
            "enamel",
            json!({ "color": "#2d5f6e", "roughness": 0.35, "metalness": 0.3, "clearcoat": 0.5 }),
        )
        .slot("reflector", mat("#e8e6e0", 0.3, 0.6))
        .slot("metal", mat("#c9ccd0", 0.2, 1.0))
        .slot("bulb", glow("#fff6e0", &warm, 6.0));
        let m = &mut o.mesh;
        m.lathe(
            "enamel",
            &Xf::IDENTITY,
            &[
                (0.0, 0.0),
                (0.085, 0.0),
                (0.085, 0.0),
                (0.085, 0.018),
                (0.075, 0.028),
                (0.02, 0.034),
                (0.0, 0.034),
            ],
            segs,
        );
        let j0 = [0.0, 0.06, -0.03];
        let j1 = [0.0, 0.37, -0.1];
        let j2 = [0.0, 0.45, 0.15];
        m.cylinder(
            "metal",
            &Xf::at([0.0, 0.03, -0.03]),
            0.012,
            0.012,
            0.03,
            p.seg(10),
        );
        for x in [-0.012, 0.012] {
            m.rod(
                "enamel",
                add(j0, [x, 0.0, 0.0]),
                add(j1, [x, 0.0, 0.0]),
                0.005,
                p.seg(8),
            );
            m.rod(
                "enamel",
                add(j1, [x, 0.0, 0.0]),
                add(j2, [x, 0.0, 0.0]),
                0.005,
                p.seg(8),
            );
        }
        for j in [j0, j1, j2] {
            m.cylinder(
                "metal",
                &Xf::at(add(j, [-0.02, 0.0, 0.0])).of(&Xf::rot_z(-90.0)),
                0.011,
                0.011,
                0.04,
                p.seg(10),
            );
        }
        let dir = norm([0.0, -1.0, 0.5]);
        let head = Xf::at(j2).of(&Xf::y_to(dir));
        m.lathe(
            "enamel",
            &head,
            &[(0.0, -0.01), (0.03, -0.01), (0.032, 0.04), (0.085, 0.14)],
            segs,
        );
        m.lathe(
            "reflector",
            &head,
            &[(0.083, 0.14), (0.03, 0.042), (0.028, 0.0), (0.0, -0.005)],
            segs,
        );
        let bulb = add(j2, mul(dir, 0.08));
        m.sphere(
            "bulb",
            &Xf::at(bulb).of(&Xf::scale([0.024; 3])),
            p.seg(12),
            p.seg(8),
        );
        o.point_light(&warm, intensity, add(j2, mul(dir, 0.12)), 3.5);
        return o;
    }
    let intensity = p.f("intensity", 5.0);
    let height = p.f("height", 1.6);
    o.slot("metal", mat("#b08d57", 0.3, 1.0))
        .slot_tint(
            "shade",
            json!({ "color": "#efe3c8", "roughness": 0.9, "metalness": 0.0, "emissive": warm, "emissive_intensity": 0.6, "double_sided": true }),
        )
        .slot("bulb", glow("#fff6e0", &warm, 6.0));
    let m = &mut o.mesh;
    m.lathe(
        "metal",
        &Xf::IDENTITY,
        &[
            (0.0, 0.0),
            (0.15, 0.0),
            (0.15, 0.0),
            (0.15, 0.014),
            (0.13, 0.03),
            (0.03, 0.045),
            (0.0, 0.05),
        ],
        segs,
    );
    let (lo, hi) = (height - 0.32, height - 0.02);
    let bulb_y = lo + 0.13;
    m.cylinder(
        "metal",
        &Xf::at([0.0, 0.04, 0.0]),
        0.011,
        0.011,
        bulb_y - 0.1,
        p.seg(10),
    );
    m.cylinder(
        "metal",
        &Xf::at([0.0, bulb_y - 0.07, 0.0]),
        0.018,
        0.016,
        0.045,
        p.seg(12),
    );
    m.sphere(
        "bulb",
        &Xf::at([0.0, bulb_y, 0.0]).of(&Xf::scale([0.032, 0.04, 0.032])),
        p.seg(12),
        p.seg(8),
    );
    let (r_lo, r_hi) = (0.21, 0.17);
    m.lathe("shade", &Xf::IDENTITY, &[(r_lo, lo), (r_hi, hi)], segs * 2);
    m.torus("metal", &Xf::at([0.0, lo, 0.0]), r_lo, 0.003, segs * 2, 4);
    m.torus("metal", &Xf::at([0.0, hi, 0.0]), r_hi, 0.003, segs * 2, 4);
    m.torus(
        "metal",
        &Xf::at([0.0, bulb_y + 0.06, 0.0]),
        0.02,
        0.003,
        p.seg(10),
        4,
    );
    for k in 0..3 {
        let a = rad(120.0 * k as f64 + 30.0);
        m.rod(
            "metal",
            [0.02 * sin(a), bulb_y + 0.06, 0.02 * cos(a)],
            [r_hi * sin(a), hi, r_hi * cos(a)],
            0.0025,
            4,
        );
    }
    o.point_light(&warm, intensity, [0.0, bulb_y, 0.0], 6.0);
    o
}

// ---- cups ------------------------------------------------------------

/// Cup. `style`: `mug` (with coffee in it) or `teacup` (on a saucer, with a
/// gilt rim and tea).
pub fn cup(p: &Params) -> Output {
    let style = p.s("style", "mug");
    let segs = p.seg(if style == "teacup" { 24 } else { 32 });
    let mut o = Output::model();
    if style == "teacup" {
        o.slot_tint(
            "china",
            json!({ "color": "#ebe6db", "roughness": 0.18, "metalness": 0.0, "clearcoat": 0.8 }),
        )
        .textured("materials/ceramic-glazed")
        .slot("gilt", mat("#c9a24a", 0.3, 1.0))
        .slot("tea", mat("#7a3c14", 0.06, 0.0));
        let m = &mut o.mesh;
        m.lathe(
            "china",
            &Xf::IDENTITY,
            &[
                (0.0, 0.0),
                (0.032, 0.0),
                (0.034, 0.003),
                (0.05, 0.006),
                (0.068, 0.012),
                (0.075, 0.0165),
                (0.074, 0.0185),
                (0.07, 0.0175),
                (0.05, 0.0105),
                (0.036, 0.0085),
                (0.0, 0.0085),
            ],
            segs,
        );
        let base = 0.0085;
        let r_out = |y: f64| {
            let t = clamp((y - 0.004) / 0.052, 0.0, 1.0);
            0.021 + 0.025 * (1.0 - (1.0 - t) * (1.0 - t))
        };
        let mut prof = vec![(0.0, 0.0), (0.019, 0.0), (0.021, 0.004)];
        let k = p.seg(8);
        for i in 1..=k {
            let y = 0.004 + 0.052 * i as f64 / k as f64;
            prof.push((r_out(y), y));
        }
        prof.push((0.0455, 0.057));
        for i in (0..=k).rev() {
            let y = 0.008 + 0.048 * i as f64 / k as f64;
            prof.push((r_out(y) - 0.0028, y));
        }
        prof.push((0.0, 0.0075));
        let cup_xf = Xf::at([0.0, base, 0.0]);
        m.lathe("china", &cup_xf, &prof, segs);
        m.torus(
            "gilt",
            &Xf::at([0.0, base + 0.0565, 0.0]),
            0.0448,
            0.0011,
            segs,
            4,
        );
        let ty = 0.043;
        m.disc(
            "tea",
            &Xf::at([0.0, base + ty, 0.0]),
            r_out(ty) - 0.0026,
            segs,
        );
        let hy = 0.033;
        let (cx, cy) = (r_out(hy) + 0.006, base + hy);
        let n = p.seg(14);
        let path: Vec<V3> = (0..=n)
            .map(|i| {
                let a = rad(120.0 - 240.0 * i as f64 / n as f64);
                [cx + 0.013 * cos(a), cy + 0.012 * sin(a), 0.0]
            })
            .collect();
        m.tube("china", &path, &|_| 0.0032, p.seg(8), true);
        return o;
    }
    o.slot_tint("glaze", json!({ "color": p.s("color", "#c8553d"), "roughness": 0.25, "metalness": 0.0, "clearcoat": 0.6 }))
.textured("materials/ceramic-glazed")
        .slot("coffee", mat("#2e1a10", 0.1, 0.0));
    let m = &mut o.mesh;
    let (r, h, wall) = (0.041, 0.096, 0.0045);
    m.lathe(
        "glaze",
        &Xf::IDENTITY,
        &[
            (0.0, 0.0),
            (r - 0.004, 0.0),
            (r, 0.005),
            (r, h - 0.002),
            (r - 0.001, h),
            (r - wall + 0.001, h),
            (r - wall, h - 0.002),
            (r - wall, 0.012),
            (0.0, 0.012),
        ],
        segs,
    );
    m.disc(
        "coffee",
        &Xf::at([0.0, h - 0.018, 0.0]),
        r - wall + 0.0005,
        segs,
    );
    let (cx, cy) = (r + 0.004, h * 0.52);
    let n = p.seg(16);
    let path: Vec<V3> = (0..=n)
        .map(|i| {
            let a = rad(105.0 - 210.0 * i as f64 / n as f64);
            [cx + 0.026 * cos(a), cy + 0.03 * sin(a), 0.0]
        })
        .collect();
    m.tube("glaze", &path, &|_| 0.0055, p.seg(10), true);
    o
}

// ---- plants ----------------------------------------------------------

struct Leaf {
    base: V3,
    dir: V3,
    side: V3,
    length: f64,
    width: f64,
    droop: f64,
    fold: f64,
    twist: f64,
}

/// A leaf as a strip of double-sided quads, creased along the midrib,
/// bending down by `droop` and twisting by `twist` radians toward the tip.
fn leaf(m: &mut Mesh, slot: &str, l: &Leaf, segs: usize, shape: &dyn Fn(f64) -> f64) {
    let step = l.length / segs as f64;
    let mut c = l.base;
    let mut prev: Option<[V3; 3]> = None;
    for k in 0..=segs {
        let t = k as f64 / segs as f64;
        let d = norm(add(l.dir, [0.0, -l.droop * t, 0.0]));
        let s0 = Xf::axis_angle(d, l.twist * t).v(l.side);
        let s = norm(sub(s0, mul(d, dot(s0, d))));
        let n = cross(s, d);
        let hw = (l.width * shape(t)).max(0.003) * 0.5;
        let row = [
            sub(c, mul(s, hw)),
            add(c, mul(n, l.fold * hw)),
            add(c, mul(s, hw)),
        ];
        if let Some(pr) = prev {
            m.quad(slot, [pr[0], row[0], row[1], pr[1]], true);
            m.quad(slot, [pr[1], row[1], row[2], pr[2]], true);
        }
        prev = Some(row);
        c = add(c, mul(d, step));
    }
}

/// House plant in a pot. `species`: `leafy` (broad pointed leaves on
/// arching stems, terracotta pot) or `snake` (tall upright sword leaves,
/// white ceramic pot).
pub fn plant_pot(p: &Params) -> Output {
    let species = p.s("species", "leafy");
    let snake = species == "snake";
    let mut rng = p.rng();
    let segs = p.seg(28);
    let mut o = Output::model();
    if snake {
        o.slot_tint(
            "pot",
            json!({ "color": "#e8e4dc", "roughness": 0.35, "metalness": 0.0, "clearcoat": 0.4 }),
        );
    } else {
        o.slot_tint("pot", mat("#b3633d", 0.85, 0.0));
    }
    o.slot("soil", mat_surface("#3a2a1e", 1.0, 0.0, "gravel", 0.01))
        .slot("stem", mat("#4f6b2e", 0.7, 0.0))
        .slot("leaf", json!({ "color": if snake { "#2e5a2f" } else { "#2f6b2c" }, "roughness": 0.55, "metalness": 0.0, "sheen": 0.2, "double_sided": true }))
        .slot("leaf_light", json!({ "color": if snake { "#5b7f35" } else { "#4a8a35" }, "roughness": 0.55, "metalness": 0.0, "sheen": 0.2, "double_sided": true }));
    let m = &mut o.mesh;
    let (soil_y, soil_r) = if snake {
        m.lathe(
            "pot",
            &Xf::IDENTITY,
            &[
                (0.0, 0.0),
                (0.095, 0.0),
                (0.105, 0.008),
                (0.11, 0.03),
                (0.11, 0.3),
                (0.104, 0.3),
                (0.104, 0.27),
            ],
            segs,
        );
        (0.27, 0.105)
    } else {
        m.lathe(
            "pot",
            &Xf::IDENTITY,
            &[
                (0.0, 0.0),
                (0.085, 0.0),
                (0.115, 0.19),
                (0.128, 0.19),
                (0.13, 0.235),
                (0.118, 0.235),
                (0.108, 0.212),
            ],
            segs,
        );
        (0.212, 0.109)
    };
    m.disc("soil", &Xf::at([0.0, soil_y, 0.0]), soil_r, segs);
    let up = [0.0, 1.0, 0.0];
    if snake {
        let n = p.count(10);
        let shape = |t: f64| (0.55 + 0.45 * smoothstep(0.0, 0.2, t)) * pow(1.0 - t, 0.4);
        for i in 0..n {
            let az = rad(137.5 * i as f64) + rng.jitter(0.3);
            let r = rng.range(0.0, 0.06);
            let base = [r * cos(az), soil_y - 0.01, r * sin(az)];
            let lean = rng.range(0.05, 0.32);
            let l = Leaf {
                base,
                dir: norm([lean * cos(az), 1.0, lean * sin(az)]),
                side: [cos(az + 1.4), 0.0, sin(az + 1.4)],
                length: rng.range(0.42, 0.72),
                width: rng.range(0.06, 0.09),
                droop: rng.range(0.0, 0.08),
                fold: 0.3,
                twist: rng.jitter(1.0),
            };
            let slot = if i % 3 == 0 { "leaf_light" } else { "leaf" };
            leaf(m, slot, &l, p.seg(7), &shape);
        }
        return o;
    }
    let n = p.count(18);
    let shape = |t: f64| sin(PI * pow(t, 0.75));
    for i in 0..n {
        let f = i as f64 / n.max(2) as f64;
        let az = rad(137.5 * i as f64) + rng.jitter(0.25);
        let out = [cos(az), 0.0, sin(az)];
        let tilt = rad(12.0 + 45.0 * f + rng.jitter(6.0));
        let stem_l = rng.range(0.2, 0.32) * (1.15 - 0.45 * f);
        let base = [0.02 * cos(az + 2.0), soil_y - 0.01, 0.02 * sin(az + 2.0)];
        let path: Vec<V3> = (0..=4)
            .map(|k| {
                let t = k as f64 / 4.0;
                add(
                    base,
                    add(
                        mul(out, stem_l * sin(tilt) * pow(t, 1.4)),
                        mul(up, stem_l * cos(tilt) * t),
                    ),
                )
            })
            .collect();
        m.tube("stem", &path, &|t| 0.0045 - 0.0015 * t, p.seg(5), false);
        let lt = tilt + rad(25.0);
        let l = Leaf {
            base: path[4],
            dir: norm(add(mul(out, sin(lt)), mul(up, cos(lt)))),
            side: norm(cross(up, out)),
            length: rng.range(0.16, 0.25),
            width: rng.range(0.075, 0.11),
            droop: rng.range(0.3, 0.7),
            fold: 0.35,
            twist: rng.jitter(0.25),
        };
        let slot = if rng.f() < 0.4 { "leaf_light" } else { "leaf" };
        leaf(m, slot, &l, p.seg(6), &shape);
    }
    o
}
