//! Content-addressed build artifacts: a procedural geometry's triangles and
//! BVH, keyed by the hash of its parameters, shared by every node and
//! session that asks for the same geometry.
//!
//! Entries count their users (nodes whose current geometry they are).
//! Unused entries stay until the byte budget is exceeded, so an undo, a
//! reopened scene or another session with the same shapes still hits;
//! [`ArtifactCache::trim`] then drops the least recently used first.

use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use std::time::Instant;

use glam::Vec3;
use motion_sdk_spec::Geometry;

use crate::bvh::{Aabb, Bvh};
use crate::hash::Hash;

/// Triangles for one geometry, and their BVH once a raycast needs it.
#[derive(Debug)]
pub struct Artifact {
    pub positions: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
    bounds: Aabb,
    bvh: OnceLock<Bvh>,
    /// Bounding sphere radius the renderer culls with.
    pub radius: f32,
}

impl Artifact {
    pub fn build(g: &Geometry) -> Artifact {
        Self::build_timed(g, &mut Counts::default())
    }

    /// [`Artifact::build`], adding the triangle build time to `counts`.
    pub fn build_timed(g: &Geometry, counts: &mut Counts) -> Artifact {
        let t0 = Instant::now();
        let data = motion_sdk_render::geometry::build(g);
        let positions: Vec<Vec3> = data.vertices.iter().map(|v| v.position.into()).collect();
        let triangles: Vec<[u32; 3]> = data
            .indices
            .chunks_exact(3)
            .filter(|t| t.iter().all(|&i| (i as usize) < positions.len()))
            .map(|t| [t[0], t[1], t[2]])
            .collect();
        let mut bounds = Aabb::EMPTY;
        for t in &triangles {
            for &i in t {
                bounds.grow(positions[i as usize]);
            }
        }
        counts.mesh_us += t0.elapsed().as_micros() as u64;
        Artifact {
            positions,
            triangles,
            bounds,
            bvh: OnceLock::new(),
            radius: data.radius,
        }
    }

    /// Bounds of the triangles, in the geometry's local space.
    pub fn bounds(&self) -> Aabb {
        self.bounds
    }

    /// The BVH, built on first use.
    pub fn bvh(&self) -> &Bvh {
        self.bvh
            .get_or_init(|| Bvh::build(&self.positions, &self.triangles))
    }

    pub fn has_bvh(&self) -> bool {
        self.bvh.get().is_some()
    }

    /// Bytes held, counting the BVH before it is built so the cache's
    /// budget does not move under it.
    pub fn bytes(&self) -> usize {
        std::mem::size_of::<Self>()
            + self.positions.len() * 12
            + self.triangles.len() * 12
            + Bvh::typical_bytes(self.triangles.len())
    }
}

struct Entry {
    artifact: Arc<Artifact>,
    users: u32,
    last_used: u64,
    bytes: usize,
}

/// Lookups and builds during one request.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Counts {
    pub hits: u32,
    pub misses: u32,
    /// Time spent building triangles on misses.
    pub mesh_us: u64,
}

pub struct ArtifactCache {
    entries: HashMap<Hash, Entry>,
    bytes: usize,
    budget: usize,
    clock: u64,
    built: u64,
    evicted: u64,
}

impl ArtifactCache {
    pub fn new(budget: usize) -> Self {
        Self {
            entries: HashMap::new(),
            bytes: 0,
            budget,
            clock: 0,
            built: 0,
            evicted: 0,
        }
    }

    /// The artifact for `key`, built from `g` on a miss. Adds a user.
    pub fn acquire(&mut self, key: Hash, g: &Geometry, counts: &mut Counts) -> Arc<Artifact> {
        self.clock += 1;
        if let Some(e) = self.entries.get_mut(&key) {
            e.users += 1;
            e.last_used = self.clock;
            counts.hits += 1;
            return e.artifact.clone();
        }
        counts.misses += 1;
        self.built += 1;
        let artifact = Arc::new(Artifact::build_timed(g, counts));
        let bytes = artifact.bytes();
        self.bytes += bytes;
        self.entries.insert(
            key,
            Entry {
                artifact: artifact.clone(),
                users: 1,
                last_used: self.clock,
                bytes,
            },
        );
        artifact
    }

    /// One user of `key` is gone.
    pub fn release(&mut self, key: &Hash) {
        if let Some(e) = self.entries.get_mut(key) {
            e.users = e.users.saturating_sub(1);
        }
    }

    /// Drop unused entries, least recently used first, until within budget.
    pub fn trim(&mut self) {
        if self.bytes <= self.budget {
            return;
        }
        let mut idle: Vec<(u64, Hash)> = self
            .entries
            .iter()
            .filter(|(_, e)| e.users == 0)
            .map(|(k, e)| (e.last_used, *k))
            .collect();
        idle.sort_unstable();
        for (_, k) in idle {
            if self.bytes <= self.budget {
                break;
            }
            if let Some(e) = self.entries.remove(&k) {
                self.bytes -= e.bytes;
                self.evicted += 1;
            }
        }
    }

    /// Drop every unused entry.
    pub fn clear_unused(&mut self) {
        let before = self.entries.len();
        self.entries.retain(|_, e| e.users > 0);
        self.evicted += (before - self.entries.len()) as u64;
        self.bytes = self.entries.values().map(|e| e.bytes).sum();
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub fn bytes(&self) -> usize {
        self.bytes
    }

    pub fn stats(&self) -> serde_json::Value {
        serde_json::json!({
            "entries": self.entries.len(),
            "bytes": self.bytes,
            "budget_bytes": self.budget,
            "built": self.built,
            "evicted": self.evicted,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sphere(r: f32) -> Geometry {
        serde_json::from_value(serde_json::json!({"sphere": {"radius": r}})).unwrap()
    }

    #[test]
    fn hits_share_and_trim_keeps_used() {
        let mut c = ArtifactCache::new(0);
        let mut n = Counts::default();
        let (a, b) = (sphere(1.0), sphere(2.0));
        let (ka, kb) = (crate::hash::of("g", &a), crate::hash::of("g", &b));
        let x = c.acquire(ka, &a, &mut n);
        let y = c.acquire(ka, &a, &mut n);
        assert!(Arc::ptr_eq(&x, &y));
        c.acquire(kb, &b, &mut n);
        assert_eq!((n.hits, n.misses), (1, 2));
        assert!(x.triangles.len() > 100 && x.bounds().max.x > 0.99);
        // Budget 0: only idle entries go.
        c.release(&kb);
        c.trim();
        assert_eq!(c.len(), 1);
        c.release(&ka);
        c.trim();
        assert_eq!(c.len(), 1, "one user left");
        c.release(&ka);
        c.trim();
        assert!(c.is_empty());
        assert_eq!(c.bytes(), 0);
    }
}
