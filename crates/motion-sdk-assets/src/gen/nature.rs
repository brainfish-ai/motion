//! Trees, shrubs, grass, rocks, flowers and terrain tiles.

use serde_json::{json, Value};

use super::{Output, Params};
use crate::math::*;
use crate::mesh::{icosphere, Mesh};

const UP: V3 = [0.0, 1.0, 0.0];

/// A material with a procedural surface in two colours.
fn surf(
    color: &str,
    rough: f64,
    pattern: &str,
    scale: f64,
    second: &str,
    contrast: f64,
    bump: f64,
) -> Value {
    json!({
        "color": color, "roughness": rough, "metalness": 0.0,
        "surface": { "pattern": pattern, "scale": scale, "color": second, "contrast": contrast, "bump": bump },
    })
}

fn two_sided(mut v: Value) -> Value {
    v["double_sided"] = json!(true);
    v
}

/// A generator for one element (branch, blade, stone) that does not depend
/// on how many came before it, so lighter LODs keep the same shapes.
fn rng_for(p: &Params, salt: u64) -> Rng {
    Rng::new(p.seed ^ salt.wrapping_mul(0xD6E8_FEB8_6659_FD93))
}

/// Unit direction `polar` degrees from straight up, turned `az` degrees
/// around y.
fn sph(polar: f64, az: f64) -> V3 {
    let (p, a) = (rad(polar), rad(az));
    [sin(p) * sin(a), cos(p), sin(p) * cos(a)]
}

/// Point and direction at fraction `t` of a path's length.
fn along(path: &[V3], t: f64) -> (V3, V3) {
    let total: f64 = path.windows(2).map(|w| len(sub(w[1], w[0]))).sum();
    let target = clamp(t, 0.0, 1.0) * total;
    let mut acc = 0.0;
    for i in 1..path.len() {
        let l = len(sub(path[i], path[i - 1]));
        if acc + l >= target || i == path.len() - 1 {
            let f = if l > 0.0 {
                clamp((target - acc) / l, 0.0, 1.0)
            } else {
                0.0
            };
            return (
                lerp(path[i - 1], path[i], f),
                norm(sub(path[i], path[i - 1])),
            );
        }
        acc += l;
    }
    (path[0], UP)
}

/// A wandering limb: `steps` straight pieces, bending towards +y by `rise`
/// (negative droops) and randomly by `wobble` at each joint.
fn grow(
    rng: &mut Rng,
    start: V3,
    dir: V3,
    length: f64,
    steps: usize,
    rise: f64,
    wobble: f64,
) -> Vec<V3> {
    let step = length / steps as f64;
    let mut d = norm(dir);
    let mut q = start;
    let mut pts = vec![q];
    for _ in 0..steps {
        d = norm(add(add(d, [0.0, rise, 0.0]), mul(rng.unit(), wobble)));
        q = add(q, mul(d, step));
        pts.push(q);
    }
    pts
}

/// Horizontal direction across `d`, or any perpendicular when `d` is
/// vertical.
fn across(d: V3) -> V3 {
    let c = cross(d, UP);
    if len(c) > 1e-3 {
        norm(c)
    } else {
        perp(d)
    }
}

/// Trunk radius at `t` up the trunk: a root flare, then a taper to `top`
/// times the base radius.
fn trunk_radius(r0: f64, top: f64, t: f64) -> f64 {
    let flare = 1.0 + 0.55 * (1.0 - smoothstep(0.0, 0.1, t));
    r0 * lerpf(1.0, top, t) * flare
}

/// Triangles over shared positions with smooth (or per-face) normals; each
/// face goes to `slots[pick(centroid, normal)]`, so a surface can be split
/// between materials (moss on top, stone on steep ground).
fn emit(
    m: &mut Mesh,
    slots: &[&str],
    pos: &[V3],
    faces: &[[usize; 3]],
    flat: bool,
    pick: &dyn Fn(V3, V3) -> usize,
) {
    let fnrm: Vec<V3> = faces
        .iter()
        .map(|f| cross(sub(pos[f[1]], pos[f[0]]), sub(pos[f[2]], pos[f[0]])))
        .collect();
    let mut vn = vec![[0.0; 3]; pos.len()];
    for (f, n) in faces.iter().zip(&fnrm) {
        for &k in f {
            vn[k] = add(vn[k], *n);
        }
    }
    let vn: Vec<V3> = vn.into_iter().map(norm).collect();
    let mut remap = vec![vec![u32::MAX; pos.len()]; slots.len()];
    for (f, n) in faces.iter().zip(&fnrm) {
        let n = norm(*n);
        let c = mul(add(add(pos[f[0]], pos[f[1]]), pos[f[2]]), 1.0 / 3.0);
        let s = pick(c, n).min(slots.len() - 1);
        let part = m.part(slots[s]);
        if flat {
            let i = part.vert(pos[f[0]], n);
            part.vert(pos[f[1]], n);
            part.vert(pos[f[2]], n);
            part.tri(i, i + 1, i + 2);
        } else {
            let mut ix = [0u32; 3];
            for (j, &k) in f.iter().enumerate() {
                if remap[s][k] == u32::MAX {
                    remap[s][k] = part.vert(pos[k], vn[k]);
                }
                ix[j] = remap[s][k];
            }
            part.tri(ix[0], ix[1], ix[2]);
        }
    }
}

/// An icosphere whose unit directions are mapped to positions by `shape`.
fn lump(
    m: &mut Mesh,
    slots: &[&str],
    subdiv: u32,
    flat: bool,
    shape: &dyn Fn(V3) -> V3,
    pick: &dyn Fn(V3, V3) -> usize,
) {
    let (dirs, faces) = icosphere(subdiv);
    let pos: Vec<V3> = dirs.iter().map(|&d| shape(d)).collect();
    emit(m, slots, &pos, &faces, flat, pick);
}

