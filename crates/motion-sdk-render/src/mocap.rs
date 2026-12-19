// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.

//! BVH motion-capture import, cross-rig humanoid bone aliasing (Mixamo, Rigify,
//! VRM, Unreal Engine, CMU, Quaternius), and retargeting onto glTF [`Model`]s.

use crate::model::{world_from, Channel, Clip, Joint, Model};
use glam::{Mat3, Mat4, Quat, Vec3};
use std::collections::HashMap;
use std::fmt;

/// The 19 canonical humanoid bones used for BVH retargeting and OpenPose
/// skeleton extraction.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
#[repr(usize)]
pub enum HumanoidBone {
    Pelvis = 0,
    Spine = 1,
    Chest = 2,
    Neck = 3,
    Head = 4,
    LShoulder = 5,
    LUpperArm = 6,
    LForearm = 7,
    LHand = 8,
    RShoulder = 9,
    RUpperArm = 10,
    RForearm = 11,
    RHand = 12,
    LThigh = 13,
    LShin = 14,
    LFoot = 15,
    RThigh = 16,
    RShin = 17,
    RFoot = 18,
}

impl HumanoidBone {
    pub const COUNT: usize = 19;

    pub const ALL: [Self; Self::COUNT] = [
        Self::Pelvis,
        Self::Spine,
        Self::Chest,
        Self::Neck,
        Self::Head,
        Self::LShoulder,
        Self::LUpperArm,
        Self::LForearm,
        Self::LHand,
        Self::RShoulder,
        Self::RUpperArm,
        Self::RForearm,
        Self::RHand,
        Self::LThigh,
        Self::LShin,
        Self::LFoot,
        Self::RThigh,
        Self::RShin,
        Self::RFoot,
    ];

    /// Direct anatomical child used to measure a bone's rest direction.
    pub const fn aim_child(self) -> Option<Self> {
        match self {
            Self::Pelvis => Some(Self::Spine),
            Self::Spine => Some(Self::Chest),
            Self::Chest => Some(Self::Neck),
            Self::Neck => Some(Self::Head),
            Self::LShoulder => Some(Self::LUpperArm),
            Self::LUpperArm => Some(Self::LForearm),
            Self::LForearm => Some(Self::LHand),
            Self::RShoulder => Some(Self::RUpperArm),
            Self::RUpperArm => Some(Self::RForearm),
            Self::RForearm => Some(Self::RHand),
            Self::LThigh => Some(Self::LShin),
            Self::LShin => Some(Self::LFoot),
            Self::RThigh => Some(Self::RShin),
            Self::RShin => Some(Self::RFoot),
            Self::Head | Self::LHand | Self::RHand | Self::LFoot | Self::RFoot => None,
        }
    }

    /// Canonical anatomical parent for hierarchy traversal and fallback.
    pub const fn parent(self) -> Option<Self> {
        match self {
            Self::Pelvis => None,
            Self::Spine => Some(Self::Pelvis),
            Self::Chest => Some(Self::Spine),
            Self::Neck => Some(Self::Chest),
            Self::Head => Some(Self::Neck),
            Self::LShoulder => Some(Self::Chest),
            Self::LUpperArm => Some(Self::LShoulder),
            Self::LForearm => Some(Self::LUpperArm),
            Self::LHand => Some(Self::LForearm),
            Self::RShoulder => Some(Self::Chest),
            Self::RUpperArm => Some(Self::RShoulder),
            Self::RForearm => Some(Self::RUpperArm),
            Self::RHand => Some(Self::RForearm),
            Self::LThigh => Some(Self::Pelvis),
            Self::LShin => Some(Self::LThigh),
            Self::LFoot => Some(Self::LShin),
            Self::RThigh => Some(Self::Pelvis),
            Self::RShin => Some(Self::RThigh),
            Self::RFoot => Some(Self::RShin),
        }
    }

    /// Left/right mirror partner (midline bones return themselves).
    pub const fn mirrored(self) -> Self {
        match self {
            Self::LShoulder => Self::RShoulder,
            Self::LUpperArm => Self::RUpperArm,
            Self::LForearm => Self::RForearm,
            Self::LHand => Self::RHand,
            Self::RShoulder => Self::LShoulder,
            Self::RUpperArm => Self::LUpperArm,
            Self::RForearm => Self::LForearm,
            Self::RHand => Self::LHand,
            Self::LThigh => Self::RThigh,
            Self::LShin => Self::RShin,
            Self::LFoot => Self::RFoot,
            Self::RThigh => Self::LThigh,
            Self::RShin => Self::LShin,
            Self::RFoot => Self::LFoot,
            other => other,
        }
    }

    /// Parse a canonical bone name (case-insensitive, snake or camel case).
    pub fn from_canonical(name: &str) -> Option<Self> {
        let s: String = name
            .chars()
            .filter(|c| c.is_ascii_alphanumeric())
            .map(|c| c.to_ascii_lowercase())
            .collect();
        match s.as_str() {
            "pelvis" | "hips" | "hip" => Some(Self::Pelvis),
            "spine" => Some(Self::Spine),
            "chest" | "upperchest" | "thorax" => Some(Self::Chest),
            "neck" => Some(Self::Neck),
            "head" => Some(Self::Head),
            "lshoulder" | "leftshoulder" | "lclavicle" | "leftclavicle" => Some(Self::LShoulder),
            "lupperarm" | "leftupperarm" | "larm" | "leftarm" => Some(Self::LUpperArm),
            "lforearm" | "leftforearm" | "llowerarm" | "leftlowerarm" => Some(Self::LForearm),
            "lhand" | "lefthand" => Some(Self::LHand),
            "rshoulder" | "rightshoulder" | "rclavicle" | "rightclavicle" => Some(Self::RShoulder),
            "rupperarm" | "rightupperarm" | "rarm" | "rightarm" => Some(Self::RUpperArm),
            "rforearm" | "rightforearm" | "rlowerarm" | "rightlowerarm" => Some(Self::RForearm),
            "rhand" | "righthand" => Some(Self::RHand),
            "lthigh" | "leftthigh" | "lupperleg" | "leftupperleg" | "luleg" => Some(Self::LThigh),
            "lshin" | "leftshin" | "llowerleg" | "leftlowerleg" | "lcalf" | "leftcalf" => {
                Some(Self::LShin)
            }
            "lfoot" | "leftfoot" => Some(Self::LFoot),
            "rthigh" | "rightthigh" | "rupperleg" | "rightupperleg" | "ruleg" => Some(Self::RThigh),
            "rshin" | "rightshin" | "rlowerleg" | "rightlowerleg" | "rcalf" | "rightcalf" => {
                Some(Self::RShin)
            }
            "rfoot" | "rightfoot" => Some(Self::RFoot),
            _ => None,
        }
    }
}

/// Detected node indices on a [`Model`] for each [`HumanoidBone`].
#[derive(Debug, Clone, Copy, Default)]
pub struct HumanoidBones {
    pub nodes: [Option<usize>; HumanoidBone::COUNT],
}

impl HumanoidBones {
    pub fn get(&self, bone: HumanoidBone) -> Option<usize> {
        self.nodes[bone as usize]
    }

    pub fn set(&mut self, bone: HumanoidBone, node: usize) {
        self.nodes[bone as usize] = Some(node);
    }

    pub fn count(&self) -> usize {
        self.nodes.iter().filter(|n| n.is_some()).count()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Side {
    Left,
    Right,
    Center,
}

/// Map a bone name from standard rig conventions (Mixamo, Rigify, VRM, Unreal
/// Engine, CMU BVH, Quaternius UAL, generic humanoid) to a [`HumanoidBone`].
///
/// Helper/control/twist/finger/toe bones return `None`.
pub fn map_bone_name(raw: &str) -> Option<HumanoidBone> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Strip common prefixes (Mixamo, Rigify, Blender, VRM, UE namespaces).
    let stripped = trimmed.rsplit(':').next().unwrap_or(trimmed);
    let lower = stripped.to_ascii_lowercase();

    // Reject control, mechanism, twist, roll, corrective, IK, and non-body bones.
    for reject in [
        "twist", "roll", "corr", "helper", "ctrl", "mch-", "mch_", "ik_", "_ik", "ik.", ".ik",
        "pole", "target", "nub", "leaf", "hipjoint", "finger", "thumb", "index", "middle", "ring",
        "pinky", "little", "toe", "ball", "heel", "eyeball", "eyelid", "eyebrow", "jaw", "hair",
        "breast", "bust", "skirt", "coat", "weapon", "prop",
    ] {
        if lower.contains(reject) {
            return None;
        }
    }
    // Reject short face/end words only as standalone tokens so e.g. `forearm` is never rejected by `ear`.
    for tok in lower.split(|c: char| !c.is_ascii_alphanumeric()) {
        if matches!(
            tok,
            "end" | "eye" | "eyes" | "ear" | "ears" | "brow" | "lid" | "lip" | "lips"
        ) {
            return None;
        }
    }

    // Reject Rigify subdivided twist segments like `DEF-upper_arm.L.001`.
    if let Some((head, tail)) = lower.rsplit_once('.') {
        if tail.len() == 3
            && tail.bytes().all(|b| b.is_ascii_digit())
            && (head.ends_with(".l")
                || head.ends_with(".r")
                || head.ends_with("_l")
                || head.ends_with("_r"))
        {
            return None;
        }
    }

    // Remove rig-layer prefixes (`def-`, `org-`, `bip01_`, `j_bip_`, `mixamorig`, `valvebiped_bip01_`).
    let mut s = lower.as_str();
    for prefix in [
        "valvebiped_bip01_",
        "mixamorig_",
        "mixamorig",
        "bip01_",
        "bip01 ",
        "bip001_",
        "bip001 ",
        "j_bip_",
        "def-",
        "def_",
        "org-",
        "org_",
        "cc_base_",
        "bone_",
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            if !rest.is_empty() {
                s = rest;
            }
        }
    }

