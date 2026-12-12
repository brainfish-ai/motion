//! Rigged humanoids. Joints use humanoid names (`Hips`, `LeftUpperArm`,
//! ...) in a relaxed A-pose with identity rest rotations, so the engine's
//! bone detection finds them and every `library:` clip retargets onto
//! them (walk, sit, wave, ...). Vertices are skinned to their nearest
//! bones, limited to the bones of the body region they belong to.

use std::collections::BTreeMap;

use serde_json::json;

use super::{mat, Output, Params};
use crate::glb::{Joint, Rig};
use crate::math::*;
use crate::mesh::{Bind, Mesh};

/// Joint indices.
const HIPS: usize = 0;
const SPINE: usize = 1;
const CHEST: usize = 2;
const NECK: usize = 3;
const HEAD: usize = 4;
const L_SHOULDER: usize = 5;
const L_UPPER_ARM: usize = 6;
const L_LOWER_ARM: usize = 7;
const L_HAND: usize = 8;
const R_SHOULDER: usize = 9;
const R_UPPER_ARM: usize = 10;
const R_LOWER_ARM: usize = 11;
const R_HAND: usize = 12;
const L_UPPER_LEG: usize = 13;
const L_LOWER_LEG: usize = 14;
const L_FOOT: usize = 15;
const L_TOES: usize = 16;
const R_UPPER_LEG: usize = 17;
const R_LOWER_LEG: usize = 18;
const R_FOOT: usize = 19;
const R_TOES: usize = 20;

const NAMES: [(&str, &str); 21] = [
    ("Hips", "hips"),
    ("Spine", "spine"),
    ("Chest", "chest"),
    ("Neck", "neck"),
    ("Head", "head"),
    ("LeftShoulder", "left_shoulder"),
    ("LeftUpperArm", "left_upper_arm"),
    ("LeftLowerArm", "left_lower_arm"),
    ("LeftHand", "left_hand"),
    ("RightShoulder", "right_shoulder"),
    ("RightUpperArm", "right_upper_arm"),
    ("RightLowerArm", "right_lower_arm"),
    ("RightHand", "right_hand"),
    ("LeftUpperLeg", "left_upper_leg"),
    ("LeftLowerLeg", "left_lower_leg"),
    ("LeftFoot", "left_foot"),
    ("LeftToes", "left_toes"),
    ("RightUpperLeg", "right_upper_leg"),
    ("RightLowerLeg", "right_lower_leg"),
    ("RightFoot", "right_foot"),
    ("RightToes", "right_toes"),
];

/// Rest positions of every joint and the tip each bone points at.
struct Body {
    at: [V3; 21],
    tip: [V3; 21],
    /// Head height (the body is this many heads tall).
    head: f64,
    height: f64,
    /// Girth multiplier.
    build: f64,
    shoulder_y: f64,
}

