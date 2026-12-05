//! Procedural splats from signed-distance shapes: sample the combined
//! surface on a grid, snap to it, orient each splat to the surface normal
//! and bake light into its colour.
//!
//! The sampling and lighting approach follows `pixelart-gaussiansplat`
//! (MIT, https://github.com/cobanov/pixelart-gaussiansplat), reworked for
//! Rust, per-shape spacing and the Motion SDK's scene types.

use glam::{Mat3, Vec3};
use motion_sdk_spec::{SplatLight, SplatSdf, SplatShape};
use std::collections::HashMap;

use super::RawSplat;

/// How much brighter emissive shapes are drawn than their colour.
const EMISSIVE: f32 = 4.0;

enum Prim {
    Sphere(f32),
    Box { half: Vec3, round: f32 },
    Cylinder { radius: f32, half: f32, round: f32 },
    Capsule { radius: f32, half: f32 },
    Ellipsoid(Vec3),
}

impl Prim {
    fn from_spec(s: &SplatSdf) -> Self {
        match s {
            SplatSdf::Sphere { radius } => Prim::Sphere(radius.max(1e-4)),
            SplatSdf::Box { size, round } => {
                let half = Vec3::from(*size).max(Vec3::splat(2e-4)) * 0.5;
                let round = round.clamp(0.0, half.min_element() * 0.999);
                Prim::Box { half, round }
            }
            SplatSdf::Cylinder {
                radius,
                height,
                round,
            } => {
                let (radius, half) = (radius.max(1e-4), height.max(2e-4) * 0.5);
                Prim::Cylinder {
                    radius,
                    half,
                    round: round.clamp(0.0, radius.min(half) * 0.999),
                }
            }
            SplatSdf::Capsule { radius, length } => Prim::Capsule {
                radius: radius.max(1e-4),
                half: length.max(0.0) * 0.5,
            },
            SplatSdf::Ellipsoid { radii } => {
                Prim::Ellipsoid(Vec3::from(*radii).max(Vec3::splat(1e-4)))
            }
        }
    }

    /// Signed distance at a point in the shape's own space.
    fn dist(&self, p: Vec3) -> f32 {
        match *self {
            Prim::Sphere(r) => p.length() - r,
            Prim::Box { half, round } => {
                let q = p.abs() - half + Vec3::splat(round);
                q.max(Vec3::ZERO).length() + q.max_element().min(0.0) - round
            }
            Prim::Cylinder {
                radius,
                half,
                round,
            } => {
                let dx = glam::Vec2::new(p.x, p.z).length() - radius + round;
                let dy = p.y.abs() - half + round;
                glam::Vec2::new(dx.max(0.0), dy.max(0.0)).length() + dx.max(dy).min(0.0) - round
            }
            Prim::Capsule { radius, half } => {
                (p - Vec3::new(0.0, p.y.clamp(-half, half), 0.0)).length() - radius
            }
            Prim::Ellipsoid(r) => {
                let k0 = (p / r).length();
                let k1 = (p / (r * r)).length();
                if k1 < 1e-9 {
                    -r.min_element()
                } else {
                    k0 * (k0 - 1.0) / k1
                }
            }
        }
    }

    /// Half extents of the shape's local bounding box.
    fn extent(&self) -> Vec3 {
        match *self {
            Prim::Sphere(r) => Vec3::splat(r),
            Prim::Box { half, .. } => half,
            Prim::Cylinder { radius, half, .. } => Vec3::new(radius, half, radius),
            Prim::Capsule { radius, half } => Vec3::new(radius, half + radius, radius),
            Prim::Ellipsoid(r) => r,
        }
    }
}

struct Shape {
    prim: Prim,
    center: Vec3,
    /// Local to world, and back.
    rot: Mat3,
    inv: Mat3,
    /// Bounding sphere radius.
    bound: f32,
    color: Vec3,
    subtract: bool,
    blend: f32,
    noise: f32,
    noise_scale: f32,
    emissive: bool,
    spacing: Option<f32>,
}

impl Shape {
    fn dist(&self, p: Vec3) -> f32 {
        self.prim.dist(self.inv * (p - self.center))
    }
    /// Lower bound of the distance (cheap).
    fn far(&self, p: Vec3) -> f32 {
        (p - self.center).length() - self.bound
    }
}

