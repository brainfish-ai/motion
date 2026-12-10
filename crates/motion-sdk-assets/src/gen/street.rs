//! Street furniture and vehicles.

use serde_json::json;

use super::{glow, mat, mat_surface, Output, Params};
use crate::math::*;
use crate::mesh::Mesh;

fn iron() -> serde_json::Value {
    mat_surface("#202428", 0.45, 0.65, "noise", 0.25)
}

/// Street lamp. `style`: `lantern` (cast-iron post with a four-sided
/// lantern), `modern` (tapered pole with an LED arm) or `globe`.
pub fn lamp_post(p: &Params) -> Output {
    let style = p.s("style", "lantern");
    let h = p.f("height", if style == "modern" { 6.0 } else { 3.6 });
    let warm = p.s(
        "light_color",
        if style == "modern" {
            "#ffe8c8"
        } else {
            "#ffc27a"
        },
    );
    let intensity = p.f("intensity", if style == "modern" { 40.0 } else { 18.0 });
    let segs = p.seg(16);
    let mut o = Output::model();
    o.slot("metal", iron())
        .textured("materials/iron-painted")
        .slot("glass", glow("#fff1d6", &warm, 5.0));
    let m = &mut o.mesh;
    match style.as_str() {
        "modern" => {
            m.cylinder("metal", &Xf::IDENTITY, 0.13, 0.13, 0.5, segs);
            m.cylinder(
                "metal",
                &Xf::at([0.0, 0.5, 0.0]),
                0.09,
                0.055,
                h - 0.5,
                segs,
            );
            let arm = [
                [0.0, h - 0.25, 0.0],
                [0.0, h, 0.0],
                [0.4, h + 0.12, 0.0],
                [1.2, h + 0.12, 0.0],
            ];
            m.tube("metal", &arm, &|_| 0.045, p.seg(10), true);
            m.rounded(
                "metal",
                &Xf::at([1.3, h + 0.1, 0.0]),
                [0.6, 0.08, 0.24],
                0.03,
                2,
            );
            m.slab("glass", [1.3, h + 0.035, 0.0], [0.5, 0.02, 0.18]);
            o.point_light(&warm, intensity, [1.3, h - 0.05, 0.0], 18.0);
        }
        "globe" => {
            m.lathe(
                "metal",
                &Xf::IDENTITY,
                &[
                    (0.0, 0.0),
                    (0.2, 0.0),
                    (0.2, 0.08),
                    (0.2, 0.08),
                    (0.12, 0.2),
                    (0.07, 0.5),
                    (0.06, h - 0.45),
                    (0.09, h - 0.35),
                    (0.09, h - 0.3),
                    (0.0, h - 0.3),
                ],
                segs,
            );
            m.sphere(
                "glass",
                &Xf::at([0.0, h - 0.05, 0.0]).of(&Xf::scale([0.26; 3])),
                segs,
                p.seg(10),
            );
            o.point_light(&warm, intensity, [0.0, h - 0.05, 0.0], 12.0);
        }
        _ => {
            // Fluted cast-iron base, slim shaft, collar, then the lantern.
            m.lathe(
                "metal",
                &Xf::IDENTITY,
                &[
                    (0.0, 0.0),
                    (0.2, 0.0),
                    (0.2, 0.06),
                    (0.2, 0.06),
                    (0.17, 0.1),
                    (0.14, 0.35),
                    (0.1, 0.55),
                    (0.1, 0.6),
                    (0.1, 0.6),
                    (0.06, 0.66),
                    (0.05, h - 0.75),
                    (0.08, h - 0.7),
                    (0.08, h - 0.66),
                    (0.08, h - 0.66),
                    (0.0, h - 0.66),
                ],
                segs,
            );
            let top = h - 0.66;
            // Ladder bar.
            m.bar(
                "metal",
                [-0.3, top - 0.25, 0.0],
                [0.3, top - 0.25, 0.0],
                0.025,
                0.025,
            );
            // Lantern: square pyramid base, glass, corner posts, roof, finial.
            m.lathe(
                "metal",
                &Xf::at([0.0, top, 0.0]).of(&Xf::rot_y(45.0)),
                &[
                    (0.0, 0.0),
                    (0.1, 0.0),
                    (0.21, 0.12),
                    (0.21, 0.12),
                    (0.0, 0.12),
                ],
                4,
            );
            m.lathe(
                "glass",
                &Xf::at([0.0, top + 0.12, 0.0]).of(&Xf::rot_y(45.0)),
                &[
                    (0.0, 0.0),
                    (0.19, 0.0),
                    (0.19, 0.0),
                    (0.25, 0.42),
                    (0.25, 0.42),
                    (0.0, 0.42),
                ],
                4,
            );
            for k in 0..4 {
                let a = rad(45.0 + 90.0 * k as f64);
                let (c, s) = (sin(a), cos(a));
                m.bar(
                    "metal",
                    [0.2 * c, top + 0.12, 0.2 * s],
                    [0.26 * c, top + 0.55, 0.26 * s],
                    0.022,
                    0.022,
                );
            }
            m.lathe(
                "metal",
                &Xf::at([0.0, top + 0.54, 0.0]).of(&Xf::rot_y(45.0)),
                &[
                    (0.0, 0.0),
                    (0.34, 0.0),
                    (0.34, 0.0),
                    (0.34, 0.03),
                    (0.34, 0.03),
                    (0.06, 0.2),
                    (0.06, 0.2),
                    (0.0, 0.2),
                ],
                4,
            );
            m.lathe(
                "metal",
                &Xf::at([0.0, top + 0.74, 0.0]),
                &[(0.0, 0.0), (0.03, 0.0), (0.045, 0.06), (0.0, 0.14)],
                p.seg(8),
            );
            o.point_light(&warm, intensity, [0.0, top + 0.33, 0.0], 10.0);
        }
    }
    o
}

/// Bench. `style`: `park` (wooden slats on cast-iron ends) or `concrete`.
pub fn bench(p: &Params) -> Output {
    let style = p.s("style", "park");
    let len_m = p.f("length", 1.8);
    let mut o = Output::model();
    let mut rng = p.rng();
    if style == "concrete" {
        o.slot_like(
            "stone",
            "stucco",
            mat_surface("#a7a49d", 0.85, 0.0, "stucco", 0.05),
        )
        .textured("materials/concrete")
        .slot_like("wood", "wood", mat("#8a5a34", 0.7, 0.0))
        .textured("materials/wood-oak");
        let m = &mut o.mesh;
        for x in [-len_m * 0.36, len_m * 0.36] {
            m.rounded("stone", &Xf::at([x, 0.2, 0.0]), [0.3, 0.4, 0.45], 0.03, 2);
        }
        let n = p.count(6);
        for i in 0..n {
            let z = -0.2 + 0.4 * (i as f64 + 0.5) / n as f64;
            m.rounded(
                "wood",
                &Xf::at([0.0, 0.43, z]),
                [len_m, 0.05, 0.4 / n as f64 - 0.012],
                0.01,
                1,
            );
        }
        return o;
    }
    o.slot("metal", iron())
        .textured("materials/iron-painted")
        .slot_like("wood", "wood", mat("#8a5a34", 0.65, 0.0))
        .textured("materials/wood-oak");
    let m = &mut o.mesh;
    // Cast ends: leg, seat support and back post in one curve.
    for x in [-len_m * 0.42, len_m * 0.42] {
        let side = [
            [x, 0.0, 0.22],
            [x, 0.2, 0.2],
            [x, 0.41, 0.15],
            [x, 0.42, -0.05],
            [x, 0.45, -0.22],
            [x, 0.62, -0.27],
            [x, 0.86, -0.31],
        ];
        m.tube("metal", &side, &|t| 0.028 - 0.006 * t, p.seg(8), true);
        m.tube(
            "metal",
            &[[x, 0.0, -0.22], [x, 0.2, -0.2], [x, 0.43, -0.2]],
            &|_| 0.026,
            p.seg(8),
            true,
        );
        m.tube(
            "metal",
            &[[x - 0.0, 0.43, 0.2], [x, 0.58, 0.24], [x - 0.0, 0.62, 0.12]],
            &|_| 0.02,
            p.seg(8),
            true,
        );
    }
    // Seat slats (curving down at the front) and back slats.
    let seat = p.count(5);
    for i in 0..seat {
        let z = 0.18 - 0.38 * i as f64 / (seat - 1).max(1) as f64;
        let y = 0.44 + if i == 0 { -0.015 } else { 0.0 };
        let tilt = rng.jitter(0.6);
        m.rounded(
            "wood",
            &Xf::at([0.0, y, z]).of(&Xf::rot_z(tilt * 0.3)),
            [len_m, 0.035, 0.065],
            0.008,
            1,
        );
    }
    let back = p.count(3);
    for i in 0..back {
        let t = (i as f64 + 0.5) / back as f64;
        let y = 0.52 + 0.3 * t;
        let z = -0.24 - 0.065 * t;
        m.rounded(
            "wood",
            &Xf::at([0.0, y, z]).of(&Xf::rot_x(-12.0)),
            [len_m, 0.08, 0.03],
            0.008,
            1,
        );
    }
    o
}

