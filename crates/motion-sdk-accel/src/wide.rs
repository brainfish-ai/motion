use glam::{Vec3, Vec3A};
use obvhs::cwbvh::CwBvh;

use crate::build::{prepare, Quality};
use crate::ray::{hit_triangle, Hit, Ray};
use crate::{for_each_chunk, for_each_seq};

/// A triangle in leaf order: `v0`, its edges and the input index.
#[derive(Clone, Copy, Debug)]
struct Tri {
    v0: Vec3A,
    e1: Vec3A,
    e2: Vec3A,
    prim: u32,
}

/// Compressed 8-wide BVH over a triangle soup for CPU ray queries.
///
/// Built by PLOC clustering into a binary tree, then collapsed into 80-byte
/// nodes that quantize their eight child boxes to 8 bits per axis. Traversal
/// tests four children at a time and visits them nearest first.
#[derive(Clone, Default)]
pub struct Bvh {
    tree: CwBvh,
    tris: Vec<Tri>,
}

impl Bvh {
    /// Build over `tris` (three corners each). Non-finite triangles are
    /// skipped; hits report indices into `tris`.
    pub fn build(tris: &[[Vec3; 3]], quality: Quality) -> Self {
        let (prims, ids) = prepare(tris);
        if prims.is_empty() {
            return Self::default();
        }
        let mut core = std::time::Duration::ZERO;
        let tree =
            obvhs::cwbvh::builder::build_cwbvh_from_tris(&prims, quality.params(), &mut core);
        let tris = tree
            .primitive_indices
            .iter()
            .map(|&i| {
                let t = &prims[i as usize];
                Tri {
                    v0: t.v0,
                    e1: t.v1 - t.v0,
                    e2: t.v2 - t.v0,
                    prim: ids[i as usize],
                }
            })
            .collect();
        Self { tree, tris }
    }

    pub fn is_empty(&self) -> bool {
        self.tree.nodes.is_empty()
    }

    pub fn node_count(&self) -> usize {
        self.tree.nodes.len()
    }

    /// Bytes of the tree itself: nodes and the leaf-to-triangle map.
    pub fn tree_bytes(&self) -> usize {
        std::mem::size_of_val(self.tree.nodes.as_slice())
            + std::mem::size_of_val(self.tree.primitive_indices.as_slice())
    }

    /// Bytes of the triangles copied into leaf order for traversal.
    pub fn triangle_bytes(&self) -> usize {
        std::mem::size_of_val(self.tris.as_slice())
    }

    /// The closest hit along `ray`, or [`Hit::MISS`].
    pub fn closest(&self, ray: &Ray) -> Hit {
        if self.is_empty() {
            return Hit::MISS;
        }
        let o = Vec3A::from(ray.origin);
        let d = Vec3A::from(ray.dir);
        let mut best = Hit::MISS;
        let mut rh = obvhs::ray::RayHit::none();
        let r = obvhs::ray::Ray::new(o, d, ray.tmin, ray.tmax);
        self.tree.ray_traverse(r, &mut rh, |r, slot| {
            let t = &self.tris[slot];
            match hit_triangle(o, d, t.v0, t.e1, t.e2, r.tmin, r.tmax) {
                Some((dist, u, v)) => {
                    best = Hit {
                        t: dist,
                        prim: t.prim,
                        u,
                        v,
                    };
                    dist
                }
                None => f32::INFINITY,
            }
        });
        best
    }

    /// Whether anything blocks `ray` within its segment. Stops at the first
    /// hit found.
    pub fn occluded(&self, ray: &Ray) -> bool {
        if self.is_empty() {
            return false;
        }
        let o = Vec3A::from(ray.origin);
        let d = Vec3A::from(ray.dir);
        let r = obvhs::ray::Ray::new(o, d, ray.tmin, ray.tmax);
        !self.tree.ray_traverse_miss(r, |r, slot| {
            let t = &self.tris[slot];
            hit_triangle(o, d, t.v0, t.e1, t.e2, r.tmin, r.tmax).map_or(f32::INFINITY, |h| h.0)
        })
    }

    /// The surface straight below `point` (a -Y ray at most `max_drop` long):
    /// the supporting height is `point.y - hit.t`.
    pub fn support(&self, point: Vec3, max_drop: f32) -> Hit {
        self.closest(&Ray::down(point, max_drop))
    }

    /// [`Bvh::closest`] for every ray, on every core when available.
    pub fn closest_batch(&self, rays: &[Ray], out: &mut [Hit]) {
        for_each_chunk(rays, out, |r, o| *o = self.closest(r));
    }