/// The union of the shapes with the subtractions carved out.
pub struct Field {
    shapes: Vec<Shape>,
}

fn smin(a: f32, b: f32, k: f32) -> f32 {
    if k <= 0.0 {
        return a.min(b);
    }
    let h = (0.5 + 0.5 * (b - a) / k).clamp(0.0, 1.0);
    b + (a - b) * h - k * h * (1.0 - h)
}

pub(crate) fn euler(deg: [f32; 3]) -> Mat3 {
    let r = |d: f32| d.to_radians();
    Mat3::from_rotation_z(r(deg[2]))
        * Mat3::from_rotation_y(r(deg[1]))
        * Mat3::from_rotation_x(r(deg[0]))
}

impl Field {
    pub fn new(
        shapes: &[SplatShape],
        working: &dyn Fn(motion_sdk_spec::Color) -> [f32; 4],
    ) -> Self {
        let shapes = shapes
            .iter()
            .map(|s| {
                let prim = Prim::from_spec(&s.shape);
                let rot = euler(s.rotation);
                let bound = prim.extent().length();
                let c = working(s.color);
                Shape {
                    prim,
                    center: Vec3::from(s.position),
                    rot,
                    inv: rot.transpose(),
                    bound,
                    color: Vec3::new(c[0], c[1], c[2]),
                    subtract: s.subtract,
                    blend: s.blend.max(0.0),
                    noise: s.noise,
                    noise_scale: s.noise_scale.max(0.01),
                    emissive: s.emissive,
                    spacing: s.spacing,
                }
            })
            .collect();
        Self { shapes }
    }

    pub fn dist(&self, p: Vec3) -> f32 {
        let mut d = 1e9f32;
        for s in self.shapes.iter().filter(|s| !s.subtract) {
            if s.far(p) > d + s.blend {
                continue;
            }
            d = smin(d, s.dist(p), s.blend);
        }
        for s in self.shapes.iter().filter(|s| s.subtract) {
            if s.far(p) > 0.05 {
                continue;
            }
            d = d.max(-s.dist(p));
        }
        d
    }

    fn normal(&self, p: Vec3, e: f32) -> Vec3 {
        let g = Vec3::new(
            self.dist(p + Vec3::X * e) - self.dist(p - Vec3::X * e),
            self.dist(p + Vec3::Y * e) - self.dist(p - Vec3::Y * e),
            self.dist(p + Vec3::Z * e) - self.dist(p - Vec3::Z * e),
        );
        g.try_normalize().unwrap_or(Vec3::Y)
    }

    /// Colour (linear) and emissive flag of the shape that owns the
    /// surface at `p`.
    fn material(&self, p: Vec3) -> (Vec3, bool) {
        let mut best = f32::MAX;
        let mut at = None;
        for s in self.shapes.iter().filter(|s| !s.subtract) {
            if s.far(p) > best + 0.5 {
                continue;
            }
            let d = s.dist(p);
            if d < best {
                best = d;
                at = Some(s);
            }
        }
        for s in self.shapes.iter().filter(|s| s.subtract) {
            if s.far(p) > 0.1 {
                continue;
            }
            if -s.dist(p) > best - 1e-3 {
                at = Some(s);
                best = -s.dist(p);
            }
        }
        let Some(s) = at else {
            return (Vec3::splat(0.5), false);
        };
        let mut c = s.color;
        if s.noise > 0.0 {
            let n = vnoise(p / s.noise_scale) * 0.6 + vnoise(p / (s.noise_scale * 0.37)) * 0.4;
            c *= (1.0 + s.noise * (n - 0.5) * 1.6).max(0.0);
        }
        (c, s.emissive)
    }

    /// Soft visibility from `o` along `dir` through the field.
    fn shadow(&self, o: Vec3, dir: Vec3, max_t: f32) -> f32 {
        let mut vis = 1.0f32;
        let mut t = 0.04;
        for _ in 0..40 {
            if t > max_t {
                break;
            }
            let h = self.dist(o + dir * t);
            if h < 0.002 {
                return 0.0;
            }
            vis = vis.min(8.0 * h / t);
            t += h.clamp(0.02, 0.6);
        }
        vis.clamp(0.0, 1.0)
    }
}

