//! Humanoid characters: a canonical bone map found from a skeleton's names
//! and shape, and clip retargeting so any humanoid clip plays on any
//! humanoid rig.
//!
//! Retargeting works in a character frame (right = left hip to right hip
//! reversed, up = hips to head, forward = their cross product) that each
//! rig computes from its own rest pose. Every mapped bone takes the source
//! bone's world rotation relative to its rest, carried into the target's
//! frame, applied over the target's rest after the two rest poses' bone
//! directions are lined up. The hips move by the source's hip offset scaled
//! by the ratio of hip heights. Ground travel over the clip is taken out of
//! the hips and kept on the clip (`travel`), so root motion can either move
//! the node or leave the clip in place. Foot planting finds the frames where
//! a foot rests on the ground and pins it there with two-bone IK on the leg.
//!
//! The result is an ordinary [`Clip`] appended to the target model, baked at
//! 30 frames a second, so playback, crossfades and layers treat it like one
//! of the file's own clips.

use glam::{Mat3, Mat4, Quat, Vec3};
use motion_sdk_spec::humanoid::HUMANOID_BONES;

use crate::model::{world_from, Channel, Clip, Joint, Model};

/// Number of canonical bones ([`HUMANOID_BONES`]).
pub const BONES: usize = HUMANOID_BONES.len();

const HIPS: usize = 0;
const SPINE: [usize; 3] = [1, 2, 3];
const NECK: usize = 4;
const HEAD: usize = 5;
const fn arm(side: usize, k: usize) -> usize {
    6 + side * 4 + k
}
const fn leg(side: usize, k: usize) -> usize {
    14 + side * 4 + k
}
const fn finger(side: usize, f: usize, seg: usize) -> usize {
    22 + side * 15 + f * 3 + seg
}
const SHOULDER: usize = 0;
const UPPER: usize = 1;
const LOWER: usize = 2;
const END: usize = 3;
const THIGH: usize = 0;
const SHIN: usize = 1;
const FOOT: usize = 2;
const TOES: usize = 3;
const MIDDLE: usize = 2;

/// The bundled animation library: a skeleton and its clips (CC0, see
/// `assets/animations/LICENSE.md`).
pub const LIBRARY: &[u8] = include_bytes!("../assets/animations/humanoid-library.glb");

/// Index of a canonical bone name, e.g. `"left_upper_arm"`.
pub fn bone_index(name: &str) -> Option<usize> {
    HUMANOID_BONES.iter().position(|b| *b == name)
}

/// Canonical bones to glTF nodes of one model.
#[derive(Debug, Clone, PartialEq)]
pub struct BoneMap {
    pub nodes: [Option<usize>; BONES],
    /// Every spine node from hips (exclusive) up to the neck or head
    /// (exclusive), bottom first: what `spine`, `chest` and `upper_chest`
    /// sample from when two rigs have different spine lengths.
    pub spine: Vec<usize>,
}

impl BoneMap {
    /// The node of canonical bone `bone`.
    pub fn get(&self, bone: usize) -> Option<usize> {
        self.nodes.get(bone).copied().flatten()
    }

    /// Whether the map has enough of a body to retarget onto: hips, head
    /// and at least the legs or the arms.
    pub fn is_humanoid(&self) -> bool {
        let both = |f: fn(usize, usize) -> usize, k| {
            self.get(f(0, k)).is_some() && self.get(f(1, k)).is_some()
        };
        self.get(HIPS).is_some()
            && self.get(HEAD).is_some()
            && (both(leg, THIGH) || both(arm, UPPER))
    }

    /// Finds the bones of `model` from common naming conventions (sided
    /// `_l`/`.L`/`Left` prefixes and suffixes, `upperarm`/`UpArm`/`arm`,
    /// `thigh`/`UpLeg`, numbered spines and fingers, namespaces such as
    /// `rig:`), then fills gaps from the skeleton's shape: hips as the
    /// joint above both legs, the spine as the chain from hips to neck,
    /// shoulders as the joint above an upper arm, and single-bone limbs
    /// (`arm`, `leg`) as upper bones.
    pub fn detect(model: &Model) -> BoneMap {
        detect(&model.nodes)
    }

    /// `detect`, then `overrides` (canonical name to node name) on top. An
    /// override to a node the model doesn't have is ignored.
    pub fn with_overrides<'a>(
        model: &Model,
        overrides: impl IntoIterator<Item = (&'a str, &'a str)>,
    ) -> BoneMap {
        let mut map = BoneMap::detect(model);
        let mut spine_set = false;
        for (bone, node) in overrides {
            if let (Some(b), Some(n)) = (
                bone_index(bone),
                model.nodes.iter().position(|j| j.name == node),
            ) {
                map.nodes[b] = Some(n);
                spine_set |= SPINE.contains(&b);
            }
        }
        if spine_set {
            map.spine = SPINE.iter().filter_map(|&b| map.get(b)).collect();
        }
        map
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Hips,
    Spine,
    UpperChest,
    Neck,
    Head,
    Shoulder,
    UpperArm,
    LowerArm,
    Arm,
    Hand,
    UpperLeg,
    LowerLeg,
    Leg,
    Foot,
    Toes,
    Finger(usize),
}

