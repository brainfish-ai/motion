//! Street furniture and vehicles.

use serde_json::json;

use super::{glow, mat, mat_surface, Output, Params};
use crate::math::*;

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
        .slot_like("wood", "wood", mat("#8a5a34", 0.7, 0.0));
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
        .slot_like("wood", "wood", mat("#8a5a34", 0.65, 0.0));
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
        .slot("rubber", mat("#161616", 0.9, 0.0));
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
        .slot_like("wood", "wood", mat("#7a5232", 0.7, 0.0))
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
        .slot("metal", mat("#b9bcc0", 0.25, 0.95))
        .slot("leather", mat("#4a2c1a", 0.6, 0.0));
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

/// Car. `body`: `sedan`, `hatch` or `van`.
pub fn car(p: &Params) -> Output {
    let body = p.s("body", "sedan");
    let mut o = Output::model();
    o.slot_tint("paint", json!({"color": "#6d1f24", "roughness": 0.3, "metalness": 0.5, "clearcoat": 1.0, "clearcoat_roughness": 0.08}))
        .slot("glass", json!({"color": "#141a20", "roughness": 0.05, "metalness": 0.6}))
        .slot("rubber", mat("#131313", 0.85, 0.0))
        .slot("chrome", mat("#c9ccd0", 0.15, 1.0))
        .slot("lamp_front", glow("#fffaf0", "#fff4dc", 2.0))
        .slot("lamp_rear", glow("#5a0d0d", "#ff2a1a", 1.2))
        .slot("trim", mat("#1d1f22", 0.6, 0.1));
    let (l, w, roof_h, cabin) = match body.as_str() {
        "van" => (4.9, 1.95, 1.95, (-2.3, 1.45)),
        "hatch" => (4.0, 1.75, 1.48, (-1.8, 0.95)),
        _ => (4.6, 1.8, 1.42, (-1.35, 0.95)),
    };
    let segs = p.seg(20);
    let wheel_r = if body == "van" { 0.36 } else { 0.33 };
    let m = &mut o.mesh;
    // Lower body: an extruded side profile, rounded by a bevel pass of
    // smaller boxes would cost triangles; a profile reads better.
    let hl = l * 0.5;
    let sill = 0.28;
    let belt = if body == "van" { 1.05 } else { 0.92 };
    let side: Vec<[f64; 2]> = vec![
        [-hl, sill + 0.1],
        [-hl + 0.05, sill],
        [hl - 0.08, sill],
        [hl, sill + 0.12],
        [hl + 0.02, belt - 0.2],
        [hl - 0.15, belt - 0.05],
        [hl - 0.6, belt],
        [-hl + 0.3, belt + 0.02],
        [-hl + 0.02, belt - 0.05],
    ];
    m.extrude("paint", &Xf::at([0.0, 0.0, -w * 0.5]), &side, w);
    // Cabin: glass band with a painted roof.
    let (c0, c1) = (cabin.0, cabin.1);
    let gw = w - 0.16;
    let glass: Vec<[f64; 2]> = vec![
        [c0, belt],
        [c1 + 0.55, belt],
        [c1, roof_h - 0.06],
        [c0 + 0.25, roof_h - 0.06],
    ];
    m.extrude("glass", &Xf::at([0.0, 0.0, -gw * 0.5]), &glass, gw);
    m.rounded(
        "paint",
        &Xf::at([(c0 + 0.25 + c1) * 0.5, roof_h - 0.03, 0.0]),
        [c1 - c0 - 0.2, 0.07, gw + 0.02],
        0.03,
        2,
    );
    // Pillars.
    for z in [-gw * 0.5 - 0.005, gw * 0.5 + 0.005] {
        m.bar(
            "paint",
            [c1 + 0.55, belt, z],
            [c1, roof_h - 0.06, z],
            0.07,
            0.02,
        );
        m.bar(
            "paint",
            [c0, belt, z],
            [c0 + 0.25, roof_h - 0.06, z],
            0.12,
            0.02,
        );
        let mid = (c0 + c1) * 0.5 + 0.1;
        m.bar(
            "trim",
            [mid, belt, z],
            [mid - 0.03, roof_h - 0.06, z],
            0.06,
            0.02,
        );
    }
    // Wheels with arches, bumpers, lamps, mirrors and handles.
    let axle = hl - 0.85;
    for x in [-axle, axle] {
        for z in [-w * 0.5 + 0.12, w * 0.5 - 0.12] {
            let s = z.signum();
            let c = [x, wheel_r, z];
            m.cylinder(
                "rubber",
                &Xf::at(add(c, [0.0, 0.0, -0.11 * s])).of(&Xf::rot_x(90.0 * s)),
                wheel_r,
                wheel_r,
                0.22,
                segs * 2,
            );
            m.cylinder(
                "chrome",
                &Xf::at(add(c, [0.0, 0.0, 0.11 * s])).of(&Xf::rot_x(90.0 * s)),
                wheel_r * 0.62,
                wheel_r * 0.55,
                0.015,
                segs,
            );
            m.cylinder(
                "trim",
                &Xf::at(add(c, [0.0, 0.0, 0.112 * s])).of(&Xf::rot_x(90.0 * s)),
                wheel_r * 0.15,
                wheel_r * 0.12,
                0.012,
                8,
            );
        }
        m.cylinder(
            "trim",
            &Xf::at([x, wheel_r, -w * 0.5 - 0.01]).of(&Xf::rot_x(90.0)),
            wheel_r + 0.06,
            wheel_r + 0.06,
            w + 0.02,
            segs,
        );
    }
    m.rounded(
        "trim",
        &Xf::at([hl - 0.02, sill + 0.08, 0.0]),
        [0.12, 0.18, w - 0.04],
        0.05,
        2,
    );
    m.rounded(
        "trim",
        &Xf::at([-hl + 0.02, sill + 0.1, 0.0]),
        [0.12, 0.2, w - 0.04],
        0.05,
        2,
    );
    for z in [-w * 0.5 + 0.22, w * 0.5 - 0.22] {
        m.rounded(
            "lamp_front",
            &Xf::at([hl + 0.005, belt - 0.22, z]),
            [0.05, 0.1, 0.3],
            0.02,
            1,
        );
        m.rounded(
            "lamp_rear",
            &Xf::at([-hl - 0.005, belt - 0.15, z]),
            [0.05, 0.14, 0.26],
            0.02,
            1,
        );
        let s = z.signum();
        m.rounded(
            "paint",
            &Xf::at([c1 + 0.4, belt + 0.06, (w * 0.5 + 0.08) * s]),
            [0.14, 0.09, 0.12],
            0.03,
            1,
        );
        for hx in [c1 + 0.15, (c0 + c1) * 0.5 - 0.2] {
            m.block(
                "chrome",
                [hx, belt - 0.08, (w * 0.5 + 0.003) * s],
                [0.14, 0.025, 0.02],
            );
        }
    }
    m.block("chrome", [hl + 0.02, sill + 0.28, 0.0], [0.03, 0.12, 0.6]);
    m.block("trim", [hl + 0.025, sill + 0.28, 0.0], [0.02, 0.09, 0.55]);
    o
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
    .slot(
        "canvas_light",
        json!({"color": "#efe8d6", "roughness": 0.85, "sheen": 0.4, "double_sided": true}),
    )
    .slot("metal", iron());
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

/// Rain puddle: a thin, irregular, mirror-like patch.
pub fn puddle(p: &Params) -> Output {
    let size = p.f("size", 1.4);
    let mut o = Output::model();
    o.slot("water", json!({"color": "#1a1f24", "roughness": 0.02, "metalness": 0.0, "clearcoat": 1.0, "specular": 1.0}));
    let n = p.seg(40);
    let seed = p.seed;
    let outline: Vec<[f64; 2]> = (0..n)
        .map(|i| {
            let a = TAU * i as f64 / n as f64;
            let r = 0.5 * size * (0.75 + 0.35 * fbm(seed, [cos(a) * 1.5, sin(a) * 1.5, 0.0], 3));
            [r * cos(a), r * sin(a) * 0.7]
        })
        .collect();
    o.mesh.extrude("water", &Xf::rot_x(-90.0), &outline, 0.004);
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
    .slot_like(
        "asphalt",
        "asphalt",
        mat_surface("#2b2c2e", 0.9, 0.0, "gravel", 0.02),
    );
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
    o.slot("metal", iron());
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