    // Exact Rigify numbered spine convention (`DEF-spine` .. `DEF-spine.006`).
    match s {
        "spine.001" => return Some(HumanoidBone::Spine),
        "spine.002" | "spine.003" => return Some(HumanoidBone::Chest),
        "spine.004" | "spine.005" => return Some(HumanoidBone::Neck),
        "spine.006" => return Some(HumanoidBone::Head),
        _ => {}
    }

    // Detect handedness (`l` / `r` / `c` tokens or prefixes/suffixes).
    let (side, core) = split_side(s);

    // Normalize separators out of `core`.
    let compact: String = core.chars().filter(|c| c.is_ascii_alphanumeric()).collect();

    // Midline bones.
    match compact.as_str() {
        "hips" | "hip" | "pelvis" | "cog" | "waist" => return Some(HumanoidBone::Pelvis),
        "spine" | "spine0" | "spine00" | "spine01" | "spine1" | "lowerback" | "abdomen"
        | "torso" | "body" => {
            return Some(HumanoidBone::Spine);
        }
        "chest" | "upperchest" | "thorax" | "spine2" | "spine02" | "spine3" | "spine03"
        | "spine4" | "spine04" | "spine5" | "spine05" | "ribcage" | "upperback" => {
            return Some(HumanoidBone::Chest);
        }
        "neck" | "neck0" | "neck1" | "neck01" | "neck02" | "neck2" => {
            return Some(HumanoidBone::Neck);
        }
        "head" | "head1" | "head01" | "skull" => return Some(HumanoidBone::Head),
        _ => {}
    }

    // Sided limb bones.
    let is_left = match side {
        Side::Left => true,
        Side::Right => false,
        Side::Center => return None,
    };

    let bone = match compact.as_str() {
        "shoulder" | "clavicle" | "collar" | "collarbone" => {
            if is_left {
                HumanoidBone::LShoulder
            } else {
                HumanoidBone::RShoulder
            }
        }
        "arm" | "upperarm" | "uparm" | "humerus" | "shldr" => {
            if is_left {
                HumanoidBone::LUpperArm
            } else {
                HumanoidBone::RUpperArm
            }
        }
        "forearm" | "lowerarm" | "lowarm" | "elbow" | "radius" | "ulna" => {
            if is_left {
                HumanoidBone::LForearm
            } else {
                HumanoidBone::RForearm
            }
        }
        "hand" | "wrist" | "palm" => {
            if is_left {
                HumanoidBone::LHand
            } else {
                HumanoidBone::RHand
            }
        }
        "upleg" | "upperleg" | "thigh" | "femur" | "hipleg" => {
            if is_left {
                HumanoidBone::LThigh
            } else {
                HumanoidBone::RThigh
            }
        }
        "leg" | "lowerleg" | "lowleg" | "shin" | "calf" | "knee" | "tibia" => {
            if is_left {
                HumanoidBone::LShin
            } else {
                HumanoidBone::RShin
            }
        }
        "foot" | "ankle" => {
            if is_left {
                HumanoidBone::LFoot
            } else {
                HumanoidBone::RFoot
            }
        }
        _ => return None,
    };
    Some(bone)
}

/// Extract left/right/center side marker from a normalized lowercase bone name
/// and return the remaining anatomical core.
fn split_side(s: &str) -> (Side, String) {
    // VRM `c_` / `l_` / `r_` prefix after `j_bip_`.
    if let Some(rest) = s.strip_prefix("c_") {
        return (Side::Center, rest.to_owned());
    }
    if let Some(rest) = s.strip_prefix("l_") {
        return (Side::Left, rest.to_owned());
    }
    if let Some(rest) = s.strip_prefix("r_") {
        return (Side::Right, rest.to_owned());
    }

    // Explicit `left` / `right` prefixes or suffixes.
    for (prefix, side) in [
        ("left_", Side::Left),
        ("left-", Side::Left),
        ("left.", Side::Left),
        ("left ", Side::Left),
        ("left", Side::Left),
        ("right_", Side::Right),
        ("right-", Side::Right),
        ("right.", Side::Right),
        ("right ", Side::Right),
        ("right", Side::Right),
    ] {
        if let Some(rest) = s.strip_prefix(prefix) {
            if !rest.is_empty() {
                return (side, rest.to_owned());
            }
        }
    }
    for (suffix, side) in [
        ("_left", Side::Left),
        ("-left", Side::Left),
        (".left", Side::Left),
        (" left", Side::Left),
        ("_l", Side::Left),
        ("-l", Side::Left),
        (".l", Side::Left),
        (" l", Side::Left),
        ("_right", Side::Right),
        ("-right", Side::Right),
        (".right", Side::Right),
        (" right", Side::Right),
        ("_r", Side::Right),
        ("-r", Side::Right),
        (".r", Side::Right),
        (" r", Side::Right),
    ] {
        if let Some(rest) = s.strip_suffix(suffix) {
            if !rest.is_empty() {
                return (side, rest.to_owned());
            }
        }
    }

    // CMU compact prefixes (`lhumerus`, `rfemur`, `ltibia`, `lradius`, `lcollar`, `lwrist`, `lankle`, `lhand`, `lfoot`).
    for cmu_core in [
        "humerus", "radius", "femur", "tibia", "collar", "wrist", "ankle", "clavicle", "shoulder",
        "upperarm", "lowerarm", "forearm", "upperleg", "lowerleg", "upleg", "thigh", "shin",
        "calf", "hand", "foot", "arm", "leg",
    ] {
        if s.strip_prefix('l') == Some(cmu_core) {
            return (Side::Left, cmu_core.to_owned());
        }
        if s.strip_prefix('r') == Some(cmu_core) {
            return (Side::Right, cmu_core.to_owned());
        }
    }

    // Trailing `left`/`right` without delimiter (e.g. `armleft`).
    if let Some(rest) = s.strip_suffix("left") {
        if !rest.is_empty() {
            return (Side::Left, rest.to_owned());
        }
    }
    if let Some(rest) = s.strip_suffix("right") {
        if !rest.is_empty() {
            return (Side::Right, rest.to_owned());
        }
    }

    (Side::Center, s.to_owned())
}