/// Lowercase words of a joint name, split at separators, case changes and
/// digits, after any `namespace:` or `path|` prefix.
fn words(name: &str) -> Vec<String> {
    let base = name.rsplit([':', '|']).next().unwrap_or(name);
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut prev: Option<char> = None;
    for c in base.chars() {
        if !c.is_alphanumeric() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
            prev = None;
            continue;
        }
        if let Some(p) = prev {
            let split = (c.is_uppercase() && p.is_lowercase())
                || (c.is_ascii_digit() != p.is_ascii_digit());
            if split && !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        }
        cur.extend(c.to_lowercase());
        prev = Some(c);
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

const SKIP: [&str; 31] = [
    "end",
    "leaf",
    "nub",
    "tip",
    "top",
    "twist",
    "roll",
    "ik",
    "fk",
    "pole",
    "target",
    "helper",
    "socket",
    "attach",
    "weapon",
    "prop",
    "jiggle",
    "corrective",
    "ctrl",
    "control",
    "eye",
    "jaw",
    "tongue",
    "hair",
    "breast",
    "tail",
    "cape",
    "skirt",
    "metacarpal",
    "carpal",
    "mesh",
];

fn classify(name: &str) -> Option<(Option<usize>, Kind)> {
    let mut w = words(name);
    if w.iter().any(|t| SKIP.contains(&t.as_str())) {
        return None;
    }
    let side = if let Some(i) = w
        .iter()
        .position(|t| matches!(t.as_str(), "left" | "l" | "lt" | "lf"))
    {
        w.remove(i);
        Some(0)
    } else if let Some(i) = w
        .iter()
        .position(|t| matches!(t.as_str(), "right" | "r" | "rt" | "rg"))
    {
        w.remove(i);
        Some(1)
    } else {
        None
    };
    w.retain(|t| !t.chars().all(|c| c.is_ascii_digit()));
    let has = |t: &str| w.iter().any(|x| x == t);
    let key: String = w.concat();
    let any = |ks: &[&str]| ks.iter().any(|k| key.contains(k));
    let fingers = ["thumb", "index", "middle", "ring", "pinky", "little"];
    if let Some(f) = fingers.iter().position(|f| has(f)) {
        return side.map(|s| (Some(s), Kind::Finger(f.min(4))));
    }
    let kind = if any(&["hand", "wrist", "palm"]) {
        Kind::Hand
    } else if any(&["forearm", "lowerarm", "loarm", "elbow"]) {
        Kind::LowerArm
    } else if any(&["upperarm", "uparm"]) {
        Kind::UpperArm
    } else if any(&["shoulder", "clavicle", "collar", "clav"]) {
        Kind::Shoulder
    } else if has("arm") || key == "arm" {
        Kind::Arm
    } else if any(&["toe", "ball"]) {
        Kind::Toes
    } else if any(&["foot", "ankle"]) {
        Kind::Foot
    } else if any(&["calf", "shin", "lowerleg", "loleg", "knee", "crus"]) {
        Kind::LowerLeg
    } else if any(&["thigh", "upleg", "upperleg", "femur"]) {
        Kind::UpperLeg
    } else if has("leg") || key == "leg" {
        Kind::Leg
    } else if any(&["hip", "pelvis"]) {
        if side.is_some() {
            Kind::UpperLeg
        } else {
            Kind::Hips
        }
    } else if any(&["head"]) {
        Kind::Head
    } else if any(&["neck"]) {
        Kind::Neck
    } else if any(&["upperchest"]) {
        Kind::UpperChest
    } else if any(&[
        "spine", "chest", "torso", "abdomen", "belly", "waist", "body",
    ]) {
        Kind::Spine
    } else {
        return None;
    };
    let sided = !matches!(
        kind,
        Kind::Hips | Kind::Spine | Kind::UpperChest | Kind::Neck | Kind::Head
    );
    match (sided, side) {
        (true, None) => None,
        (false, Some(_)) => None,
        _ => Some((side, kind)),
    }
}

fn depth(nodes: &[Joint], mut i: usize) -> usize {
    let mut d = 0;
    while let Some(p) = nodes[i].parent {
        d += 1;
        i = p;
        if d > nodes.len() {
            break;
        }
    }
    d
}

fn ancestors(nodes: &[Joint], i: usize) -> Vec<usize> {
    let mut out = Vec::new();
    let mut c = nodes[i].parent;
    while let Some(p) = c {
        if out.len() > nodes.len() {
            break;
        }
        out.push(p);
        c = nodes[p].parent;
    }
    out
}

fn is_under(nodes: &[Joint], i: usize, above: usize) -> bool {
    ancestors(nodes, i).contains(&above)
}

fn detect(nodes: &[Joint]) -> BoneMap {
    let mut found: Vec<(usize, Option<usize>, Kind)> = Vec::new();
    for (i, j) in nodes.iter().enumerate() {
        if let Some((side, kind)) = classify(&j.name) {
            found.push((i, side, kind));
        }
    }
    found.sort_by_key(|f| (depth(nodes, f.0), f.0));
    let first = |side: Option<usize>, kind: Kind| {
        found
            .iter()
            .find(|f| f.1 == side && f.2 == kind)
            .map(|f| f.0)
    };
    let mut map = BoneMap {
        nodes: [None; BONES],
        spine: Vec::new(),
    };
    for s in 0..2 {
        let side = Some(s);
        let mut upper = first(side, Kind::UpperArm);
        let mut lower = first(side, Kind::LowerArm);
        let plain: Vec<usize> = found
            .iter()
            .filter(|f| f.1 == side && f.2 == Kind::Arm)
            .map(|f| f.0)
            .collect();
        for p in plain {
            if upper.is_none() {
                upper = Some(p);
            } else if lower.is_none() && upper.is_some_and(|u| is_under(nodes, p, u)) {
                lower = Some(p);
            }
        }
        let hand = first(side, Kind::Hand);
        let shoulder = first(side, Kind::Shoulder);
        map.nodes[arm(s, SHOULDER)] = shoulder;
        map.nodes[arm(s, UPPER)] = upper;
        map.nodes[arm(s, LOWER)] = lower;
        map.nodes[arm(s, END)] = hand;

        let mut upper = first(side, Kind::UpperLeg);
        let mut lower = first(side, Kind::LowerLeg);
        let plain: Vec<usize> = found
            .iter()
            .filter(|f| f.1 == side && f.2 == Kind::Leg)
            .map(|f| f.0)
            .collect();
        for p in plain {
            if upper.is_none() {
                upper = Some(p);
            } else if lower.is_none() && upper.is_some_and(|u| is_under(nodes, p, u)) {
                lower = Some(p);
            }
        }
        map.nodes[leg(s, THIGH)] = upper;
        map.nodes[leg(s, SHIN)] = lower;
        map.nodes[leg(s, FOOT)] = first(side, Kind::Foot);
        map.nodes[leg(s, TOES)] = first(side, Kind::Toes);

        for f in 0..5 {
            let segs: Vec<usize> = found
                .iter()
                .filter(|x| x.1 == side && x.2 == Kind::Finger(f))
                .map(|x| x.0)
                .take(3)
                .collect();
            for (k, n) in segs.into_iter().enumerate() {
                map.nodes[finger(s, f, k)] = Some(n);
            }
        }
    }
    map.nodes[HEAD] = first(None, Kind::Head);
    map.nodes[NECK] = first(None, Kind::Neck);
    map.nodes[HIPS] = first(None, Kind::Hips);
    // Hips: the deepest joint above both legs, when no name says so (or
    // the named one isn't above them).
    if let (Some(l), Some(r)) = (map.get(leg(0, THIGH)), map.get(leg(1, THIGH))) {
        let la = ancestors(nodes, l);
        let common = ancestors(nodes, r).into_iter().find(|a| la.contains(a));
        if map
            .get(HIPS)
            .is_none_or(|h| !(is_under(nodes, l, h) && is_under(nodes, r, h)))
        {
            map.nodes[HIPS] = common;
        }
    }
    let top = map.get(NECK).or(map.get(HEAD));
    if let (Some(hips), Some(top)) = (map.get(HIPS), top) {
        let up = ancestors(nodes, top);
        if let Some(k) = up.iter().position(|&a| a == hips) {
            map.spine = up[..k].iter().rev().copied().collect();
        }
    }
    if map.spine.is_empty() {
        map.spine = found
            .iter()
            .filter(|f| matches!(f.2, Kind::Spine | Kind::UpperChest))
            .map(|f| f.0)
            .collect();
    }
    if map.get(NECK).is_none() {
        if let Some(h) = map.get(HEAD) {
            let named = |n: usize| {
                found
                    .iter()
                    .any(|f| f.0 == n && matches!(f.2, Kind::Spine | Kind::UpperChest))
            };
            if map.spine.len() >= 2
                && map.spine.last() == nodes[h].parent.as_ref()
                && !named(nodes[h].parent.unwrap())
            {
                map.nodes[NECK] = map.spine.pop();
            }
        }
    }
    let n = map.spine.len();
    let picks: &[usize] = match n {
        0 => &[],
        1 => &[0],
        2 => &[0, 1],
        _ => &[0, n / 2, n - 1],
    };
    let slots: &[usize] = if picks.len() == 2 {
        &[SPINE[0], SPINE[1]]
    } else {
        &SPINE
    };
    for (&k, &slot) in picks.iter().zip(slots) {
        map.nodes[slot] = Some(map.spine[k]);
    }
    for s in 0..2 {
        if map.get(arm(s, SHOULDER)).is_none() {
            if let Some(p) = map.get(arm(s, UPPER)).and_then(|u| nodes[u].parent) {
                let taken = map.spine.contains(&p)
                    || [map.get(HIPS), map.get(NECK), map.get(HEAD)].contains(&Some(p));
                if !taken {
                    map.nodes[arm(s, SHOULDER)] = Some(p);
                }
            }
        }
    }
    map
}

/// One rig's rest pose, as retargeting reads it.
struct Rig<'a> {
    map: &'a BoneMap,
    world: Vec<Mat4>,
    centroid: Vec<Option<Vec3>>,
    /// Character frame (columns left, up, forward) to model space.
    frame: Quat,
    up: Vec3,
    /// Height of the hips over the lowest foot joint, along `up`.
    hip_height: f32,
}

