//! Linear BVH over triangle bounds: primitives sorted along a 63-bit Morton
//! curve, then split at range midpoints. Queries are inclusive, so touching
//! boxes count: the symbolic perturbation may turn a touch into an overlap.

use crate::par;
use crate::P3;

#[derive(Clone, Copy, Debug)]
pub(crate) struct Aabb {
    pub lo: P3,
    pub hi: P3,
}

impl Aabb {
    pub const EMPTY: Aabb = Aabb {
        lo: [f64::INFINITY; 3],
        hi: [f64::NEG_INFINITY; 3],
    };

    #[inline]
    pub fn of(pts: &[P3]) -> Aabb {
        let mut b = Aabb::EMPTY;
        for p in pts {
            b.grow(*p);
        }
        b
    }

    #[inline]
    pub fn grow(&mut self, p: P3) {
        for k in 0..3 {
            self.lo[k] = self.lo[k].min(p[k]);
            self.hi[k] = self.hi[k].max(p[k]);
        }
    }

    #[inline]
    pub fn union(&self, o: &Aabb) -> Aabb {
        Aabb {
            lo: [0, 1, 2].map(|k| self.lo[k].min(o.lo[k])),
            hi: [0, 1, 2].map(|k| self.hi[k].max(o.hi[k])),
        }
    }

    #[inline]
    pub fn overlaps(&self, o: &Aabb) -> bool {
        self.lo[0] <= o.hi[0]
            && o.lo[0] <= self.hi[0]
            && self.lo[1] <= o.hi[1]
            && o.lo[1] <= self.hi[1]
            && self.lo[2] <= o.hi[2]
            && o.lo[2] <= self.hi[2]
    }
}

const LEAF: usize = 4;

#[derive(Clone, Copy)]
struct Node {
    bounds: Aabb,
    /// Leaf: first primitive slot; inner: index of the right child (the
    /// left child follows the node).
    a: u32,
    /// Leaf: primitive count; inner: 0.
    count: u32,
}

pub(crate) struct Bvh {
    nodes: Vec<Node>,
    prims: Vec<u32>,
}

#[inline]
fn spread(v: u64) -> u64 {
    let mut x = v & 0x1f_ffff;
    x = (x | x << 32) & 0x1f_0000_0000_ffff;
    x = (x | x << 16) & 0x1f_0000_ff00_00ff;
    x = (x | x << 8) & 0x100f_00f0_0f00_f00f;
    x = (x | x << 4) & 0x10c3_0c30_c30c_30c3;
    x = (x | x << 2) & 0x1249_2492_4924_9249;
    x
}

impl Bvh {
    /// Build over the boxes of the listed primitive ids.
    pub fn build(par: bool, boxes: &[Aabb], ids: Vec<u32>) -> Bvh {
        let mut scene = Aabb::EMPTY;
        for &i in &ids {
            scene = scene.union(&boxes[i as usize]);
        }
        let scale = [0, 1, 2].map(|k| {
            let d = scene.hi[k] - scene.lo[k];
            if d > 0.0 {
                ((1u64 << 21) - 1) as f64 / d
            } else {
                0.0
            }
        });
        let mut keyed: Vec<(u64, u32)> = par::map(par, ids.len(), 4096, |n| {
            let b = &boxes[ids[n] as usize];
            let q = [0, 1, 2].map(|k| {
                let c = 0.5 * (b.lo[k] + b.hi[k]);
                ((c - scene.lo[k]) * scale[k]).clamp(0.0, ((1u64 << 21) - 1) as f64) as u64
            });
            (spread(q[0]) | spread(q[1]) << 1 | spread(q[2]) << 2, ids[n])
        });
        par::sort(par, &mut keyed);
        let prims: Vec<u32> = keyed.into_iter().map(|k| k.1).collect();
        let mut nodes = Vec::with_capacity(2 * prims.len() / LEAF + 1);
        if !prims.is_empty() {
            Self::split(&mut nodes, boxes, &prims, 0, prims.len());
        }
        Bvh { nodes, prims }
    }

    fn split(nodes: &mut Vec<Node>, boxes: &[Aabb], prims: &[u32], lo: usize, hi: usize) -> Aabb {
        let me = nodes.len();
        nodes.push(Node {
            bounds: Aabb::EMPTY,
            a: lo as u32,
            count: (hi - lo) as u32,
        });
        let bounds = if hi - lo <= LEAF {
            let mut b = Aabb::EMPTY;
            for &p in &prims[lo..hi] {
                b = b.union(&boxes[p as usize]);
            }
            b
        } else {
            let mid = (lo + hi) / 2;
            let l = Self::split(nodes, boxes, prims, lo, mid);
            let right = nodes.len() as u32;
            let r = Self::split(nodes, boxes, prims, mid, hi);
            nodes[me].a = right;
            nodes[me].count = 0;
            l.union(&r)
        };
        nodes[me].bounds = bounds;
        bounds
    }

    /// Call `f` with every primitive whose box overlaps `q`, in tree order.
    #[inline]
    pub fn query(&self, boxes: &[Aabb], q: &Aabb, mut f: impl FnMut(u32)) {
        if self.nodes.is_empty() {
            return;
        }
        let mut stack = [0u32; 64];
        let mut top = 1;
        while top > 0 {
            top -= 1;
            let idx = stack[top];
            let n = &self.nodes[idx as usize];
            if !n.bounds.overlaps(q) {
                continue;
            }
            if n.count > 0 {
                for &p in &self.prims[n.a as usize..(n.a + n.count) as usize] {
                    if boxes[p as usize].overlaps(q) {
                        f(p);
                    }
                }
            } else {
                stack[top] = n.a;
                stack[top + 1] = idx + 1;
                top += 2;
            }
        }
    }
}