fn hash3(x: i32, y: i32, z: i32) -> f32 {
    let mut h = (x as u32).wrapping_mul(0x8da6_b343)
        ^ (y as u32).wrapping_mul(0xd816_3841)
        ^ (z as u32).wrapping_mul(0xcb1a_b31f);
    h ^= h >> 13;
    h = h.wrapping_mul(0x85eb_ca6b);
    h ^= h >> 16;
    (h & 0xff_ffff) as f32 / 0xff_ffff as f32
}

/// Smooth value noise in 0..1.
fn vnoise(p: Vec3) -> f32 {
    let (i, f) = (p.floor(), p - p.floor());
    let u = f * f * (Vec3::splat(3.0) - 2.0 * f);
    let (x, y, z) = (i.x as i32, i.y as i32, i.z as i32);
    let l = |a: f32, b: f32, t: f32| a + (b - a) * t;
    let c = |dx, dy, dz| hash3(x + dx, y + dy, z + dz);
    l(
        l(
            l(c(0, 0, 0), c(1, 0, 0), u.x),
            l(c(0, 1, 0), c(1, 1, 0), u.x),
            u.y,
        ),
        l(
            l(c(0, 0, 1), c(1, 0, 1), u.x),
            l(c(0, 1, 1), c(1, 1, 1), u.x),
            u.y,
        ),
        u.z,
    )
}

/// Baked light, in linear colour.
struct Lit {
    sun_dir: Vec3,
    sun: Vec3,
    sky: Vec3,
    ground: Vec3,
    shadows: bool,
    lamps: Vec<(Vec3, Vec3, f32)>,
}

impl Lit {
    fn new(l: &SplatLight, working: &dyn Fn(motion_sdk_spec::Color) -> [f32; 4]) -> Self {
        let v = |c| {
            let c = working(c);
            Vec3::new(c[0], c[1], c[2])
        };
        Self {
            sun_dir: Vec3::from(l.sun_direction)
                .try_normalize()
                .unwrap_or(Vec3::Y),
            sun: v(l.sun_color) * l.sun_intensity,
            sky: v(l.sky),
            ground: v(l.ground),
            shadows: l.shadows,
            lamps: l
                .lamps
                .iter()
                .map(|m| (Vec3::from(m.position), v(m.color) * m.intensity, m.radius))
                .collect(),
        }
    }
}