fn body(height: f64, heads: f64, build: f64, hips_w: f64, child: bool) -> Body {
    let h = height;
    let hu = h / heads;
    let mut at = [[0.0; 3]; 21];
    let leg_x = 0.055 * h * hips_w * if child { 1.1 } else { 1.0 };
    // Children have shorter legs and a lower crotch for their height.
    let (hip_y, leg_top, knee) = if child {
        (0.5 * h, 0.485 * h, 0.265 * h)
    } else {
        (0.53 * h, 0.515 * h, 0.285 * h)
    };
    at[HIPS] = [0.0, hip_y, 0.0];
    // A child's neck is short: the shoulders sit closer under the head.
    let (neck_d, sh_d) = if child { (1.17, 1.3) } else { (1.22, 1.38) };
    at[NECK] = [0.0, h - neck_d * hu, -0.012 * h];
    at[SPINE] = add(lerp(at[HIPS], at[NECK], 0.2), [0.0, 0.0, -0.005 * h]);
    at[CHEST] = add(lerp(at[HIPS], at[NECK], 0.6), [0.0, 0.0, 0.004 * h]);
    at[HEAD] = [0.0, h - 0.95 * hu, -0.004 * h];
    let sh_y = h - sh_d * hu;
    let sh_x = if child { 0.12 } else { 0.105 } * h * (0.85 + 0.15 * build);
    // Upper arm hangs about 20 degrees out from the body (relaxed A-pose).
    let ua = 0.172 * h;
    let la = 0.155 * h;
    let tilt = rad(70.0);
    for (sign, sh, ua_i, la_i, hand) in [
        (1.0, L_SHOULDER, L_UPPER_ARM, L_LOWER_ARM, L_HAND),
        (-1.0, R_SHOULDER, R_UPPER_ARM, R_LOWER_ARM, R_HAND),
    ] {
        at[sh] = [sign * 0.025 * h, sh_y - 0.005 * h, -0.01 * h];
        at[ua_i] = [sign * sh_x, sh_y - 0.012 * h, -0.012 * h];
        let dir = [sign * cos(tilt), -sin(tilt), 0.0];
        at[la_i] = add(at[ua_i], mul(dir, ua));
        let dir2 = norm([sign * cos(tilt) * 0.85, -sin(tilt), 0.12]);
        at[hand] = add(at[la_i], mul(dir2, la));
    }
    let ankle = 0.045 * h;
    for (sign, ul, ll, foot, toes) in [
        (1.0, L_UPPER_LEG, L_LOWER_LEG, L_FOOT, L_TOES),
        (-1.0, R_UPPER_LEG, R_LOWER_LEG, R_FOOT, R_TOES),
    ] {
        at[ul] = [sign * leg_x, leg_top, 0.0];
        at[ll] = [sign * leg_x * 0.92, knee, 0.006 * h];
        at[foot] = [sign * leg_x * 0.9, ankle, -0.004 * h];
        at[toes] = [sign * leg_x * 0.9, 0.012 * h, 0.085 * h];
    }
    let mut tip = [[0.0; 3]; 21];
    let next = |j: usize| -> Option<usize> {
        Some(match j {
            HIPS => SPINE,
            SPINE => CHEST,
            CHEST => NECK,
            NECK => HEAD,
            L_SHOULDER => L_UPPER_ARM,
            L_UPPER_ARM => L_LOWER_ARM,
            L_LOWER_ARM => L_HAND,
            R_SHOULDER => R_UPPER_ARM,
            R_UPPER_ARM => R_LOWER_ARM,
            R_LOWER_ARM => R_HAND,
            L_UPPER_LEG => L_LOWER_LEG,
            L_LOWER_LEG => L_FOOT,
            L_FOOT => L_TOES,
            R_UPPER_LEG => R_LOWER_LEG,
            R_LOWER_LEG => R_FOOT,
            R_FOOT => R_TOES,
            _ => return None,
        })
    };
    for j in 0..21 {
        tip[j] = match next(j) {
            Some(c) => at[c],
            None => match j {
                HEAD => add(at[HEAD], [0.0, 0.85 * hu, 0.0]),
                L_HAND | R_HAND => {
                    let d = norm(sub(at[j], at[j - 1]));
                    add(at[j], mul(d, 0.1 * h))
                }
                _ => add(at[j], [0.0, 0.0, 0.05 * h]),
            },
        };
    }
    Body {
        at,
        tip,
        head: hu,
        height: h,
        build,
        shoulder_y: sh_y,
    }
}

fn parent(j: usize) -> Option<usize> {
    Some(match j {
        HIPS => return None,
        SPINE => HIPS,
        CHEST => SPINE,
        NECK => CHEST,
        HEAD => NECK,
        L_SHOULDER | R_SHOULDER => CHEST,
        L_UPPER_ARM => L_SHOULDER,
        L_LOWER_ARM => L_UPPER_ARM,
        L_HAND => L_LOWER_ARM,
        R_UPPER_ARM => R_SHOULDER,
        R_LOWER_ARM => R_UPPER_ARM,
        R_HAND => R_LOWER_ARM,
        L_UPPER_LEG | R_UPPER_LEG => HIPS,
        L_LOWER_LEG => L_UPPER_LEG,
        L_FOOT => L_LOWER_LEG,
        L_TOES => L_FOOT,
        R_LOWER_LEG => R_UPPER_LEG,
        R_FOOT => R_LOWER_LEG,
        R_TOES => R_FOOT,
        _ => return None,
    })
}