/// A two-sided ribbon through `pts`, `width(t)` wide across `side(t)`.
fn ribbon(
    m: &mut Mesh,
    slot: &str,
    pts: &[V3],
    side: &dyn Fn(f64) -> V3,
    width: &dyn Fn(f64) -> f64,
) {
    let n = pts.len();
    if n < 2 {
        return;
    }
    let edge = |i: usize| {
        let t = i as f64 / (n - 1) as f64;
        let s = mul(side(t), width(t) * 0.5);
        (sub(pts[i], s), add(pts[i], s))
    };
    for i in 0..n - 1 {
        let ((l0, r0), (l1, r1)) = (edge(i), edge(i + 1));
        m.quad(slot, [l0, r0, r1, l1], true);
    }
}

/// A card facing `n` at `c`, `w` by `h`, with its own shading normal on both
/// sides (`shade`), mapped to `[u0, v0, u1, v1]`.
#[allow(clippy::too_many_arguments)]
fn card(
    m: &mut Mesh,
    slot: &str,
    c: V3,
    right: V3,
    up: V3,
    w: f64,
    h: f64,
    shade: V3,
    uv: [f64; 4],
) {
    let (r, u) = (mul(right, w * 0.5), mul(up, h * 0.5));
    let q = [
        sub(sub(c, r), u),
        sub(add(c, r), u),
        add(add(c, r), u),
        add(sub(c, r), u),
    ];
    let t = [
        [uv[0], uv[3]],
        [uv[2], uv[3]],
        [uv[2], uv[1]],
        [uv[0], uv[1]],
    ];
    let part = m.part(slot);
    let i = part.vert_uv(q[0], shade, t[0]);
    for k in 1..4 {
        part.vert_uv(q[k], shade, t[k]);
    }
    part.tri(i, i + 1, i + 2);
    part.tri(i, i + 2, i + 3);
    part.tri(i, i + 2, i + 1);
    part.tri(i, i + 3, i + 2);
}

/// Alpha-tested leaf cards filling an ellipsoid crown of radius `r` around
/// `c` (`squash` times as tall), shaded as one soft canopy.
fn leaf_cards(m: &mut Mesh, c: V3, r: f64, squash: f64, count: usize, rng: &mut Rng) {
    for _ in 0..count {
        let d = rng.unit();
        let depth = pow(rng.f(), 0.35) * 0.85;
        let off = [
            d[0] * r * depth,
            d[1] * r * depth * squash,
            d[2] * r * depth,
        ];
        let at = add(c, off);
        let out = norm(add(d, [0.0, 0.35, 0.0]));
        let facing = norm(add(out, mul(rng.unit(), 0.9)));
        let a = rng.f() * TAU;
        let t0 = across(facing);
        let t1 = cross(facing, t0);
        let right = add(mul(t0, cos(a)), mul(t1, sin(a)));
        let up = cross(facing, right);
        let size = r * rng.range(0.7, 1.05);
        let shade = norm(add(mul(out, 0.8), [0.0, 0.45, 0.0]));
        card(
            m,
            "leaves",
            at,
            right,
            up,
            size,
            size,
            shade,
            [0.0, 0.0, 1.0, 1.0],
        );
    }
}

// ---- trees ------------------------------------------------------------

struct Broadleaf {
    height: f64,
    trunk_r: f64,
    /// Share of the height the trunk itself runs up.
    trunk_frac: f64,
    /// Share of the height below the first branch.
    clear: f64,
    branches: usize,
    /// Branch angle from vertical (degrees) at the top and the bottom.
    tilt: (f64, f64),
    /// Branch length as a share of the height.
    reach: f64,
    rise: f64,
    wobble: f64,
    twigs: usize,
    leaf_r: f64,
    squash: f64,
    /// Longest branches mid-crown (an oval crown) instead of at the bottom.
    oval: bool,
}

fn broadleaf(p: &Params, m: &mut Mesh, s: &Broadleaf) {
    let mut rng = rng_for(p, 1);
    let h = p.f("height", s.height) * rng.range(0.92, 1.08);
    let k = h / s.height;
    let r0 = s.trunk_r * k;
    let az0 = rng.f() * 360.0;
    let lean = [rng.jitter(0.07), 1.0, rng.jitter(0.07)];
    let trunk = grow(
        &mut rng,
        [0.0; 3],
        lean,
        h * s.trunk_frac,
        8,
        0.0,
        s.wobble * 0.3,
    );
    m.tube(
        "bark",
        &trunk,
        &|t| trunk_radius(r0, 0.4, t),
        p.seg(12),
        true,
    );
    let mut crowns = vec![(trunk[trunk.len() - 1], s.leaf_r * 1.15 * k)];
    let t0 = (s.clear / s.trunk_frac).min(0.9);
    for i in 0..s.branches {
        let mut r = rng_for(p, 100 + i as u64);
        let u = clamp(
            (i as f64 + 0.5 + r.jitter(0.3)) / s.branches as f64,
            0.0,
            1.0,
        );
        let t = lerpf(t0, 0.96, u);
        let (base, _) = along(&trunk, t);
        let az = az0 + 137.5 * i as f64 + r.jitter(20.0);
        let polar = lerpf(s.tilt.1, s.tilt.0, u) + r.jitter(8.0);
        let profile = if s.oval {
            0.45 + 0.55 * sin(PI * (0.2 + 0.8 * u))
        } else {
            1.0 - 0.4 * u
        };
        let blen = s.reach * h * profile * r.range(0.8, 1.15);
        let path = grow(&mut r, base, sph(polar, az), blen, 5, s.rise, s.wobble);
        let rb = trunk_radius(r0, 0.4, t) * 0.55;
        m.tube(
            "bark",
            &path,
            &|tt| lerpf(rb, rb * 0.25, tt),
            p.seg(7),
            false,
        );
        crowns.push((path[path.len() - 1], s.leaf_r * k * r.range(0.85, 1.15)));
        for j in 0..s.twigs {
            let tj = 0.4 + 0.5 * (j as f64 + r.f()) / s.twigs as f64;
            let (q, d) = along(&path, tj);
            let side = mul(across(d), if j % 2 == 0 { 1.0 } else { -1.0 });
            let sd = add(add(d, mul(side, 0.9)), [r.jitter(0.2), 0.35, r.jitter(0.2)]);
            let tl = blen * 0.4 * r.range(0.8, 1.2);
            let tw = grow(&mut r, q, sd, tl, 3, s.rise, s.wobble);
            let rt = (rb * 0.4 * (1.0 - 0.5 * tj)).max(0.015);
            m.tube("bark", &tw, &|tt| lerpf(rt, rt * 0.35, tt), p.seg(5), false);
            crowns.push((tw[tw.len() - 1], s.leaf_r * k * r.range(0.65, 0.9)));
        }
    }
    for (i, (c, r)) in crowns.iter().enumerate() {
        let mut rr = rng_for(p, 900 + i as u64);
        leaf_cards(m, *c, *r, s.squash, p.count(18), &mut rr);
    }
}