/// Litter bin (`style`: `litter`, a slatted round bin) or `wheelie` bin.
pub fn bin(p: &Params) -> Output {
    let style = p.s("style", "litter");
    let mut o = Output::model();
    if style == "wheelie" {
        o.slot_tint(
            "body",
            json!({"color": "#2f5d3a", "roughness": 0.6, "metalness": 0.0}),
        )
        .slot("rubber", mat("#161616", 0.9, 0.0))
        .textured("materials/rubber");
        let m = &mut o.mesh;
        m.lathe(
            "body",
            &Xf::at([0.0, 0.06, 0.0])
                .of(&Xf::rot_y(45.0))
                .of(&Xf::scale([1.0, 1.0, 1.25])),
            &[
                (0.0, 0.0),
                (0.3, 0.0),
                (0.3, 0.0),
                (0.38, 0.92),
                (0.38, 0.92),
                (0.0, 0.92),
            ],
            4,
        );
        m.rounded(
            "body",
            &Xf::at([0.0, 0.99, 0.0]),
            [0.6, 0.04, 0.75],
            0.015,
            2,
        );
        m.rounded(
            "body",
            &Xf::at([0.0, 1.0, -0.38]),
            [0.5, 0.05, 0.05],
            0.02,
            2,
        );
        for x in [-0.27, 0.27] {
            m.cylinder(
                "rubber",
                &Xf::at([x, 0.1, -0.33])
                    .of(&Xf::rot_z(90.0))
                    .of(&Xf::at([0.0, -0.03, 0.0])),
                0.1,
                0.1,
                0.06,
                p.seg(16),
            );
        }
        m.rod("rubber", [-0.3, 0.1, -0.33], [0.3, 0.1, -0.33], 0.015, 6);
        return o;
    }
    o.slot("metal", iron())
        .textured("materials/iron-painted")
        .slot_like("wood", "wood", mat("#7a5232", 0.7, 0.0))
        .textured("materials/wood-oak")
        .slot("liner", mat("#151515", 0.8, 0.2));
    let m = &mut o.mesh;
    let r = 0.27;
    let h = 0.85;
    m.cylinder(
        "liner",
        &Xf::at([0.0, 0.06, 0.0]),
        r - 0.04,
        r - 0.03,
        h - 0.1,
        p.seg(16),
    );
    let n = p.count(16);
    for i in 0..n {
        let a = TAU * i as f64 / n as f64;
        let c = [r * sin(a), 0.0, r * cos(a)];
        m.cuboid(
            "wood",
            &Xf::at(add(c, [0.0, 0.08 + (h - 0.12) * 0.5, 0.0])).of(&Xf::rot_y(a * 180.0 / PI)),
            [0.075, h - 0.12, 0.022],
        );
    }
    for y in [0.15, h - 0.08] {
        m.torus(
            "metal",
            &Xf::at([0.0, y, 0.0]),
            r + 0.012,
            0.012,
            p.seg(24),
            6,
        );
    }
    m.lathe(
        "metal",
        &Xf::at([0.0, h - 0.04, 0.0]),
        &[
            (r + 0.03, 0.0),
            (r + 0.03, 0.06),
            (r + 0.03, 0.06),
            (r - 0.06, 0.06),
            (r - 0.06, 0.06),
            (r - 0.06, 0.0),
        ],
        p.seg(24),
    );
    m.cylinder("metal", &Xf::IDENTITY, 0.18, 0.16, 0.08, p.seg(16));
    o
}

/// Fire hydrant.
pub fn hydrant(p: &Params) -> Output {
    let mut o = Output::model();
    o.slot_tint("paint", mat_surface("#b8231c", 0.45, 0.2, "rust", 0.15))
        .slot("metal", mat("#8d8d88", 0.4, 0.9));
    let segs = p.seg(20);
    let m = &mut o.mesh;
    m.lathe(
        "paint",
        &Xf::IDENTITY,
        &[
            (0.0, 0.0),
            (0.17, 0.0),
            (0.17, 0.05),
            (0.17, 0.05),
            (0.13, 0.07),
            (0.12, 0.12),
            (0.12, 0.12),
            (0.14, 0.13),
            (0.14, 0.16),
            (0.14, 0.16),
            (0.115, 0.17),
            (0.115, 0.55),
            (0.115, 0.55),
            (0.15, 0.56),
            (0.15, 0.6),
            (0.15, 0.6),
            (0.12, 0.62),
            (0.11, 0.66),
            (0.08, 0.72),
            (0.0, 0.75),
        ],
        segs,
    );
    m.cylinder("metal", &Xf::at([0.0, 0.74, 0.0]), 0.03, 0.025, 0.04, 5);
    for (dir, r) in [
        ([1.0, 0.0, 0.0], 0.05),
        ([-1.0, 0.0, 0.0], 0.05),
        ([0.0, 0.0, 1.0], 0.07),
    ] {
        let base = [0.0, 0.42, 0.0];
        let a = add(base, mul(dir, 0.1));
        let b = add(base, mul(dir, 0.2));
        m.rod("paint", a, b, r, segs);
        m.rod("metal", b, add(b, mul(dir, 0.03)), r * 0.75, 6);
    }
    o
}