fn pos(m: &Mat4) -> Vec3 {
    m.w_axis.truncate()
}

fn rot(m: &Mat4) -> Quat {
    let (_, r, _) = m.to_scale_rotation_translation();
    r.normalize()
}

impl<'a> Rig<'a> {
    fn new(model: &'a Model, map: &'a BoneMap) -> Self {
        let world = world_from(&model.nodes);
        let p = |b: usize| map.get(b).map(|n| pos(&world[n]));
        let lateral = match (
            p(leg(0, THIGH)),
            p(leg(1, THIGH)),
            p(arm(0, UPPER)),
            p(arm(1, UPPER)),
        ) {
            (Some(l), Some(r), _, _) => l - r,
            (_, _, Some(l), Some(r)) => l - r,
            _ => Vec3::X,
        };
        let hips = p(HIPS).unwrap_or(Vec3::ZERO);
        let head = p(HEAD).or(p(NECK)).unwrap_or(hips + Vec3::Y);
        // Characters stand on a model axis: snap up to the nearest one so
        // a leaning rest pose doesn't tilt the ground.
        let spine = (head - hips).normalize_or(Vec3::Y);
        let up = [
            Vec3::X,
            Vec3::Y,
            Vec3::Z,
            Vec3::NEG_X,
            Vec3::NEG_Y,
            Vec3::NEG_Z,
        ]
        .into_iter()
        .max_by(|a, b| a.dot(spine).total_cmp(&b.dot(spine)))
        .unwrap_or(Vec3::Y);
        let left = (lateral - up * lateral.dot(up)).normalize_or(Vec3::X);
        let forward = left.cross(up).normalize_or(Vec3::Z);
        let frame = Quat::from_mat3(&Mat3::from_cols(left, up, forward)).normalize();
        let feet = (0..2)
            .flat_map(|s| [p(leg(s, FOOT)), p(leg(s, TOES))])
            .flatten()
            .map(|q| q.dot(up))
            .reduce(f32::min);
        let ground = feet.or_else(|| model.rest_lowest(up)).unwrap_or(0.0);
        let legs: Vec<f32> = (0..2)
            .filter_map(|s| p(leg(s, THIGH)))
            .map(|q| q.dot(up))
            .collect();
        let top = if legs.is_empty() {
            hips.dot(up)
        } else {
            legs.iter().sum::<f32>() / legs.len() as f32
        };
        let hip_height = top - ground;
        Rig {
            map,
            world,
            centroid: model.joint_centroids(),
            frame,
            up,
            hip_height,
        }
    }

    /// Model-space direction from node `n` to the rest-pose vertices it
    /// moves (a bone with no child joint to point at).
    fn centroid_dir(&self, n: usize) -> Option<Vec3> {
        let d = self.centroid.get(n).copied().flatten()? - pos(&self.world[n]);
        (d.length() > 1e-5).then_some(d)
    }
}

/// Options for [`retarget`].
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Options {
    /// Pin each foot to the ground while it is planted.
    pub plant_feet: bool,
    /// A source clip whose first frame is the source's neutral standing
    /// pose. Head and neck turn relative to it rather than to the bind
    /// pose, so a target whose rest pose looks straight ahead keeps doing
    /// so where the source holds its usual head carriage.
    pub neutral: Option<usize>,
}

/// One target bone and the source bone it follows.
struct Pair {
    src: usize,
    dst: usize,
    /// Rest alignment: turns the target bone's rest direction onto the
    /// source's (carried into the target frame).
    align: Quat,
    /// The source bone's world rotation the clip's turns are measured from.
    rest: Quat,
    /// The source node the bone's direction points at, and the rest
    /// direction to it.
    span: Option<(usize, Vec3)>,
}

/// Limb chains, root to tip, and the end each one reaches for (foot,
/// hand) when the target has fewer bones than the source.
fn chains() -> Vec<(Vec<usize>, Option<usize>)> {
    let mut out = vec![(vec![NECK, HEAD], None)];
    for s in 0..2 {
        out.push((
            (0..4)
                .map(|k| arm(s, k))
                .chain([finger(s, MIDDLE, 0)])
                .collect(),
            Some(END),
        ));
        out.push(((0..4).map(|k| leg(s, k)).collect(), Some(FOOT)));
        for f in 0..5 {
            out.push(((0..3).map(|k| finger(s, f, k)).collect(), None));
        }
    }
    out
}

const FPS: f32 = 30.0;

impl Model {
    /// Retargets clip `clip` of `src` (bones `src_map`) onto this model
    /// (bones `map`) and adds it as clip `name`. Returns its index; `None`
    /// when either rig isn't humanoid or `src` has no clip `clip`.
    pub fn add_retargeted(
        &mut self,
        map: &BoneMap,
        src: &Model,
        src_map: &BoneMap,
        clip: usize,
        name: &str,
        opts: Options,
    ) -> Option<usize> {
        let baked = retarget(src, src_map, clip, self, map, name, opts)?;
        self.clips.push(baked);
        Some(self.clips.len() - 1)
    }
}

