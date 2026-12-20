//! A bounding volume hierarchy over boxes (triangles of one mesh, or the
//! parts of a scene) with closest-hit rays, hit counting and box queries,
//! and the exact-enough triangle tests the self-check needs.

use glam::Vec3;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    pub const EMPTY: Aabb = Aabb {
        min: Vec3::splat(f32::INFINITY),
        max: Vec3::splat(f32::NEG_INFINITY),
    };

    pub fn of(points: impl IntoIterator<Item = Vec3>) -> Aabb {
        points.into_iter().fold(Aabb::EMPTY, |b, p| b.grow(p))
    }

    pub fn grow(self, p: Vec3) -> Aabb {
        Aabb {
            min: self.min.min(p),
            max: self.max.max(p),
        }
    }

    pub fn union(self, o: Aabb) -> Aabb {
        Aabb {
            min: self.min.min(o.min),
            max: self.max.max(o.max),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.min.x > self.max.x || self.min.y > self.max.y || self.min.z > self.max.z
    }

    pub fn size(&self) -> Vec3 {
        if self.is_empty() {
            Vec3::ZERO
        } else {
            self.max - self.min
        }
    }

    pub fn center(&self) -> Vec3 {
        (self.min + self.max) * 0.5
    }

    pub fn intersection(&self, o: &Aabb) -> Aabb {
        Aabb {
            min: self.min.max(o.min),
            max: self.max.min(o.max),
        }
    }

    pub fn overlaps(&self, o: &Aabb) -> bool {
        self.min.x <= o.max.x
            && o.min.x <= self.max.x
            && self.min.y <= o.max.y
            && o.min.y <= self.max.y
            && self.min.z <= o.max.z
            && o.min.z <= self.max.z
    }

    pub fn contains(&self, p: Vec3) -> bool {
        p.cmpge(self.min).all() && p.cmple(self.max).all()
    }

    /// Per-axis gap to `o` (0 where they overlap on that axis).
    pub fn gap(&self, o: &Aabb) -> Vec3 {
        (o.min - self.max).max(self.min - o.max).max(Vec3::ZERO)
    }

    pub fn expand(self, by: f32) -> Aabb {
        Aabb {
            min: self.min - Vec3::splat(by),
            max: self.max + Vec3::splat(by),
        }
    }

    /// Entry distance of the ray `o + t d` (`inv` = 1 / d) within `[0, tmax]`.
    fn ray(&self, o: Vec3, inv: Vec3, tmax: f32) -> Option<f32> {
        let t0 = (self.min - o) * inv;
        let t1 = (self.max - o) * inv;
        let near = t0.min(t1).max_element().max(0.0);
        let far = t0.max(t1).min_element().min(tmax);
        (near <= far).then_some(near)
    }
}

/// Spread the low 10 bits of `v` to every third bit.
fn morton(v: u32) -> u32 {
    let mut v = v & 0x3ff;
    v = (v | v << 16) & 0x0300_00ff;
    v = (v | v << 8) & 0x0300_f00f;
    v = (v | v << 4) & 0x030c_30c3;
    (v | v << 2) & 0x0924_9249
}

#[derive(Debug, Clone)]
struct Node {
    bounds: Aabb,
    /// Leaves: first item in `items`; inner nodes: index of the left child
    /// (the right one follows it).
    first: u32,
    /// Items in a leaf, 0 for inner nodes.
    count: u32,
}

#[derive(Debug, Clone, Default)]
pub struct Bvh {
    nodes: Vec<Node>,
    items: Vec<u32>,
    /// The box of each entry of `items`, in the same order.
    boxes: Vec<Aabb>,
}

const LEAF: usize = 4;