/// Road sign on a pole. `kind`: `stop`, `give_way`, `round` (blue
/// mandatory), `street_name`.
pub fn sign(p: &Params) -> Output {
    let kind = p.s("kind", "stop");
    let mut o = Output::model();
    let face = match kind.as_str() {
        "stop" => "#c4161c",
        "give_way" => "#f4f1e8",
        "round" => "#1f4e9c",
        _ => "#1c3d2b",
    };
    o.slot("metal", mat("#9a9c9e", 0.35, 0.85))
        .textured("materials/steel-galvanised")
        .slot("face", mat(face, 0.5, 0.05))
        .slot(
            "trim",
            mat(
                if kind == "give_way" {
                    "#c4161c"
                } else {
                    "#f4f1e8"
                },
                0.5,
                0.05,
            ),
        );
    let m = &mut o.mesh;
    let h = 2.6;
    m.cylinder("metal", &Xf::IDENTITY, 0.032, 0.032, h, p.seg(10));
    m.cylinder("metal", &Xf::at([0.0, h, 0.0]), 0.036, 0.0, 0.03, p.seg(10));
    let at = Xf::at([0.0, h - 0.4, 0.045]).of(&Xf::rot_x(90.0));
    match kind.as_str() {
        "stop" => {
            let oct = |r: f64| -> Vec<[f64; 2]> {
                (0..8)
                    .map(|i| {
                        let a = rad(22.5 + 45.0 * i as f64);
                        [r * cos(a), r * sin(a)]
                    })
                    .collect()
            };
            m.extrude("trim", &Xf::at([0.0, h - 0.4, 0.035]), &oct(0.38), 0.012);
            m.extrude("face", &Xf::at([0.0, h - 0.4, 0.047]), &oct(0.35), 0.004);
            m.bar(
                "trim",
                [-0.2, h - 0.4, 0.052],
                [0.2, h - 0.4, 0.052],
                0.06,
                0.002,
            );
        }
        "give_way" => {
            let tri = |r: f64| -> Vec<[f64; 2]> {
                (0..3)
                    .map(|i| {
                        let a = rad(-90.0 + 120.0 * i as f64);
                        [r * cos(a), r * sin(a)]
                    })
                    .collect()
            };
            m.extrude("trim", &Xf::at([0.0, h - 0.35, 0.035]), &tri(0.5), 0.012);
            m.extrude("face", &Xf::at([0.0, h - 0.35, 0.047]), &tri(0.33), 0.004);
        }
        "round" => {
            m.cylinder("trim", &at, 0.33, 0.33, 0.012, p.seg(32));
            m.cylinder(
                "face",
                &Xf::at([0.0, h - 0.4, 0.057]).of(&Xf::rot_x(90.0)),
                0.3,
                0.3,
                0.004,
                p.seg(32),
            );
            m.extrude(
                "trim",
                &Xf::at([0.0, h - 0.4, 0.062]),
                &[
                    [-0.04, -0.18],
                    [0.04, -0.18],
                    [0.04, 0.06],
                    [0.13, 0.06],
                    [0.0, 0.2],
                    [-0.13, 0.06],
                    [-0.04, 0.06],
                ],
                0.003,
            );
        }
        _ => {
            m.rounded(
                "trim",
                &Xf::at([0.0, h - 0.2, 0.05]),
                [0.9, 0.24, 0.025],
                0.02,
                2,
            );
            m.rounded(
                "face",
                &Xf::at([0.0, h - 0.2, 0.06]),
                [0.86, 0.2, 0.012],
                0.015,
                2,
            );
        }
    }
    o
}

/// City bicycle with a step-through frame and a basket.
pub fn bicycle(p: &Params) -> Output {
    let mut o = Output::model();
    o.slot_tint("frame", mat("#2f6f8f", 0.35, 0.3))
        .slot("rubber", mat("#141414", 0.85, 0.0))
        .textured("materials/rubber")
        .slot("metal", mat("#b9bcc0", 0.25, 0.95))
        .slot("leather", mat("#4a2c1a", 0.6, 0.0))
        .textured("materials/leather");
    let segs = p.seg(24);
    let m = &mut o.mesh;
    let r = 0.34;
    let (rear, front) = ([-0.52, r, 0.0], [0.52, r, 0.0]);
    for c in [rear, front] {
        m.torus(
            "rubber",
            &Xf::at(c).of(&Xf::rot_x(90.0)),
            r - 0.02,
            0.022,
            segs * 2,
            p.seg(8),
        );
        m.torus(
            "metal",
            &Xf::at(c).of(&Xf::rot_x(90.0)),
            r - 0.05,
            0.008,
            segs * 2,
            4,
        );
        m.cylinder(
            "metal",
            &Xf::at(add(c, [0.0, 0.0, -0.05])).of(&Xf::rot_x(90.0)),
            0.025,
            0.025,
            0.1,
            8,
        );
        let n = p.count(16);
        for i in 0..n {
            let a = TAU * i as f64 / n as f64;
            let rim = add(
                c,
                [
                    (r - 0.05) * cos(a),
                    (r - 0.05) * sin(a),
                    if i % 2 == 0 { 0.008 } else { -0.008 },
                ],
            );
            m.rod(
                "metal",
                add(c, [0.0, 0.0, if i % 2 == 0 { 0.03 } else { -0.03 }]),
                rim,
                0.0025,
                3,
            );
        }
    }
    let bb = [-0.05, 0.3, 0.0];
    let seat = [-0.22, 0.88, 0.0];
    let head = [0.38, 0.86, 0.0];
    let t = |m: &mut crate::mesh::Mesh, path: &[V3]| m.tube("frame", path, &|_| 0.02, 8, false);
    t(m, &[seat, add(bb, [-0.02, 0.05, 0.0])]);
    t(
        m,
        &[
            add(head, [0.0, -0.12, 0.0]),
            [0.15, 0.4, 0.0],
            add(bb, [0.03, 0.02, 0.0]),
        ],
    );
    for z in [-0.04, 0.04] {
        t(m, &[add(bb, [0.0, 0.0, z]), [rear[0], rear[1], z]]);
        t(
            m,
            &[
                [seat[0] + 0.03, seat[1] - 0.1, z * 0.5],
                [rear[0], rear[1], z],
            ],
        );
        t(
            m,
            &[
                [head[0] + 0.03, head[1] - 0.15, z * 0.6],
                [front[0], front[1], z],
            ],
        );
    }
    t(m, &[head, add(head, [0.06, -0.18, 0.0])]);
    m.rod("metal", head, add(head, [-0.04, 0.16, 0.0]), 0.014, 8);
    m.tube(
        "metal",
        &[
            [head[0] - 0.12, head[1] + 0.2, -0.28],
            [head[0] - 0.04, head[1] + 0.16, -0.18],
            [head[0] - 0.04, head[1] + 0.16, 0.18],
            [head[0] - 0.12, head[1] + 0.2, 0.28],
        ],
        &|_| 0.011,
        6,
        false,
    );
    for z in [-0.28, 0.28] {
        m.rod(
            "leather",
            [head[0] - 0.12, head[1] + 0.2, z],
            [head[0] - 0.12, head[1] + 0.2, z + 0.1 * z.signum()],
            0.016,
            8,
        );
    }
    m.rod("metal", seat, add(seat, [-0.02, 0.1, 0.0]), 0.012, 8);
    m.rounded(
        "leather",
        &Xf::at(add(seat, [-0.03, 0.12, 0.0])),
        [0.24, 0.05, 0.15],
        0.02,
        2,
    );
    m.rod(
        "metal",
        add(bb, [0.0, 0.0, -0.07]),
        add(bb, [0.0, 0.0, 0.07]),
        0.015,
        8,
    );
    m.cylinder(
        "metal",
        &Xf::at(add(bb, [0.0, 0.0, 0.07])).of(&Xf::rot_x(90.0)),
        0.08,
        0.08,
        0.005,
        segs,
    );
    m.bar(
        "metal",
        add(bb, [0.0, 0.0, 0.085]),
        add(bb, [0.0, -0.16, 0.085]),
        0.02,
        0.01,
    );
    m.bar(
        "metal",
        add(bb, [0.0, 0.0, -0.085]),
        add(bb, [0.0, 0.16, -0.085]),
        0.02,
        0.01,
    );
    // Basket.
    let bc = add(head, [0.18, 0.02, 0.0]);
    m.lathe(
        "metal",
        &Xf::at(bc).of(&Xf::rot_y(45.0)),
        &[
            (0.0, 0.0),
            (0.17, 0.0),
            (0.17, 0.0),
            (0.2, 0.2),
            (0.18, 0.2),
        ],
        4,
    );
    o
}

