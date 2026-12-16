//! Humanoid characters: the canonical bone names a `model`'s `humanoid` map
//! uses, and the clips in the bundled animation library (`library:<name>`).

use schemars::JsonSchema;
use serde::{Deserialize, Deserializer, Serialize};

/// Canonical humanoid bones, in the order the renderer indexes them. Spine
/// bones run hips to neck: `spine`, `chest`, `upper_chest`. Fingers are
/// optional; `proximal` is the segment nearest the palm.
pub const HUMANOID_BONES: [&str; 52] = [
    "hips",
    "spine",
    "chest",
    "upper_chest",
    "neck",
    "head",
    "left_shoulder",
    "left_upper_arm",
    "left_lower_arm",
    "left_hand",
    "right_shoulder",
    "right_upper_arm",
    "right_lower_arm",
    "right_hand",
    "left_upper_leg",
    "left_lower_leg",
    "left_foot",
    "left_toes",
    "right_upper_leg",
    "right_lower_leg",
    "right_foot",
    "right_toes",
    "left_thumb_proximal",
    "left_thumb_intermediate",
    "left_thumb_distal",
    "left_index_proximal",
    "left_index_intermediate",
    "left_index_distal",
    "left_middle_proximal",
    "left_middle_intermediate",
    "left_middle_distal",
    "left_ring_proximal",
    "left_ring_intermediate",
    "left_ring_distal",
    "left_little_proximal",
    "left_little_intermediate",
    "left_little_distal",
    "right_thumb_proximal",
    "right_thumb_intermediate",
    "right_thumb_distal",
    "right_index_proximal",
    "right_index_intermediate",
    "right_index_distal",
    "right_middle_proximal",
    "right_middle_intermediate",
    "right_middle_distal",
    "right_ring_proximal",
    "right_ring_intermediate",
    "right_ring_distal",
    "right_little_proximal",
    "right_little_intermediate",
    "right_little_distal",
];

/// Prefix of a clip from the bundled humanoid animation library.
pub const LIBRARY_PREFIX: &str = "library:";

/// Clips in the bundled humanoid animation library, played on any humanoid
/// model as `"clip": "library:<name>"`. Looping clips loop seamlessly;
/// `sit_down`, `stand_up`, `jump_start`, `jump_land`, `get_up`, `death`,
/// `hit_*`, `punch_*`, `pick_up`, `interact`, `throw`, `climb_up` and `roll`
/// are one-shots (set `"loop": false`).
pub const LIBRARY_CLIPS: [&str; 38] = [
    "idle",
    "idle_talking",
    "idle_arms_crossed",
    "idle_phone",
    "walk",
    "walk_formal",
    "walk_carry",
    "jog",
    "sprint",
    "crouch_idle",
    "crouch_walk",
    "sit_down",
    "sit",
    "sit_talking",
    "stand_up",
    "wave",
    "yes",
    "no",
    "dance",
    "jump_start",
    "jump",
    "jump_land",
    "interact",
    "pick_up",
    "push",
    "throw",
    "punch_jab",
    "punch_cross",
    "hit_chest",
    "hit_head",
    "death",
    "get_up",
    "roll",
    "climb_up",
    "kneel_work",
    "swim",
    "zombie_walk",
    "zombie_idle",
];

/// What happens to the ground travel in a clip (a walk's forward motion).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RootMotion {
    /// The clip moves the model: it walks forward from where its transform
    /// puts it, a whole stride further on every loop.
    #[default]
    Apply,
    /// The clip plays in place over the node (move it with the timeline or
    /// a path instead). Only library clips carry travel to remove; a file
    /// clip plays as authored either way.
    InPlace,
}

// By hand from a string: the derived enum visitor costs about 3 kB in the
// authoring wasm.
impl<'de> Deserialize<'de> for RootMotion {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        match String::deserialize(d)?.as_str() {
            "apply" => Ok(Self::Apply),
            "in_place" => Ok(Self::InPlace),
            other => Err(serde::de::Error::unknown_variant(
                other,
                &["apply", "in_place"],
            )),
        }
    }
}

/// Whether `clip` names a bundled library clip; returns the bare name.
pub fn library_clip(clip: &str) -> Option<&str> {
    clip.strip_prefix(LIBRARY_PREFIX)
}

#[cfg(test)]
mod tests {
    use super::RootMotion;

    #[test]
    fn root_motion_reads_its_names() {
        for (json, want) in [
            ("\"apply\"", RootMotion::Apply),
            ("\"in_place\"", RootMotion::InPlace),
        ] {
            let got: RootMotion = serde_json::from_str(json).unwrap();
            assert_eq!(got, want);
            assert_eq!(serde_json::to_string(&got).unwrap(), json);
        }
        let err = serde_json::from_str::<RootMotion>("\"inplace\"").unwrap_err();
        assert!(
            err.to_string().contains("expected `apply` or `in_place`"),
            "{err}"
        );
    }
}
