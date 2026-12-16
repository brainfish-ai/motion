//! The root scene document.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{
    Camera, Environment, ExportTarget, Lighting, Material, Node, PostFx, Prefab, StateMachine,
    Timeline, SPEC_VERSION,
};

/// A complete Motion SDK scene.
///
/// Every field has a sensible default, so `{}` is a valid (empty, but
/// renderable) scene. This is what lets agents stream a scene as a sequence of
/// small JSON patches and see it render at every step.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Scene {
    /// Spec version this document targets.
    pub version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<Meta>,
    /// Seed for every pseudo-random effect (particles, grain, handheld drift).
    /// Same seed + same spec = same pixels.
    pub seed: u64,
    pub canvas: Canvas,
    pub camera: Camera,
    /// The edit: camera setups played back to back with hard cuts. When
    /// set, shots drive the camera instead of `camera` (whose values fill
    /// anything a shot leaves out).
    pub shots: Vec<crate::Shot>,
    /// Named runs of shots sharing a look (`shots[].sequence`): each can
    /// override post for all of its shots. Film builds.
    #[cfg(feature = "film")]
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub sequences: BTreeMap<String, crate::Sequence>,
    pub lighting: Lighting,
    pub environment: Environment,
    pub post: PostFx,
    /// Named materials referenced by nodes (`"material": "<name>"`).
    pub materials: BTreeMap<String, Material>,
    /// Named images that materials map (`"map": {"texture": "<name>"}`).
    pub textures: BTreeMap<String, crate::Texture>,
    /// Reusable node templates, placed with `{"use": "<prefab>"}`.
    pub prefabs: BTreeMap<String, Prefab>,
    /// Paths that nodes `follow` and path instances ride.
    pub paths: BTreeMap<String, crate::Path>,
    /// Gravity and floor for rigid bodies (nodes with `body`). Physics is
    /// authoring-only: the lean player does not parse it.
    #[cfg(feature = "authoring")]
    #[serde(skip_serializing_if = "crate::Physics::is_default")]
    pub physics: crate::Physics,
    /// The floor for `plant` goals: their position keys never go below
    /// it. Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ground: Option<crate::Ground>,
    /// Cycling signals (traffic lights) for stop lines and `show_when`.
    pub signals: BTreeMap<String, crate::Signal>,
    /// Scene nodes keyed by id. Hierarchy via `parent`.
    pub nodes: BTreeMap<String, Node>,
    /// The main timeline (autoplays; loops by default).
    pub timeline: Timeline,
    /// Named clips played by state machine states.
    pub clips: BTreeMap<String, Timeline>,
    /// Interactive state machines keyed by name (all run in parallel).
    pub state_machines: BTreeMap<String, StateMachine>,
    /// Named export targets (`x_square`, `slide`, ...).
    pub exports: BTreeMap<String, ExportTarget>,
    /// Sound on the timeline: WAV files or generated tones and beat clicks,
    /// mixed into MP4 exports. Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub audio: Vec<crate::AudioClip>,
}

impl Default for Scene {
    fn default() -> Self {
        Self {
            version: SPEC_VERSION.to_string(),
            meta: None,
            seed: 0,
            canvas: Canvas::default(),
            camera: Camera::default(),
            shots: Vec::new(),
            #[cfg(feature = "film")]
            sequences: BTreeMap::new(),
            lighting: Lighting::default(),
            environment: Environment::default(),
            post: PostFx::default(),
            materials: BTreeMap::new(),
            textures: BTreeMap::new(),
            prefabs: BTreeMap::new(),
            paths: BTreeMap::new(),
            #[cfg(feature = "authoring")]
            physics: crate::Physics::default(),
            #[cfg(feature = "authoring")]
            ground: None,
            signals: BTreeMap::new(),
            nodes: BTreeMap::new(),
            timeline: Timeline::default(),
            clips: BTreeMap::new(),
            state_machines: BTreeMap::new(),
            exports: BTreeMap::new(),
            #[cfg(feature = "authoring")]
            audio: Vec::new(),
        }
    }
}

/// Human-facing metadata.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Meta {
    pub title: String,
    pub description: String,
}

/// Logical canvas used for interactive/web playback. Export targets may
/// override the size.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Canvas {
    #[schemars(range(min = 16, max = 8192))]
    pub width: u32,
    #[schemars(range(min = 16, max = 8192))]
    pub height: u32,
    /// Frames per second for playback and export.
    #[schemars(range(min = 1, max = 120))]
    pub fps: u32,
}

impl Default for Canvas {
    fn default() -> Self {
        Self {
            width: 1920,
            height: 1080,
            fps: 30,
        }
    }
}

impl Scene {
    /// Parse a scene from JSON text (structural parse only; see
    /// [`crate::validate`] for full validation with suggested fixes).
    pub fn from_json(s: &str) -> serde_json::Result<Self> {
        serde_json::from_str(s)
    }

    /// Ids of a node's ancestors, nearest first. Stops on cycles or dangling
    /// parents.
    pub fn ancestors(&self, id: &str) -> Vec<&str> {
        let mut out = Vec::new();
        let mut cur = self.nodes.get(id).and_then(|n| n.parent.as_deref());
        while let Some(p) = cur {
            if p == id || out.contains(&p) {
                break;
            }
            out.push(p);
            cur = self.nodes.get(p).and_then(|n| n.parent.as_deref());
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_document_is_a_scene() {
        let s = Scene::from_json("{}").unwrap();
        assert_eq!(s, Scene::default());
        assert_eq!(s.version, SPEC_VERSION);
    }

    #[test]
    fn default_roundtrips() {
        let json = serde_json::to_value(Scene::default()).unwrap();
        let back: Scene = serde_json::from_value(json).unwrap();
        assert_eq!(back, Scene::default());
    }

    #[test]
    fn ancestors_follow_parents() {
        let s = Scene::from_json(
            r#"{"nodes":{"root":{},"arm":{"parent":"root"},"hand":{"parent":"arm"}}}"#,
        )
        .unwrap();
        assert_eq!(s.ancestors("hand"), vec!["arm", "root"]);
        assert!(s.ancestors("root").is_empty());
    }
}