/// Car. `body`: `sedan`, `hatch` or `van`. A lofted body with wheel arches
/// and a glasshouse whose windows open onto a cabin (seats, dashboard,
/// steering wheel); lamps, grille and alloys come from the car-details sheet.
pub fn car(p: &Params) -> Output {
    let body = p.s("body", "sedan");
    let mut o = Output::model();
    o.slot_tint("paint", json!({"color": "#6d1f24", "roughness": 0.28, "metalness": 0.45, "clearcoat": 1.0, "clearcoat_roughness": 0.05}))
        .slot("glass", json!({"color": "#0b1014", "roughness": 0.02, "metalness": 0.0, "specular": 1.0, "opacity": 0.72, "double_sided": true}))
        .slot("rubber", mat("#1a1a1a", 0.9, 0.0))
        .textured("materials/rubber")
        .slot("chrome", mat("#c9ccd0", 0.15, 1.0))
        .slot("lamp_front", json!({"color": "#ffffff", "roughness": 0.15, "emissive": "#fff4e0", "emissive_intensity": 1.2, "emissive_map": {"texture": "albedo"}}))
        .textured("materials/car-details")
        .slot("lamp_rear", json!({"color": "#ffffff", "roughness": 0.2, "emissive": "#ff6050", "emissive_intensity": 0.8, "emissive_map": {"texture": "albedo"}}))
        .textured("materials/car-details")
        .slot("details", json!({"color": "#ffffff", "roughness": 0.4, "clearcoat": 0.6}))
        .textured("materials/car-details")
        .slot("trim", mat("#16181b", 0.55, 0.05))
        .slot("interior", mat("#3a3b3e", 0.95, 0.0))
        .textured("materials/fabric-twill")
        .slot("seats", mat("#4a3a30", 0.6, 0.0))
        .textured("materials/leather");
    let b = CarBody::new(&body);
    let m = &mut o.mesh;
    let (hl, w) = (b.l * 0.5, b.w);

    // Lower body: superellipse sections lofted nose to tail, closed by flat
    // fascias. Its lid inside the glasshouse is the cabin floor you see.
    let n_x = p.seg(76);
    let n_s = p.seg(32);
    let xe = hl * 0.995;
    let xs: Vec<f64> = (0..=n_x)
        .map(|i| xe - 2.0 * xe * i as f64 / n_x as f64)
        .collect();
    let rows: Vec<Vec<V3>> = xs
        .iter()
        .map(|&x| {
            let (yb, yt, a) = (b.bottom(x), b.top(x), b.half_width(x));
            (0..n_s)
                .map(|j| {
                    let t = TAU * j as f64 / n_s as f64;
                    let (z, y) = superellipse(t, CarBody::N);
                    [x, (yb + yt) * 0.5 + (yt - yb) * 0.5 * y, a * z]
                })
                .collect()
        })
        .collect();
    let cabin = (b.xr0 + 0.04, b.xw0 - 0.06);
    let lid = |i: usize, j: usize| -> Option<&'static str> {
        let c = |ii: usize, jj: usize| rows[ii][jj % n_s];
        let q = [c(i, j), c(i + 1, j), c(i + 1, j + 1), c(i, j + 1)];
        let x = q.iter().map(|v| v[0]).sum::<f64>() * 0.25;
        let z = q.iter().map(|v| v[2]).sum::<f64>() * 0.25;
        let y = q.iter().map(|v| v[1]).sum::<f64>() * 0.25;
        let inside = x > cabin.0 && x < cabin.1 && z.abs() < b.half_width(x) - 0.1;
        Some(if inside && y > b.top(x) - 0.06 {
            "interior"
        } else {
            "paint"
        })
    };
    m.grid(&rows, true, false, &lid);
    for (k, &x) in [xs[0], xs[n_x]].iter().enumerate() {
        let ring = &rows[if k == 0 { 0 } else { n_x }];
        let s = if k == 0 { 1.0 } else { -1.0 };
        let c = [x, (b.bottom(x) + b.top(x)) * 0.5, 0.0];
        let part = m.part("paint");
        let ci = part.vert(c, [s, 0.0, 0.0]);
        let vs: Vec<u32> = ring.iter().map(|&v| part.vert(v, [s, 0.0, 0.0])).collect();
        for j in 0..n_s {
            let (a, bb) = (vs[j], vs[(j + 1) % n_s]);
            if k == 0 {
                part.tri(ci, bb, a);
            } else {
                part.tri(ci, a, bb);
            }
        }
    }

    // Glasshouse: windscreen, roof and rear screen lofted over the belt;
    // window quads are glass, pillars and roof paint.
    let ns = 8;
    let half = 6;
    let n_g = p.seg(96);
    let gx = b.glasshouse_stations(n_g);
    let mut tags: Vec<char> = Vec::new();
    tags.extend(std::iter::repeat_n('S', ns));
    tags.extend(std::iter::repeat_n('C', 3));
    tags.extend(std::iter::repeat_n('R', half));
    let right = tags.clone();
    tags.extend(right.iter().rev());
    let grows: Vec<Vec<V3>> = gx
        .iter()
        .map(|&x| b.glasshouse_section(x, ns, half))
        .collect();
    let glass_at = |i: usize, j: usize| -> Option<&'static str> {
        let q = [
            grows[i][j],
            grows[i + 1][j],
            grows[i + 1][j + 1],
            grows[i][j + 1],
        ];
        let x = q.iter().map(|v| v[0]).sum::<f64>() * 0.25;
        let y = q.iter().map(|v| v[1]).sum::<f64>() * 0.25;
        let z = q.iter().map(|v| v[2]).sum::<f64>() * 0.25;
        Some(if b.is_glass(tags[j], x, y, z) {
            "glass"
        } else {
            "paint"
        })
    };
    m.grid(&grows, false, false, &glass_at);

    // Wheels: rounded tyres, alloy faces, arch liners and a closed wheel well.
    let r = b.wheel_r;
    let tw = 0.22;
    let segs = p.seg(40);
    for xa in b.axles() {
        for s in [-1.0, 1.0] {
            let zc = s * (w * 0.5 - 0.03 - tw * 0.5);
            let rim = r * 0.64;
            let hw = tw * 0.5;
            m.lathe(
                "rubber",
                &Xf::at([xa, r, zc]).of(&Xf::rot_x(90.0)),
                &[
                    (rim, -hw + 0.012),
                    (r - 0.035, -hw),
                    (r - 0.008, -hw + 0.025),
                    (r, -hw + 0.06),
                    (r, hw - 0.06),
                    (r - 0.008, hw - 0.025),
                    (r - 0.035, hw),
                    (rim, hw - 0.012),
                ],
                segs,
            );
            wheel_face(m, [xa, r, zc + s * (hw - 0.02)], s, rim * 1.02, segs);
            wheel_face(m, [xa, r, zc - s * (hw - 0.02)], -s, rim * 0.9, 8);
            let rr = r + 0.055;
            let liner: Vec<Vec<V3>> = (0..=12)
                .map(|k| {
                    let t = std::f64::consts::PI * k as f64 / 12.0;
                    let (cx, cy) = (xa + rr * t.cos(), r + rr * t.sin());
                    vec![
                        [cx, cy, s * (w * 0.5 - 0.3)],
                        [cx, cy, s * (w * 0.5 + 0.005)],
                    ]
                })
                .collect();
            m.grid(&liner, false, s < 0.0, &|_, _| Some("trim"));
        }
        m.block(
            "trim",
            [xa, (0.18 + r + 0.3) * 0.5, 0.0],
            [0.62, r + 0.12, w - 0.6],
        );
    }

    // Fascias: lamps and grille from the details sheet, bumpers and sills.
    let front = [xe + 0.004, 0.0, 0.0];
    let (fy0, fy1) = (b.bottom(xe), b.top(xe));
    let (ry0, ry1) = (b.bottom(-xe), b.top(-xe));
    let cap = b.half_width(xe);
    for s in [-1.0, 1.0] {
        let (y0, y1) = (
            lerpf(fy0, fy1, 0.55),
            lerpf(fy0, fy1, if b.van { 0.86 } else { 0.93 }),
        );
        let z = [s * cap * 0.42, s * (b.side_z(xe - 0.2, y0) - 0.01)];
        wrap_decal(
            m,
            &b,
            "lamp_front",
            1.0,
            z,
            [y0, y1],
            [0.0, 0.08, 0.5, 0.42],
        );
        let (y0, y1) = if b.van {
            (lerpf(ry0, ry1, 0.25), lerpf(ry0, ry1, 0.85))
        } else {
            (lerpf(ry0, ry1, 0.52), lerpf(ry0, ry1, 0.88))
        };
        let inner = if b.van { cap * 0.8 } else { cap * 0.45 };
        let z = [s * inner, s * (b.side_z(-xe + 0.18, y0) - 0.01)];
        wrap_decal(
            m,
            &b,
            "lamp_rear",
            -1.0,
            z,
            [y0, y1],
            [0.5, 0.03, 1.0, 0.47],
        );
    }
    let gy = lerpf(fy0, fy1, 0.3);
    decal(
        m,
        "details",
        front,
        1.0,
        0.0,
        gy,
        cap * 0.9,
        0.11,
        [0.02, 0.55, 0.48, 0.7],
    );
    for (x, d) in [(xe, 1.0), (-xe, -1.0)] {
        let y = b.bottom(x) + 0.04;
        m.rounded(
            "trim",
            &Xf::at([x + d * 0.01, y, 0.0]),
            [0.08, 0.09, cap * 2.0 - 0.06],
            0.03,
            2,
        );
    }
    for s in [-1.0, 1.0] {
        let (x0, x1) = (b.axles()[1] + r + 0.1, b.axles()[0] - r - 0.1);
        m.bar(
            "trim",
            [x0, 0.27, s * (w * 0.5 - 0.02)],
            [x1, 0.27, s * (w * 0.5 - 0.02)],
            0.05,
            0.04,
        );
    }

    // Doors: shut lines, handles and mirrors.
    for x in b.door_lines() {
        for s in [-1.0, 1.0] {
            let pts: Vec<V3> = (0..=6)
                .map(|k| {
                    let y = lerpf(b.bottom(x) + 0.04, b.top(x) - 0.02, k as f64 / 6.0);
                    [x, y, s * (b.side_z(x, y) + 0.002)]
                })
                .collect();
            for seg in pts.windows(2) {
                m.bar("trim", seg[0], seg[1], 0.006, 0.002);
            }
        }
    }
    for x in b.handles() {
        for s in [-1.0, 1.0] {
            let y = b.top(x) - 0.09;
            m.rounded(
                "chrome",
                &Xf::at([x, y, s * (b.side_z(x, y) + 0.008)]),
                [0.13, 0.022, 0.016],
                0.008,
                1,
            );
        }
    }
    for s in [-1.0, 1.0] {
        let x = b.xw0 - 0.14;
        let y = b.top(x) + 0.1;
        let z = s * (b.half_width(x) + 0.06);
        m.rounded("paint", &Xf::at([x, y, z]), [0.1, 0.1, 0.17], 0.035, 2);
        m.block("glass", [x - 0.051, y, z], [0.004, 0.08, 0.14]);
        m.bar(
            "trim",
            [x, y - 0.03, z * 0.88],
            [x + 0.02, y - 0.04, s * (b.half_width(x) - 0.04)],
            0.04,
            0.03,
        );
    }

    // Cabin: dashboard, steering wheel, seats.
    let floor = b.top((b.xw0 + b.xr0) * 0.5);
    let dash_x = b.xw0 - 0.28;
    m.rounded(
        "trim",
        &Xf::at([dash_x, floor + 0.05, 0.0]),
        [0.42, 0.16, w - 0.34],
        0.06,
        2,
    );
    m.torus(
        "trim",
        &Xf::at([dash_x - 0.3, floor + 0.17, -0.36]).of(&Xf::rot_z(62.0)),
        0.18,
        0.018,
        p.seg(24),
        6,
    );
    m.rod(
        "trim",
        [dash_x - 0.3, floor + 0.17, -0.36],
        [dash_x - 0.12, floor + 0.08, -0.36],
        0.025,
        6,
    );
    let headroom = b.h - floor;
    let back_h = (headroom * 0.55).min(0.36);
    let rows_x: Vec<(f64, &[f64])> = if b.van {
        vec![(b.xw0 - 0.95, &[-0.4, 0.42])]
    } else {
        vec![
            (b.xw0 - 0.9, &[-0.37, 0.37]),
            (b.xw0 - 1.75, &[-0.4, 0.0, 0.4]),
        ]
    };
    for (x, zs) in rows_x {
        if x < b.xr0 + 0.25 {
            continue;
        }
        for &z in zs {
            let wseat = if zs.len() == 3 { 0.4 } else { 0.5 };
            let base = [x, floor + back_h * 0.5 - 0.06, z];
            m.rounded(
                "seats",
                &Xf::at(base).of(&Xf::rot_z(12.0)),
                [0.13, back_h + 0.1, wseat],
                0.05,
                2,
            );
            m.rounded(
                "seats",
                &Xf::at([x + 0.3, floor - 0.02, z]),
                [0.5, 0.1, wseat],
                0.04,
                2,
            );
            if zs.len() == 2 {
                m.rounded(
                    "seats",
                    &Xf::at([x - 0.04, floor + back_h + 0.1, z]),
                    [0.09, 0.16, 0.26],
                    0.04,
                    2,
                );
            }
        }
    }
    o
}

