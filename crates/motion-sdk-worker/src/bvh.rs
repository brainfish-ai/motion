//! A bounding volume hierarchy over one mesh's triangles, built once per
//! geometry hash and shared by every node that uses that geometry.
//!
//! Binned surface-area-heuristic splits (12 bins per axis), at most
//! [`LEAF`] triangles per leaf, nodes stored flat with the left child right
//! after its parent. Construction and traversal are deterministic: same
//! triangles, same tree, same hit.

use glam::Vec3;

/// Most triangles in a leaf.
pub const LEAF: usize = 4;
const BINS: usize = 12;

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

    pub fn grow(&mut self, p: Vec3) {
        self.min = self.min.min(p);
        self.max = self.max.max(p);
    }

    pub fn merge(&mut self, o: &Aabb) {
        self.min = self.min.min(o.min);
        self.max = self.max.max(o.max);
    }

    pub fn is_empty(&self) -> bool {
        self.min.x > self.max.x
    }

    fn area(&self) -> f32 {
        if self.is_empty() {
            return 0.0;
        }
        let d = self.max - self.min;
        2.0 * (d.x * d.y + d.y * d.z + d.z * d.x)
    }

    /// Entry distance of the ray (`inv` = 1 / direction) within `[0, t_max]`.
    pub fn hit(&self, origin: Vec3, inv: Vec3, t_max: f32) -> Option<f32> {
        let a = (self.min - origin) * inv;
        let b = (self.max - origin) * inv;
        let near = a.min(b).max_element().max(0.0);
        let far = a.max(b).min_element().min(t_max);
        (near <= far).then_some(near)
    }
}

#[derive(Debug, Clone, Copy)]
struct Node {
    bounds: Aabb,
    /// Leaf: first triangle in `order`. Inner: index of the left child (the
    /// right one follows it).
    start: u32,
    /// Triangles in a leaf; 0 for an inner node.
    count: u32,
}

/// The tree. `order` lists triangle indices so each leaf's are contiguous.
#[derive(Debug, Clone, Default)]
pub struct Bvh {
    nodes: Vec<Node>,
    order: Vec<u32>,
}

/// The closest hit along a ray.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hit {
    pub t: f32,
    pub triangle: u32,
}

impl Bvh {
    pub fn build(positions: &[Vec3], triangles: &[[u32; 3]]) -> Bvh {
        let n = triangles.len();
        if n == 0 {
            return Bvh::default();
        }
        let mut boxes = Vec::with_capacity(n);
        let mut centers = Vec::with_capacity(n);
        let (mut bounds, mut cbounds) = (Aabb::EMPTY, Aabb::EMPTY);
        for t in triangles {
            let mut b = Aabb::EMPTY;
            for &i in t {
                b.grow(positions[i as usize]);
            }
            let c = (b.min + b.max) * 0.5;
            bounds.merge(&b);
            cbounds.grow(c);
            centers.push(c);
            boxes.push(b);
        }
        let mut bvh = Bvh {
            nodes: Vec::with_capacity(Self::typical_nodes(n)),
            order: (0..n as u32).collect(),
        };
        bvh.nodes.push(Node {
            bounds,
            start: 0,
            count: n as u32,
        });
        // Explicit stack: deep trees must not overflow the thread's stack.
        let mut stack = vec![(0usize, cbounds)];
        while let Some((at, cbounds)) = stack.pop() {
            let Node {
                bounds,
                start,
                count,
            } = bvh.nodes[at];
            let (start, count) = (start as usize, count as usize);
            if count <= LEAF {
                continue;
            }
            let tris = &mut bvh.order[start..start + count];
            let Some(s) = split(tris, &boxes, &centers, &cbounds, bounds.area()) else {
                continue;
            };
            let left = bvh.nodes.len();
            bvh.nodes.push(Node {
                bounds: s.left.0,
                start: start as u32,
                count: s.mid as u32,
            });
            bvh.nodes.push(Node {
                bounds: s.right.0,
                start: (start + s.mid) as u32,
                count: (count - s.mid) as u32,
            });
            bvh.nodes[at].start = left as u32;
            bvh.nodes[at].count = 0;
            stack.push((left + 1, s.right.1));
            stack.push((left, s.left.1));
        }
        bvh
    }

    /// Typical node count: one leaf per [`LEAF`] triangles.
    fn typical_nodes(triangles: usize) -> usize {
        2 * triangles.div_ceil(LEAF).max(1)
    }

    /// Typical bytes of a tree over `triangles`, so a cache can budget for
    /// it before it is built.
    pub fn typical_bytes(triangles: usize) -> usize {
        Self::typical_nodes(triangles) * std::mem::size_of::<Node>() + triangles * 4
    }