/// Bakes clip `clip` of `src` (bones `sm`) onto `dst` (bones `dm`) as a new
/// clip named `name`. `None` when either rig isn't humanoid or the clip
/// doesn't exist.
pub(crate) fn retarget(
    src: &Model,
    sm: &BoneMap,
    clip: usize,
    dst: &Model,
    dm: &BoneMap,
    name: &str,
    opts: Options,
) -> Option<Clip> {
    if !sm.is_humanoid() || !dm.is_humanoid() {
        return None;
    }
    let duration = src.clips.get(clip)?.duration;
    let rs = Rig::new(src, sm);
    let rt = Rig::new(dst, dm);
    let c = rt.frame * rs.frame.inverse();
    let mut sref = rs.world.clone();
    if let Some(n) = opts.neutral {
        let mut pose = Vec::new();
        src.local_pose(n, 0.0, &mut pose);
        let nw = world_from(&pose);
        for b in [NECK, HEAD] {
            if let Some(i) = sm.get(b) {
                sref[i] = nw[i];
            }
        }
    }
    let head_or_neck = |n: usize| [NECK, HEAD].iter().any(|&b| sm.get(b) == Some(n));

    let mut pairs: Vec<Pair> = Vec::new();
    // Each target bone follows the source over the stretch to the next
    // bone the target has (a one-bone leg follows hip to ankle; a one-bone
    // torso, hips to head), lined up at rest along those stretches.
    let mut add = |dn: usize, sn: usize, dst_to: Option<usize>, src_to: Option<usize>| {
        if pairs.iter().any(|p| p.dst == dn) {
            return;
        }
        let dt = match dst_to {
            Some(t) => Some(pos(&rt.world[t]) - pos(&rt.world[dn])),
            None => rt.centroid_dir(dn),
        };
        let base = if head_or_neck(sn) { &sref } else { &rs.world };
        let span = src_to
            .map(|t| (t, pos(&base[t]) - pos(&base[sn])))
            .filter(|(_, d)| d.length() > 1e-5);
        let align = match (dt, span) {
            (Some(a), Some((_, b))) if a.length() > 1e-5 => {
                Quat::from_rotation_arc(a.normalize(), (c * b).normalize())
            }
            _ => Quat::IDENTITY,
        };
        pairs.push(Pair {
            src: sn,
            dst: dn,
            align,
            rest: rot(&sref[sn]),
            span: span.map(|(t, d)| (t, d.normalize())),
        });
    };
    if let (Some(sn), Some(dn)) = (sm.get(HIPS), dm.get(HIPS)) {
        add(dn, sn, None, None);
    }
    let (n, m) = (sm.spine.len(), dm.spine.len());
    if n > 0 && m > 0 {
        let ks: Vec<usize> = (0..m)
            .map(|j| {
                if m == 1 {
                    0
                } else {
                    (j * (n - 1) + (m - 1) / 2) / (m - 1)
                }
            })
            .collect();
        for j in 0..m {
            let (dst_to, src_to) = if j + 1 < m {
                (Some(dm.spine[j + 1]), Some(sm.spine[ks[j + 1]]))
            } else if dm.get(NECK).is_some() {
                (dm.get(NECK), sm.get(NECK).or(sm.get(HEAD)))
            } else {
                (dm.get(HEAD), sm.get(HEAD))
            };
            add(dm.spine[j], sm.spine[ks[j]], dst_to, src_to);
        }
    }
    for (chain, effector) in chains() {
        for (i, &b) in chain.iter().enumerate() {
            let (Some(sn), Some(dn)) = (sm.get(b), dm.get(b)) else {
                continue;
            };
            let next = chain[i + 1..]
                .iter()
                .copied()
                .find(|&c| dm.get(c).is_some());
            let src_to = next
                .and_then(|c| sm.get(c))
                .or_else(|| effector.filter(|&e| e > i).and_then(|e| sm.get(chain[e])))
                .or_else(|| chain[i + 1..].iter().find_map(|&c| sm.get(c)));
            add(dn, sn, next.and_then(|c| dm.get(c)), src_to);
        }
    }
    let mut order: Vec<usize> = (0..dst.nodes.len()).collect();
    order.sort_by_key(|&i| depth(&dst.nodes, i));

    let hs = sm.get(HIPS)?;
    let ht = dm.get(HIPS)?;
    let k = if rs.hip_height > 1e-4 && rt.hip_height > 1e-4 {
        rt.hip_height / rs.hip_height
    } else {
        1.0
    };
    let frames = ((duration * FPS).round() as usize).max(1) + 1;
    let times: Vec<f32> = (0..frames)
        .map(|f| duration * f as f32 / (frames - 1) as f32)
        .collect();

    let mut sl = Vec::new();
    let hip_at = |t: f32, sl: &mut Vec<Joint>| {
        src.local_pose(clip, t, sl);
        pos(&world_from(sl)[hs])
    };
    let start = hip_at(0.0, &mut sl);
    let end = hip_at(duration, &mut sl);
    let flat = |v: Vec3| v - rs.up * v.dot(rs.up);
    let travel_src = flat(end - start);
    let travel = (c * travel_src) * k;
    let rest_hip_s = pos(&rs.world[hs]);
    let rest_hip_t = pos(&rt.world[ht]);

    let mut poses: Vec<Vec<Joint>> = Vec::with_capacity(frames);
    for &t in &times {
        src.local_pose(clip, t, &mut sl);
        let ws = world_from(&sl);
        let mut dl = dst.nodes.clone();
        let mut dw = vec![Mat4::IDENTITY; dl.len()];
        for &i in &order {
            let parent = dl[i].parent.map_or(Mat4::IDENTITY, |p| dw[p]);
            if let Some(p) = pairs.iter().find(|p| p.dst == i) {
                let mut delta = rot(&ws[p.src]) * p.rest.inverse();
                if let Some((to, rest)) = p.span {
                    let now = (pos(&ws[to]) - pos(&ws[p.src])).normalize_or(rest);
                    delta = Quat::from_rotation_arc((delta * rest).normalize(), now) * delta;
                }
                let world = (c * delta * c.inverse()) * p.align * rot(&rt.world[i]);
                dl[i].r = (rot(&parent).inverse() * world).normalize();
            }
            if i == ht {
                let along = if duration > 0.0 { t / duration } else { 0.0 };
                let offset = c * (pos(&ws[hs]) - rest_hip_s - travel_src * along) * k;
                dl[i].t = parent.inverse().transform_point3(rest_hip_t + offset);
            }
            dw[i] = parent * Mat4::from_scale_rotation_translation(dl[i].s, dl[i].r, dl[i].t);
        }
        poses.push(dl);
    }
    if opts.plant_feet {
        plant(&rt, &order, &times, travel, &mut poses);
    }
    ground_rigid_legs(src, sm, &rs, clip, dst, &rt, &order, &times, k, &mut poses);

    let mut channels = Vec::new();
    let mut keyed: Vec<usize> = pairs.iter().map(|p| p.dst).collect();
    for s in 0..2 {
        keyed.extend(
            [THIGH, SHIN, FOOT]
                .into_iter()
                .filter_map(|k| dm.get(leg(s, k))),
        );
    }
    keyed.sort_unstable();
    keyed.dedup();
    for &i in &keyed {
        let values = poses.iter().flat_map(|p| p[i].r.to_array()).collect();
        channels.push(Channel {
            node: i,
            path: 1,
            width: 0,
            interp: 0,
            times: times.clone(),
            values,
        });
    }
    let values = poses.iter().flat_map(|p| p[ht].t.to_array()).collect();
    channels.push(Channel {
        node: ht,
        path: 0,
        width: 0,
        interp: 0,
        times: times.clone(),
        values,
    });
    Some(Clip {
        name: name.to_string(),
        duration,
        channels,
        travel,
    })
}