/// Proportions of a car body, nose at +x.
struct CarBody {
    van: bool,
    l: f64,
    w: f64,
    h: f64,
    wheel_r: f64,
    /// Belt height, nose and tail top.
    belt: f64,
    nose: f64,
    tail: f64,
    /// Windscreen base and top, rear screen top and base.
    xw0: f64,
    xw1: f64,
    xr1: f64,
    xr0: f64,
    axle: (f64, f64),
    tumble: f64,
}

impl CarBody {
    const N: f64 = 6.5;

    fn new(body: &str) -> CarBody {
        match body {
            "van" => CarBody {
                van: true,
                l: 4.9,
                w: 1.95,
                h: 1.95,
                wheel_r: 0.36,
                belt: 1.02,
                nose: 0.98,
                tail: 1.04,
                xw0: 1.85,
                xw1: 1.12,
                xr1: -2.36,
                xr0: -2.4,
                axle: (1.55, -1.62),
                tumble: 0.07,
            },
            "hatch" => CarBody {
                van: false,
                l: 4.0,
                w: 1.75,
                h: 1.5,
                wheel_r: 0.33,
                belt: 0.95,
                nose: 0.77,
                tail: 0.97,
                xw0: 0.8,
                xw1: 0.02,
                xr1: -1.42,
                xr0: -1.86,
                axle: (1.27, -1.25),
                tumble: 0.15,
            },
            _ => CarBody {
                van: false,
                l: 4.6,
                w: 1.8,
                h: 1.45,
                wheel_r: 0.33,
                belt: 0.95,
                nose: 0.76,
                tail: 0.93,
                xw0: 0.95,
                xw1: 0.12,
                xr1: -0.98,
                xr0: -1.58,
                axle: (1.4, -1.42),
                tumble: 0.17,
            },
        }
    }

    fn axles(&self) -> [f64; 2] {
        [self.axle.0, self.axle.1]
    }

    fn half_width(&self, x: f64) -> f64 {
        let e = if self.van { 14.0 } else { 10.0 };
        let t = (x.abs() / (self.l * 0.5)).min(1.0);
        self.w * 0.5 * (1.0 - t.powf(e)).max(0.0).powf(1.0 / e)
    }

    fn bottom(&self, x: f64) -> f64 {
        let t = x.abs() / (self.l * 0.5);
        let mut y = 0.25 + 0.1 * smoothstep(0.8, 1.0, t);
        let rr = self.wheel_r + 0.055;
        for xa in self.axles() {
            let d = x - xa;
            if d.abs() < rr {
                y = y.max(self.wheel_r + (rr * rr - d * d).sqrt());
            }
        }
        y
    }

    fn top(&self, x: f64) -> f64 {
        let hl = self.l * 0.5;
        let cowl = self.belt - 0.02;
        let deck = self.belt + 0.02;
        let y = if x > self.xw0 {
            let t = ((hl - x) / (hl - self.xw0)).clamp(0.0, 1.0);
            lerpf(self.nose, cowl, 1.0 - (1.0 - t).powi(2))
        } else if x > self.xr0 {
            lerpf(deck, cowl, (x - self.xr0) / (self.xw0 - self.xr0))
        } else {
            let t = ((self.xr0 - x) / (self.xr0 + hl)).clamp(0.0, 1.0);
            lerpf(deck, self.tail, t * t)
        };
        y - 0.06 * smoothstep(0.9, 1.0, x.abs() / hl).powi(2)
    }