fn pine(p: &Params, m: &mut Mesh) {
    let mut rng = rng_for(p, 1);
    let h = p.f("height", 14.0) * rng.range(0.92, 1.08);
    let r0 = 0.3 * h / 14.0;
    let lean = [rng.jitter(0.03), 1.0, rng.jitter(0.03)];
    let trunk = grow(&mut rng, [0.0; 3], lean, h, 10, 0.0, 0.025);
    m.tube(
        "bark",
        &trunk,
        &|t| trunk_radius(r0, 0.08, t),
        p.seg(12),
        true,
    );
    let reach = 0.25 * h;
    let whorls = 13;
    for w in 0..whorls {
        let u = w as f64 / (whorls - 1) as f64;
        let mut r = rng_for(p, 200 + w as u64);
        let (c, _) = along(&trunk, lerpf(0.18, 0.88, u) + r.jitter(0.012));
        let count = (7.0 - 3.5 * u).round() as usize;
        let az0 = r.f() * 360.0;
        for j in 0..count {
            let az = az0 + 360.0 * j as f64 / count as f64 + r.jitter(18.0);
            let l = (0.6 + reach * pow(1.0 - u, 1.05)) * r.range(0.85, 1.1);
            let polar = 92.0 + 10.0 * (1.0 - u) + r.jitter(6.0);
            let path = grow(&mut r, c, sph(polar, az), l, 3, -0.03, 0.05);
            let rb = 0.02 + 0.05 * (1.0 - u);
            m.tube("bark", &path, &|tt| lerpf(rb, 0.01, tt), p.seg(4), false);
            // Sprigs along the branch: a flat card and a tilted one.
            let sprigs = 4;
            for k in 0..sprigs {
                let tk = 0.15 + 0.75 * (k as f64 + 0.5) / sprigs as f64;
                let (q, d) = along(&path, tk);
                let x = norm([d[0], d[1] - 0.05, d[2]]);
                let z = norm(cross(x, UP));
                let len_k = (0.5 + l * 0.6) * (1.2 - 0.5 * tk);
                let wid = len_k * 1.1;
                let shade = norm(add(
                    mul(norm([q[0] - c[0], 0.0, q[2] - c[2]]), 0.7),
                    [0.0, 0.6, 0.0],
                ));
                let flat = norm(add(z, [0.0, -0.15, 0.0]));
                card(
                    m,
                    "leaves",
                    q,
                    x,
                    flat,
                    len_k,
                    wid,
                    shade,
                    [0.0, 0.0, 1.0, 1.0],
                );
                let tilt = norm(add(z, [0.0, 0.9, 0.0]));
                card(
                    m,
                    "leaves",
                    add(q, [0.0, 0.03, 0.0]),
                    x,
                    tilt,
                    len_k,
                    wid * 0.8,
                    shade,
                    [0.0, 0.0, 1.0, 1.0],
                );
            }
        }
    }
    let (top, _) = along(&trunk, 1.0);
    for k in 0..6 {
        let a = TAU * k as f64 / 6.0;
        let right = [cos(a), 0.0, sin(a)];
        let up = norm([cos(a) * 0.25, 1.0, sin(a) * 0.25]);
        let c = add(top, [cos(a) * 0.12, -0.5, sin(a) * 0.12]);
        card(
            m,
            "leaves",
            c,
            right,
            up,
            0.8,
            1.6,
            norm(add(right, UP)),
            [0.0, 0.0, 1.0, 1.0],
        );
    }
}

