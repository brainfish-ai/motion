//! The 52 ARKit blendshape names, and which face regions each one creases.

use crate::regions::Region;

/// Every ARKit blendshape name (`ARFaceAnchor.BlendShapeLocation`).
pub const BLENDSHAPES: [&str; 52] = [
    "eyeBlinkLeft",
    "eyeLookDownLeft",
    "eyeLookInLeft",
    "eyeLookOutLeft",
    "eyeLookUpLeft",
    "eyeSquintLeft",
    "eyeWideLeft",
    "eyeBlinkRight",
    "eyeLookDownRight",
    "eyeLookInRight",
    "eyeLookOutRight",
    "eyeLookUpRight",
    "eyeSquintRight",
    "eyeWideRight",
    "jawForward",
    "jawLeft",
    "jawRight",
    "jawOpen",
    "mouthClose",
    "mouthFunnel",
    "mouthPucker",
    "mouthLeft",
    "mouthRight",
    "mouthSmileLeft",
    "mouthSmileRight",
    "mouthFrownLeft",
    "mouthFrownRight",
    "mouthDimpleLeft",
    "mouthDimpleRight",
    "mouthStretchLeft",
    "mouthStretchRight",
    "mouthRollLower",
    "mouthRollUpper",
    "mouthShrugLower",
    "mouthShrugUpper",
    "mouthPressLeft",
    "mouthPressRight",
    "mouthLowerDownLeft",
    "mouthLowerDownRight",
    "mouthUpperUpLeft",
    "mouthUpperUpRight",
    "browDownLeft",
    "browDownRight",
    "browInnerUp",
    "browOuterUpLeft",
    "browOuterUpRight",
    "cheekPuff",
    "cheekSquintLeft",
    "cheekSquintRight",
    "noseSneerLeft",
    "noseSneerRight",
    "tongueOut",
];

/// Which side of the face a blendshape moves.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize, schemars::JsonSchema,
)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Left,
    Right,
    Both,
}

/// The side a blendshape name belongs to, from its `Left`/`Right` suffix.
pub fn side(name: &str) -> Side {
    if name.ends_with("Left") {
        Side::Left
    } else if name.ends_with("Right") {
        Side::Right
    } else {
        Side::Both
    }
}

/// Whether `name` is one of the 52 ARKit blendshapes.
pub fn is_blendshape(name: &str) -> bool {
    BLENDSHAPES.contains(&name)
}

/// The regions a blendshape creases or flushes, on its own side (centre
/// regions are limited to that side by the side mask).
pub fn regions(name: &str) -> Vec<Region> {
    use Region::*;
    let s = side(name);
    let pick = |l: Region, r: Region| match s {
        Side::Left => vec![l],
        Side::Right => vec![r],
        Side::Both => vec![l, r],
    };
    let base = name.trim_end_matches("Left").trim_end_matches("Right");
    let mut out = Vec::new();
    match base {
        "mouthSmile" => {
            out.extend(pick(NasolabialLeft, NasolabialRight));
            out.extend(pick(CrowsFeetLeft, CrowsFeetRight));
            out.extend(pick(CheekLeft, CheekRight));
            out.extend(pick(UnderEyeLeft, UnderEyeRight));
        }
        "cheekSquint" => {
            out.extend(pick(CrowsFeetLeft, CrowsFeetRight));
            out.extend(pick(UnderEyeLeft, UnderEyeRight));
            out.extend(pick(CheekLeft, CheekRight));
        }
        "eyeSquint" => {
            out.extend(pick(CrowsFeetLeft, CrowsFeetRight));
            out.extend(pick(UnderEyeLeft, UnderEyeRight));
        }
        "eyeBlink" => out.extend(pick(UnderEyeLeft, UnderEyeRight)),
        "browInnerUp" | "browOuterUp" | "eyeWide" => out.push(Forehead),
        "browDown" => {
            out.push(Glabella);
            out.push(BunnyLines);
        }
        "noseSneer" => {
            out.push(BunnyLines);
            out.extend(pick(NasolabialLeft, NasolabialRight));
        }
        "mouthFrown" | "mouthStretch" => {
            out.extend(pick(MarionetteLeft, MarionetteRight));
            out.push(Chin);
        }
        "mouthDimple" => {
            out.extend(pick(CheekLeft, CheekRight));
            out.extend(pick(NasolabialLeft, NasolabialRight));
        }
        "mouthUpperUp" | "mouthLeft" | "mouthRight" => {
            let both = matches!(base, "mouthLeft" | "mouthRight");
            if both {
                out.extend([NasolabialLeft, NasolabialRight]);
            } else {
                out.extend(pick(NasolabialLeft, NasolabialRight));
            }
        }
        "mouthPucker" | "mouthFunnel" | "mouthClose" | "mouthRollUpper" | "mouthRollLower"
        | "mouthShrugUpper" | "mouthPress" => out.extend([Perioral, Lips]),
        "mouthShrugLower" | "mouthLowerDown" => out.extend([Chin, Perioral]),
        "cheekPuff" => out.extend([CheekLeft, CheekRight]),
        _ => {}
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fifty_two_unique_names() {
        let mut names = BLENDSHAPES.to_vec();
        names.sort_unstable();
        names.dedup();
        assert_eq!(names.len(), 52);
    }

    #[test]
    fn smiles_crease_their_own_side() {
        let l = regions("mouthSmileLeft");
        assert!(l.contains(&Region::CrowsFeetLeft) && l.contains(&Region::NasolabialLeft));
        assert!(!l.contains(&Region::CrowsFeetRight));
        assert!(regions("browInnerUp").contains(&Region::Forehead));
        assert!(regions("browDownRight").contains(&Region::Glabella));
        assert!(regions("jawOpen").is_empty());
    }
}
