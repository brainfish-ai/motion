//! Triangle meshes split by material slot, and the primitives the
//! generators build props from: boxes (sharp or rounded), cylinders and
//! rods, lathed profiles, swept tubes, extruded outlines, spheres, noisy
//! blobs, tori, heightfields and raw quads. Everything is metres, y up,
//! front facing +z, counter-clockwise front faces.

use crate::math::*;

/// Four joints and their weights for a skinned vertex.
pub type Bind = ([u16; 4], [f32; 4]);

/// A vertex's texture coordinates before [`Mesh::unwrap`] projects them.
pub const AUTO_UV: [f64; 2] = [f64::NAN, f64::NAN];

/// Tubes wrap a whole number of these metres around, so a tiling texture
/// whose tile divides it (bark, painted iron: 0.5 m) has no wrap seam.
pub const TUBE_TILE: f64 = 0.5;

/// One material slot's triangles.
#[derive(Debug, Clone, Default)]
pub struct Part {
    pub slot: String,
    pub pos: Vec<V3>,
    pub nrm: Vec<V3>,
    /// One per vertex: metres along the surface for tiling materials (so a
    /// material's `repeat` is 1 / its tile size), or 0..1 across a card or
    /// decal. [`AUTO_UV`] until [`Mesh::unwrap`] box-projects it.
    pub uv: Vec<[f64; 2]>,
    pub idx: Vec<u32>,
    /// Empty, or one bind per vertex (skinned characters).
    pub skin: Vec<Bind>,
}

impl Part {
    pub fn vert(&mut self, p: V3, n: V3) -> u32 {
        self.vert_uv(p, n, AUTO_UV)
    }
    pub fn vert_uv(&mut self, p: V3, n: V3, uv: [f64; 2]) -> u32 {
        self.pos.push(p);
        self.nrm.push(n);
        self.uv.push(uv);
        (self.pos.len() - 1) as u32
    }
    pub fn tri(&mut self, a: u32, b: u32, c: u32) {
        self.idx.extend([a, b, c]);
    }
    pub fn triangles(&self) -> usize {
        self.idx.len() / 3
    }
}

/// A mesh: parts in the order their slots were first used.
#[derive(Debug, Clone, Default)]
pub struct Mesh {
    pub parts: Vec<Part>,
}

/// Where a primitive's vertices start, to transform or skin them after.
#[derive(Debug, Clone, Copy)]
pub struct Mark {
    part: usize,
    vert: usize,
    idx: usize,
}

impl Mesh {
    pub fn part(&mut self, slot: &str) -> &mut Part {
        let i = self.slot_index(slot);
        &mut self.parts[i]
    }

    fn slot_index(&mut self, slot: &str) -> usize {
        match self.parts.iter().position(|p| p.slot == slot) {
            Some(i) => i,
            None => {
                self.parts.push(Part {
                    slot: slot.to_string(),
                    ..Part::default()
                });
                self.parts.len() - 1
            }
        }
    }

    pub fn mark(&mut self, slot: &str) -> Mark {
        let part = self.slot_index(slot);
        Mark {
            part,
            vert: self.parts[part].pos.len(),
            idx: self.parts[part].idx.len(),
        }
    }

    /// Apply `xf` to everything added to that slot since `m`.
    pub fn transform_since(&mut self, m: Mark, xf: &Xf) {
        let p = &mut self.parts[m.part];
        for v in &mut p.pos[m.vert..] {
            *v = xf.p(*v);
        }
        for n in &mut p.nrm[m.vert..] {
            *n = xf.n(*n);
        }
        if xf.det() < 0.0 {
            for t in p.idx[m.idx..].chunks_exact_mut(3) {
                t.swap(1, 2);
            }
        }
    }

    /// Bind every vertex added to that slot since `m` with `f(position)`.
    pub fn skin_since(&mut self, m: Mark, f: &dyn Fn(V3) -> Bind) {
        let p = &mut self.parts[m.part];
        let n = p.pos.len();
        if p.skin.len() < m.vert {
            p.skin.resize(m.vert, ([0; 4], [1.0, 0.0, 0.0, 0.0]));
        }
        p.skin.truncate(m.vert);
        for i in m.vert..n {
            let b = f(p.pos[i]);
            p.skin.push(b);
        }
    }

    pub fn triangles(&self) -> usize {
        self.parts.iter().map(Part::triangles).sum()
    }