fn palm(p: &Params, m: &mut Mesh) {
    let mut rng = rng_for(p, 1);
    let h = p.f("height", 10.0) * rng.range(0.9, 1.1);
    let az = rng.f() * TAU;
    let lean = rng.range(0.08, 0.2) * h;
    let n = p.seg(96);
    let trunk: Vec<V3> = (0..=n)
        .map(|i| {
            let t = i as f64 / n as f64;
            let off = lean * pow(t, 1.8);
            [cos(az) * off, h * t, sin(az) * off]
        })
        .collect();
    let rings = (n / 4) as f64;
    let r0 = 0.2 * h / 10.0;
    m.tube(
        "bark",
        &trunk,
        &|t| trunk_radius(r0, 0.72, t) * (1.0 + 0.07 * sin(t * rings * TAU)),
        p.seg(10),
        true,
    );
    let top = trunk[n];
    lump(
        m,
        &["husk"],
        p.sub(2),
        false,
        &|d| add(top, [d[0] * r0 * 1.35, d[1] * r0 * 2.0, d[2] * r0 * 1.35]),
        &|_, _| 0,
    );
    let nuts = 3 + rng.below(3);
    for k in 0..nuts {
        let a = TAU * k as f64 / nuts as f64 + rng.jitter(0.4);
        let c = add(
            top,
            [cos(a) * r0 * 1.3, -0.25 - rng.f() * 0.15, sin(a) * r0 * 1.3],
        );
        m.sphere(
            "fruit",
            &Xf::at(c).of(&Xf::scale([0.12, 0.13, 0.12])),
            p.seg(10),
            p.seg(7),
        );
    }
    let fronds = 15;
    let leaflets = p.count(30);
    let scale = h / 10.0;
    for f in 0..fronds {
        let mut r = rng_for(p, 300 + f as u64);
        let a = 137.508 * f as f64 + r.jitter(12.0);
        let polar = lerpf(30.0, 110.0, (f as f64 + r.f()) / fronds as f64);
        let l = r.range(3.4, 4.4) * scale;
        let g = r.range(0.12, 0.2);
        let mut d = sph(polar, a);
        let mut q = add(top, mul(d, r0));
        let mut pts = vec![q];
        for _ in 0..10 {
            d = norm(add(d, [0.0, -g, 0.0]));
            q = add(q, mul(d, l / 10.0));
            pts.push(q);
        }
        m.tube(
            "frond",
            &pts,
            &|t| lerpf(0.035, 0.008, t) * scale,
            p.seg(4),
            false,
        );
        // The frond sheet: leaflets folded down either side of the rib.
        let _ = leaflets;
        let n = pts.len();
        for i in 0..n - 1 {
            let (t0, t1) = (i as f64 / (n - 1) as f64, (i + 1) as f64 / (n - 1) as f64);
            let tan = norm(sub(pts[i + 1], pts[i]));
            let side = across(tan);
            let width = |t: f64| (0.25 + 0.75 * sin(PI * pow(t, 0.7))) * 0.62 * scale;
            for sgn in [-1.0, 1.0] {
                let fold = norm(add(mul(side, sgn), [0.0, -0.45, 0.0]));
                let e0 = add(pts[i], mul(fold, width(t0)));
                let e1 = add(pts[i + 1], mul(fold, width(t1)));
                let shade = norm(add(mul(fold, 0.4), [0.0, 1.0, 0.0]));
                let (u_in, u_out) = (0.5, if sgn > 0.0 { 1.0 } else { 0.0 });
                let part = m.part("frond");
                let a0 = part.vert_uv(pts[i], shade, [u_in, 1.0 - t0]);
                let a1 = part.vert_uv(pts[i + 1], shade, [u_in, 1.0 - t1]);
                let b1 = part.vert_uv(e1, shade, [u_out, 1.0 - t1]);
                let b0 = part.vert_uv(e0, shade, [u_out, 1.0 - t0]);
                part.tri(a0, a1, b1);
                part.tri(a0, b1, b0);
                part.tri(a0, b1, a1);
                part.tri(a0, b0, b1);
            }
        }
    }
}

fn willow(p: &Params, m: &mut Mesh) {
    let mut rng = rng_for(p, 1);
    let h = p.f("height", 10.0) * rng.range(0.92, 1.08);
    let k = h / 10.0;
    let r0 = 0.42 * k;
    let lean = [rng.jitter(0.18), 1.0, rng.jitter(0.18)];
    let trunk = grow(&mut rng, [0.0; 3], lean, 3.0 * k, 5, 0.0, 0.1);
    m.tube(
        "bark",
        &trunk,
        &|t| trunk_radius(r0, 0.7, t),
        p.seg(12),
        true,
    );
    let axis = trunk[trunk.len() - 1];
    let limbs = 6;
    let az0 = rng.f() * 360.0;
    let mut tips = Vec::new();
    for i in 0..limbs {
        let mut r = rng_for(p, 100 + i as u64);
        let (base, _) = along(&trunk, r.range(0.8, 1.0));
        let az = az0 + 360.0 * i as f64 / limbs as f64 + r.jitter(25.0);
        let l = r.range(4.5, 6.0) * k;
        let dir = sph(r.range(15.0, 42.0), az);
        let path = grow(&mut r, base, dir, l, 5, 0.06, 0.15);
        m.tube(
            "bark",
            &path,
            &|t| lerpf(r0 * 0.55, r0 * 0.15, t),
            p.seg(8),
            false,
        );
        tips.push(path[path.len() - 1]);
        for j in 0..3 {
            let tj = 0.45 + 0.18 * j as f64 + r.jitter(0.05);
            let (q, d) = along(&path, tj);
            let side = mul(across(d), if j % 2 == 0 { 1.0 } else { -1.0 });
            let sd = add(add(d, mul(side, 0.8)), [0.0, 0.1, 0.0]);
            let tl = r.range(1.6, 2.4) * k;
            let tw = grow(&mut r, q, sd, tl, 3, 0.02, 0.12);
            m.tube("bark", &tw, &|t| lerpf(r0 * 0.2, 0.02, t), p.seg(5), false);
            tips.push(tw[tw.len() - 1]);
        }
    }
    let strands = p.count(12);
    for (i, &c) in tips.iter().enumerate() {
        let mut cr = rng_for(p, 600 + i as u64);
        leaf_cards(m, c, 1.2 * k, 0.8, p.count(8), &mut cr);
        let mut r = rng_for(p, 700 + i as u64);
        for _ in 0..strands {
            let a = r.f() * TAU;
            let rr = r.range(0.4, 1.1) * k;
            let start = add(c, [cos(a) * rr, r.range(-0.3, 0.5) * k, sin(a) * rr]);
            let out = norm([start[0] - axis[0], 0.0, start[2] - axis[2]]);
            let drop = (start[1] - r.range(0.5, 3.5) * k).max(1.0);
            let sway = r.range(0.6, 1.6) * k;
            let pts: Vec<V3> = (0..=7)
                .map(|j| {
                    let s = j as f64 / 7.0;
                    add(
                        start,
                        add(mul(out, sway * sin(s * PI * 0.5)), [0.0, -drop * s, 0.0]),
                    )
                })
                .collect();
            let twist = r.range(-0.8, 0.8);
            let side0 = cross(out, UP);
            let n = pts.len();
            for j in 0..n - 1 {
                let (t0, t1) = (j as f64 / (n - 1) as f64, (j + 1) as f64 / (n - 1) as f64);
                let sd = |t: f64| add(mul(side0, cos(twist * t)), mul(out, sin(twist * t)));
                let wd = |t: f64| (0.8 - 0.3 * t) * k * 0.5;
                let shade = norm(add(out, [0.0, 0.4, 0.0]));
                let part = m.part("leaves");
                let q = [
                    sub(pts[j], mul(sd(t0), wd(t0))),
                    add(pts[j], mul(sd(t0), wd(t0))),
                    add(pts[j + 1], mul(sd(t1), wd(t1))),
                    sub(pts[j + 1], mul(sd(t1), wd(t1))),
                ];
                let i0 = part.vert_uv(q[0], shade, [0.0, t0]);
                part.vert_uv(q[1], shade, [1.0, t0]);
                part.vert_uv(q[2], shade, [1.0, t1]);
                part.vert_uv(q[3], shade, [0.0, t1]);
                part.tri(i0, i0 + 1, i0 + 2);
                part.tri(i0, i0 + 2, i0 + 3);
                part.tri(i0, i0 + 2, i0 + 1);
                part.tri(i0, i0 + 3, i0 + 2);
            }
        }
    }
}