fn fk(nodes: &[Joint], order: &[usize]) -> Vec<Mat4> {
    let mut w = vec![Mat4::IDENTITY; nodes.len()];
    for &i in order {
        let parent = nodes[i].parent.map_or(Mat4::IDENTITY, |p| w[p]);
        w[i] = parent * Mat4::from_scale_rotation_translation(nodes[i].s, nodes[i].r, nodes[i].t);
    }
    w
}

fn world_of(nodes: &[Joint], i: usize) -> Mat4 {
    let mut m = Mat4::from_scale_rotation_translation(nodes[i].s, nodes[i].r, nodes[i].t);
    let mut c = nodes[i].parent;
    let mut guard = 0;
    while let Some(p) = c {
        m = Mat4::from_scale_rotation_translation(nodes[p].s, nodes[p].r, nodes[p].t) * m;
        c = nodes[p].parent;
        guard += 1;
        if guard > nodes.len() {
            break;
        }
    }
    m
}

/// Sets node `i`'s local rotation so its world rotation becomes `world`.
fn set_world_rot(nodes: &mut [Joint], i: usize, world: Quat) {
    let parent = nodes[i]
        .parent
        .map_or(Quat::IDENTITY, |p| rot(&world_of(nodes, p)));
    nodes[i].r = (parent.inverse() * world).normalize();
}

/// Contact runs (first, last frame) of one foot: low and slow.
fn contacts(height: &[f32], speed: &[f32], hip: f32) -> Vec<(usize, usize)> {
    let lo = height.iter().copied().fold(f32::INFINITY, f32::min);
    let on: Vec<bool> = height
        .iter()
        .zip(speed)
        .map(|(&h, &v)| h < lo + 0.05 * hip && v < 0.5 * hip)
        .collect();
    let mut runs: Vec<(usize, usize)> = Vec::new();
    let mut f = 0;
    while f < on.len() {
        if on[f] {
            let a = f;
            while f + 1 < on.len() && on[f + 1] {
                f += 1;
            }
            match runs.last_mut() {
                Some(r) if a - r.1 <= 3 => r.1 = f,
                _ => runs.push((a, f)),
            }
        }
        f += 1;
    }
    runs.retain(|r| r.1 - r.0 >= 2);
    runs
}

/// Pins each foot while it's planted: the ankle holds the place it lands
/// (moving back by the clip's travel, so it stays put in the world when
/// root motion moves the model forward) and two-bone IK bends the leg to
/// reach it, easing in and out over two frames. The foot keeps its world
/// rotation from the clip.
fn plant(rig: &Rig, order: &[usize], times: &[f32], travel: Vec3, poses: &mut [Vec<Joint>]) {
    let n = poses.len();
    if n < 4 {
        return;
    }
    let duration = times[n - 1].max(1e-6);
    let dt = duration / (n - 1) as f32;
    let looped = poses[0]
        .iter()
        .zip(&poses[n - 1])
        .all(|(a, b)| a.r.dot(b.r).abs() > 0.999);
    let worlds: Vec<Vec<Mat4>> = poses.iter().map(|p| fk(p, order)).collect();
    for s in 0..2 {
        let (Some(u), Some(l), Some(f)) = (
            rig.map.get(leg(s, THIGH)),
            rig.map.get(leg(s, SHIN)),
            rig.map.get(leg(s, FOOT)),
        ) else {
            continue;
        };
        let along = |i: usize| travel * (times[i] / duration);
        let q: Vec<Vec3> = (0..n).map(|i| pos(&worlds[i][f]) + along(i)).collect();
        let height: Vec<f32> = q.iter().map(|p| p.dot(rig.up)).collect();
        let speed: Vec<f32> = (0..n)
            .map(|i| {
                let (a, b) = (i.saturating_sub(1), (i + 1).min(n - 1));
                let d = q[b] - q[a];
                (d - rig.up * d.dot(rig.up)).length() / (dt * (b - a).max(1) as f32)
            })
            .collect();
        let runs = contacts(&height, &speed, rig.hip_height);
        if runs.is_empty() {
            continue;
        }
        // A loop's last contact continues into its first: plant both at
        // one spot (a stride apart in clip space).
        let wrap = looped && runs.len() >= 2 && runs[0].0 == 0 && runs.last().unwrap().1 == n - 1;
        let mut lock: Vec<Vec3> = runs
            .iter()
            .map(|&(a, b)| {
                let m = (a..=b)
                    .min_by(|&x, &y| speed[x].total_cmp(&speed[y]))
                    .unwrap_or(a);
                q[m]
            })
            .collect();
        if wrap {
            let last = lock.len() - 1;
            lock[0] = lock[last] - travel;
        }
        // The foot lets go once the leg can't stretch to it any more (the
        // heel lifting into push-off) and lands only where it can reach.
        let reach = 0.999
            * (pos(&rig.world[l]).distance(pos(&rig.world[u]))
                + pos(&rig.world[f]).distance(pos(&rig.world[l])));
        let ok = |i: usize, at: Vec3| (pos(&worlds[i][u]) + along(i)).distance(at) <= reach;
        let (runs, lock): (Vec<_>, Vec<_>) = runs
            .iter()
            .zip(lock)
            .filter_map(|(&(a, b), at)| {
                let a = (a..=b).find(|&i| ok(i, at))?;
                let b = (a..=b).take_while(|&i| ok(i, at)).last()?;
                Some(((a, b), at))
            })
            .unzip();
        if runs.is_empty() {
            continue;
        }
        let hint = rig.frame * Vec3::X;
        for i in 0..n {
            let (mut w, mut target) = (0.0f32, Vec3::ZERO);
            for (&(a, b), &at) in runs.iter().zip(&lock) {
                let d = if i < a { a - i } else { i.saturating_sub(b) };
                let wr = 1.0 - d as f32 / 3.0;
                if wr > w {
                    w = wr;
                    target = at;
                }
            }
            if w <= 0.0 {
                continue;
            }
            let goal = q[i].lerp(target, w.clamp(0.0, 1.0)) - along(i);
            let pose = &mut poses[i];
            let wf = rot(&world_of(pose, f));
            two_bone(pose, u, l, f, goal, hint);
            set_world_rot(pose, f, wf);
        }
    }
}