/// Detect the 19 canonical humanoid bones on a loaded glTF [`Model`].
///
/// Honors optional `overrides` (`(canonical_bone_name, model_node_name)`) first,
/// then applies [`map_bone_name`] across all model nodes with spine disambiguation
/// (preferring the lowest spine bone for `Spine` and highest for `Chest`).
pub fn detect_humanoid_bones(model: &Model, overrides: &[(&str, &str)]) -> HumanoidBones {
    let mut map = HumanoidBones::default();

    // 1. Explicit overrides.
    for &(slot_name, node_name) in overrides {
        let Some(bone) = HumanoidBone::from_canonical(slot_name) else {
            continue;
        };
        if let Some(idx) = model
            .nodes
            .iter()
            .position(|n| n.name.eq_ignore_ascii_case(node_name))
        {
            map.set(bone, idx);
        }
    }

    // 2. Collect candidates from node names, preferring skinned joints over
    //    mesh/transform wrapper nodes when names collide.
    let mut is_skin_joint = vec![false; model.nodes.len()];
    for skin in &model.skins {
        for &j in &skin.joints {
            if let Some(flag) = is_skin_joint.get_mut(j) {
                *flag = true;
            }
        }
    }

    let mut spine_candidates: Vec<(usize, usize)> = Vec::new();
    let depth_of = |mut idx: usize| -> usize {
        let mut d = 0;
        while let Some(p) = model.nodes.get(idx).and_then(|n| n.parent) {
            if p == idx || d > model.nodes.len() {
                break;
            }
            idx = p;
            d += 1;
        }
        d
    };

    for pass in [true, false] {
        for (idx, node) in model.nodes.iter().enumerate() {
            if is_skin_joint[idx] != pass {
                continue;
            }
            let Some(bone) = map_bone_name(&node.name) else {
                continue;
            };
            if matches!(bone, HumanoidBone::Spine | HumanoidBone::Chest) {
                spine_candidates.push((idx, depth_of(idx)));
                continue;
            }
            if map.get(bone).is_none() {
                map.set(bone, idx);
            }
        }
    }

    // Disambiguate spine chain: lowest depth -> Spine, highest depth -> Chest.
    if !spine_candidates.is_empty() {
        spine_candidates.sort_by_key(|&(_, d)| d);
        if map.get(HumanoidBone::Spine).is_none() {
            map.set(HumanoidBone::Spine, spine_candidates[0].0);
        }
        if map.get(HumanoidBone::Chest).is_none() && spine_candidates.len() >= 2 {
            map.set(
                HumanoidBone::Chest,
                spine_candidates[spine_candidates.len() - 1].0,
            );
        }
    }

    // Rigify edge case: `DEF-spine` (no suffix) is Pelvis when no `hips`/`pelvis` exists.
    if map.get(HumanoidBone::Pelvis).is_none() && spine_candidates.len() >= 2 {
        if let Some(spine_idx) = map.get(HumanoidBone::Spine) {
            map.set(HumanoidBone::Pelvis, spine_idx);
            map.set(HumanoidBone::Spine, spine_candidates[1].0);
        }
    }

    // Fallback for simplified blocky rigs (e.g. Kenney: `torso`, `arm-left`, `leg-left`):
    // if `Pelvis` is missing but `Spine` exists, alias Pelvis to Spine's parent or Spine.
    if map.get(HumanoidBone::Pelvis).is_none() {
        if let Some(spine_idx) = map.get(HumanoidBone::Spine) {
            map.set(HumanoidBone::Pelvis, spine_idx);
        }
    }

    map
}

// ---------------------------------------------------------------------------
// BVH Parser & Clip representation
// ---------------------------------------------------------------------------

/// A single channel declared in a BVH joint's `CHANNELS` line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BvhChannel {
    Xpos,
    Ypos,
    Zpos,
    Xrot,
    Yrot,
    Zrot,
}

/// One joint parsed from a BVH `HIERARCHY` section.
#[derive(Debug, Clone)]
pub struct BvhJoint {
    pub name: String,
    pub parent: Option<usize>,
    pub offset: Vec3,
    pub end_offset: Option<Vec3>,
    pub channels: Vec<BvhChannel>,
    pub channel_start: usize,
    pub bone: Option<HumanoidBone>,
}

/// A parsed BVH motion-capture clip.
#[derive(Debug, Clone)]
pub struct BvhClip {
    pub joints: Vec<BvhJoint>,
    pub frame_time: f32,
    pub num_frames: usize,
    pub total_channels: usize,
    /// Flat row-major frame data (`num_frames * total_channels`).
    pub frames: Vec<f32>,
    /// Scale factor that converts raw BVH length units into meters.
    pub unit_scale: f32,
}

/// Error returned when parsing a `.bvh` text document fails.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BvhError {
    pub message: String,
}

impl fmt::Display for BvhError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for BvhError {}

impl BvhError {
    fn new(msg: impl Into<String>) -> Self {
        Self {
            message: msg.into(),
        }
    }
}

/// Parse a BVH document from UTF-8 text.
pub fn parse_bvh(text: &str) -> Result<BvhClip, BvhError> {
    let mut lines = text.lines().map(str::trim).filter(|l| !l.is_empty());

    let first = lines
        .next()
        .ok_or_else(|| BvhError::new("empty BVH input"))?;
    if !first.eq_ignore_ascii_case("HIERARCHY") {
        return Err(BvhError::new(format!(
            "expected HIERARCHY header, got {first:?}"
        )));
    }

    let mut joints: Vec<BvhJoint> = Vec::new();
    let mut stack: Vec<usize> = Vec::new();
    let mut in_end_site = false;
    let mut total_channels = 0usize;

    let mut found_motion = false;
    for line in &mut lines {
        if line.eq_ignore_ascii_case("MOTION") {
            found_motion = true;
            break;
        }
        if line == "{" {
            continue;
        }
        if line == "}" {
            if in_end_site {
                in_end_site = false;
            } else {
                stack.pop();
            }
            continue;
        }

        let mut parts = line.split_whitespace();
        let Some(head) = parts.next() else {
            continue;
        };

        if head.eq_ignore_ascii_case("ROOT") || head.eq_ignore_ascii_case("JOINT") {
            let name = parts.collect::<Vec<_>>().join(" ");
            if name.is_empty() {
                return Err(BvhError::new(format!("missing joint name after {head}")));
            }
            let parent = stack.last().copied();
            let idx = joints.len();
            let bone = map_bone_name(&name);
            joints.push(BvhJoint {
                name,
                parent,
                offset: Vec3::ZERO,
                end_offset: None,
                channels: Vec::new(),
                channel_start: total_channels,
                bone,
            });
            stack.push(idx);
        } else if head.eq_ignore_ascii_case("End") {
            in_end_site = true;
        } else if head.eq_ignore_ascii_case("OFFSET") {
            let x = parse_f32(parts.next(), "OFFSET x")?;
            let y = parse_f32(parts.next(), "OFFSET y")?;
            let z = parse_f32(parts.next(), "OFFSET z")?;
            let v = Vec3::new(x, y, z);
            if let Some(&cur) = stack.last() {
                if in_end_site {
                    joints[cur].end_offset = Some(v);
                } else {
                    joints[cur].offset = v;
                }
            }
        } else if head.eq_ignore_ascii_case("CHANNELS") {
            let count: usize = parts
                .next()
                .ok_or_else(|| BvhError::new("missing CHANNELS count"))?
                .parse()
                .map_err(|_| BvhError::new("invalid CHANNELS count"))?;
            let mut chs = Vec::with_capacity(count);
            for _ in 0..count {
                let tok = parts
                    .next()
                    .ok_or_else(|| BvhError::new("truncated CHANNELS list"))?;
                let ch = match tok.to_ascii_lowercase().as_str() {
                    "xposition" => BvhChannel::Xpos,
                    "yposition" => BvhChannel::Ypos,
                    "zposition" => BvhChannel::Zpos,
                    "xrotation" => BvhChannel::Xrot,
                    "yrotation" => BvhChannel::Yrot,
                    "zrotation" => BvhChannel::Zrot,
                    other => {
                        return Err(BvhError::new(format!("unknown BVH channel {other:?}")));
                    }
                };
                chs.push(ch);
            }
            if let Some(&cur) = stack.last() {
                joints[cur].channel_start = total_channels;
                joints[cur].channels = chs;
            }
            total_channels += count;
        }
    }

    if joints.is_empty() {
        return Err(BvhError::new("BVH hierarchy contains no joints"));
    }
    if !found_motion {
        return Err(BvhError::new("missing MOTION section"));
    }

    // Disambiguate spine chain on BVH joints (lowest -> Spine, highest -> Chest).
    disambiguate_bvh_spine(&mut joints);

    // Parse `Frames:` and `Frame Time:`.
    let mut num_frames: Option<usize> = None;
    let mut frame_time: Option<f32> = None;
    let mut frames: Vec<f32> = Vec::new();

    for line in lines {
        let lower = line.to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("frames:") {
            num_frames = Some(
                rest.trim()
                    .parse()
                    .map_err(|_| BvhError::new("invalid Frames count"))?,
            );
            continue;
        }
        if let Some(rest) = lower.strip_prefix("frame time:") {
            frame_time = Some(
                rest.trim()
                    .parse()
                    .map_err(|_| BvhError::new("invalid Frame Time value"))?,
            );
            continue;
        }
        if total_channels == 0 {
            continue;
        }
        let mut count = 0usize;
        for tok in line.split_whitespace() {
            let v: f32 = tok
                .parse()
                .map_err(|_| BvhError::new(format!("invalid motion float {tok:?}")))?;
            frames.push(v);
            count += 1;
        }
        if count != total_channels {
            return Err(BvhError::new(format!(
                "motion row has {count} values, expected {total_channels}"
            )));
        }
    }

    let frame_time = frame_time.unwrap_or(1.0 / 30.0).max(1e-4);
    let actual_frames = frames
        .len()
        .checked_div(total_channels)
        .unwrap_or_else(|| num_frames.unwrap_or(0));
    if actual_frames == 0 {
        return Err(BvhError::new("BVH contains zero motion frames"));
    }

    let mut clip = BvhClip {
        joints,
        frame_time,
        num_frames: actual_frames,
        total_channels,
        frames,
        unit_scale: 1.0,
    };
    clip.unit_scale = clip.estimate_unit_scale();
    Ok(clip)
}