impl Bvh {
    /// Build over `boxes`: order them along a Morton curve through their
    /// centres, halve that order down to leaves, then fill in bounds bottom
    /// up. Deterministic for the same input.
    pub fn build(boxes: &[Aabb]) -> Bvh {
        if boxes.is_empty() {
            return Bvh::default();
        }
        let spread = boxes.iter().fold(Aabb::EMPTY, |b, x| b.grow(x.center()));
        let scale = Vec3::splat(1023.0) / spread.size().max(Vec3::splat(1e-30));
        let mut keyed: Vec<(u32, u32)> = boxes
            .iter()
            .enumerate()
            .map(|(i, b)| {
                let q = ((b.center() - spread.min) * scale)
                    .as_uvec3()
                    .min(glam::UVec3::splat(1023));
                (morton(q.x) | morton(q.y) << 1 | morton(q.z) << 2, i as u32)
            })
            .collect();
        keyed.sort_unstable();
        let items: Vec<u32> = keyed.into_iter().map(|(_, i)| i).collect();

        let mut nodes = Vec::with_capacity(boxes.len() * 2 / LEAF + 2);
        nodes.push(Node {
            bounds: Aabb::EMPTY,
            first: 0,
            count: 0,
        });
        let mut stack = vec![(0usize, 0usize, items.len())];
        while let Some((n, start, end)) = stack.pop() {
            if end - start <= LEAF {
                nodes[n].first = start as u32;
                nodes[n].count = (end - start) as u32;
                continue;
            }
            let mid = start + (end - start) / 2;
            let left = nodes.len();
            nodes[n].first = left as u32;
            for _ in 0..2 {
                nodes.push(Node {
                    bounds: Aabb::EMPTY,
                    first: 0,
                    count: 0,
                });
            }
            stack.push((left + 1, mid, end));
            stack.push((left, start, mid));
        }
        // Children always come after their parent.
        for n in (0..nodes.len()).rev() {
            let Node { first, count, .. } = nodes[n];
            let (first, count) = (first as usize, count as usize);
            nodes[n].bounds = if count > 0 {
                items[first..first + count]
                    .iter()
                    .fold(Aabb::EMPTY, |b, &i| b.union(boxes[i as usize]))
            } else {
                nodes[first].bounds.union(nodes[first + 1].bounds)
            };
        }
        let boxes = items.iter().map(|&i| boxes[i as usize]).collect();
        Bvh {
            nodes,
            items,
            boxes,
        }
    }

    pub fn bounds(&self) -> Aabb {
        self.nodes.first().map_or(Aabb::EMPTY, |n| n.bounds)
    }

    /// Closest hit of the ray `o + t d` within `tmax`: `hit(item, tmax)`
    /// returns the item's hit distance, if any.
    pub fn ray(
        &self,
        o: Vec3,
        d: Vec3,
        mut tmax: f32,
        mut hit: impl FnMut(u32, f32) -> Option<f32>,
    ) -> Option<(u32, f32)> {
        let inv = d.recip();
        let mut best = None;
        let mut stack = Vec::with_capacity(32);
        if !self.nodes.is_empty() {
            stack.push(0usize);
        }
        while let Some(n) = stack.pop() {
            let node = &self.nodes[n];
            if node.bounds.ray(o, inv, tmax).is_none() {
                continue;
            }
            if node.count > 0 {
                let s = node.first as usize;
                for k in s..s + node.count as usize {
                    if self.boxes[k].ray(o, inv, tmax).is_none() {
                        continue;
                    }
                    let item = self.items[k];
                    if let Some(t) = hit(item, tmax) {
                        if t < tmax {
                            tmax = t;
                            best = Some((item, t));
                        }
                    }
                }
            } else {
                stack.push(node.first as usize + 1);
                stack.push(node.first as usize);
            }
        }
        best
    }

    /// Visit every item whose box the ray `o + t d` (t >= 0) crosses.
    pub fn ray_all(&self, o: Vec3, d: Vec3, mut visit: impl FnMut(u32)) {
        let inv = d.recip();
        let mut stack = Vec::with_capacity(32);
        if !self.nodes.is_empty() {
            stack.push(0usize);
        }
        while let Some(n) = stack.pop() {
            let node = &self.nodes[n];
            if node.bounds.ray(o, inv, f32::INFINITY).is_none() {
                continue;
            }
            if node.count > 0 {
                let s = node.first as usize;
                for k in s..s + node.count as usize {
                    if self.boxes[k].ray(o, inv, f32::INFINITY).is_some() {
                        visit(self.items[k]);
                    }
                }
            } else {
                stack.push(node.first as usize + 1);
                stack.push(node.first as usize);
            }
        }
    }

    /// Visit every item whose box overlaps `b`, in a fixed order; stop when
    /// `visit` returns false.
    pub fn query(&self, b: &Aabb, mut visit: impl FnMut(u32) -> bool) {
        let mut stack = Vec::with_capacity(32);
        if !self.nodes.is_empty() {
            stack.push(0usize);
        }
        while let Some(n) = stack.pop() {
            let node = &self.nodes[n];
            if !node.bounds.overlaps(b) {
                continue;
            }
            if node.count > 0 {
                let s = node.first as usize;
                for k in s..s + node.count as usize {
                    if self.boxes[k].overlaps(b) && !visit(self.items[k]) {
                        return;
                    }
                }
            } else {
                stack.push(node.first as usize + 1);
                stack.push(node.first as usize);
            }
        }
    }
}