/// A leg with no knee swings as one block about the hip, so the source's
/// hip dip and the swing itself push it through the floor. Where the
/// target has such legs, the hips move along `up` every frame so the
/// legs' lowest vertex is as high above the rest ground as the source's
/// lowest foot joint is above its own (scaled by `k`).
#[allow(clippy::too_many_arguments)]
fn ground_rigid_legs(
    src: &Model,
    sm: &BoneMap,
    rs: &Rig,
    clip: usize,
    dst: &Model,
    rt: &Rig,
    order: &[usize],
    times: &[f32],
    k: f32,
    poses: &mut [Vec<Joint>],
) {
    let rigid: Vec<usize> = (0..2)
        .filter(|&s| rt.map.get(leg(s, SHIN)).is_none())
        .filter_map(|s| rt.map.get(leg(s, THIGH)))
        .collect();
    let Some(ht) = rt.map.get(HIPS) else {
        return;
    };
    if rigid.is_empty() {
        return;
    }
    let mut points: Vec<(usize, Vec3)> = Vec::new();
    dst.joint_vertices(|n, p| {
        if rigid.contains(&n) {
            points.push((n, rt.world[n].inverse().transform_point3(p)));
        }
    });
    let lowest = |w: &[Mat4]| {
        points
            .iter()
            .map(|&(n, p)| w[n].transform_point3(p).dot(rt.up))
            .reduce(f32::min)
    };
    let Some(rest_low) = lowest(&rt.world) else {
        return;
    };
    let feet: Vec<usize> = (0..2)
        .flat_map(|s| [leg(s, FOOT), leg(s, TOES)])
        .filter_map(|b| sm.get(b))
        .collect();
    let foot_low = |w: &[Mat4]| feet.iter().map(|&f| pos(&w[f]).dot(rs.up)).reduce(f32::min);
    let src_rest = foot_low(&rs.world);
    let mut sl = Vec::new();
    for (pose, &t) in poses.iter_mut().zip(times) {
        src.local_pose(clip, t, &mut sl);
        let lift = match (foot_low(&world_from(&sl)), src_rest) {
            (Some(a), Some(b)) => (a - b).max(0.0) * k,
            _ => 0.0,
        };
        let w = fk(pose, order);
        let Some(low) = lowest(&w) else {
            continue;
        };
        let parent = pose[ht].parent.map_or(Mat4::IDENTITY, |p| w[p]);
        let hip = pos(&w[ht]) + rt.up * (rest_low + lift - low);
        pose[ht].t = parent.inverse().transform_point3(hip);
    }
}