/// Splats covering the field's surface. `spacing` is the default distance
/// between neighbours.
pub fn sample(
    shapes: &[SplatShape],
    spacing: f32,
    falloff: f32,
    light: Option<&SplatLight>,
    working: &dyn Fn(motion_sdk_spec::Color) -> [f32; 4],
    out: &mut Vec<RawSplat>,
) {
    let field = Field::new(shapes, working);
    let lit = light.map(|l| Lit::new(l, working));
    for s in &field.shapes {
        let h = s.spacing.unwrap_or(spacing).max(0.01);
        let e = s.prim.extent();
        let pad = Vec3::splat(h);
        let (lo, hi) = (-e - pad, e + pad);
        let n = ((hi - lo) / h).ceil().max(Vec3::ONE);
        let (nx, ny, nz) = (n.x as u32, n.y as u32, n.z as u32);
        let size = (hi - lo) / n;
        // Coarse skip: cells farther from the surface than their own
        // half-diagonal cannot hold it.
        let reach = size.length() * 0.5 + 0.35 * h;
        let tol = 0.25 * h + s.blend;
        for iz in 0..nz {
            for iy in 0..ny {
                for ix in 0..nx {
                    let q =
                        lo + size * Vec3::new(ix as f32 + 0.5, iy as f32 + 0.5, iz as f32 + 0.5);
                    let d0 = s.prim.dist(q);
                    if d0.abs() > reach {
                        continue;
                    }
                    // Snap onto the shape's own surface (two steps).
                    let cell = q;
                    let mut q = q;
                    for _ in 0..2 {
                        let d = s.prim.dist(q);
                        let g = Vec3::new(
                            s.prim.dist(q + Vec3::X * 1e-3) - s.prim.dist(q - Vec3::X * 1e-3),
                            s.prim.dist(q + Vec3::Y * 1e-3) - s.prim.dist(q - Vec3::Y * 1e-3),
                            s.prim.dist(q + Vec3::Z * 1e-3) - s.prim.dist(q - Vec3::Z * 1e-3),
                        );
                        let gl = g.length();
                        if gl < 1e-6 {
                            break;
                        }
                        q -= g / gl * d;
                    }
                    // One splat per surface patch: a cell keeps the point
                    // only if it lands near it, not in a neighbour's cell.
                    // Half-open, so a surface on a cell boundary counts once.
                    let v = (q - cell) / size;
                    if v.min_element() < -0.5 + 1e-3 || v.max_element() >= 0.5 + 1e-3 {
                        continue;
                    }
                    let mut p = s.center + s.rot * q;
                    // Only where the shape forms the final surface.
                    let mut d = field.dist(p);
                    if d > 0.25 * h + s.blend * 0.25 || d < -tol {
                        continue;
                    }
                    if s.blend > 0.0 || s.subtract {
                        // Pull onto the combined surface.
                        for _ in 0..2 {
                            let n = field.normal(p, 0.25 * h);
                            p -= n * d;
                            d = field.dist(p);
                        }
                        if d.abs() > 0.2 * h {
                            continue;
                        }
                    }
                    let n = field.normal(p, 0.5 * h);
                    let (mut color, emissive) = field.material(p);
                    if let Some(l) = &lit {
                        if emissive {
                            color *= EMISSIVE;
                        } else {
                            color *= shade(&field, l, p, n, h);
                        }
                    } else if emissive {
                        color *= EMISSIVE;
                    }
                    // Soft splats are wider so neighbours overlap without gaps.
                    let st = (0.375 + 0.25 * falloff) * h;
                    let sn = 0.06 * h;
                    out.push(RawSplat::new(
                        p,
                        n,
                        st,
                        sn,
                        [color.x, color.y, color.z, 1.0],
                    ));
                }
            }
        }
    }
}

/// A model prepared for sampling: one selected part's triangles.
pub struct MeshInput<'a> {
    pub data: crate::geometry::MeshData,
    pub spec: &'a motion_sdk_spec::SplatMesh,
    pub part: motion_sdk_spec::SplatPart,
}

/// Where a mesh splat sits on its model, for clouds that play a clip: its
/// splat index, the input it was sampled from, the triangle's vertex
/// indices in that input's mesh, and the barycentric `u`, `w` on it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bind {
    pub slot: u32,
    pub input: u32,
    pub tri: [u32; 3],
    pub u: f32,
    pub w: f32,
    /// Disc size across and along the normal.
    pub size: [f32; 2],
}

/// Splats over the surface of triangle meshes. Points are spread over each
/// triangle by a low-discrepancy sequence (so the cloud is the same every
/// run), thinned to about one per `h`, and lit like the shapes'. Where parts
/// of one model overlap (glass on a body, clothes on skin) the later part
/// covers the earlier one, so buried surfaces don't speckle through.
/// Splats of meshes with an `animation` get a [`Bind`] in `binds`.
#[allow(clippy::too_many_arguments)]
pub fn sample_meshes(
    meshes: &[MeshInput],
    shapes: &[SplatShape],
    spacing: f32,
    falloff: f32,
    light: Option<&SplatLight>,
    working: &dyn Fn(motion_sdk_spec::Color) -> [f32; 4],
    out: &mut Vec<RawSplat>,
    binds: &mut Vec<Bind>,
) {
    let field = Field::new(shapes, working);
    let lit = light.map(|l| Lit::new(l, working));
    let mut start = 0;
    while start < meshes.len() {
        // One model's parts are consecutive inputs.
        let spec = meshes[start].spec;
        let end = start
            + meshes[start..]
                .iter()
                .take_while(|m| std::ptr::eq(m.spec, spec))
                .count();
        let bind = meshes[start]
            .spec
            .animation
            .is_some()
            .then_some((start, &mut *binds));
        sample_model(
            &meshes[start..end],
            &field,
            lit.as_ref(),
            falloff,
            spacing,
            working,
            out,
            bind,
        );
        start = end;
    }
}