/// Tree. `species`: `oak` (broad, spreading crown), `birch` (slim white
/// trunk, airy crown), `pine` (conifer in drooping tiers), `palm`, `maple`
/// (dense round crown in autumn colours) or `willow` (weeping curtains).
/// `height` is the nominal height; `seed` changes the branching.
pub fn tree(p: &Params) -> Output {
    let species = p.s("species", "oak");
    let mut o = Output::model();
    let (bark, b2, leaf, l2) = match species.as_str() {
        "birch" => ("#e4dfd3", "#2a2622", "#6c9134", "#4b6b24"),
        "pine" => ("#6b4631", "#3a2618", "#2d4c2f", "#1d3420"),
        "palm" => ("#8c7c61", "#5a4e3c", "#557f2e", "#3a5d1f"),
        "maple" => ("#5b4d42", "#352c25", "#c5521f", "#8c2c12"),
        "willow" => ("#4d4136", "#2c241d", "#718f3a", "#4d6a26"),
        _ => ("#4d3f31", "#2c231b", "#43612a", "#2b4319"),
    };
    let birch = species == "birch";
    o.slot_like(
        "bark",
        "bark",
        surf(
            bark,
            0.92,
            "noise",
            if birch { 0.08 } else { 0.12 },
            b2,
            if birch { 0.95 } else { 0.6 },
            if birch { 0.4 } else { 1.3 },
        ),
    );
    let bark_tex = match species.as_str() {
        "birch" => "materials/bark-birch",
        "pine" | "palm" => "materials/bark-pine",
        _ => "materials/bark-oak",
    };
    o.textured(bark_tex);
    let leaf_tex = match species.as_str() {
        "birch" => "materials/leaves-birch",
        "maple" => "materials/leaves-maple",
        "pine" => "materials/needles-pine",
        "palm" => "materials/frond-palm",
        "willow" => "materials/strands-willow",
        _ => "materials/leaves-broadleaf",
    };
    // Cards carry both windings with one canopy normal, so the material
    // itself is single sided.
    let mut leaves = surf(leaf, 0.85, "noise", 0.35, l2, 0.7, 1.0);
    leaves["double_sided"] = json!(false);
    leaves["alpha_cutoff"] = json!(0.5);
    let m = &mut o.mesh;
    match species.as_str() {
        "pine" => pine(p, m),
        "palm" => palm(p, m),
        "willow" => willow(p, m),
        "birch" => broadleaf(
            p,
            m,
            &Broadleaf {
                height: 13.0,
                trunk_r: 0.17,
                trunk_frac: 0.93,
                clear: 0.4,
                branches: 14,
                tilt: (22.0, 48.0),
                reach: 0.2,
                rise: 0.02,
                wobble: 0.12,
                twigs: 2,
                leaf_r: 1.2,
                squash: 1.0,
                oval: true,
            },
        ),
        "maple" => broadleaf(
            p,
            m,
            &Broadleaf {
                height: 11.0,
                trunk_r: 0.32,
                trunk_frac: 0.72,
                clear: 0.25,
                branches: 11,
                tilt: (35.0, 65.0),
                reach: 0.33,
                rise: 0.05,
                wobble: 0.12,
                twigs: 3,
                leaf_r: 1.45,
                squash: 0.9,
                oval: true,
            },
        ),
        _ => broadleaf(
            p,
            m,
            &Broadleaf {
                height: 12.0,
                trunk_r: 0.45,
                trunk_frac: 0.6,
                clear: 0.3,
                branches: 10,
                tilt: (40.0, 72.0),
                reach: 0.38,
                rise: 0.04,
                wobble: 0.18,
                twigs: 3,
                leaf_r: 1.7,
                squash: 0.75,
                oval: false,
            },
        ),
    }
    match species.as_str() {
        "palm" => {
            o.slot_tint("frond", leaves)
                .textured(leaf_tex)
                .slot(
                    "husk",
                    surf("#6e5a3a", 0.95, "noise", 0.05, "#3f3222", 0.7, 1.2),
                )
                .slot("fruit", mat_rough("#5f5126", 0.6));
        }
        _ => {
            o.slot_tint("leaves", leaves).textured(leaf_tex);
        }
    }
    o
}

