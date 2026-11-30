//! Runtime overrides: transforms and a camera set directly by a host (a game
//! loop, a physics step, a drag handle) every frame, without JSON patches.
//!
//! Patches stay the way to change a scene's document. Overrides are for
//! values that change every frame: they never touch the document, cost no
//! parsing or validation, and are applied after the timeline, state machines
//! and paths, so they always win. They are cleared when the scene's structure
//! changes, because node indices may then refer to different nodes.

use glam::Vec3;

use crate::camera::CameraState;
use crate::eval::NodeAnim;
use crate::graph::NodeIndex;

/// A node's local transform, replacing whatever the scene evaluates to.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NodeOverride {
    pub position: Vec3,
    /// Euler XYZ, degrees (as in the spec).
    pub rotation: Vec3,
    pub scale: Vec3,
}

/// Camera placement, replacing the scene's camera, moves and shots.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct CameraOverride {
    pub position: Vec3,
    pub target: Vec3,
    /// Vertical field of view in degrees.
    pub fov: f32,
}

/// Per-node overrides indexed by [`NodeIndex`].
#[derive(Debug, Clone, Default)]
pub struct Overrides {
    nodes: Vec<Option<NodeOverride>>,
    active: usize,
    camera: Option<CameraOverride>,
}

impl Overrides {
    /// Forget everything and size for `n` nodes.
    pub(crate) fn reset(&mut self, n: usize) {
        self.nodes.clear();
        self.nodes.resize(n, None);
        self.active = 0;
    }

    pub(crate) fn resize(&mut self, n: usize) {
        if self.nodes.len() != n {
            self.reset(n);
        }
    }

    /// Set or clear one node's override. Out-of-range indices are ignored.
    pub fn set(&mut self, node: NodeIndex, o: Option<NodeOverride>) {
        if let Some(slot) = self.nodes.get_mut(node as usize) {
            match (slot.is_some(), o.is_some()) {
                (false, true) => self.active += 1,
                (true, false) => self.active -= 1,
                _ => {}
            }
            *slot = o;
        }
    }

    pub fn get(&self, node: NodeIndex) -> Option<NodeOverride> {
        self.nodes.get(node as usize).copied().flatten()
    }

    pub fn set_camera(&mut self, c: Option<CameraOverride>) {
        self.camera = c;
    }

    pub fn camera(&self) -> Option<CameraOverride> {
        self.camera
    }

    /// Clear every node and the camera.
    pub fn clear(&mut self) {
        let n = self.nodes.len();
        self.reset(n);
        self.camera = None;
    }

    pub(crate) fn apply_nodes(&self, local: &mut [NodeAnim]) {
        if self.active == 0 {
            return;
        }
        for (a, o) in local.iter_mut().zip(&self.nodes) {
            if let Some(o) = o {
                a.position = o.position;
                a.rotation = o.rotation;
                a.scale = o.scale;
            }
        }
    }

    pub(crate) fn apply_camera(&self, cam: &mut CameraState) {
        if let Some(c) = self.camera {
            cam.position = c.position;
            cam.target = c.target;
            cam.fov = c.fov;
        }
    }
}
