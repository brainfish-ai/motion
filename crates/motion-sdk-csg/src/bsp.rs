//! Reference baseline: a single-threaded floating-point BSP boolean, ported
//! line for line from `@motion-sdk/scene/model` (`packages/scene/src/model/csg.ts`):
//! plane-epsilon classification (`1e-6`), clipping of convex polygons
//! against node planes, and a `1e-5` grid weld of the output. It is the
//! comparison point for the benchmarks and the coplanar tests, not an
//! engine path. Its recursion depth grows with the face count, so run big
//! inputs on a thread with a large stack.

use crate::{Mesh, P3};
use std::collections::HashMap;

const EPS: f64 = 1e-6;

#[derive(Clone, Copy)]
struct Plane {
    n: P3,
    w: f64,
}

type Polygon = Vec<P3>;

fn sub(a: P3, b: P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: P3, b: P3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: P3, b: P3) -> P3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn plane_of(p: &Polygon) -> Option<Plane> {
    let c = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    let len = dot(c, c).sqrt();
    if len == 0.0 {
        return None;
    }
    let n = [c[0] / len, c[1] / len, c[2] / len];
    Some(Plane { n, w: dot(n, p[0]) })
}

enum Part {
    CoplanarFront(Polygon),
    CoplanarBack(Polygon),
    Front(Polygon),
    Back(Polygon),
    Spanning(Option<Polygon>, Option<Polygon>),
}

fn split(plane: &Plane, poly: Polygon) -> Part {
    let types: Vec<u8> = poly
        .iter()
        .map(|&v| {
            let t = dot(plane.n, v) - plane.w;
            if t < -EPS {
                2
            } else if t > EPS {
                1
            } else {
                0
            }
        })
        .collect();
    let all = types.iter().fold(0, |a, b| a | b);
    match all {
        0 => {
            let front = plane_of(&poly).is_some_and(|pl| dot(plane.n, pl.n) > 0.0);
            if front {
                Part::CoplanarFront(poly)
            } else {
                Part::CoplanarBack(poly)
            }
        }
        1 => Part::Front(poly),
        2 => Part::Back(poly),
        _ => {
            let mut f = Vec::new();
            let mut b = Vec::new();
            for i in 0..poly.len() {
                let j = (i + 1) % poly.len();
                let (ti, tj) = (types[i], types[j]);
                let (vi, vj) = (poly[i], poly[j]);
                if ti != 2 {
                    f.push(vi);
                }
                if ti != 1 {
                    b.push(vi);
                }
                if (ti | tj) == 3 {
                    let t = (plane.w - dot(plane.n, vi)) / dot(plane.n, sub(vj, vi));
                    let v = [0, 1, 2].map(|k| vi[k] + (vj[k] - vi[k]) * t);
                    f.push(v);
                    b.push(v);
                }
            }
            Part::Spanning((f.len() >= 3).then_some(f), (b.len() >= 3).then_some(b))
        }
    }
}

#[derive(Default)]
struct Bsp {
    plane: Option<Plane>,
    front: Option<Box<Bsp>>,
    back: Option<Box<Bsp>>,
    polys: Vec<Polygon>,
}

impl Bsp {
    fn from(polys: Vec<Polygon>) -> Bsp {
        let mut b = Bsp::default();
        b.build(polys);
        b
    }

    fn invert(&mut self) {
        for p in &mut self.polys {
            p.reverse();
        }
        if let Some(pl) = &mut self.plane {
            pl.n = [-pl.n[0], -pl.n[1], -pl.n[2]];
            pl.w = -pl.w;
        }
        if let Some(f) = &mut self.front {
            f.invert();
        }
        if let Some(b) = &mut self.back {
            b.invert();
        }
        std::mem::swap(&mut self.front, &mut self.back);
    }

    fn clip_polygons(&self, polys: Vec<Polygon>) -> Vec<Polygon> {
        let Some(plane) = self.plane else {
            return polys;
        };
        let mut front = Vec::new();
        let mut back = Vec::new();
        for p in polys {
            match split(&plane, p) {
                Part::CoplanarFront(p) | Part::Front(p) => front.push(p),
                Part::CoplanarBack(p) | Part::Back(p) => back.push(p),
                Part::Spanning(f, b) => {
                    front.extend(f);
                    back.extend(b);
                }
            }
        }
        let mut front = match &self.front {
            Some(n) => n.clip_polygons(front),
            None => front,
        };
        let back = match &self.back {
            Some(n) => n.clip_polygons(back),
            None => Vec::new(),
        };
        front.extend(back);
        front
    }

    fn clip_to(&mut self, other: &Bsp) {
        self.polys = other.clip_polygons(std::mem::take(&mut self.polys));
        if let Some(f) = &mut self.front {
            f.clip_to(other);
        }
        if let Some(b) = &mut self.back {
            b.clip_to(other);
        }
    }