/// Bends `upper`→`lower`→`end` so `end` reaches `goal` (model space).
fn two_bone(pose: &mut [Joint], upper: usize, lower: usize, end: usize, goal: Vec3, hint: Vec3) {
    let (wu, wl, we) = (
        world_of(pose, upper),
        world_of(pose, lower),
        world_of(pose, end),
    );
    let (a, b, e) = (pos(&wu), pos(&wl), pos(&we));
    let (la, lb) = ((b - a).length(), (e - b).length());
    if la < 1e-6 || lb < 1e-6 {
        return;
    }
    let to = goal - a;
    let lc = to.length().clamp((la - lb).abs() + 1e-4, la + lb - 1e-4);
    let mut axis = (b - a).cross(e - b);
    if axis.length_squared() < 1e-10 {
        axis = hint;
    }
    let axis = axis.normalize();
    let cur = (a - b)
        .normalize()
        .dot((e - b).normalize())
        .clamp(-1.0, 1.0)
        .acos();
    let want = ((la * la + lb * lb - lc * lc) / (2.0 * la * lb))
        .clamp(-1.0, 1.0)
        .acos();
    let bend = Quat::from_axis_angle(axis, cur - want);
    let e2 = b + bend * (e - b);
    let swing = Quat::from_rotation_arc((e2 - a).normalize_or(Vec3::Y), to.normalize_or(Vec3::Y));
    let (ru, rl) = (rot(&wu), rot(&wl));
    set_world_rot(pose, upper, (swing * ru).normalize());
    set_world_rot(pose, lower, (swing * bend * rl).normalize());
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_spec::humanoid::LIBRARY_CLIPS;

    fn names(map: &BoneMap, nodes: &[Joint]) -> Vec<(String, String)> {
        HUMANOID_BONES
            .iter()
            .zip(map.nodes.iter())
            .filter_map(|(b, n)| n.map(|n| (b.to_string(), nodes[n].name.clone())))
            .collect()
    }

    fn rig(names: &[(&str, Option<usize>)]) -> Vec<Joint> {
        names
            .iter()
            .map(|(n, p)| Joint {
                name: n.to_string(),
                parent: *p,
                t: Vec3::Y * 0.1,
                r: Quat::IDENTITY,
                s: Vec3::ONE,
            })
            .collect()
    }

    #[test]
    fn words_split_conventions() {
        assert_eq!(words("rig:LeftUpLeg"), ["left", "up", "leg"]);
        assert_eq!(words("thigh_l"), ["thigh", "l"]);
        assert_eq!(words("UpperArm.R"), ["upper", "arm", "r"]);
        assert_eq!(words("spine_03"), ["spine", "03"]);
        assert_eq!(words("J_Bip_L_Index1"), ["j", "bip", "l", "index", "1"]);
        assert_eq!(words("leg-left"), ["leg", "left"]);
    }

    #[test]
    fn detects_numbered_suffix_rig() {
        let nodes = rig(&[
            ("root", None),
            ("pelvis", Some(0)),
            ("spine_01", Some(1)),
            ("spine_02", Some(2)),
            ("spine_03", Some(3)),
            ("neck_01", Some(4)),
            ("Head", Some(5)),
            ("clavicle_l", Some(4)),
            ("upperarm_l", Some(7)),
            ("lowerarm_l", Some(8)),
            ("hand_l", Some(9)),
            ("clavicle_r", Some(4)),
            ("upperarm_r", Some(11)),
            ("lowerarm_r", Some(12)),
            ("hand_r", Some(13)),
            ("thigh_l", Some(1)),
            ("calf_l", Some(15)),
            ("foot_l", Some(16)),
            ("ball_l", Some(17)),
            ("thigh_r", Some(1)),
            ("calf_r", Some(19)),
            ("foot_r", Some(20)),
            ("ball_r", Some(21)),
            ("index_01_l", Some(10)),
            ("index_02_l", Some(23)),
            ("index_03_l", Some(24)),
            ("index_04_leaf_l", Some(25)),
            ("lowerarm_twist_01_l", Some(9)),
        ]);
        let map = detect(&nodes);
        let got = names(&map, &nodes);
        let want = [
            ("hips", "pelvis"),
            ("spine", "spine_01"),
            ("chest", "spine_02"),
            ("upper_chest", "spine_03"),
            ("neck", "neck_01"),
            ("head", "Head"),
            ("left_shoulder", "clavicle_l"),
            ("left_upper_arm", "upperarm_l"),
            ("left_lower_arm", "lowerarm_l"),
            ("left_hand", "hand_l"),
            ("right_shoulder", "clavicle_r"),
            ("right_upper_arm", "upperarm_r"),
            ("right_lower_arm", "lowerarm_r"),
            ("right_hand", "hand_r"),
            ("left_upper_leg", "thigh_l"),
            ("left_lower_leg", "calf_l"),
            ("left_foot", "foot_l"),
            ("left_toes", "ball_l"),
            ("right_upper_leg", "thigh_r"),
            ("right_lower_leg", "calf_r"),
            ("right_foot", "foot_r"),
            ("right_toes", "ball_r"),
            ("left_index_proximal", "index_01_l"),
            ("left_index_intermediate", "index_02_l"),
            ("left_index_distal", "index_03_l"),
        ];
        let want: Vec<(String, String)> = want
            .iter()
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .collect();
        assert_eq!(got, want);
        assert!(map.is_humanoid());
    }

    #[test]
    fn detects_prefixed_rig_and_plain_limbs() {
        let nodes = rig(&[
            ("rig:Hips", None),
            ("rig:Spine", Some(0)),
            ("rig:Spine1", Some(1)),
            ("rig:Neck", Some(2)),
            ("rig:Head", Some(3)),
            ("rig:LeftShoulder", Some(2)),
            ("rig:LeftArm", Some(5)),
            ("rig:LeftForeArm", Some(6)),
            ("rig:LeftHand", Some(7)),
            ("rig:LeftHandThumb1", Some(8)),
            ("rig:LeftUpLeg", Some(0)),
            ("rig:LeftLeg", Some(10)),
            ("rig:LeftFoot", Some(11)),
            ("rig:LeftToeBase", Some(12)),
            ("rig:RightUpLeg", Some(0)),
            ("rig:RightLeg", Some(14)),
            ("rig:RightArm", Some(2)),
        ]);
        let map = detect(&nodes);
        let at = |b: &str| {
            map.get(bone_index(b).unwrap())
                .map(|n| nodes[n].name.as_str())
        };
        assert_eq!(at("hips"), Some("rig:Hips"));
        assert_eq!(at("spine"), Some("rig:Spine"));
        assert_eq!(at("chest"), Some("rig:Spine1"));
        assert_eq!(at("upper_chest"), None);
        assert_eq!(at("left_upper_arm"), Some("rig:LeftArm"));
        assert_eq!(at("left_lower_arm"), Some("rig:LeftForeArm"));
        assert_eq!(at("left_upper_leg"), Some("rig:LeftUpLeg"));
        assert_eq!(at("left_lower_leg"), Some("rig:LeftLeg"));
        assert_eq!(at("left_toes"), Some("rig:LeftToeBase"));
        assert_eq!(at("left_thumb_proximal"), Some("rig:LeftHandThumb1"));
        assert_eq!(at("right_upper_arm"), Some("rig:RightArm"));
        assert_eq!(at("right_shoulder"), None);
    }

    #[test]
    fn detects_blocky_rig_from_shape() {
        let nodes = rig(&[
            ("character", None),
            ("root", Some(0)),
            ("leg-left", Some(1)),
            ("leg-right", Some(1)),
            ("torso", Some(1)),
            ("arm-left", Some(4)),
            ("arm-right", Some(4)),
            ("head", Some(4)),
        ]);
        let map = detect(&nodes);
        let at = |b: &str| {
            map.get(bone_index(b).unwrap())
                .map(|n| nodes[n].name.as_str())
        };
        assert_eq!(at("hips"), Some("root"));
        assert_eq!(at("spine"), Some("torso"));
        assert_eq!(at("neck"), None);
        assert_eq!(at("head"), Some("head"));
        assert_eq!(at("left_upper_arm"), Some("arm-left"));
        assert_eq!(at("left_shoulder"), None);
        assert_eq!(at("right_upper_leg"), Some("leg-right"));
        assert!(map.is_humanoid());
    }

    #[test]
    fn two_bone_reaches_goal() {
        let mut pose = vec![
            Joint {
                name: "u".into(),
                parent: None,
                t: Vec3::ZERO,
                r: Quat::IDENTITY,
                s: Vec3::ONE,
            },
            Joint {
                name: "l".into(),
                parent: Some(0),
                t: Vec3::NEG_Y * 0.5,
                r: Quat::IDENTITY,
                s: Vec3::ONE,
            },
            Joint {
                name: "f".into(),
                parent: Some(1),
                t: Vec3::NEG_Y * 0.5,
                r: Quat::IDENTITY,
                s: Vec3::ONE,
            },
        ];
        let goal = Vec3::new(0.0, -0.7, 0.3);
        two_bone(&mut pose, 0, 1, 2, goal, Vec3::X);
        assert!(pos(&world_of(&pose, 2)).distance(goal) < 1e-3);
        let far = Vec3::new(0.0, -2.0, 0.0);
        two_bone(&mut pose, 0, 1, 2, far, Vec3::X);
        assert!(pos(&world_of(&pose, 2)).distance(Vec3::NEG_Y) < 1e-2);
    }

    #[test]
    fn contact_runs_merge_small_gaps() {
        let h = [
            0.0, 0.0, 0.0, 0.5, 0.0, 0.0, 0.0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.0, 0.0, 0.0,
        ];
        let v = [0.0; 15];
        assert_eq!(contacts(&h, &v, 1.0), vec![(0, 6), (12, 14)]);
    }

    fn character(file: &str) -> Model {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../examples/assets/characters");
        let bytes = std::fs::read(dir.join(file)).unwrap();
        Model::parse(&bytes, &mut |uri| {
            std::fs::read(dir.join(uri)).map_err(|e| e.to_string())
        })
        .unwrap()
    }

    fn library() -> (Model, BoneMap) {
        let lib = Model::parse(LIBRARY, &mut |_| Err("self-contained".into())).unwrap();
        let map = BoneMap::detect(&lib);
        (lib, map)
    }

    fn world_at(m: &Model, clip: usize, t: f32) -> Vec<Mat4> {
        let mut pose = Vec::new();
        m.local_pose(clip, t, &mut pose);
        crate::model::world_from(&pose)
    }

    #[test]
    fn library_has_every_clip() {
        let (lib, map) = library();
        assert!(map.is_humanoid());
        for name in LIBRARY_CLIPS {
            assert!(lib.clip(Some(name)).is_some(), "library is missing {name}");
        }
        assert_eq!(lib.clips.len(), LIBRARY_CLIPS.len());
    }

    #[test]
    fn detects_shipped_characters() {
        for file in ["mannequin.glb", "mannequin-f.glb"] {
            let m = character(file);
            let map = BoneMap::detect(&m);
            for (b, name) in HUMANOID_BONES.iter().enumerate().take(22) {
                assert!(map.get(b).is_some(), "{file}: no {name}");
            }
        }
        let k = character("kenney-mini.glb");
        let map = BoneMap::detect(&k);
        assert!(map.is_humanoid());
        let at = |b: &str| {
            map.get(bone_index(b).unwrap())
                .map(|n| k.node_name(n).to_string())
        };
        assert_eq!(at("left_upper_arm").as_deref(), Some("arm-left"));
        assert_eq!(at("right_upper_leg").as_deref(), Some("leg-right"));
        assert_eq!(at("head").as_deref(), Some("head"));
    }

    #[test]
    fn same_rig_retarget_reproduces_the_clip() {
        let (lib, lm) = library();
        let mut m = character("mannequin.glb");
        let map = BoneMap::detect(&m);
        let walk = lib.clip(Some("walk")).unwrap();
        let c = m
            .add_retargeted(&map, &lib, &lm, walk, "walk", Options::default())
            .unwrap();
        let (dur, travel) = (lib.clip_duration(walk), m.clip_travel(c));
        assert!(
            travel.length() > 0.5 && travel.y.abs() < 0.01,
            "travel {travel:?}"
        );
        for i in 0..8 {
            let t = dur * i as f32 / 8.0;
            let (ws, wt) = (world_at(&lib, walk, t), world_at(&m, c, t));
            for b in [arm(0, END), arm(1, END), leg(0, FOOT), leg(1, FOOT), HEAD] {
                let src = pos(&ws[lm.get(b).unwrap()]) - travel * (t / dur);
                let dst = pos(&wt[map.get(b).unwrap()]);
                assert!(
                    src.distance(dst) < 0.02,
                    "{} at {t}: {src:?} vs {dst:?}",
                    HUMANOID_BONES[b]
                );
            }
        }
    }

    #[test]
    fn retargets_onto_a_blocky_rig() {
        let (lib, lm) = library();
        let mut k = character("kenney-mini.glb");
        let map = BoneMap::detect(&k);
        let rest = crate::model::world_from(&k.nodes);
        let wave = lib.clip(Some("wave")).unwrap();
        let c = k
            .add_retargeted(&map, &lib, &lm, wave, "wave", Options::default())
            .unwrap();
        let w = world_at(&k, c, 0.5);
        let shoulder = map.get(arm(1, UPPER)).unwrap();
        let turn = rot(&w[shoulder]) * rot(&rest[shoulder]).inverse();
        let dir = turn
            * Rig::new(&k, &map)
                .centroid_dir(shoulder)
                .unwrap()
                .normalize();
        assert!(dir.y > 0.3, "right arm should be raised: {dir:?}");
        let hips = |w: &[Mat4]| pos(&w[map.get(HIPS).unwrap()]);
        assert!((hips(&w) - hips(&rest)).length() < 0.05);
    }

    #[test]
    fn head_carriage_follows_the_neutral_pose() {
        let (lib, lm) = library();
        let mut k = character("kenney-mini.glb");
        let map = BoneMap::detect(&k);
        let head = map.get(HEAD).unwrap();
        let rest = rot(&crate::model::world_from(&k.nodes)[head]);
        let idle = lib.clip(Some("idle")).unwrap();
        let tilt = |k: &Model, c: usize| {
            rot(&world_at(k, c, 0.0)[head])
                .angle_between(rest)
                .to_degrees()
        };
        let bind = k
            .add_retargeted(&map, &lib, &lm, idle, "bind", Options::default())
            .unwrap();
        let opts = Options {
            neutral: Some(idle),
            ..Options::default()
        };
        let neutral = k
            .add_retargeted(&map, &lib, &lm, idle, "neutral", opts)
            .unwrap();
        assert!(
            tilt(&k, bind) > 8.0,
            "the library idle carries the head {} deg off bind",
            tilt(&k, bind)
        );
        assert!(tilt(&k, neutral) < 1.0, "{}", tilt(&k, neutral));
    }

    #[test]
    fn planted_feet_hold_still() {
        let (lib, lm) = library();
        let mut m = character("mannequin.glb");
        let map = BoneMap::detect(&m);
        let walk = lib.clip(Some("walk")).unwrap();
        let free = m
            .add_retargeted(&map, &lib, &lm, walk, "free", Options::default())
            .unwrap();
        let held = m
            .add_retargeted(
                &map,
                &lib,
                &lm,
                walk,
                "held",
                Options {
                    plant_feet: true,
                    ..Options::default()
                },
            )
            .unwrap();
        let (dur, travel) = (m.clip_duration(held), m.clip_travel(held));
        let n = (dur * FPS).round() as usize + 1;
        let ts: Vec<f32> = (0..n).map(|i| dur * i as f32 / (n - 1) as f32).collect();
        let rig = Rig::new(&m, &map);
        // Ankle paths in the world, with root motion carrying the model.
        let path = |clip: usize, f: usize| -> Vec<Vec3> {
            ts.iter()
                .map(|&t| pos(&world_at(&m, clip, t)[f]) + travel * (t / dur))
                .collect()
        };
        for s in 0..2 {
            let f = map.get(leg(s, FOOT)).unwrap();
            let (q, q0) = (path(held, f), path(free, f));
            let h: Vec<f32> = q.iter().map(|p| p.dot(rig.up)).collect();
            let dt = dur / (n - 1) as f32;
            let v: Vec<f32> = (1..=n)
                .map(|i| (q[i.min(n - 1)] - q[i - 1]).reject_from(rig.up).length() / dt)
                .collect();
            let runs = contacts(&h, &v, rig.hip_height);
            assert!(!runs.is_empty(), "foot {s} never lands");
            for (a, b) in runs {
                let still = (a..=b).take_while(|&i| q[i].distance(q[a]) < 0.002).count();
                assert!(still >= 8, "foot {s} holds for {still} frames from {a}");
                let slide = |p: &[Vec3]| {
                    (a..a + still)
                        .map(|i| p[i].distance(p[a]))
                        .fold(0.0, f32::max)
                };
                assert!(
                    slide(&q0) > 4.0 * slide(&q).max(1e-4),
                    "planting changed nothing for foot {s}"
                );
            }
        }
    }

    #[test]
    fn rigid_legs_stay_on_the_ground() {
        let (lib, lm) = library();
        let mut k = character("kenney-mini.glb");
        let map = BoneMap::detect(&k);
        assert!(
            map.get(leg(0, SHIN)).is_none(),
            "the blocky rig has no knees"
        );
        let walk = lib.clip(Some("walk")).unwrap();
        let c = k
            .add_retargeted(&map, &lib, &lm, walk, "walk", Options::default())
            .unwrap();
        let rest = crate::model::world_from(&k.nodes);
        let legs: Vec<usize> = (0..2).filter_map(|s| map.get(leg(s, THIGH))).collect();
        let mut points = Vec::new();
        k.joint_vertices(|n, p| {
            if legs.contains(&n) {
                points.push((n, rest[n].inverse().transform_point3(p)));
            }
        });
        let dur = k.clip_duration(c);
        for i in 0..16 {
            let t = dur * i as f32 / 16.0;
            let w = world_at(&k, c, t);
            let low = points
                .iter()
                .map(|&(n, p)| w[n].transform_point3(p).y)
                .fold(f32::INFINITY, f32::min);
            assert!(low.abs() < 0.002, "lowest leg point at {t}: {low}");
        }
    }

    #[test]
    fn library_hands_hold_still_when_seated() {
        let (lib, lm) = library();
        let sit = lib.clip(Some("sit")).unwrap();
        let n = (lib.clip_duration(sit) * FPS) as usize;
        for s in 0..2 {
            let hand = lm.get(arm(s, END)).unwrap();
            let p: Vec<Vec3> = (0..n)
                .map(|f| pos(&world_at(&lib, sit, f as f32 / FPS)[hand]))
                .collect();
            // Largest change of velocity from one frame to the next: a kink
            // the clip's simplified keys put into an almost still hand.
            let kink = (1..n - 1)
                .map(|i| (p[i + 1] - 2.0 * p[i] + p[i - 1]).length())
                .fold(0.0f32, f32::max);
            assert!(kink < 1.5e-4, "hand {s} jerks {:.2} mm", kink * 1e3);
        }
    }
}