    pub fn bounds(&self) -> Aabb {
        self.nodes.first().map_or(Aabb::EMPTY, |n| n.bounds)
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Bytes held, for the cache's budget.
    pub fn bytes(&self) -> usize {
        self.nodes.len() * std::mem::size_of::<Node>() + self.order.len() * 4
    }

    /// Closest triangle hit within `t_max`.
    pub fn raycast(
        &self,
        positions: &[Vec3],
        triangles: &[[u32; 3]],
        origin: Vec3,
        dir: Vec3,
        t_max: f32,
    ) -> Option<Hit> {
        let root = self.nodes.first()?;
        let inv = dir.recip();
        let mut best: Option<Hit> = None;
        let mut limit = t_max;
        root.bounds.hit(origin, inv, limit)?;
        let mut stack: Vec<u32> = Vec::with_capacity(64);
        stack.push(0);
        while let Some(i) = stack.pop() {
            let node = &self.nodes[i as usize];
            if node.bounds.hit(origin, inv, limit).is_none() {
                continue;
            }
            if node.count > 0 {
                let s = node.start as usize;
                for &t in &self.order[s..s + node.count as usize] {
                    let [a, b, c] = triangles[t as usize];
                    let tri = [
                        positions[a as usize],
                        positions[b as usize],
                        positions[c as usize],
                    ];
                    if let Some(d) = intersect(origin, dir, tri) {
                        // Ties go to the lower triangle index, for determinism.
                        let better = best.is_none_or(|h| d < h.t || (d == h.t && t < h.triangle));
                        if d <= limit && better {
                            limit = d;
                            best = Some(Hit { t: d, triangle: t });
                        }
                    }
                }
                continue;
            }
            // Visit the nearer child first so `limit` shrinks sooner.
            let (l, r) = (node.start, node.start + 1);
            let dl = self.nodes[l as usize].bounds.hit(origin, inv, limit);
            let dr = self.nodes[r as usize].bounds.hit(origin, inv, limit);
            match (dl, dr) {
                (Some(a), Some(b)) if a <= b => {
                    stack.push(r);
                    stack.push(l);
                }
                (Some(_), Some(_)) => {
                    stack.push(l);
                    stack.push(r);
                }
                (Some(_), None) => stack.push(l),
                (None, Some(_)) => stack.push(r),
                (None, None) => {}
            }
        }
        best
    }
}

/// A split: where the right half starts in the partitioned slice, and the
/// bounds and centroid bounds of each half.
struct Split {
    mid: usize,
    left: (Aabb, Aabb),
    right: (Aabb, Aabb),
}

#[derive(Clone, Copy)]
struct Bin {
    bounds: Aabb,
    centers: Aabb,
    count: usize,
}

/// Partition `tris` by the cheapest binned SAH split; `None` when a leaf
/// is cheaper (or every centroid coincides).
fn split(
    tris: &mut [u32],
    boxes: &[Aabb],
    centers: &[Vec3],
    cbounds: &Aabb,
    parent_area: f32,
) -> Option<Split> {
    let extent = cbounds.max - cbounds.min;
    let scale = Vec3::select(
        extent.cmpgt(Vec3::splat(f32::EPSILON)),
        Vec3::splat(BINS as f32) / extent,
        Vec3::ZERO,
    );
    let bin_of = |c: Vec3| {
        let b = ((c - cbounds.min) * scale).as_uvec3();
        b.min(glam::UVec3::splat(BINS as u32 - 1))
    };
    let empty = Bin {
        bounds: Aabb::EMPTY,
        centers: Aabb::EMPTY,
        count: 0,
    };
    let mut bins = [[empty; BINS]; 3];
    for &t in tris.iter() {
        let c = centers[t as usize];
        let at = bin_of(c);
        for axis in 0..3 {
            let b = &mut bins[axis][at[axis] as usize];
            b.bounds.merge(&boxes[t as usize]);
            b.centers.grow(c);
            b.count += 1;
        }
    }
    let mut best: Option<(f32, usize, usize)> = None;
    for (axis, bins) in bins.iter().enumerate() {
        if scale[axis] == 0.0 {
            continue;
        }
        // Sweep from the right to get each split's right-side cost.
        let mut right = [0.0f32; BINS];
        let (mut acc, mut n) = (Aabb::EMPTY, 0usize);
        for i in (1..BINS).rev() {
            acc.merge(&bins[i].bounds);
            n += bins[i].count;
            right[i] = acc.area() * n as f32;
        }
        let (mut acc, mut n) = (Aabb::EMPTY, 0usize);
        for i in 0..BINS - 1 {
            acc.merge(&bins[i].bounds);
            n += bins[i].count;
            if n == 0 || n == tris.len() {
                continue;
            }
            let cost = acc.area() * n as f32 + right[i + 1];
            if best.is_none_or(|(c, _, _)| cost < c) {
                best = Some((cost, axis, i));
            }
        }
    }
    let (cost, axis, at) = best?;
    // Leaf cost is one intersection test per triangle.
    if tris.len() <= LEAF * 4 && cost >= parent_area * tris.len() as f32 {
        return None;
    }
    let side = |range: &[Bin]| {
        range
            .iter()
            .fold((Aabb::EMPTY, Aabb::EMPTY), |(mut b, mut c), bin| {
                b.merge(&bin.bounds);
                c.merge(&bin.centers);
                (b, c)
            })
    };
    let (left, right) = (side(&bins[axis][..=at]), side(&bins[axis][at + 1..]));
    // In-place two-pointer partition: not order preserving, but the same
    // input always gives the same order.
    let left_of = |t: u32| bin_of(centers[t as usize])[axis] as usize <= at;
    let (mut i, mut j) = (0, tris.len());
    while i < j {
        if left_of(tris[i]) {
            i += 1;
        } else {
            j -= 1;
            tris.swap(i, j);
        }
    }
    (i > 0 && i < tris.len()).then_some(Split {
        mid: i,
        left,
        right,
    })
}

/// Ray / triangle distance (Möller–Trumbore), double-sided.
fn intersect(origin: Vec3, dir: Vec3, [a, b, c]: [Vec3; 3]) -> Option<f32> {
    let (e1, e2) = (b - a, c - a);
    let p = dir.cross(e2);
    let det = e1.dot(p);
    if det.abs() < 1e-12 {
        return None;
    }
    let inv = 1.0 / det;
    let s = origin - a;
    let u = s.dot(p) * inv;
    if !(0.0..=1.0).contains(&u) {
        return None;
    }
    let q = s.cross(e1);
    let v = dir.dot(q) * inv;
    if v < 0.0 || u + v > 1.0 {
        return None;
    }
    let t = e2.dot(q) * inv;
    (t >= 0.0).then_some(t)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A grid of quads on the z = 0 plane.
    fn grid(n: u32) -> (Vec<Vec3>, Vec<[u32; 3]>) {
        let mut p = Vec::new();
        for y in 0..=n {
            for x in 0..=n {
                p.push(Vec3::new(x as f32, y as f32, 0.0));
            }
        }
        let mut t = Vec::new();
        for y in 0..n {
            for x in 0..n {
                let i = y * (n + 1) + x;
                t.push([i, i + 1, i + n + 1]);
                t.push([i + 1, i + n + 2, i + n + 1]);
            }
        }
        (p, t)
    }

    fn brute(p: &[Vec3], t: &[[u32; 3]], o: Vec3, d: Vec3) -> Option<Hit> {
        let mut best: Option<Hit> = None;
        for (i, tri) in t.iter().enumerate() {
            let tri = [p[tri[0] as usize], p[tri[1] as usize], p[tri[2] as usize]];
            if let Some(h) = intersect(o, d, tri) {
                if best.is_none_or(|b| h < b.t) {
                    best = Some(Hit {
                        t: h,
                        triangle: i as u32,
                    });
                }
            }
        }
        best
    }

    #[test]
    fn matches_brute_force() {
        let (p, t) = grid(24);
        let bvh = Bvh::build(&p, &t);
        assert!(bvh.node_count() > 1);
        let b = bvh.bounds();
        assert_eq!((b.min, b.max), (Vec3::ZERO, Vec3::new(24.0, 24.0, 0.0)));
        for k in 0..200 {
            let x = (k * 37 % 251) as f32 / 10.0 - 0.5;
            let y = (k * 91 % 247) as f32 / 10.0 - 0.5;
            let o = Vec3::new(x, y, 5.0);
            let d = Vec3::new(0.013 * (k % 7) as f32, -0.01, -1.0).normalize();
            let got = bvh.raycast(&p, &t, o, d, f32::INFINITY).map(|h| h.t);
            let want = brute(&p, &t, o, d).map(|h| h.t);
            match (got, want) {
                (Some(a), Some(b)) => assert!((a - b).abs() < 1e-4, "ray {k}: {a} vs {b}"),
                (a, b) => assert_eq!(a, b, "ray {k}"),
            }
        }
    }

    #[test]
    fn misses_and_empty() {
        let (p, t) = grid(4);
        let bvh = Bvh::build(&p, &t);
        let up = bvh.raycast(&p, &t, Vec3::new(1.0, 1.0, 1.0), Vec3::Z, f32::INFINITY);
        assert_eq!(up, None);
        assert!(Bvh::build(&[], &[])
            .raycast(&[], &[], Vec3::ZERO, Vec3::Z, 1.0)
            .is_none());
    }

    #[test]
    fn deterministic() {
        let (p, t) = grid(16);
        let a = Bvh::build(&p, &t);
        let b = Bvh::build(&p, &t);
        assert_eq!(a.order, b.order);
        assert_eq!(a.node_count(), b.node_count());
    }
}