fn mat_rough(color: &str, rough: f64) -> Value {
    json!({ "color": color, "roughness": rough, "metalness": 0.0 })
}

// ---- shrubs, grass, flowers -------------------------------------------

/// Bush. `style`: `round` (a lumpy shrub) or `hedge` (a clipped hedge
/// block `length` long).
pub fn bush(p: &Params) -> Output {
    let style = p.s("style", "round");
    let mut o = Output::model();
    o.slot_tint(
        "leaves",
        surf("#3f6a2a", 0.85, "noise", 0.12, "#284a1b", 0.7, 1.4),
    )
    .slot_like(
        "bark",
        "bark",
        surf("#4a3c2e", 0.95, "noise", 0.05, "#2b2219", 0.5, 1.0),
    );
    let m = &mut o.mesh;
    let seed = p.seed;
    if style == "hedge" {
        let (l, h, d) = (p.f("length", 2.0), p.f("height", 1.2), p.f("depth", 0.8));
        lump(
            m,
            &["leaves"],
            p.sub(3),
            false,
            &|q| {
                let s = q.map(|c| c.signum() * pow(c.abs(), 0.22));
                let leafy =
                    0.025 * fbm(seed, mul(q, 9.0), 3) + 0.012 * noise3(seed ^ 5, mul(q, 30.0));
                let n = norm(q);
                let pnt = [s[0] * l * 0.5, (s[1] + 1.0) * h * 0.5, s[2] * d * 0.5];
                let mut pnt = add(pnt, mul(n, leafy));
                pnt[1] = pnt[1].max(0.0);
                pnt
            },
            &|_, _| 0,
        );
        return o;
    }
    let mut rng = rng_for(p, 1);
    let size = p.f("size", 1.2);
    let n = 7;
    let mut clumps = vec![([0.0, size * 0.45, 0.0], size * 0.5)];
    for i in 0..n {
        let a = TAU * i as f64 / n as f64 + rng.jitter(0.4);
        let rr = size * rng.range(0.22, 0.34);
        clumps.push((
            [cos(a) * rr, size * rng.range(0.25, 0.45), sin(a) * rr],
            size * rng.range(0.28, 0.38),
        ));
    }
    for (i, (c, r)) in clumps.iter().enumerate() {
        let s = seed.wrapping_add(11 * i as u64 + 3);
        let (c, r) = (*c, *r);
        lump(
            m,
            &["leaves"],
            p.sub(if i == 0 { 3 } else { 2 }),
            false,
            &|d| {
                let b = 1.0 + 0.22 * fbm(s, mul(d, 2.2), 3) + 0.06 * noise3(s ^ 9, mul(d, 8.0));
                let mut q = add(c, mul(d, r * b));
                q[1] = q[1].max(0.04);
                q
            },
            &|_, _| 0,
        );
    }
    for i in 0..5 {
        let a = TAU * i as f64 / 5.0 + rng.jitter(0.5);
        let top = [cos(a) * size * 0.15, size * 0.3, sin(a) * size * 0.15];
        m.tube(
            "bark",
            &[[0.0; 3], mul(top, 0.5), top],
            &|t| lerpf(0.025, 0.012, t),
            p.seg(5),
            false,
        );
    }
    o
}

/// A clump of grass blades, `height` tall at the longest.
pub fn grass(p: &Params) -> Output {
    let height = p.f("height", 0.5);
    let blades = p.count(90);
    let mut o = Output::model();
    o.slot("blade", two_sided(mat_rough("#4f7f2a", 0.8)))
        .slot("blade_light", two_sided(mat_rough("#86a83f", 0.8)))
        .slot("blade_dry", two_sided(mat_rough("#b0a063", 0.85)));
    let m = &mut o.mesh;
    for i in 0..blades {
        let mut r = rng_for(p, i as u64 + 1);
        let a = r.f() * TAU;
        let rr = 0.12 * r.f().sqrt();
        let base = [cos(a) * rr, 0.0, sin(a) * rr];
        let out = norm([cos(a) + r.jitter(0.6), 0.0, sin(a) + r.jitter(0.6)]);
        let h = height * r.range(0.45, 1.0);
        let lean = r.range(0.15, 0.6) * (0.4 + rr / 0.12);
        let segs = 4;
        let pts: Vec<V3> = (0..=segs)
            .map(|j| {
                let t = j as f64 / segs as f64;
                add(
                    base,
                    add(
                        mul(out, lean * h * t * t),
                        [0.0, h * t * (1.0 - 0.25 * lean * t), 0.0],
                    ),
                )
            })
            .collect();
        let face = r.jitter(0.5);
        let side = norm(add(cross(out, UP), mul(out, face)));
        let w = r.range(0.012, 0.02);
        let roll = r.f();
        let slot = if roll < 0.1 {
            "blade_dry"
        } else if roll < 0.4 {
            "blade_light"
        } else {
            "blade"
        };
        ribbon(m, slot, &pts, &|_| side, &|t| w * (1.0 - t * 0.92));
    }
    o
}