fn rig(b: &Body) -> Rig {
    let joints = (0..21)
        .map(|j| Joint {
            name: NAMES[j].0.to_string(),
            parent: parent(j),
            offset: match parent(j) {
                Some(p) => sub(b.at[j], b.at[p]),
                None => b.at[j],
            },
        })
        .collect();
    Rig {
        joints,
        clips: Vec::new(),
    }
}

fn seg_dist(p: V3, a: V3, b: V3) -> f64 {
    let ab = sub(b, a);
    let t = clamp(dot(sub(p, a), ab) / dot(ab, ab).max(1e-12), 0.0, 1.0);
    len(sub(p, add(a, mul(ab, t))))
}

/// Weights from the two nearest of `bones` (inverse distance, sharpened).
fn weights<'a>(b: &'a Body, bones: &[usize]) -> impl Fn(V3) -> Bind + 'a {
    let bones = bones.to_vec();
    move |p: V3| {
        let mut d: Vec<(f64, usize)> = bones
            .iter()
            .map(|&j| (seg_dist(p, b.at[j], b.tip[j]), j))
            .collect();
        d.sort_by(|x, y| x.0.total_cmp(&y.0).then(x.1.cmp(&y.1)));
        let w = |x: f64| 1.0 / pow(x + 0.01 * b.height, 4.0);
        let (w0, w1) = (w(d[0].0), d.get(1).map_or(0.0, |x| w(x.0)));
        let j1 = d.get(1).map_or(d[0].1, |x| x.1);
        let s = w0 + w1;
        (
            [d[0].1 as u16, j1 as u16, 0, 0],
            [(w0 / s) as f32, (w1 / s) as f32, 0.0, 0.0],
        )
    }
}

/// A closed surface through rings of points (bottom to top), smooth
/// normals, optional caps.
fn rings(m: &mut Mesh, slot: &str, rings: &[Vec<V3>], caps: (bool, bool)) {
    let p = m.part(slot);
    let n = rings[0].len();
    let base = p.pos.len() as u32;
    let mut nrm = vec![[0.0; 3]; rings.len() * n];
    for r in 0..rings.len() - 1 {
        for i in 0..n {
            let (a, b) = (rings[r][i], rings[r][(i + 1) % n]);
            let (c, d) = (rings[r + 1][(i + 1) % n], rings[r + 1][i]);
            let f = cross(sub(b, a), sub(d, a));
            let g = cross(sub(c, b), sub(a, b));
            for (k, v) in [
                (r * n + i, f),
                (r * n + (i + 1) % n, g),
                ((r + 1) * n + i, f),
                ((r + 1) * n + (i + 1) % n, g),
            ] {
                nrm[k] = add(nrm[k], v);
            }
        }
    }
    for (r, ring) in rings.iter().enumerate() {
        for (i, q) in ring.iter().enumerate() {
            p.vert(*q, norm(nrm[r * n + i]));
        }
    }
    for r in 0..rings.len() as u32 - 1 {
        for i in 0..n as u32 {
            let a = base + r * n as u32 + i;
            let b = base + r * n as u32 + (i + 1) % n as u32;
            let c = b + n as u32;
            let d = a + n as u32;
            p.tri(a, b, c);
            p.tri(a, c, d);
        }
    }
    for (on, r, down) in [(caps.0, 0usize, true), (caps.1, rings.len() - 1, false)] {
        if !on {
            continue;
        }
        let ring = &rings[r];
        let c = mul(
            ring.iter().fold([0.0; 3], |s, q| add(s, *q)),
            1.0 / n as f64,
        );
        let nn = if down {
            [0.0, -1.0, 0.0]
        } else {
            [0.0, 1.0, 0.0]
        };
        let ci = p.vert(c, nn);
        let first = p.pos.len() as u32;
        for q in ring {
            p.vert(*q, nn);
        }
        for i in 0..n as u32 {
            let (a, b) = (first + i, first + (i + 1) % n as u32);
            if down {
                p.tri(ci, b, a);
            } else {
                p.tri(ci, a, b);
            }
        }
    }
}