    /// Axis-aligned bounds of every vertex.
    pub fn bounds(&self) -> (V3, V3) {
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for p in self.parts.iter().flat_map(|p| &p.pos) {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        if lo[0] > hi[0] {
            return ([0.0; 3], [0.0; 3]);
        }
        (lo, hi)
    }

    /// Move everything so the footprint is centred on x = z = 0 and the
    /// lowest point sits on y = 0 (the library's pivot).
    pub fn ground(&mut self) {
        let (lo, hi) = self.bounds();
        let d = [-(lo[0] + hi[0]) * 0.5, -lo[1], -(lo[2] + hi[2]) * 0.5];
        for p in self.parts.iter_mut().flat_map(|p| &mut p.pos) {
            *p = add(*p, d);
        }
    }

    /// Append another mesh's parts, transformed.
    pub fn merge(&mut self, other: &Mesh, xf: &Xf) {
        for op in &other.parts {
            let m = self.mark(&op.slot);
            let p = &mut self.parts[m.part];
            let base = p.pos.len() as u32;
            p.pos.extend(&op.pos);
            p.nrm.extend(&op.nrm);
            p.uv.extend(&op.uv);
            p.uv.resize(p.pos.len(), AUTO_UV);
            p.idx.extend(op.idx.iter().map(|i| i + base));
            self.transform_since(m, xf);
        }
    }

    /// Give every vertex still at [`AUTO_UV`] box-projected coordinates in
    /// metres: each triangle takes the axis its face is closest to (walls
    /// read upright, floors from above), and vertices shared by triangles
    /// that chose different axes are split. Tiling textures then keep their
    /// real size on every part and line up across neighbouring blocks.
    pub fn unwrap(&mut self) {
        for p in &mut self.parts {
            p.uv.resize(p.pos.len(), AUTO_UV);
            let n0 = p.pos.len();
            let auto: Vec<bool> = p.uv.iter().map(|uv| uv[0].is_nan()).collect();
            let mut axis_of: Vec<u8> = vec![u8::MAX; n0];
            let mut split: std::collections::BTreeMap<(u32, u8), u32> =
                std::collections::BTreeMap::new();
            let skinned = p.skin.len() == n0;
            for t in 0..p.idx.len() / 3 {
                let tri = [p.idx[3 * t], p.idx[3 * t + 1], p.idx[3 * t + 2]];
                if tri.iter().all(|&v| !auto[v as usize]) {
                    continue;
                }
                let [a, b, c] = tri.map(|v| p.pos[v as usize]);
                let mut f = cross(sub(b, a), sub(c, a));
                if len(f) < 1e-14 {
                    f = tri.iter().fold([0.0; 3], |s, &v| add(s, p.nrm[v as usize]));
                }
                let axis = box_axis(f);
                for (k, &v) in tri.iter().enumerate() {
                    let vi = v as usize;
                    if !auto[vi] {
                        continue;
                    }
                    if axis_of[vi] == u8::MAX {
                        axis_of[vi] = axis;
                        p.uv[vi] = box_uv(p.pos[vi], axis);
                    } else if axis_of[vi] != axis {
                        let ni = *split.entry((v, axis)).or_insert_with(|| {
                            let (q, n) = (p.pos[vi], p.nrm[vi]);
                            p.pos.push(q);
                            p.nrm.push(n);
                            p.uv.push(box_uv(q, axis));
                            if skinned {
                                let s = p.skin[vi];
                                p.skin.push(s);
                            }
                            (p.pos.len() - 1) as u32
                        });
                        p.idx[3 * t + k] = ni;
                    }
                }
            }
            for uv in p.uv.iter_mut() {
                if uv[0].is_nan() {
                    *uv = [0.0, 0.0];
                }
            }
        }
    }

    // ---- primitives -------------------------------------------------

    /// A box `size` big, centred on `xf`'s origin.
    pub fn cuboid(&mut self, slot: &str, xf: &Xf, size: V3) {
        let m = self.mark(slot);
        let h = mul(size, 0.5);
        let p = self.part(slot);
        let faces: [(V3, V3, V3); 6] = [
            ([1.0, 0.0, 0.0], [0.0, 0.0, -1.0], [0.0, 1.0, 0.0]),
            ([-1.0, 0.0, 0.0], [0.0, 0.0, 1.0], [0.0, 1.0, 0.0]),
            ([0.0, 1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, -1.0]),
            ([0.0, -1.0, 0.0], [1.0, 0.0, 0.0], [0.0, 0.0, 1.0]),
            ([0.0, 0.0, 1.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
            ([0.0, 0.0, -1.0], [-1.0, 0.0, 0.0], [0.0, 1.0, 0.0]),
        ];
        for (n, u, v) in faces {
            let c = [n[0] * h[0], n[1] * h[1], n[2] * h[2]];
            let su = [u[0] * h[0], u[1] * h[1], u[2] * h[2]];
            let sv = [v[0] * h[0], v[1] * h[1], v[2] * h[2]];
            let i0 = p.vert(sub(sub(c, su), sv), n);
            let i1 = p.vert(sub(add(c, su), sv), n);
            let i2 = p.vert(add(add(c, su), sv), n);
            let i3 = p.vert(add(sub(c, su), sv), n);
            p.tri(i0, i1, i2);
            p.tri(i0, i2, i3);
        }
        self.transform_since(m, xf);
    }

    /// An axis-aligned box from its centre and size.
    pub fn block(&mut self, slot: &str, center: V3, size: V3) {
        self.cuboid(slot, &Xf::at(center), size);
    }

    /// A box whose bottom face sits at `base` (y up).
    pub fn slab(&mut self, slot: &str, base: V3, size: V3) {
        self.cuboid(slot, &Xf::at(add(base, [0.0, size[1] * 0.5, 0.0])), size);
    }

    /// A box with rounded edges and corners of `radius`.
    pub fn rounded(&mut self, slot: &str, xf: &Xf, size: V3, radius: f64, segs: usize) {
        let h = mul(size, 0.5);
        let r = radius.min(h[0]).min(h[1]).min(h[2]).max(1e-4);
        let inner = sub(h, [r; 3]);
        let segs = segs.max(1);
        let coords = |k: usize| -> Vec<f64> {
            let mut c = Vec::new();
            for i in 0..=segs {
                let a = PI * 0.5 * i as f64 / segs as f64;
                c.push(-(inner[k] + r * cos(a)));
            }
            for i in 0..=segs {
                let a = PI * 0.5 * i as f64 / segs as f64;
                c.push(inner[k] + r * sin(a));
            }
            c
        };
        let axes = [coords(0), coords(1), coords(2)];
        let m = self.mark(slot);
        let p = self.part(slot);
        // (fixed axis, sign, u axis, v axis) with u x v = outward normal.
        let faces = [
            (0, 1.0, 2, 1, true),
            (0, -1.0, 2, 1, false),
            (1, 1.0, 0, 2, true),
            (1, -1.0, 0, 2, false),
            (2, 1.0, 0, 1, false),
            (2, -1.0, 0, 1, true),
        ];
        for (fa, sign, ua, va, flip) in faces {
            let (us, vs) = (&axes[ua], &axes[va]);
            let base = p.pos.len() as u32;
            for &vv in vs {
                for &uu in us {
                    let mut q = [0.0; 3];
                    q[fa] = sign * h[fa];
                    q[ua] = uu;
                    q[va] = vv;
                    let c = [
                        q[0].clamp(-inner[0], inner[0]),
                        q[1].clamp(-inner[1], inner[1]),
                        q[2].clamp(-inner[2], inner[2]),
                    ];
                    let n = norm(sub(q, c));
                    p.vert(add(c, mul(n, r)), n);
                }
            }
            let w = us.len() as u32;
            for j in 0..vs.len() as u32 - 1 {
                for i in 0..w - 1 {
                    let a = base + j * w + i;
                    let (b, c, d) = (a + 1, a + w + 1, a + w);
                    if flip {
                        p.tri(a, c, b);
                        p.tri(a, d, c);
                    } else {
                        p.tri(a, b, c);
                        p.tri(a, c, d);
                    }
                }
            }
        }
        self.transform_since(m, xf);
    }

    /// A cylinder or cone along +y from 0 to `h`, radii `r0` (bottom) and
    /// `r1` (top), smooth sides and flat caps.
    pub fn cylinder(&mut self, slot: &str, xf: &Xf, r0: f64, r1: f64, h: f64, segs: usize) {
        self.lathe(
            slot,
            xf,
            &[(0.0, 0.0), (r0, 0.0), (r0, 0.0), (r1, h), (r1, h), (0.0, h)],
            segs,
        );
    }

    /// A round rod from `a` to `b`.
    pub fn rod(&mut self, slot: &str, a: V3, b: V3, r: f64, segs: usize) {
        let d = sub(b, a);
        let xf = Xf::at(a).of(&Xf::y_to(d));
        self.cylinder(slot, &xf, r, r, len(d), segs);
    }

    /// A box-section bar from `a` to `b`, `w` by `d` thick.
    pub fn bar(&mut self, slot: &str, a: V3, b: V3, w: f64, d: f64) {
        let dir = sub(b, a);
        let l = len(dir);
        let xf = Xf::at(lerp(a, b, 0.5)).of(&Xf::y_to(dir));
        self.cuboid(slot, &xf, [w, l, d]);
    }

    /// Spin a `(radius, y)` profile around +y. A point repeated twice makes
    /// a sharp crease there; radius-0 ends close the shape.
    pub fn lathe(&mut self, slot: &str, xf: &Xf, profile: &[(f64, f64)], segs: usize) {
        let segs = segs.max(3);
        let m = self.mark(slot);
        let p = self.part(slot);
        let n = profile.len();
        let seg_dir = |i: usize| -> Option<(f64, f64)> {
            let (r0, y0) = profile[i];
            let (r1, y1) = profile[i + 1];
            let (dr, dy) = (r1 - r0, y1 - y0);
            let l = (dr * dr + dy * dy).sqrt();
            (l > 1e-9).then_some((dr / l, dy / l))
        };
        // Each profile point becomes one ring per adjacent segment, so
        // creases (repeated points) get their own normals.
        for i in 0..n.saturating_sub(1) {
            let Some((dr, dy)) = seg_dir(i) else {
                continue;
            };
            let smooth_at = |k: usize, own: (f64, f64)| -> (f64, f64) {
                let other = if k == i {
                    (k > 0).then(|| seg_dir(k - 1)).flatten()
                } else {
                    (k + 1 < n).then(|| seg_dir(k)).flatten()
                };
                match other {
                    Some(o) if o.0 * own.0 + o.1 * own.1 > 0.5 => {
                        let s = (own.0 + o.0, own.1 + o.1);
                        let l = (s.0 * s.0 + s.1 * s.1).sqrt();
                        (s.0 / l, s.1 / l)
                    }
                    _ => own,
                }
            };
            let t0 = smooth_at(i, (dr, dy));
            let t1 = smooth_at(i + 1, (dr, dy));
            let base = p.pos.len() as u32;
            for (k, t) in [(i, t0), (i + 1, t1)] {
                let (r, y) = profile[k];
                // Outward normal of the profile tangent (dr, dy) is (dy, -dr).
                let (nr, ny) = (t.1, -t.0);
                for s in 0..=segs {
                    let a = TAU * s as f64 / segs as f64;
                    let (ca, sa) = (cos(a), sin(a));
                    p.vert([r * sa, y, r * ca], norm([nr * sa, ny, nr * ca]));
                }
            }
            let w = segs as u32 + 1;
            for s in 0..segs as u32 {
                let (a, b) = (base + s, base + s + 1);
                let (c, d) = (base + w + s + 1, base + w + s);
                p.tri(a, b, c);
                p.tri(a, c, d);
            }
        }
        self.transform_since(m, xf);
    }

    /// Sweep a circle along `path` (parallel-transport frames), radius
    /// `radius(t)` for t in 0..1 along the path; ends capped when `caps`.
    pub fn tube(
        &mut self,
        slot: &str,
        path: &[V3],
        radius: &dyn Fn(f64) -> f64,
        segs: usize,
        caps: bool,
    ) {
        if path.len() < 2 {
            return;
        }
        let segs = segs.max(3);
        let p = self.part(slot);
        let n = path.len();
        let tangent = |i: usize| -> V3 {
            if i == 0 {
                norm(sub(path[1], path[0]))
            } else if i == n - 1 {
                norm(sub(path[n - 1], path[n - 2]))
            } else {
                norm(add(
                    norm(sub(path[i], path[i - 1])),
                    norm(sub(path[i + 1], path[i])),
                ))
            }
        };
        let mut total = 0.0;
        let mut along = vec![0.0];
        for i in 1..n {
            total += len(sub(path[i], path[i - 1]));
            along.push(total);
        }
        let mut t_prev = tangent(0);
        let mut u = perp(t_prev);
        let base = p.pos.len() as u32;
        // Around: a whole number of `TUBE_TILE`s so the wrap seam matches;
        // along: metres.
        let r0 = radius(0.0).max(1e-4);
        let around = (TAU * r0 / TUBE_TILE).round().max(1.0) * TUBE_TILE;
        for i in 0..n {
            let t = tangent(i);
            // Rotate the frame from the previous tangent onto this one.
            let axis = cross(t_prev, t);
            if len(axis) > 1e-9 {
                let ang = libm::acos(dot(t_prev, t).clamp(-1.0, 1.0));
                u = Xf::axis_angle(norm(axis), ang).v(u);
            }
            u = norm(sub(u, mul(t, dot(u, t))));
            let v = cross(t, u);
            t_prev = t;
            let r = radius(if total > 0.0 { along[i] / total } else { 0.0 });
            for s in 0..=segs {
                let a = TAU * s as f64 / segs as f64;
                let d = add(mul(u, cos(a)), mul(v, sin(a)));
                let uv = [around * s as f64 / segs as f64, -along[i]];
                p.vert_uv(add(path[i], mul(d, r)), d, uv);
            }
        }
        let w = segs as u32 + 1;
        for i in 0..n as u32 - 1 {
            for s in 0..segs as u32 {
                let a = base + i * w + s;
                p.tri(a, a + 1, a + w + 1);
                p.tri(a, a + w + 1, a + w);
            }
        }
        if caps {
            for (end, flip) in [(0usize, true), (n - 1, false)] {
                let t = tangent(end);
                let nn = if flip { mul(t, -1.0) } else { t };
                let ring = base + end as u32 * w;
                let c = p.vert(path[end], nn);
                let first = p.pos.len() as u32;
                for s in 0..=segs as u32 {
                    let q = p.pos[(ring + s) as usize];
                    p.vert(q, nn);
                }
                for s in 0..segs as u32 {
                    if flip {
                        p.tri(c, first + s + 1, first + s);
                    } else {
                        p.tri(c, first + s, first + s + 1);
                    }
                }
            }
        }
    }

    /// A UV sphere of radius 1 under `xf` (scale it for ellipsoids).
    pub fn sphere(&mut self, slot: &str, xf: &Xf, segs: usize, rings: usize) {
        let (segs, rings) = (segs.max(3), rings.max(2));
        let m = self.mark(slot);
        let p = self.part(slot);
        let base = p.pos.len() as u32;
        for j in 0..=rings {
            let th = PI * j as f64 / rings as f64;
            for i in 0..=segs {
                let ph = TAU * i as f64 / segs as f64;
                let d = [sin(th) * sin(ph), cos(th), sin(th) * cos(ph)];
                p.vert(d, d);
            }
        }
        let w = segs as u32 + 1;
        for j in 0..rings as u32 {
            for i in 0..segs as u32 {
                let a = base + j * w + i;
                p.tri(a, a + w, a + w + 1);
                p.tri(a, a + w + 1, a + 1);
            }
        }
        self.transform_since(m, xf);
    }

    /// An icosphere of radius 1 pushed out by `bump(direction)` (a fraction
    /// of the radius) under `xf`: rocks, foliage clumps, bushes. `flat`
    /// gives each face its own normal (a faceted, low-poly look).
    pub fn blob(&mut self, slot: &str, xf: &Xf, subdiv: u32, bump: &dyn Fn(V3) -> f64, flat: bool) {
        let (verts, faces) = icosphere(subdiv);
        let pos: Vec<V3> = verts.iter().map(|&d| mul(d, 1.0 + bump(d))).collect();
        let m = self.mark(slot);
        let p = self.part(slot);
        if flat {
            for f in &faces {
                let (a, b, c) = (pos[f[0]], pos[f[1]], pos[f[2]]);
                let n = norm(cross(sub(b, a), sub(c, a)));
                let i = p.vert(a, n);
                p.vert(b, n);
                p.vert(c, n);
                p.tri(i, i + 1, i + 2);
            }
        } else {
            let mut nrm = vec![[0.0; 3]; pos.len()];
            for f in &faces {
                let fnrm = cross(sub(pos[f[1]], pos[f[0]]), sub(pos[f[2]], pos[f[0]]));
                for &k in f {
                    nrm[k] = add(nrm[k], fnrm);
                }
            }
            let base = p.pos.len() as u32;
            for (q, n) in pos.iter().zip(&nrm) {
                p.vert(*q, norm(*n));
            }
            for f in &faces {
                p.tri(base + f[0] as u32, base + f[1] as u32, base + f[2] as u32);
            }
        }
        self.transform_since(m, xf);
    }

    /// A torus around +y: ring radius `big`, tube radius `small`.
    pub fn torus(&mut self, slot: &str, xf: &Xf, big: f64, small: f64, segs: usize, sides: usize) {
        let (segs, sides) = (segs.max(3), sides.max(3));
        let m = self.mark(slot);
        let p = self.part(slot);
        let base = p.pos.len() as u32;
        for i in 0..=segs {
            let a = TAU * i as f64 / segs as f64;
            let c = [big * sin(a), 0.0, big * cos(a)];
            let out = [sin(a), 0.0, cos(a)];
            for j in 0..=sides {
                let b = TAU * j as f64 / sides as f64;
                let d = add(mul(out, cos(b)), [0.0, sin(b), 0.0]);
                p.vert(add(c, mul(d, small)), d);
            }
        }
        let w = sides as u32 + 1;
        for i in 0..segs as u32 {
            for j in 0..sides as u32 {
                let a = base + i * w + j;
                p.tri(a, a + w, a + w + 1);
                p.tri(a, a + w + 1, a + 1);
            }
        }
        self.transform_since(m, xf);
    }

    /// A polygon outline in the XY plane (counter-clockwise seen from +z)
    /// extruded from z = 0 to z = `depth`, with flat sides and caps.
    pub fn extrude(&mut self, slot: &str, xf: &Xf, outline: &[[f64; 2]], depth: f64) {
        let mut pts = outline.to_vec();
        if signed_area(&pts) < 0.0 {
            pts.reverse();
        }
        let tris = ear_clip(&pts);
        let m = self.mark(slot);
        let p = self.part(slot);
        for (z, n, front) in [
            (depth, [0.0, 0.0, 1.0], true),
            (0.0, [0.0, 0.0, -1.0], false),
        ] {
            let base = p.pos.len() as u32;
            for q in &pts {
                p.vert([q[0], q[1], z], n);
            }
            for t in &tris {
                let (a, b, c) = (base + t[0] as u32, base + t[1] as u32, base + t[2] as u32);
                if front {
                    p.tri(a, b, c);
                } else {
                    p.tri(a, c, b);
                }
            }
        }
        let k = pts.len();
        for i in 0..k {
            let (a, b) = (pts[i], pts[(i + 1) % k]);
            let e = [b[0] - a[0], b[1] - a[1]];
            let n = norm([e[1], -e[0], 0.0]);
            let i0 = p.vert([a[0], a[1], 0.0], n);
            let i1 = p.vert([b[0], b[1], 0.0], n);
            let i2 = p.vert([b[0], b[1], depth], n);
            let i3 = p.vert([a[0], a[1], depth], n);
            p.tri(i0, i1, i2);
            p.tri(i0, i2, i3);
        }
        self.transform_since(m, xf);
    }

    /// A grid `w` by `d` on the XZ plane centred on the origin, lifted by
    /// `h(x, z)`, with smooth normals.
    pub fn heightfield(
        &mut self,
        slot: &str,
        xf: &Xf,
        (w, d): (f64, f64),
        (nx, nz): (usize, usize),
        h: &dyn Fn(f64, f64) -> f64,
    ) {
        let (nx, nz) = (nx.max(1), nz.max(1));
        let m = self.mark(slot);
        let p = self.part(slot);
        let base = p.pos.len() as u32;
        let (dx, dz) = (w / nx as f64, d / nz as f64);
        for j in 0..=nz {
            for i in 0..=nx {
                let x = -w * 0.5 + i as f64 * dx;
                let z = -d * 0.5 + j as f64 * dz;
                let e = 0.5 * dx.min(dz);
                let n = norm([
                    h(x - e, z) - h(x + e, z),
                    2.0 * e,
                    h(x, z - e) - h(x, z + e),
                ]);
                p.vert([x, h(x, z), z], n);
            }
        }
        let rw = nx as u32 + 1;
        for j in 0..nz as u32 {
            for i in 0..nx as u32 {
                let a = base + j * rw + i;
                p.tri(a, a + rw, a + rw + 1);
                p.tri(a, a + rw + 1, a + 1);
            }
        }
        self.transform_since(m, xf);
    }

    /// A flat quad `a b c d` (counter-clockwise from the front); both sides
    /// when `two_sided` (leaves, fabric, cards).
    pub fn quad(&mut self, slot: &str, q: [V3; 4], two_sided: bool) {
        let p = self.part(slot);
        let n = norm(cross(sub(q[1], q[0]), sub(q[2], q[0])));
        let i = p.vert(q[0], n);
        p.vert(q[1], n);
        p.vert(q[2], n);
        p.vert(q[3], n);
        p.tri(i, i + 1, i + 2);
        p.tri(i, i + 2, i + 3);
        if two_sided {
            let b = mul(n, -1.0);
            let j = p.vert(q[0], b);
            p.vert(q[1], b);
            p.vert(q[2], b);
            p.vert(q[3], b);
            p.tri(j, j + 2, j + 1);
            p.tri(j, j + 3, j + 2);
        }
    }

    /// A surface through the grid `pts[i][j]` (`wrap` closes each row).
    /// Each quad takes the slot `slot(i, j)` gives, or is left open for
    /// `None` (window openings); normals are smooth across the whole grid
    /// and face along `dP/dj x dP/di` (reversed with `flip`).
    pub fn grid(
        &mut self,
        pts: &[Vec<V3>],
        wrap: bool,
        flip: bool,
        slot: &dyn Fn(usize, usize) -> Option<&'static str>,
    ) {
        let ni = pts.len();
        let nj = pts.first().map_or(0, Vec::len);
        if ni < 2 || nj < 2 {
            return;
        }
        let at = |i: usize, j: usize| pts[i][j % nj];
        let normal = |i: usize, j: usize| {
            let ti = sub(at((i + 1).min(ni - 1), j), at(i.saturating_sub(1), j));
            let (jp, jm) = if wrap {
                ((j + 1) % nj, (j + nj - 1) % nj)
            } else {
                ((j + 1).min(nj - 1), j.saturating_sub(1))
            };
            let tj = sub(at(i, jp), at(i, jm));
            let n = cross(tj, ti);
            let n = if len(n) < 1e-12 {
                [0.0, 1.0, 0.0]
            } else {
                norm(n)
            };
            if flip {
                mul(n, -1.0)
            } else {
                n
            }
        };
        let mut index: std::collections::BTreeMap<(usize, usize, &'static str), u32> =
            std::collections::BTreeMap::new();
        let cols = if wrap { nj } else { nj - 1 };
        for i in 0..ni - 1 {
            for j in 0..cols {
                let Some(s) = slot(i, j) else {
                    continue;
                };
                let mut v = |ii: usize, jj: usize, me: &mut Mesh| -> u32 {
                    let jj = jj % nj;
                    *index.entry((ii, jj, s)).or_insert_with(|| {
                        let n = normal(ii, jj);
                        me.part(s).vert(pts[ii][jj], n)
                    })
                };
                let a = v(i, j, self);
                let b = v(i, j + 1, self);
                let c = v(i + 1, j + 1, self);
                let d = v(i + 1, j, self);
                let p = self.part(s);
                if flip {
                    p.tri(a, c, b);
                    p.tri(a, d, c);
                } else {
                    p.tri(a, b, c);
                    p.tri(a, c, d);
                }
            }
        }
    }

    /// A flat quad `a b c d` with its own texture coordinates (cards,
    /// decals, signs: 0..1 across the image), both sides when `two_sided`.
    pub fn quad_uv(&mut self, slot: &str, q: [V3; 4], uv: [[f64; 2]; 4], two_sided: bool) {
        let p = self.part(slot);
        let n = norm(cross(sub(q[1], q[0]), sub(q[2], q[0])));
        let i = p.vert_uv(q[0], n, uv[0]);
        for k in 1..4 {
            p.vert_uv(q[k], n, uv[k]);
        }
        p.tri(i, i + 1, i + 2);
        p.tri(i, i + 2, i + 3);
        if two_sided {
            let b = mul(n, -1.0);
            let j = p.vert_uv(q[0], b, uv[0]);
            for k in 1..4 {
                p.vert_uv(q[k], b, uv[k]);
            }
            p.tri(j, j + 2, j + 1);
            p.tri(j, j + 3, j + 2);
        }
    }

    /// A disc of radius `r` facing +y under `xf`.
    pub fn disc(&mut self, slot: &str, xf: &Xf, r: f64, segs: usize) {
        self.lathe(slot, xf, &[(r, 0.0), (0.0, 0.0)], segs);
    }
}

/// The box face (0..6: +x, -x, +y, -y, +z, -z) a face normal is closest to.
fn box_axis(n: V3) -> u8 {
    let a = n.map(f64::abs);
    if a[1] >= a[0] && a[1] >= a[2] {
        if n[1] >= 0.0 {
            2
        } else {
            3
        }
    } else if a[2] >= a[0] {
        if n[2] >= 0.0 {
            4
        } else {
            5
        }
    } else if n[0] >= 0.0 {
        0
    } else {
        1
    }
}

/// Metres across the box face `axis`, as seen from outside with +y up
/// (image rows run down, so v is minus the height).
fn box_uv(q: V3, axis: u8) -> [f64; 2] {
    match axis {
        0 => [-q[2], -q[1]],
        1 => [q[2], -q[1]],
        2 => [q[0], q[2]],
        3 => [q[0], -q[2]],
        4 => [q[0], -q[1]],
        _ => [-q[0], -q[1]],
    }
}

pub fn signed_area(p: &[[f64; 2]]) -> f64 {
    let n = p.len();
    (0..n)
        .map(|i| {
            let (a, b) = (p[i], p[(i + 1) % n]);
            a[0] * b[1] - b[0] * a[1]
        })
        .sum::<f64>()
        * 0.5
}

/// Triangulate a simple counter-clockwise polygon by ear clipping.
pub fn ear_clip(p: &[[f64; 2]]) -> Vec<[usize; 3]> {
    let mut idx: Vec<usize> = (0..p.len()).collect();
    let mut out = Vec::new();
    let cross2 = |a: [f64; 2], b: [f64; 2], c: [f64; 2]| {
        (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    };
    let inside = |q: [f64; 2], a: [f64; 2], b: [f64; 2], c: [f64; 2]| {
        cross2(a, b, q) > 1e-12 && cross2(b, c, q) > 1e-12 && cross2(c, a, q) > 1e-12
    };
    let mut guard = 0;
    while idx.len() > 3 && guard < 10_000 {
        guard += 1;
        let n = idx.len();
        let mut clipped = false;
        for i in 0..n {
            let (ia, ib, ic) = (idx[(i + n - 1) % n], idx[i], idx[(i + 1) % n]);
            let (a, b, c) = (p[ia], p[ib], p[ic]);
            if cross2(a, b, c) <= 1e-12 {
                continue;
            }
            if idx
                .iter()
                .any(|&k| k != ia && k != ib && k != ic && inside(p[k], a, b, c))
            {
                continue;
            }
            out.push([ia, ib, ic]);
            idx.remove(i);
            clipped = true;
            break;
        }
        if !clipped {
            // Degenerate leftovers (collinear points): fan the rest.
            for i in 1..idx.len() - 1 {
                out.push([idx[0], idx[i], idx[i + 1]]);
            }
            return out;
        }
    }
    if idx.len() == 3 {
        out.push([idx[0], idx[1], idx[2]]);
    }
    out
}

/// Unit icosphere: vertices and faces (counter-clockwise from outside).
pub fn icosphere(subdiv: u32) -> (Vec<V3>, Vec<[usize; 3]>) {
    let t = (1.0 + 5f64.sqrt()) / 2.0;
    let mut v: Vec<V3> = [
        [-1.0, t, 0.0],
        [1.0, t, 0.0],
        [-1.0, -t, 0.0],
        [1.0, -t, 0.0],
        [0.0, -1.0, t],
        [0.0, 1.0, t],
        [0.0, -1.0, -t],
        [0.0, 1.0, -t],
        [t, 0.0, -1.0],
        [t, 0.0, 1.0],
        [-t, 0.0, -1.0],
        [-t, 0.0, 1.0],
    ]
    .into_iter()
    .map(norm)
    .collect();
    let mut f: Vec<[usize; 3]> = vec![
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];
    for _ in 0..subdiv {
        let mut cache = std::collections::BTreeMap::new();
        let mut mid = |a: usize, b: usize, v: &mut Vec<V3>| -> usize {
            let key = (a.min(b), a.max(b));
            *cache.entry(key).or_insert_with(|| {
                v.push(norm(lerp(v[a], v[b], 0.5)));
                v.len() - 1
            })
        };
        let mut nf = Vec::with_capacity(f.len() * 4);
        for [a, b, c] in f {
            let ab = mid(a, b, &mut v);
            let bc = mid(b, c, &mut v);
            let ca = mid(c, a, &mut v);
            nf.extend([[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]);
        }
        f = nf;
    }
    (v, f)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every triangle's winding agrees with its vertex normals (front faces
    /// point out), so backface culling and lighting both work.
    fn faces_out(m: &Mesh) -> bool {
        m.parts.iter().all(|p| {
            p.idx.chunks_exact(3).all(|t| {
                let (a, b, c) = (
                    p.pos[t[0] as usize],
                    p.pos[t[1] as usize],
                    p.pos[t[2] as usize],
                );
                let fnrm = cross(sub(b, a), sub(c, a));
                if len(fnrm) < 1e-12 {
                    return true;
                }
                let vn = add(
                    add(p.nrm[t[0] as usize], p.nrm[t[1] as usize]),
                    p.nrm[t[2] as usize],
                );
                dot(fnrm, vn) > 0.0
            })
        })
    }

    #[test]
    fn primitives_face_outward() {
        let mut m = Mesh::default();
        m.cuboid("a", &Xf::rot_y(30.0), [1.0, 2.0, 3.0]);
        m.rounded("b", &Xf::IDENTITY, [1.0, 0.5, 2.0], 0.1, 3);
        m.cylinder("c", &Xf::IDENTITY, 0.5, 0.2, 1.0, 12);
        m.lathe(
            "d",
            &Xf::IDENTITY,
            &[(0.0, 0.0), (0.4, 0.1), (0.3, 0.8), (0.0, 1.0)],
            10,
        );
        m.tube(
            "e",
            &[[0.0; 3], [0.0, 1.0, 0.0], [1.0, 2.0, 0.0]],
            &|_| 0.1,
            8,
            true,
        );
        m.sphere("f", &Xf::scale([1.0, 2.0, 1.0]), 12, 8);
        m.blob("g", &Xf::IDENTITY, 2, &|d| 0.1 * d[0], true);
        m.blob("g2", &Xf::IDENTITY, 2, &|d| 0.1 * d[1], false);
        m.torus("h", &Xf::IDENTITY, 1.0, 0.2, 16, 8);
        m.extrude(
            "i",
            &Xf::IDENTITY,
            &[[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.5, 0.4], [0.0, 1.0]],
            0.2,
        );
        m.cuboid("j", &Xf::scale([-1.0, 1.0, 1.0]), [1.0, 1.0, 1.0]);
        m.rod("k", [0.0; 3], [1.0, 1.0, 1.0], 0.05, 6);
        assert!(faces_out(&m));
    }

    #[test]
    fn ground_puts_the_base_on_zero() {
        let mut m = Mesh::default();
        m.block("a", [3.0, -2.0, 1.0], [2.0, 1.0, 2.0]);
        m.ground();
        let (lo, hi) = m.bounds();
        assert_eq!(lo[1], 0.0);
        assert!((lo[0] + hi[0]).abs() < 1e-12 && (lo[2] + hi[2]).abs() < 1e-12);
    }

    #[test]
    fn ear_clip_concave() {
        let p = [[0.0, 0.0], [2.0, 0.0], [2.0, 2.0], [1.0, 0.5], [0.0, 2.0]];
        let t = ear_clip(&p);
        assert_eq!(t.len(), 3);
        let area: f64 = t
            .iter()
            .map(|t| signed_area(&[p[t[0]], p[t[1]], p[t[2]]]))
            .sum();
        assert!((area - signed_area(&p)).abs() < 1e-9);
    }
}
