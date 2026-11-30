//! Flat scene graph with stable indices.

use std::collections::BTreeMap;

use glam::{EulerRot, Mat4, Quat, Vec3};
use motion_sdk_spec::{Node, Scene, Transform};

/// Index of a node in [`SceneGraph`] order. Stable until the next structural
/// change.
pub type NodeIndex = u32;

/// Nodes in parent-before-child order with parent links resolved to indices.
#[derive(Debug, Clone, Default)]
pub struct SceneGraph {
    /// Node ids, indexed by [`NodeIndex`].
    pub ids: Vec<String>,
    /// Parent index per node (`None` for roots, dangling or cyclic parents).
    pub parents: Vec<Option<NodeIndex>>,
    index: BTreeMap<String, NodeIndex>,
}

impl SceneGraph {
    /// Build from a scene. Parents always come before their children, ties
    /// broken by id, so the order is deterministic.
    pub fn build(scene: &Scene) -> Self {
        let mut order: Vec<&str> = Vec::with_capacity(scene.nodes.len());
        let mut placed: BTreeMap<&str, ()> = BTreeMap::new();
        let resolvable = |id: &str| -> Option<&str> {
            let p = scene.nodes.get(id)?.parent.as_deref()?;
            if !scene.nodes.contains_key(p)
                || scene.ancestors(id).contains(&id)
                || cyclic(scene, id)
            {
                return None;
            }
            Some(p)
        };
        while order.len() < scene.nodes.len() {
            let before = order.len();
            for id in scene.nodes.keys() {
                if placed.contains_key(id.as_str()) {
                    continue;
                }
                let ready = match resolvable(id) {
                    None => true,
                    Some(p) => placed.contains_key(p),
                };
                if ready {
                    placed.insert(id, ());
                    order.push(id);
                }
            }
            if order.len() == before {
                // Remaining nodes sit on a cycle: place them as roots.
                for id in scene.nodes.keys() {
                    if placed.insert(id, ()).is_none() {
                        order.push(id);
                    }
                }
            }
        }
        let index: BTreeMap<String, NodeIndex> = order
            .iter()
            .enumerate()
            .map(|(i, id)| (id.to_string(), i as NodeIndex))
            .collect();
        let parents = order
            .iter()
            .map(|id| {
                resolvable(id)
                    .and_then(|p| index.get(p).copied())
                    .filter(|p| (*p as usize) < index[*id] as usize)
            })
            .collect();
        Self {
            ids: order.iter().map(|s| s.to_string()).collect(),
            parents,
            index,
        }
    }

    pub fn len(&self) -> usize {
        self.ids.len()
    }

    pub fn is_empty(&self) -> bool {
        self.ids.is_empty()
    }

    pub fn index_of(&self, id: &str) -> Option<NodeIndex> {
        self.index.get(id).copied()
    }

    /// The spec node for an index.
    pub fn node<'a>(&self, scene: &'a Scene, i: NodeIndex) -> Option<&'a Node> {
        scene.nodes.get(&self.ids[i as usize])
    }
}

fn cyclic(scene: &Scene, start: &str) -> bool {
    let mut cur = scene.nodes.get(start).and_then(|n| n.parent.as_deref());
    for _ in 0..=scene.nodes.len() {
        match cur {
            None => return false,
            Some(p) if p == start => return true,
            Some(p) => cur = scene.nodes.get(p).and_then(|n| n.parent.as_deref()),
        }
    }
    true
}

/// Local matrix from position, Euler XYZ degrees (same convention as
/// Three.js `Euler` order `'XYZ'`) and scale.
pub fn trs(position: Vec3, rotation_deg: Vec3, scale: Vec3) -> Mat4 {
    let r = Quat::from_euler(
        EulerRot::XYZ,
        rotation_deg.x.to_radians(),
        rotation_deg.y.to_radians(),
        rotation_deg.z.to_radians(),
    );
    Mat4::from_scale_rotation_translation(scale, r, position)
}

pub fn transform_matrix(t: &Transform) -> Mat4 {
    trs(t.position.into(), t.rotation.into(), t.scale.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene(json: &str) -> Scene {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn parents_come_first() {
        let s = scene(
            r#"{"nodes":{"a_child":{"parent":"z_root"},"z_root":{},"m":{"parent":"a_child"}}}"#,
        );
        let g = SceneGraph::build(&s);
        assert_eq!(g.ids, vec!["z_root", "a_child", "m"]);
        assert_eq!(g.parents, vec![None, Some(0), Some(1)]);
    }

    #[test]
    fn dangling_and_cyclic_parents_become_roots() {
        let s =
            scene(r#"{"nodes":{"a":{"parent":"b"},"b":{"parent":"a"},"c":{"parent":"ghost"}}}"#);
        let g = SceneGraph::build(&s);
        assert_eq!(g.len(), 3);
        assert!(g.parents.iter().all(Option::is_none));
    }

    #[test]
    fn euler_order_matches_threejs_xyz() {
        let m = trs(Vec3::ZERO, Vec3::new(90.0, 0.0, 0.0), Vec3::ONE);
        let y = m.transform_vector3(Vec3::Y);
        assert!((y - Vec3::Z).length() < 1e-6, "{y}");
    }
}