    /// [`Bvh::closest`] for every ray on the calling thread.
    pub fn closest_batch_seq(&self, rays: &[Ray], out: &mut [Hit]) {
        for_each_seq(rays, out, |r, o| *o = self.closest(r));
    }

    /// [`Bvh::occluded`] for every ray, on every core when available.
    pub fn occluded_batch(&self, rays: &[Ray], out: &mut [bool]) {
        for_each_chunk(rays, out, |r, o| *o = self.occluded(r));
    }

    /// [`Bvh::occluded`] for every ray on the calling thread.
    pub fn occluded_batch_seq(&self, rays: &[Ray], out: &mut [bool]) {
        for_each_seq(rays, out, |r, o| *o = self.occluded(r));
    }

    /// [`Bvh::support`] for every point, on every core when available.
    pub fn support_batch(&self, points: &[Vec3], max_drop: f32, out: &mut [Hit]) {
        for_each_chunk(points, out, |p, o| *o = self.support(*p, max_drop));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth;

    fn brute(tris: &[[Vec3; 3]], ray: &Ray) -> Hit {
        let (o, d) = (Vec3A::from(ray.origin), Vec3A::from(ray.dir));
        let mut best = Hit::MISS;
        for (i, t) in tris.iter().enumerate() {
            let v0 = Vec3A::from(t[0]);
            let (e1, e2) = (Vec3A::from(t[1]) - v0, Vec3A::from(t[2]) - v0);
            if let Some((dist, u, v)) =
                hit_triangle(o, d, v0, e1, e2, ray.tmin, best.t.min(ray.tmax))
            {
                best = Hit {
                    t: dist,
                    prim: i as u32,
                    u,
                    v,
                };
            }
        }
        best
    }

    #[test]
    fn matches_brute_force() {
        let tris = synth::scene(3000, 7);
        let rays = synth::random_rays(&tris, 2000, 3);
        for quality in [Quality::Fast, Quality::Balanced, Quality::High] {
            let bvh = Bvh::build(&tris, quality);
            let mut out = vec![Hit::MISS; rays.len()];
            bvh.closest_batch(&rays, &mut out);
            let mut hits = 0;
            for (ray, got) in rays.iter().zip(&out) {
                let want = brute(&tris, ray);
                assert_eq!(got.is_hit(), want.is_hit(), "{quality:?} {ray:?}");
                if want.is_hit() {
                    hits += 1;
                    assert_eq!(got.t, want.t, "{quality:?} {ray:?}");
                }
                assert_eq!(bvh.occluded(ray), want.is_hit());
            }
            assert!(hits > 200, "too few hits to mean anything: {hits}");
        }
    }

    #[test]
    fn support_finds_the_ground() {
        let ground = [
            [
                Vec3::new(-1.0, 0.5, -1.0),
                Vec3::new(1.0, 0.5, -1.0),
                Vec3::new(-1.0, 0.5, 1.0),
            ],
            [
                Vec3::new(1.0, 0.5, -1.0),
                Vec3::new(1.0, 0.5, 1.0),
                Vec3::new(-1.0, 0.5, 1.0),
            ],
        ];
        let bvh = Bvh::build(&ground, Quality::default());
        let hit = bvh.support(Vec3::new(0.2, 3.0, 0.1), 10.0);
        assert!(hit.is_hit());
        assert!((3.0 - hit.t - 0.5).abs() < 1e-6);
        assert!(!bvh.support(Vec3::new(0.2, 3.0, 0.1), 2.0).is_hit());
        assert!(!bvh.support(Vec3::new(5.0, 3.0, 0.1), 10.0).is_hit());
    }

    #[test]
    fn empty_and_degenerate_inputs() {
        let empty = Bvh::build(&[], Quality::default());
        assert!(!empty.closest(&Ray::new(Vec3::ZERO, Vec3::X)).is_hit());
        let one = Bvh::build(
            &[
                [
                    Vec3::new(1.0, -1.0, -1.0),
                    Vec3::new(1.0, 1.0, -1.0),
                    Vec3::new(1.0, 0.0, 1.0),
                ],
                [Vec3::NAN; 3],
            ],
            Quality::default(),
        );
        let hit = one.closest(&Ray::new(Vec3::ZERO, Vec3::X));
        assert_eq!(hit.prim, 0);
        assert!((hit.t - 1.0).abs() < 1e-6);
    }
}