/// Load a `.bvh` file from disk.
#[cfg(not(target_arch = "wasm32"))]
pub fn load_bvh_file(path: &std::path::Path) -> Result<BvhClip, BvhError> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| BvhError::new(format!("reading {}: {e}", path.display())))?;
    parse_bvh(&text)
}

fn parse_f32(tok: Option<&str>, label: &str) -> Result<f32, BvhError> {
    tok.ok_or_else(|| BvhError::new(format!("missing {label}")))?
        .parse()
        .map_err(|_| BvhError::new(format!("invalid {label}")))
}

fn disambiguate_bvh_spine(joints: &mut [BvhJoint]) {
    let mut spine_indices: Vec<usize> = joints
        .iter()
        .enumerate()
        .filter_map(|(i, j)| {
            matches!(j.bone, Some(HumanoidBone::Spine | HumanoidBone::Chest)).then_some(i)
        })
        .collect();
    if spine_indices.len() >= 2 {
        spine_indices.sort_by_key(|&i| {
            let mut d = 0usize;
            let mut cur = i;
            while let Some(p) = joints[cur].parent {
                cur = p;
                d += 1;
            }
            d
        });
        for &i in &spine_indices {
            joints[i].bone = None;
        }
        joints[spine_indices[0]].bone = Some(HumanoidBone::Spine);
        joints[*spine_indices.last().unwrap()].bone = Some(HumanoidBone::Chest);
    }
}

impl BvhClip {
    /// Total duration of the clip in seconds.
    pub fn duration(&self) -> f32 {
        if self.num_frames <= 1 {
            self.frame_time
        } else {
            (self.num_frames - 1) as f32 * self.frame_time
        }
    }

    /// Map of detected [`HumanoidBone`] -> BVH joint index.
    pub fn bone_map(&self) -> [Option<usize>; HumanoidBone::COUNT] {
        let mut out = [None; HumanoidBone::COUNT];
        for (i, j) in self.joints.iter().enumerate() {
            if let Some(b) = j.bone {
                if out[b as usize].is_none() {
                    out[b as usize] = Some(i);
                }
            }
        }
        out
    }

    /// Rest-pose world position of every joint in raw BVH units.
    pub fn rest_positions(&self) -> Vec<Vec3> {
        let mut pos = vec![Vec3::ZERO; self.joints.len()];
        for (i, j) in self.joints.iter().enumerate() {
            pos[i] = match j.parent {
                Some(p) => pos[p] + j.offset,
                None => j.offset,
            };
        }
        pos
    }

    /// Estimate the multiplier that converts raw BVH units into meters
    /// (e.g. centimeters ~0.01, CMU ~0.056, meters ~1.0).
    fn estimate_unit_scale(&self) -> f32 {
        let rest = self.rest_positions();
        let bones = self.bone_map();
        if let Some(pelvis) = bones[HumanoidBone::Pelvis as usize] {
            let feet_y = [
                bones[HumanoidBone::LFoot as usize],
                bones[HumanoidBone::RFoot as usize],
            ]
            .into_iter()
            .flatten()
            .map(|f| rest[f].y)
            .reduce(f32::min);
            if let Some(fy) = feet_y {
                let leg_drop = (rest[pelvis].y - fy).abs();
                if leg_drop > 2.5 {
                    return 0.90 / leg_drop;
                }
            }
        }
        let mut lo = f32::INFINITY;
        let mut hi = f32::NEG_INFINITY;
        for (i, p) in rest.iter().enumerate() {
            lo = lo.min(p.y);
            hi = hi.max(p.y);
            if let Some(end) = self.joints[i].end_offset {
                let ep = *p + end;
                lo = lo.min(ep.y);
                hi = hi.max(ep.y);
            }
        }
        let height = (hi - lo).abs();
        if height > 3.5 {
            1.70 / height
        } else {
            1.0
        }
    }

    /// Evaluate a single frame's `(local_translation_raw, local_rotation)` for
    /// joint `joint_idx`.
    pub fn joint_local(&self, frame: usize, joint_idx: usize) -> (Vec3, Quat) {
        let f = frame.min(self.num_frames.saturating_sub(1));
        let row = &self.frames[f * self.total_channels..(f + 1) * self.total_channels];
        let j = &self.joints[joint_idx];
        let mut trans = j.offset;
        let mut has_pos = [false; 3];
        let mut pos_val = Vec3::ZERO;
        let mut rot = Quat::IDENTITY;

        for (k, &ch) in j.channels.iter().enumerate() {
            let v = row[j.channel_start + k];
            match ch {
                BvhChannel::Xpos => {
                    pos_val.x = v;
                    has_pos[0] = true;
                }
                BvhChannel::Ypos => {
                    pos_val.y = v;
                    has_pos[1] = true;
                }
                BvhChannel::Zpos => {
                    pos_val.z = v;
                    has_pos[2] = true;
                }
                BvhChannel::Xrot => rot *= Quat::from_rotation_x(v.to_radians()),
                BvhChannel::Yrot => rot *= Quat::from_rotation_y(v.to_radians()),
                BvhChannel::Zrot => rot *= Quat::from_rotation_z(v.to_radians()),
            }
        }
        if has_pos[0] {
            trans.x = pos_val.x;
        }
        if has_pos[1] {
            trans.y = pos_val.y;
        }
        if has_pos[2] {
            trans.z = pos_val.z;
        }
        (trans, rot.normalize())
    }

    /// Evaluate world `(position_raw, rotation)` for every joint on frame `frame`.
    pub fn frame_world(&self, frame: usize) -> (Vec<Vec3>, Vec<Quat>) {
        let n = self.joints.len();
        let mut pos = vec![Vec3::ZERO; n];
        let mut rot = vec![Quat::IDENTITY; n];
        for (i, j) in self.joints.iter().enumerate() {
            let (lt, lr) = self.joint_local(frame, i);
            match j.parent {
                Some(p) => {
                    pos[i] = pos[p] + rot[p] * lt;
                    rot[i] = (rot[p] * lr).normalize();
                }
                None => {
                    pos[i] = lt;
                    rot[i] = lr;
                }
            }
        }
        (pos, rot)
    }

    /// Return a left/right mirrored copy of this BVH clip (reflected across
    /// the YZ plane, swapping left and right limb motions).
    pub fn mirrored(&self) -> Self {
        let mut out = self.clone();
        let mut by_bone: HashMap<HumanoidBone, usize> = HashMap::new();
        for (i, j) in self.joints.iter().enumerate() {
            if let Some(b) = j.bone {
                by_bone.entry(b).or_insert(i);
            }
        }

        // Precompute which source joint feeds each destination joint after L/R swap.
        let src_for: Vec<usize> = self
            .joints
            .iter()
            .enumerate()
            .map(|(i, j)| {
                j.bone
                    .and_then(|b| by_bone.get(&b.mirrored()).copied())
                    .unwrap_or(i)
            })
            .collect();

        for f in 0..self.num_frames {
            let dst_base = f * self.total_channels;
            for (dst_idx, &src_idx) in src_for.iter().enumerate() {
                let (t_raw, q_raw) = self.joint_local(f, src_idx);
                // Reflect across YZ plane: x -> -x, q -> (x, -y, -z, w).
                let t_mir = Vec3::new(-t_raw.x, t_raw.y, t_raw.z);
                let q_mir = Quat::from_xyzw(q_raw.x, -q_raw.y, -q_raw.z, q_raw.w).normalize();
                let dst_j = &self.joints[dst_idx];
                write_local_to_row(
                    &mut out.frames[dst_base..dst_base + self.total_channels],
                    dst_j,
                    t_mir,
                    q_mir,
                );
            }
        }
        out
    }