struct Pending {
    p: Vec3,
    n: Vec3,
    part: usize,
    alive: bool,
    tri: [u32; 3],
    uw: [f32; 2],
}

#[allow(clippy::too_many_arguments)]
fn sample_model(
    parts: &[MeshInput],
    field: &Field,
    lit: Option<&Lit>,
    falloff: f32,
    spacing: f32,
    working: &dyn Fn(motion_sdk_spec::Color) -> [f32; 4],
    out: &mut Vec<RawSplat>,
    mut binds: Option<(usize, &mut Vec<Bind>)>,
) {
    let spec = parts[0].spec;
    let h = spec.spacing.unwrap_or(spacing).max(0.01);
    let rot = euler(spec.rotation);
    let place = |p: [f32; 3]| Vec3::from(spec.position) + rot * (Vec3::from(p) * spec.scale);
    let cell = 0.9 * h;
    let mut pts: Vec<Pending> = Vec::new();
    let mut grid: HashMap<(i32, i32, i32), Vec<usize>> = HashMap::new();
    for (pi, m) in parts.iter().enumerate() {
        for (ti, t) in m.data.indices.chunks_exact(3).enumerate() {
            let v = [
                &m.data.vertices[t[0] as usize],
                &m.data.vertices[t[1] as usize],
                &m.data.vertices[t[2] as usize],
            ];
            let (a, b, c) = (
                place(v[0].position),
                place(v[1].position),
                place(v[2].position),
            );
            let area = 0.5 * (b - a).cross(c - a).length();
            if area < 1e-9 {
                continue;
            }
            let count = ((1.6 * area / (h * h)).ceil() as u32).clamp(1, 4096);
            let phase = hash3(ti as i32, 7, 13);
            for k in 0..count {
                let kf = k as f32 + phase * 1024.0;
                let mut u = (0.5 + kf * 0.754_877_7).fract();
                let mut w = (0.5 + kf * 0.569_840_3).fract();
                if u + w > 1.0 {
                    u = 1.0 - u;
                    w = 1.0 - w;
                }
                let p = a + (b - a) * u + (c - a) * w;
                let cl = (p / cell).floor();
                let key = (cl.x as i32, cl.y as i32, cl.z as i32);
                // A neighbour of this part is too close: skip. Earlier
                // parts that are close are covered.
                let mut skip = false;
                let mut cover = Vec::new();
                for dx in -1..=1 {
                    for dy in -1..=1 {
                        for dz in -1..=1 {
                            let Some(list) = grid.get(&(key.0 + dx, key.1 + dy, key.2 + dz)) else {
                                continue;
                            };
                            for &i in list {
                                let q = &pts[i];
                                if !q.alive {
                                    continue;
                                }
                                let d = q.p.distance(p);
                                if q.part == pi && d < 0.55 * h {
                                    skip = true;
                                } else if q.part < pi && d < 0.85 * h {
                                    cover.push(i);
                                }
                            }
                        }
                    }
                }
                if skip {
                    continue;
                }
                for i in cover {
                    pts[i].alive = false;
                }
                let nl = Vec3::from(v[0].normal) * (1.0 - u - w)
                    + Vec3::from(v[1].normal) * u
                    + Vec3::from(v[2].normal) * w;
                let n = (rot * nl).try_normalize().unwrap_or(Vec3::Y);
                grid.entry(key).or_default().push(pts.len());
                pts.push(Pending {
                    p,
                    n,
                    part: pi,
                    alive: true,
                    tri: [t[0], t[1], t[2]],
                    uw: [u, w],
                });
            }
        }
    }
    // Randomly spread points need wider discs than the shapes' grid does.
    let (st, sn) = ((0.6 + 0.2 * falloff) * h, 0.06 * h);
    for q in pts.iter().filter(|q| q.alive) {
        let part = &parts[q.part].part;
        let c = working(part.color);
        let mut color = Vec3::new(c[0], c[1], c[2]);
        if part.noise > 0.0 {
            let s = part.noise_scale;
            let nz = vnoise(q.p / s) * 0.6 + vnoise(q.p / (s * 0.37)) * 0.4;
            color *= (1.0 + part.noise * (nz - 0.5) * 1.6).max(0.0);
        }
        if part.emissive {
            color *= EMISSIVE;
        } else if let Some(l) = lit {
            color *= shade(field, l, q.p, q.n, h);
        }
        if let Some((first, b)) = binds.as_mut() {
            b.push(Bind {
                slot: out.len() as u32,
                input: (*first + q.part) as u32,
                tri: q.tri,
                u: q.uw[0],
                w: q.uw[1],
                size: [st, sn],
            });
        }
        out.push(RawSplat::new(
            q.p,
            q.n,
            st,
            sn,
            [color.x, color.y, color.z, 1.0],
        ));
    }
}