/// A patch of flowers `size` across. `kind`: `tulips` (mixed colours) or
/// `daisies`.
pub fn flowers(p: &Params) -> Output {
    let kind = p.s("kind", "tulips");
    let size = p.f("size", 0.9);
    let tulips = kind != "daisies";
    let n = p.count(if tulips { 18 } else { 22 });
    let mut o = Output::model();
    o.slot("stem", two_sided(mat_rough("#4a7a2b", 0.7)));
    if tulips {
        o.slot(
            "petal_red",
            two_sided(json!({"color": "#c41f2b", "roughness": 0.5, "sheen": 0.5})),
        )
        .slot(
            "petal_yellow",
            two_sided(json!({"color": "#f0bf2a", "roughness": 0.5, "sheen": 0.5})),
        )
        .slot(
            "petal_pink",
            two_sided(json!({"color": "#e7689a", "roughness": 0.5, "sheen": 0.5})),
        );
    } else {
        o.slot(
            "petal_white",
            two_sided(json!({"color": "#f4f2ea", "roughness": 0.6, "sheen": 0.4})),
        )
        .slot(
            "centre",
            surf("#e5a91a", 0.8, "gravel", 0.004, "#b77a10", 0.6, 1.0),
        );
    }
    let m = &mut o.mesh;
    let min_gap = size * if tulips { 0.16 } else { 0.11 };
    let mut placed: Vec<[f64; 2]> = Vec::new();
    for i in 0..n {
        let mut r = rng_for(p, i as u64 + 1);
        let mut at = [0.0, 0.0];
        for _ in 0..24 {
            at = [r.jitter(size * 0.5), r.jitter(size * 0.5)];
            if placed
                .iter()
                .all(|q| ((q[0] - at[0]).powi(2) + (q[1] - at[1]).powi(2)).sqrt() > min_gap)
            {
                break;
            }
        }
        placed.push(at);
        let base = [at[0], 0.0, at[1]];
        let h = if tulips {
            r.range(0.3, 0.45)
        } else {
            r.range(0.16, 0.32)
        };
        let bend = [r.jitter(0.05), 0.0, r.jitter(0.05)];
        let top = add(base, add([0.0, h, 0.0], mul(bend, 1.6)));
        let stem = [
            base,
            add(base, add([0.0, h * 0.5, 0.0], mul(bend, 0.5))),
            top,
        ];
        m.tube("stem", &stem, &|t| lerpf(0.005, 0.0035, t), p.seg(4), false);
        let (_, dir) = along(&stem, 1.0);
        let leaves = if tulips { 2 } else { 3 };
        for k in 0..leaves {
            let a = r.f() * TAU + TAU * k as f64 / leaves as f64;
            let out = [cos(a), 0.0, sin(a)];
            let (ll, lw) = if tulips {
                (r.range(0.18, 0.26), 0.04)
            } else {
                (r.range(0.06, 0.09), 0.018)
            };
            let rise = if tulips { 0.9 } else { 0.35 };
            let pts: Vec<V3> = (0..=4)
                .map(|j| {
                    let t = j as f64 / 4.0;
                    add(
                        base,
                        add(
                            mul(out, ll * t * (0.3 + 0.7 * t)),
                            [0.0, ll * rise * sin(t * PI * 0.8), 0.0],
                        ),
                    )
                })
                .collect();
            let side = cross(out, UP);
            ribbon(m, "stem", &pts, &|_| side, &|t| {
                lw * sin(PI * (0.15 + 0.85 * t)).max(0.1)
            });
        }
        let head = Xf::at(top).of(&Xf::y_to(dir));
        if tulips {
            let slot = ["petal_red", "petal_red", "petal_yellow", "petal_pink"][r.below(4)];
            let s = r.range(0.9, 1.15);
            m.lathe(
                slot,
                &head.of(&Xf::scale([s; 3])).of(&Xf::rot_y(r.f() * 60.0)),
                &[
                    (0.0, -0.004),
                    (0.016, 0.0),
                    (0.025, 0.018),
                    (0.027, 0.038),
                    (0.023, 0.058),
                    (0.015, 0.07),
                ],
                p.seg(6),
            );
        } else {
            let c = 0.012 * r.range(0.85, 1.15);
            m.sphere("centre", &head.of(&Xf::scale([c, c * 0.5, c])), p.seg(8), 3);
            let petals = p.count(12);
            let spin = r.f() * TAU;
            for k in 0..petals {
                let a = spin + TAU * k as f64 / petals as f64;
                let (ca, sa) = (cos(a), sin(a));
                let out = [ca, 0.12, sa];
                let side = [-sa, 0.0, ca];
                let (r0, r1, w) = (c * 0.7, c * 2.9, c * 0.32);
                let q = |rr: f64, ww: f64| head.p(add(mul(out, rr), mul(side, ww)));
                m.quad(
                    "petal_white",
                    [q(r0, -w * 0.6), q(r1, -w), q(r1, w), q(r0, w * 0.6)],
                    true,
                );
            }
        }
    }
    o
}

// ---- rocks and ground -------------------------------------------------

/// Cut `q` back behind every plane `(normal, offset)`: crisp fracture faces.
fn chip(mut q: V3, planes: &[(V3, f64)]) -> V3 {
    for &(n, off) in planes {
        let d = dot(q, n) - off;
        if d > 0.0 {
            q = sub(q, mul(n, d));
        }
    }
    q
}