    /// Retarget this BVH clip onto a loaded glTF [`Model`], appending a new
    /// [`Clip`] named `clip_name` and returning its clip index.
    ///
    /// Returns `None` if fewer than 3 humanoid bones match between the BVH and
    /// the target model (e.g. a non-humanoid prop).
    pub fn retarget_onto(
        &self,
        target: &mut Model,
        clip_name: &str,
        overrides: &[(&str, &str)],
        plant_feet: bool,
    ) -> Option<usize> {
        if let Some(existing) = target.clip(Some(clip_name)) {
            return Some(existing);
        }

        let src_bones = self.bone_map();
        let dst_bones = detect_humanoid_bones(target, overrides);

        let matched: Vec<(HumanoidBone, usize, usize)> = HumanoidBone::ALL
            .iter()
            .filter_map(|&b| Some((b, src_bones[b as usize]?, dst_bones.get(b)?)))
            .collect();
        if matched.len() < 3 {
            return None;
        }

        // Source rest positions (in meters) and character frame.
        let src_rest_raw = self.rest_positions();
        let src_rest: Vec<Vec3> = src_rest_raw.iter().map(|&p| p * self.unit_scale).collect();
        let src_frame = character_frame_from_positions(&src_rest, &src_bones);

        // Target rest world transforms and character frame.
        let dst_rest_world = world_from(&target.nodes);
        let dst_rest_pos: Vec<Vec3> = dst_rest_world.iter().map(|m| m.w_axis.truncate()).collect();
        let dst_rest_rot: Vec<Quat> = dst_rest_world.iter().map(|m| quat_from_mat4(*m)).collect();
        let dst_frame = character_frame_from_positions(&dst_rest_pos, &dst_bones.nodes);

        // Basis change mapping directions from BVH world space -> target model space.
        let src_to_dst = (dst_frame * src_frame.inverse()).normalize();
        let dst_up = dst_frame * Vec3::Y;

        // Per-bone rest direction alignment so A-pose <-> T-pose (or CMU angled
        // legs) align cleanly before applying BVH world rotations.
        let dst_centroids = target.joint_centroids();
        let mut bone_align = [Quat::IDENTITY; HumanoidBone::COUNT];
        for &(bone, sj, dj) in &matched {
            if matches!(bone, HumanoidBone::Pelvis) {
                continue;
            }
            let src_dir = bvh_bone_dir(self, &src_rest, &src_bones, bone, sj);
            let dst_dir = model_bone_dir(
                &target.nodes,
                &dst_rest_pos,
                &dst_centroids,
                &dst_bones,
                bone,
                dj,
            );
            if let (Some(sd), Some(dd)) = (src_dir, dst_dir) {
                let sd_in_dst = (src_to_dst * sd).normalize_or_zero();
                let dd_n = dd.normalize_or_zero();
                if sd_in_dst.length_squared() > 0.5 && dd_n.length_squared() > 0.5 {
                    bone_align[bone as usize] = shortest_arc(dd_n, sd_in_dst);
                }
            }
        }

        // Compute hip-height scale ratio between source and target.
        let src_lowest_y = src_rest
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let mut y = (src_frame.inverse() * *p).y;
                if let Some(end) = self.joints[i].end_offset {
                    y = y.min((src_frame.inverse() * (*p + end * self.unit_scale)).y);
                }
                y
            })
            .fold(f32::INFINITY, f32::min);
        let dst_lowest_up = target.rest_lowest(dst_up).unwrap_or_else(|| {
            dst_rest_pos
                .iter()
                .map(|p| p.dot(dst_up))
                .fold(f32::INFINITY, f32::min)
        });

        let pelvis_pair =
            src_bones[HumanoidBone::Pelvis as usize].zip(dst_bones.get(HumanoidBone::Pelvis));
        let hip_scale = if let Some((sp, dp)) = pelvis_pair {
            let sh = ((src_frame.inverse() * src_rest[sp]).y - src_lowest_y).max(0.15);
            let dh = (dst_rest_pos[dp].dot(dst_up) - dst_lowest_up).max(0.15);
            (dh / sh).clamp(0.1, 10.0)
        } else {
            1.0
        };

        // Topologically sort target nodes so parents are always updated before children.
        let topo = topo_order(&target.nodes);
        let mut node_to_bone: Vec<Option<(HumanoidBone, usize)>> = vec![None; target.nodes.len()];
        for &(bone, sj, dj) in &matched {
            node_to_bone[dj] = Some((bone, sj));
        }

        // Reference pelvis position at frame 0 (in meters) for root offset.
        let (f0_pos_raw, _) = self.frame_world(0);
        let src_pelvis_ref = pelvis_pair
            .map(|(sp, _)| {
                let p0 = f0_pos_raw[sp] * self.unit_scale;
                // Keep horizontal origin centered on frame 0 while preserving
                // vertical offset relative to the rest pose.
                Vec3::new(p0.x, src_rest[sp].y, p0.z)
            })
            .unwrap_or(Vec3::ZERO);

        let n_frames = self.num_frames;
        let times: Vec<f32> = (0..n_frames).map(|f| f as f32 * self.frame_time).collect();

        // Storage for generated target channels (flat f32 arrays: 3 floats per translation, 4 per quaternion).
        let mut rot_tracks: HashMap<usize, Vec<f32>> = HashMap::new();
        for &(_, _, dj) in &matched {
            rot_tracks.insert(dj, Vec::with_capacity(n_frames * 4));
        }
        let pelvis_dst = pelvis_pair.map(|(_, dp)| dp);
        let mut pelvis_trans: Vec<f32> = Vec::with_capacity(n_frames * 3);

        let mut posed_rot = vec![Quat::IDENTITY; target.nodes.len()];
        let mut posed_world = vec![Mat4::IDENTITY; target.nodes.len()];
        let mut prev_quats: HashMap<usize, Quat> = HashMap::new();

        for f in 0..n_frames {
            let (src_pos_raw, src_rot) = self.frame_world(f);

            // First compute target local rotations top-down.
            for &ni in &topo {
                let parent = target.nodes[ni].parent;
                let parent_rot = parent.map_or(Quat::IDENTITY, |p| posed_rot[p]);
                let parent_world = parent.map_or(Mat4::IDENTITY, |p| posed_world[p]);

                let local_r = if let Some((bone, sj)) = node_to_bone[ni] {
                    let q_src_in_dst =
                        (src_to_dst * src_rot[sj] * src_to_dst.inverse()).normalize();
                    let q_world =
                        (q_src_in_dst * bone_align[bone as usize] * dst_rest_rot[ni]).normalize();
                    let mut q_loc = (parent_rot.inverse() * q_world).normalize();
                    if let Some(&prev) = prev_quats.get(&ni) {
                        if q_loc.dot(prev) < 0.0 {
                            q_loc = -q_loc;
                        }
                    }
                    prev_quats.insert(ni, q_loc);
                    rot_tracks
                        .get_mut(&ni)
                        .expect("registered bone track")
                        .extend_from_slice(&[q_loc.x, q_loc.y, q_loc.z, q_loc.w]);
                    q_loc
                } else {
                    target.nodes[ni].r
                };

                let mut local_t = target.nodes[ni].t;
                if Some(ni) == pelvis_dst {
                    if let Some((sp, dp)) = pelvis_pair {
                        let dp_src = src_pos_raw[sp] * self.unit_scale - src_pelvis_ref;
                        let dp_dst = src_to_dst * (dp_src * hip_scale);
                        let target_pelvis_world = dst_rest_pos[dp] + dp_dst;
                        local_t = parent_world.inverse().transform_point3(target_pelvis_world);
                    }
                }

                posed_rot[ni] = (parent_rot * local_r).normalize();
                posed_world[ni] = parent_world
                    * Mat4::from_scale_rotation_translation(target.nodes[ni].s, local_r, local_t);

                if Some(ni) == pelvis_dst {
                    pelvis_trans.extend_from_slice(&[local_t.x, local_t.y, local_t.z]);
                }
            }

            // Optional ground contact: keep the lower foot exactly as high above the
            // rest floor as the source's lower foot (scaled), so differing pelvis
            // pivots and leg proportions neither sink nor float a planted foot, and
            // never let a foot sink below the floor.
            if plant_feet && pelvis_trans.len() >= 3 {
                if let Some(dp) = pelvis_dst {
                    let mut foot_min_up = f32::INFINITY;
                    for foot_bone in [HumanoidBone::LFoot, HumanoidBone::RFoot] {
                        if let Some(fi) = dst_bones.get(foot_bone) {
                            let rest_foot_up = dst_rest_pos[fi].dot(dst_up);
                            let posed_foot_up = posed_world[fi].w_axis.truncate().dot(dst_up);
                            // Foot offset above sole in rest pose.
                            let sole_offset = (rest_foot_up - dst_lowest_up).max(0.0);
                            foot_min_up = foot_min_up.min(posed_foot_up - sole_offset);
                        }
                    }
                    let src_inv = src_frame.inverse();
                    let src_clearance = [HumanoidBone::LFoot, HumanoidBone::RFoot]
                        .into_iter()
                        .filter_map(|b| src_bones[b as usize])
                        .map(|sj| {
                            (src_inv * (src_pos_raw[sj] * self.unit_scale)).y
                                - (src_inv * src_rest[sj]).y
                        })
                        .fold(f32::INFINITY, f32::min);
                    let ground = if src_clearance.is_finite() {
                        dst_lowest_up + src_clearance.max(0.0) * hip_scale
                    } else {
                        dst_lowest_up.max(foot_min_up)
                    };
                    if foot_min_up.is_finite() && (foot_min_up - ground).abs() > 1e-5 {
                        let lift = (ground - foot_min_up) * dst_up;
                        let parent_world = target.nodes[dp]
                            .parent
                            .map_or(Mat4::IDENTITY, |p| posed_world[p]);
                        let lifted_world = posed_world[dp].w_axis.truncate() + lift;
                        let lifted_local = parent_world.inverse().transform_point3(lifted_world);
                        let base = pelvis_trans.len() - 3;
                        pelvis_trans[base] = lifted_local.x;
                        pelvis_trans[base + 1] = lifted_local.y;
                        pelvis_trans[base + 2] = lifted_local.z;
                    }
                }
            }
        }

        // Build Motion `Clip`.
        let mut channels = Vec::with_capacity(rot_tracks.len() + usize::from(pelvis_dst.is_some()));
        if !pelvis_trans.is_empty() {
            if let Some(dp) = pelvis_dst {
                channels.push(Channel {
                    node: dp,
                    path: 0,
                    width: 0,
                    interp: 0,
                    times: times.clone(),
                    values: pelvis_trans,
                });
            }
        }
        // Deterministic node ordering.
        let mut rot_entries: Vec<(usize, Vec<f32>)> = rot_tracks.into_iter().collect();
        rot_entries.sort_by_key(|(ni, _)| *ni);
        for (ni, values) in rot_entries {
            channels.push(Channel {
                node: ni,
                path: 1,
                width: 0,
                interp: 0,
                times: times.clone(),
                values,
            });
        }

        let clip = Clip {
            name: clip_name.to_owned(),
            duration: self.duration(),
            channels,
            travel: Vec3::ZERO,
        };
        let idx = target.clips.len();
        target.clips.push(clip);
        Some(idx)
    }
}

