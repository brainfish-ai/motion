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

use glam::Vec3;
use motion_sdk_spec::Geometry;

use crate::bvh::{Aabb, Bvh};
use crate::hash::Hash;

/// One geometry's triangles and BVH, built the first time a raycast needs
/// them and then shared by every node and session using that geometry.
#[derive(Debug)]
pub struct Artifact {
    geometry: Geometry,
    mesh: OnceLock<Mesh>,
    bvh: OnceLock<Bvh>,
}

/// Triangles of a geometry in its local space.
#[derive(Debug)]
pub struct Mesh {
    pub positions: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
    pub bounds: Aabb,
}

impl Artifact {
    pub fn new(g: &Geometry) -> Artifact {
        Artifact {
            geometry: g.clone(),
            mesh: OnceLock::new(),
            bvh: OnceLock::new(),
        }
    }

    pub fn mesh(&self) -> &Mesh {
        self.mesh.get_or_init(|| {
            let data = motion_sdk_render::geometry::build(&self.geometry);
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
            Mesh {
                positions,
                triangles,
                bounds,
            }
        })
    }

    pub fn bvh(&self) -> &Bvh {
        self.bvh.get_or_init(|| {
            let m = self.mesh();
            Bvh::build(&m.positions, &m.triangles)
        })
    }

    /// Whether the triangles and the BVH are built.
    pub fn built(&self) -> (bool, bool) {
        (self.mesh.get().is_some(), self.bvh.get().is_some())
    }

    /// Bytes held now.
    pub fn bytes(&self) -> usize {
        std::mem::size_of::<Self>()
            + self.mesh.get().map_or(0, |m| {
                m.positions.capacity() * 12 + m.triangles.capacity() * 12
            })
            + self.bvh.get().map_or(0, Bvh::bytes)
    }
}

struct Entry {
    artifact: Arc<Artifact>,
    users: u32,
    last_used: u64,
}

/// Cache lookups during one request.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Counts {
    pub hits: u32,
    pub misses: u32,
}

pub struct ArtifactCache {
    entries: HashMap<Hash, Entry>,
    budget: usize,
    clock: u64,
    built: u64,
    evicted: u64,
}

impl ArtifactCache {
    pub fn new(budget: usize) -> Self {
        Self {
            entries: HashMap::new(),
            budget,
            clock: 0,
            built: 0,
            evicted: 0,
        }
    }

    /// The artifact for `key`, made from `g` on a miss. Adds a user.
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
        let artifact = Arc::new(Artifact::new(g));
        self.entries.insert(
            key,
            Entry {
                artifact: artifact.clone(),
                users: 1,
                last_used: self.clock,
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
        let mut bytes = self.bytes();
        if bytes <= self.budget {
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
            if bytes <= self.budget {
                break;
            }
            if let Some(e) = self.entries.remove(&k) {
                bytes -= e.artifact.bytes();
                self.evicted += 1;
            }
        }
    }

    /// Drop every unused entry.
    pub fn clear_unused(&mut self) {
        let before = self.entries.len();
        self.entries.retain(|_, e| e.users > 0);
        self.evicted += (before - self.entries.len()) as u64;
    }

    pub fn len(&self) -> usize {
        self.entries.len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Bytes held by the artifacts (built ones grow as raycasts need them).
    pub fn bytes(&self) -> usize {
        self.entries.values().map(|e| e.artifact.bytes()).sum()
    }

    pub fn stats(&self) -> serde_json::Value {
        serde_json::json!({
            "entries": self.entries.len(),
            "bytes": self.bytes(),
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
        assert_eq!(x.built(), (false, false), "nothing built until asked");
        assert!(x.mesh().triangles.len() > 100 && x.mesh().bounds.max.x > 0.99);
        assert!(x.bvh().node_count() > 1);
        assert_eq!(y.built(), (true, true), "shared");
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