fn shade(field: &Field, l: &Lit, p: Vec3, n: Vec3, h: f32) -> Vec3 {
    // Ambient occlusion: how much of a few distances out along the normal
    // is free space.
    let mut ao = 0.0;
    let mut w = 1.0;
    for k in 1..=3 {
        let t = k as f32 * 2.5 * h;
        ao += w * (t - field.dist(p + n * t)).max(0.0);
        w *= 0.6;
    }
    let ao = (1.0 - 0.5 * ao / (2.5 * h)).clamp(0.2, 1.0);
    let origin = p + n * (0.6 * h).max(0.01);
    let up = n.y * 0.5 + 0.5;
    let mut light = (l.ground * (1.0 - up) + l.sky * up) * (0.55 + 0.45 * ao);
    let ndl = n.dot(l.sun_dir);
    if ndl > 0.0 && l.sun.max_element() > 0.0 {
        let vis = if l.shadows {
            field.shadow(origin, l.sun_dir, 14.0)
        } else {
            1.0
        };
        light += l.sun * ndl * vis;
    }
    for &(pos, color, radius) in &l.lamps {
        let to = pos - p;
        let dist = to.length();
        if dist >= radius || dist < 1e-4 {
            continue;
        }
        let dir = to / dist;
        let ndl = n.dot(dir);
        if ndl <= 0.0 {
            continue;
        }
        let fall = (1.0 - (dist / radius).powi(2)).max(0.0).powi(2);
        let vis = if l.shadows {
            field.shadow(origin, dir, (dist - 0.2).max(0.0))
        } else {
            1.0
        };
        light += color * ndl * fall * vis;
    }
    light
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_spec::Color;

    fn shape(s: SplatSdf) -> SplatShape {
        SplatShape {
            shape: s,
            position: [0.0; 3],
            rotation: [0.0; 3],
            color: Color::rgb(0.5, 0.5, 0.5),
            subtract: false,
            blend: 0.0,
            noise: 0.0,
            spacing: None,
            noise_scale: 0.3,
            emissive: false,
        }
    }

    fn lin(c: Color) -> [f32; 4] {
        [c.r, c.g, c.b, c.a]
    }

    #[test]
    fn sphere_surface_is_covered_evenly() {
        let mut out = Vec::new();
        sample(
            &[shape(SplatSdf::Sphere { radius: 1.0 })],
            0.1,
            1.0,
            None,
            &lin,
            &mut out,
        );
        // Surface area 4 pi / h^2 splats, give or take grid aliasing.
        let want = 4.0 * std::f32::consts::PI / 0.01;
        assert!(
            (out.len() as f32) > want * 0.6 && (out.len() as f32) < want * 1.8,
            "{} vs {want}",
            out.len()
        );
        for s in &out {
            assert!((Vec3::from(s.center).length() - 1.0).abs() < 0.03);
        }
    }

    #[test]
    fn mesh_triangles_are_sampled_evenly_and_the_same_every_run() {
        use crate::geometry::{MeshData, Vertex};
        // A 2 x 2 square in the xz plane, facing up.
        let v = |x: f32, z: f32| Vertex {
            position: [x, 0.0, z],
            normal: [0.0, 1.0, 0.0],
            uv: [0.0; 2],
            uv1: [0.0; 2],
            tangent: [0.0; 4],
        };
        let data = MeshData {
            vertices: vec![v(-1.0, -1.0), v(1.0, -1.0), v(1.0, 1.0), v(-1.0, 1.0)],
            indices: vec![0, 2, 1, 0, 3, 2],
            radius: 1.5,
        };
        let spec = motion_sdk_spec::SplatMesh {
            src: "x".into(),
            parts: Default::default(),
            fit: None,
            position: [0.0, 0.5, 0.0],
            rotation: [0.0; 3],
            scale: 1.0,
            spacing: None,
            animation: None,
        };
        let input = [MeshInput {
            data,
            spec: &spec,
            part: Default::default(),
        }];
        let run = || {
            let mut out = Vec::new();
            sample_meshes(&input, &[], 0.1, 1.0, None, &lin, &mut out, &mut Vec::new());
            out
        };
        let (a, b) = (run(), run());
        // 4 square units at one splat per 0.1 x 0.1, give or take thinning.
        let want = 4.0 / 0.01;
        assert!(
            (a.len() as f32) > want * 0.4 && (a.len() as f32) < want * 2.0,
            "{} vs {want}",
            a.len()
        );
        assert_eq!(a.len(), b.len());
        for (x, y) in a.iter().zip(&b) {
            assert_eq!(x.center, y.center);
            assert!((x.center[1] - 0.5).abs() < 1e-5);
            assert!(x.center[0].abs() <= 1.0 && x.center[2].abs() <= 1.0);
        }
    }

    #[test]
    fn buried_and_carved_surfaces_are_dropped() {
        let inner = shape(SplatSdf::Sphere { radius: 0.5 });
        let outer = shape(SplatSdf::Box {
            size: [2.0; 3],
            round: 0.0,
        });
        let mut out = Vec::new();
        sample(&[outer.clone(), inner], 0.1, 1.0, None, &lin, &mut out);
        // The ball sits inside the box: only the box shows.
        assert!(out
            .iter()
            .all(|s| Vec3::from(s.center).abs().max_element() > 0.95));
        // A hole through the box exposes the hole's walls.
        let mut hole = shape(SplatSdf::Cylinder {
            radius: 0.3,
            height: 4.0,
            round: 0.0,
        });
        hole.subtract = true;
        let mut out2 = Vec::new();
        sample(&[outer, hole], 0.1, 1.0, None, &lin, &mut out2);
        assert!(out2.iter().any(|s| {
            let c = Vec3::from(s.center);
            (glam::Vec2::new(c.x, c.z).length() - 0.3).abs() < 0.03 && c.y.abs() < 0.9
        }));
    }

    #[test]
    fn a_floating_box_shadows_the_ground_under_it() {
        let mut ground = shape(SplatSdf::Box {
            size: [8.0, 0.2, 8.0],
            round: 0.0,
        });
        ground.position = [0.0, -0.1, 0.0];
        let mut cube = shape(SplatSdf::Box {
            size: [1.0; 3],
            round: 0.0,
        });
        cube.position = [0.0, 1.5, 0.0];
        let light = SplatLight {
            sun_direction: [0.0, 1.0, 0.0],
            sky: Color::rgb(0.05, 0.05, 0.05),
            ground: Color::rgb(0.05, 0.05, 0.05),
            ..SplatLight::default()
        };
        let mut out = Vec::new();
        sample(&[ground, cube], 0.15, 1.0, Some(&light), &lin, &mut out);
        let at = |x: f32, z: f32| {
            out.iter()
                .filter(|s| {
                    s.center[1].abs() < 0.01
                        && (s.center[0] - x).abs() < 0.12
                        && (s.center[2] - z).abs() < 0.12
                })
                .map(|s| s.color[0])
                .fold(0.0, f32::max)
        };
        let (under, open) = (at(0.0, 0.0), at(3.0, 3.0));
        assert!(under > 0.0 && open > under * 3.0, "{under} vs {open}");
    }

    #[test]
    fn emissive_shapes_ignore_the_light_and_glow() {
        let mut lamp = shape(SplatSdf::Sphere { radius: 0.3 });
        lamp.emissive = true;
        let light = SplatLight {
            sun_intensity: 0.0,
            sky: Color::rgb(0.0, 0.0, 0.0),
            ground: Color::rgb(0.0, 0.0, 0.0),
            ..SplatLight::default()
        };
        let mut out = Vec::new();
        sample(&[lamp], 0.1, 1.0, Some(&light), &lin, &mut out);
        assert!(out.iter().all(|s| (s.color[0] - 2.0).abs() < 1e-5));
    }
}