/// One stone of half-extents `ext` at `c`, its bottom flattened where it
/// sits in the ground.
#[allow(clippy::too_many_arguments)]
fn stone(
    m: &mut Mesh,
    slots: &[&str],
    rng: &mut Rng,
    c: V3,
    ext: V3,
    subdiv: u32,
    flat: bool,
    moss: bool,
) {
    let seed = rng.next_u64();
    let planes: Vec<(V3, f64)> = (0..8)
        .map(|_| (rng.unit(), rng.range(0.72, 0.92)))
        .collect();
    let bottom = rng.range(-0.62, -0.45);
    lump(
        m,
        slots,
        subdiv,
        flat,
        &|d| {
            let b = 1.0 + 0.2 * fbm(seed, mul(d, 1.5), 4) + 0.035 * noise3(seed ^ 7, mul(d, 7.0));
            let mut q = chip(mul(d, b), &planes);
            q[1] = q[1].max(bottom);
            add(c, [q[0] * ext[0], (q[1] - bottom) * ext[1], q[2] * ext[2]])
        },
        &|at, n| {
            let patch = 0.2 * noise3(seed ^ 11, mul(at, 2.5));
            usize::from(moss && n[1] > 0.6 + patch)
        },
    );
}

/// Rock. `style`: `boulder` (one weathered, mossy boulder), `cluster` (a
/// group of faceted stones) or `slab` (a flat, wide stone).
pub fn rock(p: &Params) -> Output {
    let style = p.s("style", "boulder");
    let moss = p.b("moss", style == "boulder");
    let mut o = Output::model();
    o.slot_like(
        "stone",
        "stone",
        surf("#6c6861", 0.88, "rock", 0.35, "#45423d", 0.55, 1.0),
    )
    .slot(
        "moss",
        surf("#4a5a26", 1.0, "noise", 0.08, "#323f19", 0.6, 1.5),
    );
    let slots = ["stone", "moss"];
    let m = &mut o.mesh;
    let mut rng = rng_for(p, 1);
    let size = p.f(
        "size",
        match style.as_str() {
            "cluster" => 1.4,
            "slab" => 1.8,
            _ => 1.3,
        },
    );
    match style.as_str() {
        "cluster" => {
            let mut stones = vec![([0.0, 0.0, 0.0], size * 0.3)];
            for i in 0..8 {
                let a = TAU * i as f64 / 8.0 + rng.jitter(0.3);
                let big = i % 3 == 0;
                let rr = size
                    * if big {
                        rng.range(0.28, 0.38)
                    } else {
                        rng.range(0.32, 0.5)
                    };
                let s = size
                    * if big {
                        rng.range(0.16, 0.22)
                    } else {
                        rng.range(0.06, 0.11)
                    };
                stones.push(([cos(a) * rr, 0.0, sin(a) * rr], s));
            }
            for (c, s) in stones {
                let ext = [
                    s * rng.range(0.9, 1.3),
                    s * rng.range(0.6, 1.0),
                    s * rng.range(0.9, 1.3),
                ];
                stone(m, &slots, &mut rng, c, ext, p.sub(2), true, moss);
            }
        }
        "slab" => {
            let ext = [size * 0.5, size * 0.14, size * 0.34];
            stone(m, &slots, &mut rng, [0.0; 3], ext, p.sub(3), false, moss);
        }
        _ => {
            let ext = [size * 0.5, size * 0.55, size * 0.42];
            stone(m, &slots, &mut rng, [0.0; 3], ext, p.sub(3), false, moss);
        }
    }
    o
}

/// A square terrain tile `size` across whose edges sit at height zero so
/// tiles meet. `style`: `meadow` (gentle swells) or `hills` (taller rises
/// with stone showing on the steep sides).
pub fn terrain_tile(p: &Params) -> Output {
    let style = p.s("style", "meadow");
    let hills = style == "hills";
    let size = p.f("size", 10.0);
    let amp = p.f("height", if hills { 4.5 } else { 0.8 });
    let feature = if hills { 6.0 } else { 3.5 };
    let edge = f64::min(if hills { 2.5 } else { 1.5 }, size * 0.25);
    let n = p.seg(if hills { 72 } else { 56 });
    let mut o = Output::model();
    o.slot_like(
        "grass",
        "grass",
        surf("#45612a", 0.95, "noise", 1.6, "#30441c", 0.55, 0.5),
    )
    .slot_like(
        "stone",
        "stone",
        surf("#6e695f", 0.9, "rock", 0.8, "#4a463e", 0.5, 1.0),
    );
    let seed = p.seed;
    let half = size * 0.5;
    let height = |x: f64, z: f64| -> f64 {
        let mask = smoothstep(0.0, edge, half - x.abs()) * smoothstep(0.0, edge, half - z.abs());
        let v = fbm(
            seed,
            [x / feature, 0.37, z / feature],
            if hills { 3 } else { 4 },
        );
        let shape = if hills { 0.45 + 0.8 * v } else { 0.5 + 0.6 * v };
        amp * mask * shape.max(0.0)
    };
    let mut pos = Vec::with_capacity((n + 1) * (n + 1));
    for j in 0..=n {
        for i in 0..=n {
            let x = -half + size * i as f64 / n as f64;
            let z = -half + size * j as f64 / n as f64;
            pos.push([x, height(x, z), z]);
        }
    }
    let w = n + 1;
    let mut faces = Vec::with_capacity(n * n * 2);
    for j in 0..n {
        for i in 0..n {
            let a = j * w + i;
            faces.push([a, a + w, a + w + 1]);
            faces.push([a, a + w + 1, a + 1]);
        }
    }
    emit(
        &mut o.mesh,
        &["grass", "stone"],
        &pos,
        &faces,
        false,
        &|c, nrm| usize::from(hills && nrm[1] < 0.74 + 0.06 * noise3(seed ^ 13, mul(c, 0.8))),
    );
    o
}