    fn all(&self, out: &mut Vec<Polygon>) {
        out.extend(self.polys.iter().cloned());
        if let Some(f) = &self.front {
            f.all(out);
        }
        if let Some(b) = &self.back {
            b.all(out);
        }
    }

    fn build(&mut self, polys: Vec<Polygon>) {
        if polys.is_empty() {
            return;
        }
        if self.plane.is_none() {
            let h = polys.len() / 2;
            for k in h..polys.len() + h {
                self.plane = plane_of(&polys[k % polys.len()]);
                if self.plane.is_some() {
                    break;
                }
            }
            if self.plane.is_none() {
                return;
            }
        }
        let plane = self.plane.unwrap_or(Plane {
            n: [0.0; 3],
            w: 0.0,
        });
        let mut front = Vec::new();
        let mut back = Vec::new();
        for p in polys {
            match split(&plane, p) {
                Part::CoplanarFront(p) | Part::CoplanarBack(p) => self.polys.push(p),
                Part::Front(p) => front.push(p),
                Part::Back(p) => back.push(p),
                Part::Spanning(f, b) => {
                    front.extend(f);
                    back.extend(b);
                }
            }
        }
        if !front.is_empty() {
            self.front.get_or_insert_with(Default::default).build(front);
        }
        if !back.is_empty() {
            self.back.get_or_insert_with(Default::default).build(back);
        }
    }
}

fn to_polygons(m: &Mesh) -> Vec<Polygon> {
    m.triangles
        .iter()
        .map(|t| t.iter().map(|&i| m.positions[i as usize]).collect())
        .collect()
}

/// Polygons to an indexed mesh with the `1e-5` grid weld of `weld()` in
/// `mesh.ts`, fan-triangulating the convex faces.
fn from_polygons(polys: Vec<Polygon>) -> Mesh {
    const WELD: f64 = 1e-5;
    let mut cell: HashMap<[i64; 3], u32> = HashMap::new();
    let mut positions = Vec::new();
    let mut triangles = Vec::new();
    for pg in polys {
        let mut g: Vec<u32> = Vec::with_capacity(pg.len());
        for v in pg {
            let key = v.map(|x| (x / WELD).round() as i64);
            let id = *cell.entry(key).or_insert_with(|| {
                positions.push(v);
                positions.len() as u32 - 1
            });
            if g.last() != Some(&id) {
                g.push(id);
            }
        }
        while g.len() > 1 && g.first() == g.last() {
            g.pop();
        }
        let mut uniq = g.clone();
        uniq.sort_unstable();
        uniq.dedup();
        if g.len() >= 3 && uniq.len() == g.len() {
            for k in 1..g.len() - 1 {
                triangles.push([g[0], g[k], g[k + 1]]);
            }
        }
    }
    Mesh::new(positions, triangles)
}

pub fn union(a: &Mesh, b: &Mesh) -> Mesh {
    let mut a = Bsp::from(to_polygons(a));
    let mut b = Bsp::from(to_polygons(b));
    a.clip_to(&b);
    b.clip_to(&a);
    b.invert();
    b.clip_to(&a);
    b.invert();
    let mut all = Vec::new();
    b.all(&mut all);
    a.build(all);
    let mut out = Vec::new();
    a.all(&mut out);
    from_polygons(out)
}

pub fn difference(a: &Mesh, b: &Mesh) -> Mesh {
    let mut a = Bsp::from(to_polygons(a));
    let mut b = Bsp::from(to_polygons(b));
    a.invert();
    a.clip_to(&b);
    b.clip_to(&a);
    b.invert();
    b.clip_to(&a);
    b.invert();
    let mut all = Vec::new();
    b.all(&mut all);
    a.build(all);
    a.invert();
    let mut out = Vec::new();
    a.all(&mut out);
    from_polygons(out)
}

pub fn intersection(a: &Mesh, b: &Mesh) -> Mesh {
    let mut a = Bsp::from(to_polygons(a));
    let mut b = Bsp::from(to_polygons(b));
    a.invert();
    b.clip_to(&a);
    b.invert();
    a.clip_to(&b);
    b.clip_to(&a);
    let mut all = Vec::new();
    b.all(&mut all);
    a.build(all);
    a.invert();
    let mut out = Vec::new();
    a.all(&mut out);
    from_polygons(out)
}

/// `a op b` with the reference BSP.
pub fn boolean(a: &Mesh, b: &Mesh, op: crate::Op) -> Mesh {
    match op {
        crate::Op::Union => union(a, b),
        crate::Op::Difference => difference(a, b),
        crate::Op::Intersection => intersection(a, b),
    }
}