/// Write a local `(translation, rotation)` back into a BVH frame row respecting
/// the joint's declared channel order.
fn write_local_to_row(row: &mut [f32], joint: &BvhJoint, t: Vec3, q: Quat) {
    let mut rot_order = Vec::with_capacity(3);
    for &ch in &joint.channels {
        match ch {
            BvhChannel::Xrot => rot_order.push('x'),
            BvhChannel::Yrot => rot_order.push('y'),
            BvhChannel::Zrot => rot_order.push('z'),
            _ => {}
        }
    }
    let (ax, ay, az) = quat_to_bvh_euler(q, &rot_order);
    let mut rot_i = 0usize;
    for (k, &ch) in joint.channels.iter().enumerate() {
        let val = match ch {
            BvhChannel::Xpos => t.x,
            BvhChannel::Ypos => t.y,
            BvhChannel::Zpos => t.z,
            BvhChannel::Xrot | BvhChannel::Yrot | BvhChannel::Zrot => {
                let v = match rot_i {
                    0 => ax,
                    1 => ay,
                    _ => az,
                };
                rot_i += 1;
                v.to_degrees()
            }
        };
        row[joint.channel_start + k] = val;
    }
}

/// Decompose a quaternion into intrinsic Euler angles matching a 3-axis BVH order.
fn quat_to_bvh_euler(q: Quat, order: &[char]) -> (f32, f32, f32) {
    let e = match order {
        ['z', 'x', 'y'] => glam::EulerRot::ZXY,
        ['z', 'y', 'x'] => glam::EulerRot::ZYX,
        ['y', 'x', 'z'] => glam::EulerRot::YXZ,
        ['y', 'z', 'x'] => glam::EulerRot::YZX,
        ['x', 'y', 'z'] => glam::EulerRot::XYZ,
        ['x', 'z', 'y'] => glam::EulerRot::XZY,
        _ => glam::EulerRot::ZXY,
    };
    q.to_euler(e)
}

/// Compute a right-handed orthonormal character frame `(X = left, Y = up, Z = forward)`
/// from a skeleton's rest joint positions.
fn character_frame_from_positions(
    pos: &[Vec3],
    bones: &[Option<usize>; HumanoidBone::COUNT],
) -> Quat {
    // Up axis: pelvis -> head (or chest/neck), fallback +Y.
    let pelvis_p = bones[HumanoidBone::Pelvis as usize].map(|i| pos[i]);
    let upper_p = bones[HumanoidBone::Head as usize]
        .or(bones[HumanoidBone::Neck as usize])
        .or(bones[HumanoidBone::Chest as usize])
        .or(bones[HumanoidBone::Spine as usize])
        .map(|i| pos[i]);
    let mut up = match (pelvis_p, upper_p) {
        (Some(p), Some(u)) if (u - p).length_squared() > 1e-4 => (u - p).normalize(),
        _ => Vec3::Y,
    };
    // glTF and BVH are Y-up. A stooped rest posture (head a few degrees forward of
    // the pelvis) must not tilt the whole retargeted pose, or feet placed away from
    // the pelvis sink into / float off the floor. Per-bone alignment absorbs the stoop.
    if up.dot(Vec3::Y) > 0.906 {
        up = Vec3::Y;
    }

    // Lateral axis: right -> left (shoulders or thighs), fallback +X.
    let left_p = bones[HumanoidBone::LUpperArm as usize]
        .or(bones[HumanoidBone::LThigh as usize])
        .or(bones[HumanoidBone::LShoulder as usize])
        .map(|i| pos[i]);
    let right_p = bones[HumanoidBone::RUpperArm as usize]
        .or(bones[HumanoidBone::RThigh as usize])
        .or(bones[HumanoidBone::RShoulder as usize])
        .map(|i| pos[i]);
    let mut left = match (left_p, right_p) {
        (Some(l), Some(r)) if (l - r).length_squared() > 1e-4 => (l - r).normalize(),
        _ => Vec3::X,
    };
    // Gram-Schmidt orthogonalize left against up.
    left = (left - up * left.dot(up)).normalize_or(Vec3::X);
    // In a standard facing-+Z character, Left = +X, Up = +Y, Forward = Left × Up? No:
    // +X × +Y = +Z! Verify: right-handed basis (X = +Left, Y = +Up, Z = +Forward):
    // Wait: when character faces +Z with head at +Y, character's LEFT arm is at +X!
    // Check: (+X).cross(+Y) = +Z (Forward)!
    let forward = left.cross(up).normalize_or(Vec3::Z);
    let ortho_left = up.cross(forward).normalize_or(Vec3::X);
    Quat::from_mat3(&Mat3::from_cols(ortho_left, up, forward)).normalize()
}

fn bvh_bone_dir(
    clip: &BvhClip,
    rest: &[Vec3],
    bones: &[Option<usize>; HumanoidBone::COUNT],
    bone: HumanoidBone,
    idx: usize,
) -> Option<Vec3> {
    if let Some(ci) = bone.aim_child().and_then(|c| bones[c as usize]) {
        let d = rest[ci] - rest[idx];
        if d.length_squared() > 1e-6 {
            return Some(d.normalize());
        }
    }
    // Fallback to direct BVH child or End Site offset.
    if let Some(ci) = clip.joints.iter().position(|j| j.parent == Some(idx)) {
        let d = rest[ci] - rest[idx];
        if d.length_squared() > 1e-6 {
            return Some(d.normalize());
        }
    }
    if let Some(end) = clip.joints[idx].end_offset {
        if end.length_squared() > 1e-6 {
            return Some(end.normalize());
        }
    }
    None
}

fn model_bone_dir(
    nodes: &[Joint],
    rest_pos: &[Vec3],
    centroids: &[Option<Vec3>],
    bones: &HumanoidBones,
    bone: HumanoidBone,
    idx: usize,
) -> Option<Vec3> {
    if let Some(ci) = bone.aim_child().and_then(|c| bones.get(c)) {
        let d = rest_pos[ci] - rest_pos[idx];
        if d.length_squared() > 1e-6 {
            return Some(d.normalize());
        }
    }
    // Direct child joint.
    let mut sum = Vec3::ZERO;
    let mut count = 0u32;
    for (i, n) in nodes.iter().enumerate() {
        if n.parent == Some(idx) {
            let d = rest_pos[i] - rest_pos[idx];
            if d.length_squared() > 1e-6 {
                sum += d;
                count += 1;
            }
        }
    }
    if count > 0 && sum.length_squared() > 1e-6 {
        return Some(sum.normalize());
    }
    if let Some(c) = centroids.get(idx).and_then(|c| *c) {
        let d = c - rest_pos[idx];
        if d.length_squared() > 1e-6 {
            return Some(d.normalize());
        }
    }
    None
}