    /// Body side at height `y` (the lower body's superellipse).
    fn side_z(&self, x: f64, y: f64) -> f64 {
        let (yb, yt) = (self.bottom(x), self.top(x));
        let (c, h) = ((yb + yt) * 0.5, (yt - yb) * 0.5);
        let v = ((y - c) / h).abs().min(1.0);
        self.half_width(x) * (1.0 - v.powf(Self::N)).max(0.0).powf(1.0 / Self::N)
    }

    /// Height of the lower body's top at `z`.
    fn top_at(&self, x: f64, z: f64) -> f64 {
        let (yb, yt) = (self.bottom(x), self.top(x));
        let (c, h) = ((yb + yt) * 0.5, (yt - yb) * 0.5);
        let u = (z / self.half_width(x)).abs().min(1.0);
        c + h * (1.0 - u.powf(Self::N)).max(0.0).powf(1.0 / Self::N)
    }

    /// Where the nose (`dir` 1) or tail (-1) surface is at height `y`, `z`
    /// from the centre line.
    fn surface_x(&self, dir: f64, y: f64, z: f64) -> f64 {
        let xe = self.l * 0.5 * 0.995;
        if self.side_z(dir * xe, y) >= z {
            return dir * xe;
        }
        let (mut lo, mut hi) = (0.0, xe);
        for _ in 0..40 {
            let mid = (lo + hi) * 0.5;
            if self.side_z(dir * mid, y) >= z {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        dir * lo
    }

    fn glass_z(&self, x: f64) -> f64 {
        self.half_width(x) - 0.08
    }

    fn glass_base(&self, x: f64) -> f64 {
        self.top_at(x, self.glass_z(x)) - 0.006
    }

    /// Roof line: windscreen, roof and rear screen.
    fn roof(&self, x: f64) -> f64 {
        let crest = |t: f64| 1.0 - (1.0 - t.clamp(0.0, 1.0)).powf(1.6);
        let top = self.h - 0.025;
        let y = if x >= self.xw1 {
            lerpf(
                self.glass_base(self.xw0),
                top,
                crest((self.xw0 - x) / (self.xw0 - self.xw1)),
            )
        } else if x >= self.xr1 {
            let m = (self.xw1 + self.xr1) * 0.5;
            let hs = (self.xw1 - self.xr1) * 0.5;
            top - 0.015 * ((x - m) / hs).powi(2)
        } else {
            lerpf(
                self.glass_base(self.xr0),
                top - 0.015,
                crest((x - self.xr0) / (self.xr1 - self.xr0)),
            )
        };
        if x > self.xw0 || x < self.xr0 {
            self.glass_base(x)
        } else {
            y.max(self.glass_base(x))
        }
    }

    /// Stations from windscreen base to rear screen base, spaced by length
    /// along the roof line.
    fn glasshouse_stations(&self, n: usize) -> Vec<f64> {
        let fine = 600;
        let at = |k: usize| self.xw0 - (self.xw0 - self.xr0) * k as f64 / fine as f64;
        let mut acc = vec![0.0];
        for k in 1..=fine {
            let (x0, x1) = (at(k - 1), at(k));
            let dy = self.roof(x1) - self.roof(x0);
            let last = acc[k - 1];
            acc.push(last + ((x1 - x0).powi(2) + dy * dy).sqrt());
        }
        let total = acc[fine];
        (0..=n)
            .map(|i| {
                let s = total * i as f64 / n as f64;
                let k = acc.partition_point(|&a| a < s).clamp(1, fine);
                let f = (s - acc[k - 1]) / (acc[k] - acc[k - 1]).max(1e-12);
                lerpf(at(k - 1), at(k), f)
            })
            .collect()
    }

    /// One glasshouse section, +z base over the roof to the -z base.
    fn glasshouse_section(&self, x: f64, ns: usize, half: usize) -> Vec<V3> {
        let (zg, yg, yr) = (self.glass_z(x), self.glass_base(x), self.roof(x));
        let span = (yr - yg).max(0.0);
        let rc = (span * 0.45).min(0.07);
        let zt = zg - self.tumble * span / (self.h - self.belt);
        let mut right = Vec::new();
        for k in 0..=ns {
            let t = k as f64 / ns as f64;
            right.push([x, lerpf(yg, yr - rc, t), lerpf(zg, zt, t)]);
        }
        for k in 1..=3 {
            let a = (std::f64::consts::FRAC_PI_2 * k as f64 / 3.0).min(std::f64::consts::FRAC_PI_2);
            right.push([x, yr - rc + rc * a.sin(), zt - rc + rc * a.cos()]);
        }
        let z0 = zt - rc;
        for k in 1..=half {
            let z = z0 * (1.0 - k as f64 / half as f64);
            let u = z / z0.max(1e-6);
            right.push([x, yr + 0.02 * (1.0 - u * u) * (span / 0.5).min(1.0), z]);
        }
        let mut row = right.clone();
        row.extend(right.iter().rev().skip(1).map(|v| [v[0], v[1], -v[2]]));
        row
    }

    fn b_pillar(&self) -> f64 {
        if self.van {
            self.xw1 - 0.9
        } else {
            (self.xw1 + self.xr1) * 0.5 + 0.08
        }
    }

    fn is_glass(&self, tag: char, x: f64, y: f64, z: f64) -> bool {
        let yg = self.glass_base(x);
        match tag {
            'S' => {
                let c_off = if self.van { 0.08 } else { 0.17 };
                let inside = y > yg + 0.045
                    && y < self.roof(x) - 0.075
                    && self.roof(x + 0.1) - y > 0.03
                    && self.roof(x - c_off) - y > 0.03;
                let pillar = (x - self.b_pillar()).abs() < 0.045;
                inside && !pillar && (!self.van || x > self.b_pillar())
            }
            'R' if x > self.xw1 - 0.01 => y > yg + 0.025,
            'R' if x < self.xr1 + 0.01 => {
                if self.van {
                    y > self.belt + 0.25 && z.abs() > 0.03
                } else {
                    y > yg + 0.05
                }
            }
            _ => false,
        }
    }

    fn door_lines(&self) -> Vec<f64> {
        let bp = self.b_pillar();
        if self.van {
            vec![self.xw0 - 0.08, bp, bp - 1.1]
        } else {
            vec![self.xw0 - 0.08, bp, self.xr1 + 0.06]
        }
    }

    fn handles(&self) -> Vec<f64> {
        let bp = self.b_pillar();
        if self.van {
            vec![bp - 0.15, bp - 1.25]
        } else {
            vec![bp - 0.18, self.xr1 + 0.2]
        }
    }
}

/// `(cos, sin)` of a superellipse with exponent `n` at angle `t`.
fn superellipse(t: f64, n: f64) -> (f64, f64) {
    let f = |v: f64| v.signum() * v.abs().powf(2.0 / n);
    (f(t.cos()), f(t.sin()))
}

/// A flat card on a fascia facing `dir` along x, mapped to the region
/// `[u0, v0, u1, v1]` of the details sheet.
#[allow(clippy::too_many_arguments)]
fn decal(
    m: &mut Mesh,
    slot: &str,
    at: V3,
    dir: f64,
    zc: f64,
    yc: f64,
    w: f64,
    h: f64,
    uv: [f64; 4],
) {
    let (hw, hh) = (w * 0.5, h * 0.5);
    let x = at[0];
    // Seen from outside: left edge is +z at the nose, -z at the tail.
    let (zl, zr) = (zc + dir * hw, zc - dir * hw);
    m.quad_uv(
        slot,
        [
            [x, yc - hh, zl],
            [x, yc - hh, zr],
            [x, yc + hh, zr],
            [x, yc + hh, zl],
        ],
        [
            [uv[0], uv[3]],
            [uv[2], uv[3]],
            [uv[2], uv[1]],
            [uv[0], uv[1]],
        ],
        false,
    );
}

/// A decal following the nose (`dir` 1) or tail (-1) from `z[0]` to `z[1]`
/// between heights `y`, mapped to `[u0, v0, u1, v1]` of the details sheet.
fn wrap_decal(
    m: &mut Mesh,
    b: &CarBody,
    slot: &str,
    dir: f64,
    z: [f64; 2],
    y: [f64; 2],
    uv: [f64; 4],
) {
    let n = 10;
    let mut cols: Vec<[V3; 2]> = Vec::new();
    for k in 0..=n {
        let zk = lerpf(z[0], z[1], k as f64 / n as f64);
        cols.push([y[0], y[1]].map(|yy| {
            let x = b.surface_x(dir, yy, zk.abs());
            [x, yy, zk]
        }));
    }
    let part = m.part(slot);
    let mut idx = Vec::new();
    for (k, c) in cols.iter().enumerate() {
        let a = cols[k.saturating_sub(1)][0];
        let bb = cols[(k + 1).min(n)][0];
        let t = sub(bb, a);
        let nrm = norm(cross([0.0, 1.0, 0.0], t));
        let nrm = if dot(nrm, [dir, 0.0, 0.0]) < 0.0 {
            mul(nrm, -1.0)
        } else {
            nrm
        };
        // Seen from outside the outer end of the lamp is on the image's left
        // on the driver's right, so mirror the sheet on one side.
        let f = k as f64 / n as f64;
        let flip = (z[1] > 0.0) == (dir > 0.0);
        let u = if flip {
            lerpf(uv[2], uv[0], f)
        } else {
            lerpf(uv[0], uv[2], f)
        };
        let lo = part.vert_uv(add(c[0], mul(nrm, 0.004)), nrm, [u, uv[3]]);
        let hi = part.vert_uv(add(c[1], mul(nrm, 0.004)), nrm, [u, uv[1]]);
        idx.push((lo, hi));
    }
    let up = [0.0, 1.0, 0.0];
    let t = sub(cols[n][0], cols[0][0]);
    let facing = dot(cross(t, up), [dir, 0.0, 0.0]) > 0.0;
    for k in 0..n {
        let ((a, b0), (c, d)) = (idx[k], idx[k + 1]);
        if facing {
            part.tri(a, c, d);
            part.tri(a, d, b0);
        } else {
            part.tri(a, d, c);
            part.tri(a, b0, d);
        }
    }
}

/// An alloy face (a disc mapped onto the wheel on the details sheet) facing
/// `s` along z.
fn wheel_face(m: &mut Mesh, c: V3, s: f64, r: f64, segs: usize) {
    let (cu, cv, ru) = (0.746, 0.742, 0.2);
    let n = [0.0, 0.0, s];
    let part = m.part("details");
    let ci = part.vert_uv(c, n, [cu, cv]);
    let ring: Vec<u32> = (0..=segs)
        .map(|k| {
            let a = TAU * k as f64 / segs as f64;
            let (ca, sa) = (a.cos(), a.sin());
            part.vert_uv(
                add(c, [r * ca, r * sa, 0.0]),
                n,
                [cu + ru * ca * s, cv - ru * sa],
            )
        })
        .collect();
    for k in 0..segs {
        if s > 0.0 {
            part.tri(ci, ring[k], ring[k + 1]);
        } else {
            part.tri(ci, ring[k + 1], ring[k]);
        }
    }
}

/// Striped shop awning over a frame.
pub fn awning(p: &Params) -> Output {
    let width = p.f("width", 3.0);
    let depth = p.f("depth", 1.2);
    let stripes = p.u("stripes", 10) as usize;
    let mut o = Output::model();
    o.slot_tint(
        "canvas",
        json!({"color": "#1f5e4a", "roughness": 0.85, "sheen": 0.4, "double_sided": true}),
    )
    .textured("materials/fabric-linen")
    .slot(
        "canvas_light",
        json!({"color": "#efe8d6", "roughness": 0.85, "sheen": 0.4, "double_sided": true}),
    )
    .textured("materials/fabric-linen")
    .slot("metal", iron())
    .textured("materials/iron-painted");
    let m = &mut o.mesh;
    let top = 2.9;
    let drop = 0.55;
    let sag = |t: f64| 0.04 * sin(t * PI);
    let n = stripes.max(2);
    for i in 0..n {
        let x0 = -width * 0.5 + width * i as f64 / n as f64;
        let x1 = x0 + width / n as f64;
        let slot = if i % 2 == 0 { "canvas" } else { "canvas_light" };
        let k = p.count(6);
        for j in 0..k {
            let (t0, t1) = (j as f64 / k as f64, (j + 1) as f64 / k as f64);
            let y = |t: f64| top - drop * t - sag(t);
            m.quad(
                slot,
                [
                    [x0, y(t0), depth * t0],
                    [x0, y(t1), depth * t1],
                    [x1, y(t1), depth * t1],
                    [x1, y(t0), depth * t0],
                ],
                true,
            );
        }
        // Scalloped valance.
        let yv = top - drop;
        m.quad(
            slot,
            [
                [x0, yv, depth],
                [x0, yv - 0.22, depth],
                [x1, yv - 0.22, depth],
                [x1, yv, depth],
            ],
            true,
        );
        let mid = (x0 + x1) * 0.5;
        m.quad(
            slot,
            [
                [x0, yv - 0.22, depth],
                [mid, yv - 0.3, depth],
                [x1, yv - 0.22, depth],
                [x1, yv - 0.22, depth],
            ],
            true,
        );
    }
    m.rod(
        "metal",
        [-width * 0.5, top, 0.0],
        [width * 0.5, top, 0.0],
        0.03,
        8,
    );
    m.rod(
        "metal",
        [-width * 0.5, top - drop, depth],
        [width * 0.5, top - drop, depth],
        0.02,
        8,
    );
    for x in [-width * 0.5 + 0.02, width * 0.5 - 0.02] {
        m.rod(
            "metal",
            [x, top - 0.35, 0.0],
            [x, top - drop, depth - 0.02],
            0.015,
            6,
        );
    }
    o
}

/// Rain puddle: still water that mirrors the street, with a damp rim
/// fading into the ground around it.
pub fn puddle(p: &Params) -> Output {
    let size = p.f("size", 1.4);
    let mut o = Output::model();
    o.slot("water", json!({"color": "#0b0e11", "roughness": 0.02, "metalness": 0.0, "specular": 1.0, "water": {"waves": 0.05, "scale": 0.5, "speed": 0.25, "reflect": 0.9}}))
        .slot("wet", json!({"color": "#050607", "roughness": 0.1, "metalness": 0.0, "opacity": 0.15}));
    let n = p.seg(64);
    let seed = p.seed;
    let edge: Vec<(f64, f64, f64)> = (0..n)
        .map(|i| {
            let a = TAU * i as f64 / n as f64;
            let r = 0.5 * size * (0.75 + 0.35 * fbm(seed, [cos(a) * 1.5, sin(a) * 1.5, 0.0], 3));
            (cos(a), sin(a) * 0.7, r)
        })
        .collect();
    let up = [0.0, 1.0, 0.0];
    let m = &mut o.mesh;
    let at = |e: &(f64, f64, f64), d: f64, y: f64| [e.0 * (e.2 + d), y, -e.1 * (e.2 + d)];
    let w = m.part("water");
    let c = w.vert([0.0, 0.004, 0.0], up);
    let ring: Vec<u32> = edge.iter().map(|e| w.vert(at(e, 0.0, 0.004), up)).collect();
    for i in 0..n {
        w.tri(c, ring[i], ring[(i + 1) % n]);
    }
    // Damp ground around the water: many faint rings, bunched at the edge
    // and each with its own ragged outline, so the dark fades out unevenly
    // instead of in contour bands.
    let rings = 8;
    for k in 0..rings {
        let f = (k + 1) as f64 / rings as f64;
        let d = (0.02 + 0.26 * f.powf(1.6)) * size / 1.4;
        let y = 0.001 + 0.0003 * k as f64;
        let wet = m.part("wet");
        let inner: Vec<u32> = edge.iter().map(|e| wet.vert(at(e, -0.03, y), up)).collect();
        let outer: Vec<u32> = edge
            .iter()
            .map(|e| {
                let j = fbm(seed + 1 + k as u64, [e.0 * 2.5, e.1 * 2.5, 0.0], 2);
                wet.vert(at(e, d * (1.0 + 0.45 * j), y), up)
            })
            .collect();
        for i in 0..n {
            let j = (i + 1) % n;
            wet.tri(inner[i], outer[i], outer[j]);
            wet.tri(inner[i], outer[j], inner[j]);
        }
    }
    o
}

/// Kerb with its gutter: `shape` `straight` or `corner`.
pub fn kerb(p: &Params) -> Output {
    let shape = p.s("shape", "straight");
    let length = p.f("length", 2.0);
    let mut o = Output::model();
    o.slot_like(
        "stone",
        "stone",
        mat_surface("#8f8d88", 0.8, 0.0, "gravel", 0.03),
    )
    .textured("materials/granite")
    .slot_like(
        "asphalt",
        "asphalt",
        mat_surface("#2b2c2e", 0.9, 0.0, "gravel", 0.02),
    )
    .textured("materials/asphalt-road");
    let m = &mut o.mesh;
    let profile = [
        [0.0, 0.0],
        [0.15, 0.0],
        [0.15, 0.13],
        [0.14, 0.15],
        [0.0, 0.15],
    ];
    if shape == "corner" {
        let segs = p.seg(12);
        let r0 = 1.0;
        for i in 0..segs {
            let (a0, a1) = (
                90.0 * i as f64 / segs as f64,
                90.0 * (i + 1) as f64 / segs as f64,
            );
            let am = (a0 + a1) * 0.5;
            let chord = 2.0 * (r0 + 0.075) * sin(rad((a1 - a0) * 0.5)) + 0.004;
            let xf = Xf::rot_y(am).of(&Xf::at([0.0, 0.0, r0]));
            m.cuboid(
                "stone",
                &xf.of(&Xf::at([0.0, 0.075, 0.075])),
                [chord, 0.15, 0.15],
            );
            let gchord = 2.0 * (r0 - 0.15) * sin(rad((a1 - a0) * 0.5)) + 0.004;
            m.cuboid(
                "asphalt",
                &xf.of(&Xf::at([0.0, 0.01, -0.15])),
                [gchord, 0.02, 0.3],
            );
        }
        return o;
    }
    let pieces = p.count(2).max(1);
    for i in 0..pieces {
        let x0 = -length * 0.5 + length * i as f64 / pieces as f64 + 0.003;
        let x1 = -length * 0.5 + length * (i + 1) as f64 / pieces as f64 - 0.003;
        let outline: Vec<[f64; 2]> = profile.iter().map(|q| [q[0], q[1]]).collect();
        m.extrude(
            "stone",
            &Xf::basis(
                [0.0, 0.0, 1.0],
                [0.0, 1.0, 0.0],
                [1.0, 0.0, 0.0],
                [x0, 0.0, 0.0],
            ),
            &outline,
            x1 - x0,
        );
    }
    m.slab("asphalt", [0.0, 0.0, -0.15], [length, 0.02, 0.3]);
    o
}

/// Bollard: `style` `iron` (cast with a cap) or `steel` (brushed, with a
/// reflective band).
pub fn bollard(p: &Params) -> Output {
    let style = p.s("style", "iron");
    let mut o = Output::model();
    let segs = p.seg(18);
    if style == "steel" {
        o.slot("metal", mat("#b5b8bb", 0.3, 0.95))
            .textured("materials/steel-galvanised")
            .slot("band", glow("#d8d8d0", "#3a3a36", 0.4));
        o.mesh.lathe(
            "metal",
            &Xf::IDENTITY,
            &[
                (0.0, 0.0),
                (0.07, 0.0),
                (0.07, 0.0),
                (0.07, 0.95),
                (0.06, 1.0),
                (0.0, 1.0),
            ],
            segs,
        );
        o.mesh
            .cylinder("band", &Xf::at([0.0, 0.82, 0.0]), 0.072, 0.072, 0.06, segs);
        return o;
    }
    o.slot("metal", iron()).textured("materials/iron-painted");
    o.mesh.lathe(
        "metal",
        &Xf::IDENTITY,
        &[
            (0.0, 0.0),
            (0.13, 0.0),
            (0.13, 0.05),
            (0.13, 0.05),
            (0.1, 0.1),
            (0.085, 0.6),
            (0.085, 0.6),
            (0.11, 0.65),
            (0.11, 0.7),
            (0.11, 0.7),
            (0.08, 0.72),
            (0.07, 0.8),
            (0.04, 0.88),
            (0.0, 0.9),
        ],
        segs,
    );
    o
}

/// Traffic light on a pole, showing `state` `red`, `amber` or `green`.
pub fn traffic_light(p: &Params) -> Output {
    let state = p.s("state", "red");
    let mut o = Output::model();
    o.slot("metal", mat("#2a2d30", 0.5, 0.6))
        .textured("materials/iron-painted")
        .slot("off", mat("#1a1a1a", 0.3, 0.0))
        .slot(
            "lit",
            glow(
                "#ffffff",
                match state.as_str() {
                    "green" => "#38ff9a",
                    "amber" => "#ffb020",
                    _ => "#ff2a1a",
                },
                6.0,
            ),
        );
    let segs = p.seg(14);
    let m = &mut o.mesh;
    m.cylinder("metal", &Xf::IDENTITY, 0.07, 0.06, 3.0, segs);
    m.rounded(
        "metal",
        &Xf::at([0.0, 2.6, 0.12]),
        [0.3, 0.85, 0.2],
        0.05,
        2,
    );
    for (i, s) in ["red", "amber", "green"].iter().enumerate() {
        let y = 2.86 - 0.26 * i as f64;
        let slot = if *s == state { "lit" } else { "off" };
        m.cylinder(
            slot,
            &Xf::at([0.0, y, 0.215]).of(&Xf::rot_x(90.0)),
            0.085,
            0.085,
            0.02,
            segs,
        );
        m.lathe(
            "metal",
            &Xf::at([0.0, y + 0.05, 0.22]).of(&Xf::rot_x(70.0)),
            &[(0.11, 0.0), (0.11, 0.12), (0.1, 0.12), (0.1, 0.0)],
            segs,
        );
    }
    if state == "red" || state == "amber" || state == "green" {
        let i = ["red", "amber", "green"]
            .iter()
            .position(|s| *s == state)
            .unwrap_or(0);
        let color = match state.as_str() {
            "green" => "#38ff9a",
            "amber" => "#ffb020",
            _ => "#ff2a1a",
        };
        o.point_light(color, 1.5, [0.0, 2.86 - 0.26 * i as f64, 0.35], 4.0);
    }
    o
}

/// Pillar post box.
pub fn post_box(p: &Params) -> Output {
    let mut o = Output::model();
    o.slot_tint(
        "paint",
        json!({"color": "#b01e1e", "roughness": 0.35, "metalness": 0.1, "clearcoat": 0.6}),
    )
    .slot("trim", mat("#151515", 0.5, 0.2))
    .slot("plate", mat("#c9a24a", 0.35, 0.9));
    let segs = p.seg(24);
    let m = &mut o.mesh;
    m.lathe(
        "paint",
        &Xf::IDENTITY,
        &[
            (0.0, 0.0),
            (0.3, 0.0),
            (0.3, 0.1),
            (0.3, 0.1),
            (0.26, 0.12),
            (0.26, 1.2),
            (0.26, 1.2),
            (0.3, 1.22),
            (0.3, 1.28),
            (0.3, 1.28),
            (0.27, 1.32),
            (0.2, 1.42),
            (0.08, 1.48),
            (0.0, 1.49),
        ],
        segs,
    );
    m.cylinder("trim", &Xf::IDENTITY, 0.305, 0.305, 0.1, segs);
    m.rounded(
        "trim",
        &Xf::at([0.0, 1.08, 0.255]),
        [0.3, 0.04, 0.03],
        0.01,
        1,
    );
    m.rounded(
        "plate",
        &Xf::at([0.0, 0.85, 0.258]),
        [0.16, 0.18, 0.012],
        0.01,
        1,
    );
    o
}