/// An elliptical ring around the y axis at `c`.
fn ellipse(c: V3, rx: f64, rz: f64, n: usize, front_flat: f64) -> Vec<V3> {
    (0..n)
        .map(|i| {
            let a = TAU * i as f64 / n as f64;
            // Counter-clockwise seen from above with +z first, so faces
            // wind outward with the ring order bottom to top.
            let (s, c2) = (sin(a), cos(a));
            let z = rz * c2 * if c2 > 0.0 { 1.0 - front_flat } else { 1.0 };
            add(c, [rx * s, 0.0, z])
        })
        .collect()
}

pub fn humanoid(p: &Params) -> Output {
    let height = p.f("height", 1.75);
    let child = p.b("child", false);
    let heads = p.f("heads", if child { 5.4 } else { 7.4 });
    let build = p.f("build", 1.0);
    let figure = p.s("figure", "male");
    let hair = p.s("hair", "short");
    let outfit = p.s("outfit", "trousers");
    let sleeves = p.s("sleeves", "long");
    let skin = p.s("skin", "#c58c6a");
    let hips_w = if figure == "female" { 1.08 } else { 1.0 };
    let b = body(height, heads, build, hips_w, child);
    let h = b.height;
    let hu = b.head;
    let segs = p.seg(16);
    let mut o = Output::model();
    o.slot(
        "skin",
        json!({"color": skin, "roughness": 0.6, "sheen": 0.2}),
    )
    .textured("materials/skin")
    .slot_tint(
        "top",
        json!({"color": p.s("top_color", "#3f6e8c"), "roughness": 0.8, "sheen": 0.3}),
    )
    .textured("materials/fabric-cotton")
    .slot(
        "bottom",
        json!({"color": p.s("bottom_color", "#2c3340"), "roughness": 0.85, "sheen": 0.2}),
    )
    .textured("materials/fabric-twill")
    .slot(
        "hair",
        json!({"color": p.s("hair_color", "#2b1d14"), "roughness": 0.55, "sheen": 0.5}),
    )
    .textured("materials/hair-strands")
    .slot("shoes", mat(&p.s("shoe_color", "#1d1b1a"), 0.5, 0.0))
    .textured("materials/leather")
    .slot("eyes", mat("#141414", 0.2, 0.0))
    .slot(
        "sclera",
        json!({"color": "#e9e4dc", "roughness": 0.25, "clearcoat": 0.6}),
    )
    .slot("lips", mat("#a35f58", 0.45, 0.0));
    let r = rig(&b);
    let m = &mut o.mesh;
    let bw = b.build;
    let fem = figure == "female";

    // Torso, hips to neck, as elliptical rings placed between the crotch
    // and the shoulders; the pelvis band is in the bottom slot so trousers
    // read as one garment.
    let (y0, y1) = (0.475 * h, b.shoulder_y);
    let chest = if fem && !child { 0.016 } else { 0.0 };
    // A child's torso is rounder and wider for its height, with no waist.
    let (girth, depth) = if child { (1.1, 1.16) } else { (1.0, 1.0) };
    let torso: [(f64, f64, f64); 12] = [
        (0.0, 0.115 * hips_w, 0.085),
        (0.14, 0.125 * hips_w, 0.09),
        (0.26, 0.117 * hips_w, 0.085),
        (0.38, 0.106 * if fem && !child { 0.92 } else { 1.0 }, 0.077),
        (0.53, 0.112, 0.082 + chest * 0.6),
        (0.68, 0.123, 0.088 + chest),
        (0.83, 0.13, 0.085),
        (0.92, 0.125, 0.078),
        (0.97, 0.115, 0.072),
        (1.03, 0.09, 0.062),
        (1.08, 0.062, 0.05),
        (1.12, 0.042, 0.042),
    ];
    // Every surface that meets the torso shares its bones, so seams between
    // parts stay closed when the rig bends.
    let torso_bones = [
        HIPS,
        SPINE,
        CHEST,
        NECK,
        L_SHOULDER,
        R_SHOULDER,
        L_UPPER_LEG,
        R_UPPER_LEG,
    ];
    let n = segs + 4;
    let torso_rings: Vec<Vec<V3>> = torso
        .iter()
        .map(|&(t, rx, rz)| {
            ellipse(
                [0.0, lerpf(y0, y1, t), -0.005 * h],
                rx * h * bw * girth,
                rz * h * bw * depth,
                n,
                0.0,
            )
        })
        .collect();
    let mk = m.mark("bottom");
    rings(m, "bottom", &torso_rings[0..3], (true, false));
    m.skin_since(mk, &weights(&b, &torso_bones));
    let mk = m.mark("top");
    rings(m, "top", &torso_rings[2..12], (false, true));
    m.skin_since(mk, &weights(&b, &torso_bones));
    let mk = m.mark("skin");
    let neck_base = lerpf(y0, y1, 0.98);
    m.tube(
        "skin",
        &[
            [0.0, neck_base, -0.008 * h],
            [0.0, h - 0.88 * hu, -0.006 * h],
        ],
        &|_| 0.034 * h * bw.sqrt(),
        segs,
        false,
    );
    m.skin_since(mk, &weights(&b, &[CHEST, NECK, HEAD]));

    // Arms: sleeve over the upper arm (and the forearm with long sleeves),
    // skin below.
    for (ua, la, hand, sign) in [
        (L_UPPER_ARM, L_LOWER_ARM, L_HAND, 1.0),
        (R_UPPER_ARM, R_LOWER_ARM, R_HAND, -1.0),
    ] {
        let (s, e, w) = (b.at[ua], b.at[la], b.at[hand]);
        // The sleeve starts low and narrow inside the torso, so the trapezius
        // rises from the deltoid to the neck instead of a ledge.
        let shoulder_in = add(s, [-sign * 0.045 * h, -0.012 * h, 0.0]);
        let chub = if child { 1.1 } else { 1.0 };
        let r_ua = 0.036 * h * bw * chub;
        let r_la = 0.028 * h * bw * chub;
        let long = sleeves == "long";
        let mk = m.mark("top");
        let sleeve_end = if long {
            lerp(e, w, 0.92)
        } else {
            lerp(s, e, 0.6)
        };
        let path: Vec<V3> = if long {
            vec![
                shoulder_in,
                s,
                lerp(s, e, 0.5),
                e,
                lerp(e, w, 0.5),
                sleeve_end,
            ]
        } else {
            vec![shoulder_in, s, lerp(s, e, 0.3), sleeve_end]
        };
        let n_path = path.len();
        m.tube(
            "top",
            &path,
            &|t| {
                let t2 = t * (n_path as f64 - 1.0);
                let root = lerpf(0.8, 1.0, smoothstep(0.0, 1.0, t2));
                root * if long {
                    lerpf(r_ua * 1.12, r_la * 1.08, smoothstep(1.0, 3.0, t2))
                } else {
                    r_ua * 1.12
                }
            },
            segs,
            true,
        );
        m.skin_since(
            mk,
            &weights(
                &b,
                &[
                    CHEST,
                    if sign > 0.0 { L_SHOULDER } else { R_SHOULDER },
                    ua,
                    la,
                ],
            ),
        );
        // Deltoid: one rounded cap over the joint, so the sleeve and the
        // torso read as a single surface.
        let mk = m.mark("top");
        let cap_c = add(lerp(shoulder_in, s, 0.8), [0.0, -0.008 * h, 0.0]);
        let cap_r = r_ua * 1.1;
        m.blob(
            "top",
            &Xf::at(cap_c).of(&Xf::scale([cap_r * 1.08, cap_r, cap_r])),
            2,
            &|_| 0.0,
            false,
        );
        m.skin_since(
            mk,
            &weights(
                &b,
                &[CHEST, if sign > 0.0 { L_SHOULDER } else { R_SHOULDER }, ua],
            ),
        );
        let mk = m.mark("skin");
        if !long {
            m.tube(
                "skin",
                &[lerp(s, e, 0.5), e, lerp(e, w, 0.5), w],
                &|t| lerpf(r_ua * 0.95, r_la * 0.85, smoothstep(0.2, 0.6, t)),
                segs,
                true,
            );
        } else {
            m.tube("skin", &[lerp(e, w, 0.85), w], &|_| r_la * 0.8, segs, false);
        }
        // Mitten hand with a thumb.
        let d = norm(sub(w, e));
        let hand_c = add(w, mul(d, 0.045 * h));
        let side = norm(cross(d, [0.0, 0.0, 1.0]));
        let xf = Xf::basis(mul(side, 1.0), d, norm(cross(side, d)), hand_c);
        m.blob(
            "skin",
            &xf.of(&Xf::scale([0.013 * h, 0.03 * h, 0.026 * h])),
            2,
            &|_| 0.0,
            false,
        );
        m.blob(
            "skin",
            &xf.of(&Xf::at([0.0, 0.035 * h, 0.0]))
                .of(&Xf::scale([0.011 * h, 0.03 * h, 0.023 * h])),
            2,
            &|v| -0.15 * smoothstep(0.2, 1.0, v[1]),
            false,
        );
        m.rod(
            "skin",
            add(w, mul(d, 0.02 * h)),
            add(add(w, mul(d, 0.05 * h)), [0.0, 0.0, 0.025 * h]),
            0.009 * h,
            6,
        );
        m.skin_since(mk, &weights(&b, &[ua, la, hand]));
    }

    // Legs: trousers (or shorts / a skirt) and skin, then shoes.
    for (ul, ll, foot, toes, sign) in [
        (L_UPPER_LEG, L_LOWER_LEG, L_FOOT, L_TOES, 1.0),
        (R_UPPER_LEG, R_LOWER_LEG, R_FOOT, R_TOES, -1.0),
    ] {
        let (hip, knee, ankle) = (b.at[ul], b.at[ll], b.at[foot]);
        let top = add(hip, [-sign * 0.012 * h, 0.03 * h, 0.0]);
        let chub = if child { 1.12 } else { 1.0 };
        let r_th = 0.062 * h * bw * chub * if fem { 1.05 } else { 1.0 };
        let r_kn = 0.042 * h * bw * chub;
        let r_an = 0.03 * h * bw * chub;
        let leg_r = |t: f64| -> f64 {
            if t < 0.5 {
                lerpf(r_th, r_kn, smoothstep(0.0, 0.5, t))
            } else {
                let calf = 1.0 + 0.18 * sin(PI * clamp((t - 0.55) / 0.35, 0.0, 1.0));
                lerpf(r_kn, r_an, smoothstep(0.5, 1.0, t)) * calf
            }
        };
        let path = [
            top,
            lerp(top, knee, 0.5),
            knee,
            lerp(knee, ankle, 0.5),
            ankle,
        ];
        let cover: f64 = match outfit.as_str() {
            "shorts" => 0.38,
            "skirt" => 0.0,
            _ => 1.0,
        };
        let bones = [HIPS, ul, ll, foot];
        if cover > 0.0 {
            let mk = m.mark("bottom");
            let k = (1.0 + cover * 3.0).round() as usize;
            let sub_path: Vec<V3> = (0..=k.max(1))
                .map(|i| {
                    let t = cover * i as f64 / k.max(1) as f64;
                    sample(&path, t)
                })
                .collect();
            m.tube(
                "bottom",
                &sub_path,
                &|t| leg_r(t * cover) * 1.07,
                segs,
                cover < 1.0,
            );
            m.skin_since(mk, &weights(&b, &bones));
        }
        if cover < 1.0 {
            let mk = m.mark("skin");
            let k = 6;
            let start = (cover - 0.03).max(0.0);
            let sub_path: Vec<V3> = (0..=k)
                .map(|i| sample(&path, lerpf(start, 1.0, i as f64 / k as f64)))
                .collect();
            m.tube(
                "skin",
                &sub_path,
                &|t| leg_r(lerpf(start, 1.0, t)),
                segs,
                false,
            );
            m.skin_since(mk, &weights(&b, &bones));
        }
        let mk = m.mark("shoes");
        let toe = b.at[toes];
        let shoe_c = [ankle[0], 0.03 * h, (ankle[2] + toe[2]) * 0.5 + 0.004 * h];
        // Sole flat on the ground, toe box rounded and lower than the heel.
        let shoe = |v: V3| -> f64 {
            let flat = if v[1] < -0.55 {
                -0.55 / v[1] - 1.0
            } else {
                0.0
            };
            flat - 0.12 * smoothstep(0.2, 1.0, v[2]) * smoothstep(-0.2, 0.8, v[1])
        };
        m.blob(
            "shoes",
            &Xf::at(add(shoe_c, [0.0, 0.004 * h, 0.0])).of(&Xf::scale([
                0.038 * h * bw.sqrt(),
                0.034 * h,
                0.085 * h,
            ])),
            p.sub(3),
            &shoe,
            false,
        );
        m.cylinder(
            "shoes",
            &Xf::at([ankle[0], 0.0, ankle[2]]),
            r_an * 1.25,
            r_an * 1.15,
            0.075 * h,
            segs,
        );
        m.skin_since(mk, &weights(&b, &[ll, foot, toes]));
    }
    if outfit == "skirt" {
        let mk = m.mark("bottom");
        let top_y = 0.56 * h;
        let hem = 0.36 * h;
        let rs: Vec<Vec<V3>> = (0..=4)
            .map(|i| {
                let t = i as f64 / 4.0;
                let y = lerpf(hem, top_y, t);
                let r = lerpf(0.19, 0.118 * hips_w, pow(t, 0.8)) * h * bw;
                ellipse([0.0, y, 0.0], r, r * 0.8, n, 0.0)
            })
            .collect();
        rings(m, "bottom", &rs, (false, false));
        // The hem is open; give it a thin inner wall so it doesn't read as
        // a hollow cone from below.
        let inner: Vec<Vec<V3>> = rs[0..2]
            .iter()
            .rev()
            .map(|r| r.iter().map(|q| [q[0] * 0.97, q[1], q[2] * 0.97]).collect())
            .collect();
        let inner: Vec<Vec<V3>> = inner
            .into_iter()
            .map(|r| r.into_iter().rev().collect())
            .collect();
        rings(m, "bottom", &inner, (false, false));
        m.skin_since(mk, &weights(&b, &[HIPS, L_UPPER_LEG, R_UPPER_LEG]));
    }

    // Head: skull, jaw, nose, ears, eyes, hair.
    let hc = add(b.at[HEAD], [0.0, 0.42 * hu, 0.012 * h]);
    let mk = m.mark("skin");
    let head_r = [0.37 * hu, 0.5 * hu, 0.43 * hu];
    let face = |d: V3| -> f64 {
        // Narrow the jaw and flatten the back of the skull a little.
        let jaw = smoothstep(0.0, -0.9, d[1])
            * if child { 0.07 } else { 0.16 }
            * (1.0 - d[2].abs() * 0.3);
        let back = smoothstep(-0.2, -1.0, d[2]) * 0.05;
        -jaw - back
    };
    m.blob(
        "skin",
        &Xf::at(hc).of(&Xf::scale(head_r)),
        p.sub(3),
        &face,
        false,
    );
    m.blob(
        "skin",
        &Xf::at(add(hc, [0.0, -0.05 * hu, 0.42 * hu])).of(&Xf::scale([
            0.06 * hu,
            0.1 * hu,
            0.08 * hu,
        ])),
        1,
        &|_| 0.0,
        false,
    );
    for s in [-1.0, 1.0] {
        m.blob(
            "skin",
            &Xf::at(add(hc, [s * 0.36 * hu, 0.0, -0.02 * hu])).of(&Xf::scale([
                0.04 * hu,
                0.11 * hu,
                0.07 * hu,
            ])),
            1,
            &|_| 0.0,
            false,
        );
    }
    m.skin_since(mk, &weights(&b, &[HEAD]));
    // Eyes (white, iris), brows and lips.
    let eye_r = if child { 0.062 } else { 0.052 } * hu;
    let mk = m.mark("sclera");
    for s in [-1.0, 1.0] {
        m.sphere(
            "sclera",
            &Xf::at(add(hc, [s * 0.14 * hu, 0.06 * hu, 0.37 * hu])).of(&Xf::scale([eye_r; 3])),
            10,
            8,
        );
    }
    m.skin_since(mk, &weights(&b, &[HEAD]));
    let mk = m.mark("eyes");
    for s in [-1.0, 1.0] {
        m.sphere(
            "eyes",
            &Xf::at(add(
                hc,
                [s * 0.14 * hu, 0.06 * hu, 0.37 * hu + eye_r * 0.62],
            ))
            .of(&Xf::scale([eye_r * 0.55, eye_r * 0.55, eye_r * 0.45])),
            8,
            6,
        );
    }
    m.skin_since(mk, &weights(&b, &[HEAD]));
    let mk = m.mark("lips");
    m.blob(
        "lips",
        &Xf::at(add(hc, [0.0, -0.24 * hu, 0.385 * hu])).of(&Xf::scale([
            0.1 * hu,
            0.028 * hu,
            0.04 * hu,
        ])),
        2,
        &|_| 0.0,
        false,
    );
    m.skin_since(mk, &weights(&b, &[HEAD]));
    let mk = m.mark("hair");
    let cap = |d: V3| -> f64 {
        // Hairline: the cap covers the top and back, clear of the face.
        let front = smoothstep(0.1, 0.6, d[2]) * smoothstep(0.5, -0.1, d[1]);
        0.08 - front * 0.5
    };
    m.blob(
        "hair",
        &Xf::at(add(hc, [0.0, 0.05 * hu, -0.02 * hu])).of(&Xf::scale([
            0.385 * hu,
            0.49 * hu,
            0.44 * hu,
        ])),
        p.sub(3),
        &cap,
        false,
    );
    for s in [-1.0, 1.0] {
        m.rod(
            "hair",
            add(hc, [s * 0.07 * hu, 0.15 * hu, 0.405 * hu]),
            add(hc, [s * 0.21 * hu, 0.14 * hu, 0.36 * hu]),
            0.014 * hu,
            5,
        );
    }
    match hair.as_str() {
        "long" => {
            m.rounded(
                "hair",
                &Xf::at(add(hc, [0.0, -0.35 * hu, -0.3 * hu])).of(&Xf::rot_x(8.0)),
                [0.66 * hu, 0.95 * hu, 0.16 * hu],
                0.07 * hu,
                2,
            );
        }
        "bun" => {
            m.sphere(
                "hair",
                &Xf::at(add(hc, [0.0, 0.42 * hu, -0.3 * hu])).of(&Xf::scale([0.17 * hu; 3])),
                segs,
                segs / 2,
            );
        }
        "ponytail" => {
            m.tube(
                "hair",
                &[
                    add(hc, [0.0, 0.2 * hu, -0.42 * hu]),
                    add(hc, [0.0, -0.1 * hu, -0.58 * hu]),
                    add(hc, [0.0, -0.55 * hu, -0.55 * hu]),
                ],
                &|t| lerpf(0.1, 0.04, t) * hu,
                segs,
                true,
            );
        }
        _ => {}
    }
    m.skin_since(mk, &weights(&b, &[HEAD]));

    o.rig = Some(r);
    let mut map = BTreeMap::new();
    for (glb, canon) in NAMES {
        map.insert(canon.to_string(), glb.to_string());
    }
    o.humanoid = map;
    o.default_clip = Some(p.s("clip", "library:idle"));
    o
}

/// The point `t` (0..1 by arc length) along a polyline.
fn sample(path: &[V3], t: f64) -> V3 {
    let lens: Vec<f64> = path.windows(2).map(|w| len(sub(w[1], w[0]))).collect();
    let total: f64 = lens.iter().sum();
    let mut want = clamp(t, 0.0, 1.0) * total;
    for (i, l) in lens.iter().enumerate() {
        if want <= *l || i == lens.len() - 1 {
            return lerp(
                path[i],
                path[i + 1],
                if *l > 0.0 {
                    clamp(want / l, 0.0, 1.0)
                } else {
                    0.0
                },
            );
        }
        want -= l;
    }
    path[path.len() - 1]
}