/// Distance along `o + t d` to triangle `[a, b, c]` (either side), with the
/// barycentric `(u, v)` of the hit.
pub fn ray_triangle(o: Vec3, d: Vec3, [a, b, c]: [Vec3; 3]) -> Option<(f32, f32, f32)> {
    let e1 = b - a;
    let e2 = c - a;
    let p = d.cross(e2);
    let det = e1.dot(p);
    if det.abs() < 1e-12 {
        return None;
    }
    let inv = 1.0 / det;
    let s = o - a;
    let u = s.dot(p) * inv;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let q = s.cross(e1);
    let v = d.dot(q) * inv;
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    let t = e2.dot(q) * inv;
    (t >= 0.0).then_some((t, u, v))
}

/// Where the two triangles properly cross, if they do. Triangles that only
/// touch (share an edge or a vertex, lie in one plane, or meet within
/// `eps` of an edge) do not count: stacked and abutting parts are fine.
pub fn triangles_cross(a: [Vec3; 3], b: [Vec3; 3], eps: f32) -> Option<Vec3> {
    edge_pierces(a, b, eps).or_else(|| edge_pierces(b, a, eps))
}

/// First edge of `edges` passing through the interior of `tri`.
fn edge_pierces(edges: [Vec3; 3], tri: [Vec3; 3], eps: f32) -> Option<Vec3> {
    let n = (tri[1] - tri[0]).cross(tri[2] - tri[0]);
    let area2 = n.length();
    if area2 <= f32::EPSILON {
        return None;
    }
    let n = n / area2;
    for k in 0..3 {
        let (p, q) = (edges[k], edges[(k + 1) % 3]);
        let (dp, dq) = ((p - tri[0]).dot(n), (q - tri[0]).dot(n));
        // Both ends must be clearly on opposite sides: no coplanar contact.
        if !((dp > eps && dq < -eps) || (dp < -eps && dq > eps)) {
            continue;
        }
        let x = p + (q - p) * (dp / (dp - dq));
        // Strictly inside the triangle, by edge distances.
        let inside = (0..3).all(|j| {
            let (s, e) = (tri[j], tri[(j + 1) % 3]);
            n.cross(e - s).normalize_or_zero().dot(x - s) > eps
        });
        if inside {
            return Some(x);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ray_finds_closest_box() {
        let boxes: Vec<Aabb> = (0..20)
            .map(|i| {
                let c = Vec3::new(i as f32 * 2.0, 0.0, 0.0);
                Aabb {
                    min: c - Vec3::splat(0.5),
                    max: c + Vec3::splat(0.5),
                }
            })
            .collect();
        let bvh = Bvh::build(&boxes);
        let hit = bvh.ray(Vec3::new(9.0, 0.0, 0.0), Vec3::X, f32::INFINITY, |i, _| {
            boxes[i as usize].ray(Vec3::new(9.0, 0.0, 0.0), Vec3::X.recip(), f32::INFINITY)
        });
        assert_eq!(hit.map(|h| h.0), Some(5));
        let mut seen = Vec::new();
        bvh.query(&boxes[3].expand(0.1), |i| {
            seen.push(i);
            true
        });
        seen.sort();
        assert_eq!(seen, vec![3]);
    }

    #[test]
    fn crossing_and_touching_triangles() {
        let flat = [
            Vec3::new(-1.0, 0.0, -1.0),
            Vec3::new(1.0, 0.0, -1.0),
            Vec3::new(0.0, 0.0, 1.0),
        ];
        let through = [
            Vec3::new(0.0, -1.0, 0.0),
            Vec3::new(0.0, 1.0, 0.0),
            Vec3::new(0.2, 1.0, 0.1),
        ];
        assert!(triangles_cross(flat, through, 1e-5).is_some());
        let resting = [
            Vec3::new(0.0, 0.0, 0.0),
            Vec3::new(0.0, 1.0, 0.0),
            Vec3::new(0.2, 1.0, 0.1),
        ];
        assert!(triangles_cross(flat, resting, 1e-5).is_none());
        let coplanar = flat.map(|p| p * 0.5);
        assert!(triangles_cross(flat, coplanar, 1e-5).is_none());
    }
}