fn shortest_arc(from: Vec3, to: Vec3) -> Quat {
    let f = from.normalize_or_zero();
    let t = to.normalize_or_zero();
    if f.length_squared() < 0.5 || t.length_squared() < 0.5 {
        return Quat::IDENTITY;
    }
    let dot = f.dot(t).clamp(-1.0, 1.0);
    if dot > 0.9999 {
        return Quat::IDENTITY;
    }
    if dot < -0.9999 {
        let axis = f.any_orthonormal_vector();
        return Quat::from_axis_angle(axis, std::f32::consts::PI);
    }
    Quat::from_rotation_arc(f, t)
}

fn quat_from_mat4(m: Mat4) -> Quat {
    let (_, r, _) = m.to_scale_rotation_translation();
    r.normalize()
}

fn topo_order(nodes: &[Joint]) -> Vec<usize> {
    let n = nodes.len();
    let mut state = vec![0u8; n];
    let mut out = Vec::with_capacity(n);

    fn visit(i: usize, nodes: &[Joint], state: &mut [u8], out: &mut Vec<usize>) {
        if state[i] != 0 {
            return;
        }
        state[i] = 1;
        if let Some(p) = nodes[i].parent {
            if p < nodes.len() && p != i {
                visit(p, nodes, state, out);
            }
        }
        state[i] = 2;
        out.push(i);
    }

    for i in 0..n {
        visit(i, nodes, &mut state, &mut out);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const MINI_BVH: &str = r#"HIERARCHY
ROOT Hips
{
    OFFSET 0.00 95.00 0.00
    CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
    JOINT Spine
    {
        OFFSET 0.00 15.00 0.00
        CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT Chest
        {
            OFFSET 0.00 20.00 0.00
            CHANNELS 3 Zrotation Xrotation Yrotation
            JOINT Neck
            {
                OFFSET 0.00 15.00 0.00
                CHANNELS 3 Zrotation Xrotation Yrotation
                JOINT Head
                {
                    OFFSET 0.00 12.00 0.00
                    CHANNELS 3 Zrotation Xrotation Yrotation
                    End Site
                    {
                        OFFSET 0.00 15.00 0.00
                    }
                }
            }
            JOINT LeftArm
            {
                OFFSET 18.00 10.00 0.00
                CHANNELS 3 Zrotation Xrotation Yrotation
                JOINT LeftForeArm
                {
                    OFFSET 28.00 0.00 0.00
                    CHANNELS 3 Zrotation Xrotation Yrotation
                    JOINT LeftHand
                    {
                        OFFSET 25.00 0.00 0.00
                        CHANNELS 3 Zrotation Xrotation Yrotation
                        End Site
                        {
                            OFFSET 10.00 0.00 0.00
                        }
                    }
                }
            }
            JOINT RightArm
            {
                OFFSET -18.00 10.00 0.00
                CHANNELS 3 Zrotation Xrotation Yrotation
                JOINT RightForeArm
                {
                    OFFSET -28.00 0.00 0.00
                    CHANNELS 3 Zrotation Xrotation Yrotation
                    JOINT RightHand
                    {
                        OFFSET -25.00 0.00 0.00
                        CHANNELS 3 Zrotation Xrotation Yrotation
                        End Site
                        {
                            OFFSET -10.00 0.00 0.00
                        }
                    }
                }
            }
        }
    }
    JOINT LeftUpLeg
    {
        OFFSET 10.00 -5.00 0.00
        CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT LeftLeg
        {
            OFFSET 0.00 -44.00 0.00
            CHANNELS 3 Zrotation Xrotation Yrotation
            JOINT LeftFoot
            {
                OFFSET 0.00 -42.00 0.00
                CHANNELS 3 Zrotation Xrotation Yrotation
                End Site
                {
                    OFFSET 0.00 -4.00 12.00
                }
            }
        }
    }
    JOINT RightUpLeg
    {
        OFFSET -10.00 -5.00 0.00
        CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT RightLeg
        {
            OFFSET 0.00 -44.00 0.00
            CHANNELS 3 Zrotation Xrotation Yrotation
            JOINT RightFoot
            {
                OFFSET 0.00 -42.00 0.00
                CHANNELS 3 Zrotation Xrotation Yrotation
                End Site
                {
                    OFFSET 0.00 -4.00 12.00
                }
            }
        }
    }
}
MOTION
Frames: 3
Frame Time: 0.0333333
0 95 0 0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  0 0 0
5 96 10 0 5 10  0 2 0  0 4 0  0 -2 0  0 0 0  20 15 0  0 30 0  0 0 0  -10 -5 0  0 10 0  0 0 0  0 -25 0  0 35 0  0 -10 0  0 15 0  0 10 0  0 0 0
10 94 20 0 8 15  0 4 0  0 6 0  0 -4 0  0 0 0  40 25 0  0 60 0  0 0 0  -20 -10 0  0 20 0  0 0 0  0 -35 0  0 50 0  0 -15 0  0 25 0  0 15 0  0 0 0
"#;

    #[test]
    fn maps_mixamo_rigify_vrm_ue_cmu_aliases() {
        // Mixamo
        assert_eq!(map_bone_name("mixamorig:Hips"), Some(HumanoidBone::Pelvis));
        assert_eq!(map_bone_name("mixamorig:Spine2"), Some(HumanoidBone::Chest));
        assert_eq!(
            map_bone_name("mixamorig:LeftArm"),
            Some(HumanoidBone::LUpperArm)
        );
        assert_eq!(
            map_bone_name("mixamorig:RightForeArm"),
            Some(HumanoidBone::RForearm)
        );
        assert_eq!(
            map_bone_name("mixamorig:LeftUpLeg"),
            Some(HumanoidBone::LThigh)
        );
        assert_eq!(
            map_bone_name("mixamorig:LeftLeg"),
            Some(HumanoidBone::LShin)
        );

        // Rigify
        assert_eq!(map_bone_name("DEF-hips"), Some(HumanoidBone::Pelvis));
        assert_eq!(map_bone_name("DEF-spine.001"), Some(HumanoidBone::Spine));
        assert_eq!(map_bone_name("DEF-spine.003"), Some(HumanoidBone::Chest));
        assert_eq!(map_bone_name("DEF-spine.004"), Some(HumanoidBone::Neck));
        assert_eq!(map_bone_name("DEF-spine.006"), Some(HumanoidBone::Head));
        assert_eq!(
            map_bone_name("DEF-upper_arm.L"),
            Some(HumanoidBone::LUpperArm)
        );
        assert_eq!(map_bone_name("DEF-forearm.R"), Some(HumanoidBone::RForearm));
        assert_eq!(map_bone_name("DEF-thigh.L"), Some(HumanoidBone::LThigh));
        assert_eq!(map_bone_name("DEF-shin.R"), Some(HumanoidBone::RShin));
        // Rigify twist subdivision must be rejected.
        assert_eq!(map_bone_name("DEF-upper_arm.L.001"), None);

        // VRM
        assert_eq!(map_bone_name("J_Bip_C_Hips"), Some(HumanoidBone::Pelvis));
        assert_eq!(
            map_bone_name("J_Bip_C_UpperChest"),
            Some(HumanoidBone::Chest)
        );
        assert_eq!(
            map_bone_name("J_Bip_L_UpperArm"),
            Some(HumanoidBone::LUpperArm)
        );
        assert_eq!(map_bone_name("J_Bip_R_LowerLeg"), Some(HumanoidBone::RShin));
        assert_eq!(map_bone_name("leftUpperLeg"), Some(HumanoidBone::LThigh));

        // Unreal Engine / Quaternius UAL
        assert_eq!(map_bone_name("pelvis"), Some(HumanoidBone::Pelvis));
        assert_eq!(map_bone_name("spine_01"), Some(HumanoidBone::Spine));
        assert_eq!(map_bone_name("spine_03"), Some(HumanoidBone::Chest));
        assert_eq!(map_bone_name("clavicle_l"), Some(HumanoidBone::LShoulder));
        assert_eq!(map_bone_name("upperarm_r"), Some(HumanoidBone::RUpperArm));
        assert_eq!(map_bone_name("lowerarm_l"), Some(HumanoidBone::LForearm));
        assert_eq!(map_bone_name("calf_r"), Some(HumanoidBone::RShin));
        assert_eq!(map_bone_name("ball_l"), None);

        // CMU BVH
        assert_eq!(map_bone_name("LowerBack"), Some(HumanoidBone::Spine));
        assert_eq!(map_bone_name("Thorax"), Some(HumanoidBone::Chest));
        assert_eq!(map_bone_name("LHipJoint"), None);
        assert_eq!(map_bone_name("LFemur"), Some(HumanoidBone::LThigh));
        assert_eq!(map_bone_name("LTibia"), Some(HumanoidBone::LShin));
        assert_eq!(map_bone_name("RHumerus"), Some(HumanoidBone::RUpperArm));
        assert_eq!(map_bone_name("RRadius"), Some(HumanoidBone::RForearm));
    }

    #[test]
    fn parses_bvh_normalizes_units_and_mirrors() {
        let clip = parse_bvh(MINI_BVH).expect("parse mini bvh");
        assert_eq!(clip.num_frames, 3);
        assert_eq!(clip.joints.len(), 17);
        assert_eq!(clip.total_channels, 54);
        // Centimeter offsets (leg drop ~91 cm) normalize near 0.01.
        assert!(
            (clip.unit_scale - 0.01).abs() < 0.002,
            "unit_scale={}",
            clip.unit_scale
        );

        let bones = clip.bone_map();
        assert!(bones[HumanoidBone::Pelvis as usize].is_some());
        assert!(bones[HumanoidBone::LUpperArm as usize].is_some());
        assert!(bones[HumanoidBone::RFoot as usize].is_some());

        let mir = clip.mirrored();
        let (orig_p, _) = clip.frame_world(2);
        let (mir_p, _) = mir.frame_world(2);
        assert!(
            (orig_p[0].x + mir_p[0].x).abs() < 1e-3,
            "root x should mirror: orig={} mir={}",
            orig_p[0].x,
            mir_p[0].x
        );
        assert!((orig_p[0].z - mir_p[0].z).abs() < 1e-3);
    }

    #[test]
    fn retargets_bvh_onto_shipped_cc0_mannequins() {
        let clip = parse_bvh(MINI_BVH).expect("parse mini bvh");
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../examples/assets/characters");
        for file in ["mannequin.glb", "mannequin-f.glb"] {
            let path = root.join(file);
            let bytes = std::fs::read(&path).expect("read shipped cc0 mannequin");
            let mut model =
                Model::parse(&bytes, &mut |_| Err("external".into())).expect("parse glb");
            let bones = detect_humanoid_bones(&model, &[]);
            assert!(
                bones.count() >= 15,
                "{file}: expected >= 15 humanoid bones, got {}",
                bones.count()
            );

            let clip_idx = clip
                .retarget_onto(&mut model, "bvh:test", &[], true)
                .expect("retarget onto mannequin");
            assert_eq!(model.clip(Some("bvh:test")), Some(clip_idx));
            assert!(model.clip_duration(clip_idx) > 0.05);

            // Pose at frame 0 and frame 2 and verify finite non-trivial motion.
            let mut pose0 = Vec::new();
            let mut pose2 = Vec::new();
            model.local_pose(clip_idx, 0.0, &mut pose0);
            model.local_pose(clip_idx, model.clip_duration(clip_idx), &mut pose2);
            let w0 = world_from(&pose0);
            let w2 = world_from(&pose2);
            let lhand = bones.get(HumanoidBone::LHand).expect("lhand");
            let delta = (w2[lhand].w_axis.truncate() - w0[lhand].w_axis.truncate()).length();
            assert!(
                delta.is_finite() && delta > 0.05,
                "{file}: expected visible hand motion after BVH retargeting, delta={delta}"
            );
        }
    }

    #[test]
    fn demo_studio_kata_bvh_retargets_cleanly_onto_demo_mannequins() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/assets");
        let bvh = load_bvh_file(&root.join("mocap/studio-kata.bvh")).expect("load studio-kata.bvh");
        assert_eq!(bvh.num_frames, 180);
        assert!((bvh.duration() - 6.0).abs() < 0.05);
        assert!(
            (bvh.unit_scale - 1.0).abs() < 0.05,
            "studio-kata.bvh is authored in meters: unit_scale={}",
            bvh.unit_scale
        );

        let mirrored = bvh.mirrored();
        for (file, clip, name) in [
            (
                "characters/mannequin.glb",
                &bvh,
                "bvh:assets/mocap/studio-kata.bvh",
            ),
            (
                "characters/mannequin-f.glb",
                &mirrored,
                "bvh-mirror:assets/mocap/studio-kata.bvh",
            ),
        ] {
            let bytes = std::fs::read(root.join(file)).expect("read demo mannequin");
            let mut model =
                Model::parse(&bytes, &mut |_| Err("external".into())).expect("parse glb");
            let idx = clip
                .retarget_onto(&mut model, name, &[], true)
                .expect("retarget demo bvh");
            assert!((model.clip_duration(idx) - 6.0).abs() < 0.1);
            let bones = detect_humanoid_bones(&model, &[]);
            let rhand = bones.get(HumanoidBone::RHand).expect("rhand");
            let mut pose_a = Vec::new();
            let mut pose_b = Vec::new();
            model.local_pose(idx, 0.0, &mut pose_a);
            model.local_pose(idx, 1.5, &mut pose_b);
            let wa = world_from(&pose_a);
            let wb = world_from(&pose_b);
            let disp = (wb[rhand].w_axis.truncate() - wa[rhand].w_axis.truncate()).length();
            assert!(
                disp.is_finite() && disp > 0.2,
                "{file}: expected dramatic hand displacement across kata poses, disp={disp}"
            );
        }
    }

    /// Sole height (meters above the rest floor) of the lower foot joint on every
    /// frame, for the source BVH and for the retargeted mannequin.
    fn foot_clearance(
        bvh: &BvhClip,
        model: &Model,
        idx: usize,
        bones: &HumanoidBones,
    ) -> Vec<(f32, f32)> {
        let src = bvh.bone_map();
        let rest_world = world_from(&model.nodes);
        let floor = model.rest_lowest(Vec3::Y).expect("mannequin has vertices");
        let feet = [HumanoidBone::LFoot, HumanoidBone::RFoot];
        let sole = |i: usize| (rest_world[i].w_axis.y - floor).max(0.0);
        let src_rest = bvh.rest_positions();
        let src_sole = |i: usize| src_rest[i].y * bvh.unit_scale;
        let hip_scale = {
            let dp = bones.get(HumanoidBone::Pelvis).expect("pelvis");
            let sp = src[HumanoidBone::Pelvis as usize].expect("bvh pelvis");
            (rest_world[dp].w_axis.y - floor) / (src_rest[sp].y * bvh.unit_scale)
        };
        let mut pose = Vec::new();
        (0..bvh.num_frames)
            .map(|f| {
                let (pos, _) = bvh.frame_world(f);
                let want = feet
                    .iter()
                    .map(|&b| {
                        let j = src[b as usize].expect("bvh foot");
                        (pos[j].y * bvh.unit_scale - src_sole(j)) * hip_scale
                    })
                    .fold(f32::INFINITY, f32::min);
                model.local_pose(idx, f as f32 * bvh.frame_time, &mut pose);
                let world = world_from(&pose);
                let got = feet
                    .iter()
                    .map(|&b| {
                        let n = bones.get(b).expect("mannequin foot");
                        world[n].w_axis.y - floor - sole(n)
                    })
                    .fold(f32::INFINITY, f32::min);
                (want, got)
            })
            .collect()
    }

    #[test]
    fn indian_classical_bvh_clips_stay_grounded_on_demo_mannequins() {
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/assets");
        for (clip_file, glb) in [
            ("mocap/bharatanatyam.bvh", "characters/mannequin-f.glb"),
            ("mocap/kalaripayattu.bvh", "characters/mannequin.glb"),
        ] {
            let bvh = load_bvh_file(&root.join(clip_file)).expect("load bvh");
            assert_eq!(bvh.num_frames, 193, "{clip_file}: 8.0 s @ 24 fps");
            assert!((bvh.duration() - 8.0).abs() < 0.05, "{clip_file}: 8.0 s");
            assert!((bvh.unit_scale - 1.0).abs() < 0.05, "{clip_file}: meters");
            assert_eq!(bvh.bone_map().iter().flatten().count(), HumanoidBone::COUNT);

            let bytes = std::fs::read(root.join(glb)).expect("read mannequin");
            let mut model =
                Model::parse(&bytes, &mut |_| Err("external".into())).expect("parse glb");
            let idx = bvh
                .retarget_onto(&mut model, clip_file, &[], true)
                .expect("retarget");
            let bones = detect_humanoid_bones(&model, &[]);
            let clearance = foot_clearance(&bvh, &model, idx, &bones);
            let mut worst_sink = 0.0f32;
            let mut worst_float = 0.0f32;
            for &(want, got) in &clearance {
                worst_sink = worst_sink.min(got);
                worst_float = worst_float.max(got - want);
            }
            eprintln!(
                "{clip_file} on {glb}: lowest foot sinks {:.1} mm at worst, floats {:.1} mm above the source contact at worst",
                -worst_sink * 1000.0,
                worst_float * 1000.0
            );
            assert!(
                worst_sink > -0.001,
                "{clip_file}: foot sinks into the floor"
            );
            assert!(
                worst_float < 0.005,
                "{clip_file}: foot floats off the floor"
            );
        }
    }
}
