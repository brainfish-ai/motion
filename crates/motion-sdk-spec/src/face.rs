//! Faces that perform (the `face` feature: native renders and exports).
//!
//! `timeline.lipsync` tracks move a character's mouth to an audio clip from
//! a list of mouth cues (visemes), and `face` on a node adds the life
//! around it: blinks, eye saccades, eyes and head that look at something,
//! and breathing. Mouth and eyelid motion drives the glTF morph targets of
//! every model under the character (ARKit-style names such as `jawOpen`,
//! `mouthFunnel`, `eyeBlinkLeft`), and optionally a jaw bone.
//!
//! ```json
//! {"audio": [{"src": "vo/line.wav", "start": 1}],
//!  "nodes": {"hero": {"face": {"blink": {}, "eyes": {"nodes": ["eye_l", "eye_r"], "look_at": "$camera"}}},
//!            "eye_l": {"parent": "hero"}, "eye_r": {"parent": "hero"}},
//!  "timeline": {"lipsync": {"line": {"target": "hero", "audio": 0,
//!    "visemes": [{"t": 0, "v": "X"}, {"t": 0.2, "v": "D"}, {"t": 0.6, "v": "X"}]}}}}
//! ```

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Moves a character's mouth to one audio clip.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct LipSync {
    /// The character's node. It and every glTF model under it get the
    /// mouth shapes (models without a shape of that name ignore it).
    pub target: String,
    /// The clip it speaks or sings: its index in `audio`, or its `src`.
    /// Cue times count from the start of the clip's sound file, so the
    /// mouth follows the clip's `start` and `offset`.
    pub audio: AudioRef,
    /// Mouth cues in time order: from that time on the mouth makes that
    /// shape. Write them from `motion-sdk lipsync <clip.wav>`, which reads
    /// the sound (with Rhubarb Lip Sync when it is installed).
    #[serde(default)]
    pub visemes: Vec<Cue>,
    /// Morph target weights per viseme, replacing the built-in ARKit-style
    /// table for the visemes listed: `{"D": {"jawOpen": 0.9, "mouthFunnel": 0}}`.
    /// Keys are viseme letters (`A`-`H`, `X`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub shapes: BTreeMap<String, BTreeMap<String, f32>>,
    /// A jaw bone that opens with the `jawOpen` amount (for rigs with a
    /// jaw joint, or a lower-teeth part).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub jaw: Option<Jaw>,
    /// Scales every mouth weight (0..2): under 1 mumbles, over 1
    /// exaggerates.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 2.0))]
    pub strength: f32,
    /// Coarticulation: seconds over which neighbouring visemes blend into
    /// each other, so quick cues don't chatter.
    #[serde(default = "blend", skip_serializing_if = "is_blend")]
    #[schemars(range(min = 0.0, max = 0.5))]
    pub blend: f32,
    /// Seconds the mouth starts moving before each cue (lips anticipate
    /// the sound).
    #[serde(default = "lead", skip_serializing_if = "is_lead")]
    #[schemars(range(min = 0.0, max = 0.3))]
    pub lead: f32,
    /// Seconds a shape takes to open (rise).
    #[serde(default = "attack", skip_serializing_if = "is_attack")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub attack: f32,
    /// Seconds a shape takes to relax (fall). Longer than `attack` reads
    /// as natural speech; held sung vowels stay open either way.
    #[serde(default = "release", skip_serializing_if = "is_release")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub release: f32,
    /// How neighbouring cues mix: `blend` shows one cue at a time and
    /// crossfades over `blend`; `dominance` lets every cue pull the mouth
    /// with a strength that fades out before (`attack`) and after
    /// (`release`) it, so shapes overlap the way speech does: lips round
    /// during the consonant before a rounded vowel, short syllables fall
    /// short of their full shape, and lips still seal for M, B and P. The
    /// jaw and the lips mix separately, the jaw more slowly.
    #[serde(default, skip_serializing_if = "Coarticulation::is_blend")]
    pub coarticulation: Coarticulation,
    /// Stressed syllables and pitch rises of the voice, in sound-file
    /// seconds, for a `face.speech` on the target: the head nods on them
    /// and the brows lift on rises. `motion-sdk lipsync` writes them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub accents: Vec<Accent>,
}

/// How a lipsync track mixes neighbouring cues.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Coarticulation {
    /// One cue at a time, crossfaded.
    #[default]
    Blend,
    /// Overlapping dominance functions (Cohen and Massaro), jaw and lips
    /// apart.
    Dominance,
}

impl Coarticulation {
    fn is_blend(&self) -> bool {
        *self == Coarticulation::Blend
    }
}

/// A stressed syllable in the voice.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Accent {
    /// Seconds from the start of the sound file.
    #[schemars(range(min = 0.0))]
    pub t: f64,
    /// How strong the stress is, 0..1 (scales the nod).
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub w: f32,
    /// How far the pitch rises into it, 0..1 (lifts the brows).
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub rise: f32,
}

/// Which `audio` clip a lipsync track follows.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum AudioRef {
    /// Index into `audio`.
    Index(usize),
    /// The clip's `src`.
    Src(String),
}

impl AudioRef {
    /// The clip this points at, and its index.
    pub fn resolve<'a>(
        &self,
        audio: &'a [crate::AudioClip],
    ) -> Option<(usize, &'a crate::AudioClip)> {
        match self {
            AudioRef::Index(i) => audio.get(*i).map(|c| (*i, c)),
            AudioRef::Src(s) => audio.iter().enumerate().find(|(_, c)| c.src == *s),
        }
    }
}

/// One mouth cue.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Cue {
    /// Seconds from the start of the sound file.
    #[schemars(range(min = 0.0))]
    pub t: f64,
    /// The mouth shape.
    pub v: Viseme,
    /// How far the shape opens, 0..1 (quiet syllables lower; default 1).
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub w: f32,
    /// How far the jaw opens, 0..1, apart from the lips: replaces the
    /// shape's own `jawOpen`, which `w` then leaves alone (loud, stressed
    /// vowels open the jaw wider; the lip shape stays the same).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub jaw: Option<f32>,
    /// This cue's `lead`, instead of the track's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 0.3))]
    pub lead: Option<f32>,
    /// This cue's `attack`, instead of the track's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub attack: Option<f32>,
    /// This cue's `release`, instead of the track's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub release: Option<f32>,
}

impl Cue {
    /// A cue with no overrides.
    pub fn new(t: f64, v: Viseme, w: f32) -> Cue {
        Cue {
            t,
            v,
            w,
            jaw: None,
            lead: None,
            attack: None,
            release: None,
        }
    }
}

/// The nine mouth shapes of classic hand-drawn lip sync (the set Rhubarb
/// Lip Sync writes).
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize, JsonSchema,
)]
pub enum Viseme {
    /// Closed lips: M, B, P.
    A,
    /// Slightly open, teeth together: most consonants (K, S, T) and EE.
    B,
    /// Open: EH, AE.
    C,
    /// Wide open: AA.
    D,
    /// Slightly rounded: AO, ER.
    E,
    /// Puckered: UW, OW, W.
    F,
    /// Upper teeth on the lower lip: F, V.
    G,
    /// Tongue up behind the teeth: L.
    H,
    /// Rest: silence between words.
    X,
}

impl Viseme {
    pub const ALL: [Viseme; 9] = [
        Viseme::A,
        Viseme::B,
        Viseme::C,
        Viseme::D,
        Viseme::E,
        Viseme::F,
        Viseme::G,
        Viseme::H,
        Viseme::X,
    ];

    pub fn letter(self) -> &'static str {
        match self {
            Viseme::A => "A",
            Viseme::B => "B",
            Viseme::C => "C",
            Viseme::D => "D",
            Viseme::E => "E",
            Viseme::F => "F",
            Viseme::G => "G",
            Viseme::H => "H",
            Viseme::X => "X",
        }
    }

    pub fn from_letter(s: &str) -> Option<Viseme> {
        Viseme::ALL.into_iter().find(|v| v.letter() == s)
    }

    /// The built-in ARKit-style morph target weights for this shape.
    pub fn arkit(self) -> &'static [(&'static str, f32)] {
        match self {
            Viseme::A => &[
                ("mouthClose", 0.25),
                ("mouthPressLeft", 0.55),
                ("mouthPressRight", 0.55),
                ("mouthRollLower", 0.15),
                ("mouthRollUpper", 0.1),
            ],
            Viseme::B => &[
                ("jawOpen", 0.12),
                ("mouthStretchLeft", 0.3),
                ("mouthStretchRight", 0.3),
                ("mouthSmileLeft", 0.15),
                ("mouthSmileRight", 0.15),
            ],
            Viseme::C => &[
                ("jawOpen", 0.38),
                ("mouthStretchLeft", 0.2),
                ("mouthStretchRight", 0.2),
                ("mouthLowerDownLeft", 0.25),
                ("mouthLowerDownRight", 0.25),
            ],
            Viseme::D => &[
                ("jawOpen", 0.75),
                ("mouthLowerDownLeft", 0.35),
                ("mouthLowerDownRight", 0.35),
                ("mouthUpperUpLeft", 0.2),
                ("mouthUpperUpRight", 0.2),
            ],
            Viseme::E => &[
                ("jawOpen", 0.32),
                ("mouthFunnel", 0.5),
                ("mouthPucker", 0.15),
            ],
            Viseme::F => &[
                ("jawOpen", 0.12),
                ("mouthPucker", 0.85),
                ("mouthFunnel", 0.3),
            ],
            Viseme::G => &[
                ("jawOpen", 0.06),
                ("mouthRollLower", 0.6),
                ("mouthUpperUpLeft", 0.25),
                ("mouthUpperUpRight", 0.25),
            ],
            Viseme::H => &[
                ("jawOpen", 0.3),
                ("tongueOut", 0.25),
                ("mouthStretchLeft", 0.1),
                ("mouthStretchRight", 0.1),
            ],
            Viseme::X => &[],
        }
    }
}

impl LipSync {
    /// The morph target weights of viseme `v`: `shapes` when it lists `v`,
    /// else the built-in table.
    pub fn shape(&self, v: Viseme) -> Vec<(&str, f32)> {
        match self.shapes.get(v.letter()) {
            Some(m) => m.iter().map(|(k, w)| (k.as_str(), *w)).collect(),
            None => v.arkit().to_vec(),
        }
    }
}

/// A bone that turns as the jaw opens.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Jaw {
    /// The jaw node (map it onto a glTF joint with `model.bones`).
    pub node: String,
    /// Degrees it turns about `axis` at `jawOpen` 1.
    #[serde(default = "jaw_angle", skip_serializing_if = "is_jaw_angle")]
    #[schemars(range(min = -90.0, max = 90.0))]
    pub angle: f32,
    /// The node's own axis it turns about (default `[1, 0, 0]`: positive
    /// angles drop a jaw that faces +Z).
    #[serde(default = "x_axis", skip_serializing_if = "is_x_axis")]
    pub axis: crate::Vec3,
}

/// Procedural life for a character's face. Mouth shapes come from
/// `timeline.lipsync`; this adds everything around them.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Face {
    /// Blinks: every few seconds at random, and on cue.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blink: Option<Blink>,
    /// Eyes that look at something and dart about (saccades).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eyes: Option<Eyes>,
    /// A head (and neck) that turns toward something, within limits.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head: Option<Head>,
    /// Breathing: a chest bone (or the character) rises and falls.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub breathe: Option<Breathe>,
    /// Life driven by the voice of the lipsync tracks that target this
    /// node: the head nods on stressed syllables and drifts slowly, the
    /// eyes look away as a phrase starts and come back to the listener,
    /// blinks fall at phrase ends and with large gaze shifts, and the brows
    /// lift when the pitch rises, and the cheeks rise a little on stress.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub speech: Option<Speech>,
    /// Seed for blink and saccade timing (default: the scene's seed and
    /// the node's id, so two characters never blink in step).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
    /// Corrective blend shapes driven by combinations of others: each
    /// adds `weight` times the product of its `from` weights to `target`,
    /// so a wide open, stretched mouth also pulls the cheeks and deepens
    /// the nasolabial folds the way real flesh does.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub correctives: Vec<Corrective>,
}

/// One corrective blend shape (`face.correctives`): `target` gets `weight`
/// times the product of this frame's lipsync and `face` weights of the
/// `from` shapes on the same model (a shape nothing drives counts as 0).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Corrective {
    /// The morph target the combination drives.
    pub target: String,
    /// The morph targets multiplied together (one or more), e.g.
    /// `["jawOpen", "mouthStretchLeft"]`.
    pub from: Vec<String>,
    /// Weight of the product, -2..2.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = -2.0, max = 2.0))]
    pub weight: f32,
}

/// Blinks on the eyelid morph targets (and optional eyelid bones).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Blink {
    /// Average seconds between automatic blinks; 0 blinks only at `at`.
    #[serde(default = "blink_every", skip_serializing_if = "is_blink_every")]
    #[schemars(range(min = 0.0, max = 60.0))]
    pub every: f32,
    /// How irregular the gaps and the blinks' lengths are, 0 (metronome)
    /// to 1.
    #[serde(default = "jitter", skip_serializing_if = "is_jitter")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub jitter: f32,
    /// Average seconds one blink takes, shut and open again.
    #[serde(default = "blink_duration", skip_serializing_if = "is_blink_duration")]
    #[schemars(range(min = 0.05, max = 1.0))]
    pub duration: f32,
    /// Blinks on cue: main timeline seconds (a reaction, a cut).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub at: Vec<f64>,
    /// Morph targets that close the eyes (default `eyeBlinkLeft`,
    /// `eyeBlinkRight`).
    #[serde(default = "blink_shapes", skip_serializing_if = "is_blink_shapes")]
    pub shapes: Vec<String>,
    /// Eyelid nodes that turn shut about their own X axis.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub lids: Vec<String>,
    /// Degrees the `lids` turn when shut.
    #[serde(default = "lid_angle", skip_serializing_if = "is_lid_angle")]
    #[schemars(range(min = -180.0, max = 180.0))]
    pub lid_angle: f32,
}

/// Eye motion: look-at, saccades and eye-look morph targets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Eyes {
    /// Eye nodes, the character's left eye first; each looks along its
    /// own +Z. Leave empty for faces whose eyes move only by morph
    /// targets (`shapes`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub nodes: Vec<String>,
    /// What they look at: a node id or `"$camera"`. Without it they look
    /// ahead, still darting about.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub look_at: Option<String>,
    /// Furthest the eyes turn from straight ahead, `[sideways, up/down]`
    /// degrees.
    #[serde(default = "eye_range", skip_serializing_if = "is_eye_range")]
    pub range: [f32; 2],
    /// Small quick jumps of gaze that keep eyes alive.
    #[serde(default, skip_serializing_if = "Saccade::is_default")]
    pub saccade: Saccade,
    /// Also drive the ARKit eye-look morph targets (`eyeLookOutLeft`,
    /// `eyeLookUpRight`, ...) from where the eyes point.
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub shapes: bool,
}

/// Saccades: random small gaze jumps, seeded.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Saccade {
    /// Average seconds between jumps.
    #[serde(default = "saccade_every", skip_serializing_if = "is_saccade_every")]
    #[schemars(range(min = 0.05, max = 30.0))]
    pub every: f32,
    /// Largest jump from the look direction, degrees (0 turns them off).
    #[serde(default = "saccade_size", skip_serializing_if = "is_saccade_size")]
    #[schemars(range(min = 0.0, max = 30.0))]
    pub size: f32,
}

impl Default for Saccade {
    fn default() -> Self {
        Saccade {
            every: saccade_every(),
            size: saccade_size(),
        }
    }
}

impl Saccade {
    fn is_default(&self) -> bool {
        *self == Saccade::default()
    }
}

/// Head look-at, shared with the neck and clamped.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Head {
    /// The head node; it faces its own +Z.
    pub node: String,
    /// What it turns toward: a node id or `"$camera"`.
    pub look_at: String,
    /// A neck node above the head that takes `share` of the turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub neck: Option<String>,
    /// Furthest the head turns, `[sideways, up/down]` degrees; the turn
    /// eases into the limit instead of stopping dead.
    #[serde(default = "head_range", skip_serializing_if = "is_head_range")]
    pub range: [f32; 2],
    /// Fraction of the turn the neck takes, 0..1.
    #[serde(default = "share", skip_serializing_if = "is_share")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub share: f32,
    /// How far it turns toward the target, 0..1.
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub influence: f32,
}

/// Breathing.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Breathe {
    /// The chest bone that rises (default: the character's node).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node: Option<String>,
    /// Breaths per minute.
    #[serde(default = "rate", skip_serializing_if = "is_rate")]
    #[schemars(range(min = 1.0, max = 60.0))]
    pub rate: f32,
    /// Degrees the chest tips back on each breath.
    #[serde(default = "breath_angle", skip_serializing_if = "is_breath_angle")]
    #[schemars(range(min = 0.0, max = 20.0))]
    pub angle: f32,
    /// How far it lifts on each breath, in scene units (added to its
    /// position).
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 10.0))]
    pub lift: f32,
}

/// Speech-driven head, eyes, brows and blinks (see [`Face::speech`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Speech {
    /// Degrees the head (`face.head`) nods on a full-strength accent.
    #[serde(default = "nod", skip_serializing_if = "is_nod")]
    #[schemars(range(min = 0.0, max = 20.0))]
    pub nod: f32,
    /// Degrees of slow, seeded head drift while it talks or listens.
    #[serde(default = "drift", skip_serializing_if = "is_drift")]
    #[schemars(range(min = 0.0, max = 10.0))]
    pub drift: f32,
    /// Degrees the eyes look away from `eyes.look_at` as a phrase starts
    /// (0 keeps them on it).
    #[serde(default = "look_away", skip_serializing_if = "is_look_away")]
    #[schemars(range(min = 0.0, max = 30.0))]
    pub look_away: f32,
    /// Brow lift on a full pitch rise, 0..1 (a third of it on the most
    /// prominent words even when the pitch stays flat).
    #[serde(default = "brows", skip_serializing_if = "is_brows")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub brows: f32,
    /// Morph targets that lift the brows.
    #[serde(default = "brow_shapes", skip_serializing_if = "is_brow_shapes")]
    pub brow_shapes: Vec<String>,
    /// Cheek raise on a full-strength stressed syllable, 0..1.
    #[serde(default = "cheeks", skip_serializing_if = "is_cheeks")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub cheeks: f32,
    /// Morph targets that raise the cheeks.
    #[serde(default = "cheek_shapes", skip_serializing_if = "is_cheek_shapes")]
    pub cheek_shapes: Vec<String>,
}

impl Default for Speech {
    fn default() -> Self {
        Speech {
            nod: nod(),
            drift: drift(),
            look_away: look_away(),
            brows: brows(),
            brow_shapes: brow_shapes(),
            cheeks: cheeks(),
            cheek_shapes: cheek_shapes(),
        }
    }
}

impl Face {
    /// Visit every node id this face refers to (`"$camera"` included).
    pub fn refs(&mut self, mut f: impl FnMut(&mut String)) {
        if let Some(b) = &mut self.blink {
            b.lids.iter_mut().for_each(&mut f);
        }
        if let Some(e) = &mut self.eyes {
            e.nodes.iter_mut().for_each(&mut f);
            if let Some(l) = &mut e.look_at {
                f(l);
            }
        }
        if let Some(h) = &mut self.head {
            f(&mut h.node);
            f(&mut h.look_at);
            if let Some(n) = &mut h.neck {
                f(n);
            }
        }
        if let Some(n) = self.breathe.as_mut().and_then(|b| b.node.as_mut()) {
            f(n);
        }
    }
}

fn yes() -> bool {
    true
}
fn is_true(b: &bool) -> bool {
    *b
}
fn one() -> f32 {
    1.0
}
fn is_one(v: &f32) -> bool {
    *v == 1.0
}
fn is_zero(v: &f32) -> bool {
    *v == 0.0
}
fn blend() -> f32 {
    0.08
}
fn is_blend(v: &f32) -> bool {
    *v == blend()
}
fn lead() -> f32 {
    0.04
}
fn is_lead(v: &f32) -> bool {
    *v == lead()
}
fn attack() -> f32 {
    0.04
}
fn is_attack(v: &f32) -> bool {
    *v == attack()
}
fn release() -> f32 {
    0.09
}
fn is_release(v: &f32) -> bool {
    *v == release()
}
fn jaw_angle() -> f32 {
    20.0
}
fn is_jaw_angle(v: &f32) -> bool {
    *v == jaw_angle()
}
fn x_axis() -> crate::Vec3 {
    [1.0, 0.0, 0.0]
}
fn is_x_axis(v: &crate::Vec3) -> bool {
    *v == x_axis()
}
fn blink_every() -> f32 {
    4.0
}
fn is_blink_every(v: &f32) -> bool {
    *v == blink_every()
}
fn jitter() -> f32 {
    0.6
}
fn is_jitter(v: &f32) -> bool {
    *v == jitter()
}
fn blink_duration() -> f32 {
    0.2
}
fn is_blink_duration(v: &f32) -> bool {
    *v == blink_duration()
}
fn blink_shapes() -> Vec<String> {
    vec!["eyeBlinkLeft".into(), "eyeBlinkRight".into()]
}
fn is_blink_shapes(v: &[String]) -> bool {
    v == blink_shapes()
}
fn lid_angle() -> f32 {
    30.0
}
fn is_lid_angle(v: &f32) -> bool {
    *v == lid_angle()
}
fn eye_range() -> [f32; 2] {
    [30.0, 20.0]
}
fn is_eye_range(v: &[f32; 2]) -> bool {
    *v == eye_range()
}
fn saccade_every() -> f32 {
    1.2
}
fn is_saccade_every(v: &f32) -> bool {
    *v == saccade_every()
}
fn saccade_size() -> f32 {
    2.5
}
fn is_saccade_size(v: &f32) -> bool {
    *v == saccade_size()
}
fn head_range() -> [f32; 2] {
    [45.0, 25.0]
}
fn is_head_range(v: &[f32; 2]) -> bool {
    *v == head_range()
}
fn share() -> f32 {
    0.35
}
fn is_share(v: &f32) -> bool {
    *v == share()
}
fn rate() -> f32 {
    14.0
}
fn is_rate(v: &f32) -> bool {
    *v == rate()
}
fn breath_angle() -> f32 {
    1.5
}
fn is_breath_angle(v: &f32) -> bool {
    *v == breath_angle()
}
fn nod() -> f32 {
    6.0
}
fn is_nod(v: &f32) -> bool {
    *v == nod()
}
fn drift() -> f32 {
    1.5
}
fn is_drift(v: &f32) -> bool {
    *v == drift()
}
fn look_away() -> f32 {
    9.0
}
fn is_look_away(v: &f32) -> bool {
    *v == look_away()
}
fn brows() -> f32 {
    0.5
}
fn is_brows(v: &f32) -> bool {
    *v == brows()
}
fn brow_shapes() -> Vec<String> {
    vec![
        "browInnerUp".into(),
        "browOuterUpLeft".into(),
        "browOuterUpRight".into(),
    ]
}
fn is_brow_shapes(v: &[String]) -> bool {
    v == brow_shapes()
}
fn cheeks() -> f32 {
    0.15
}
fn is_cheeks(v: &f32) -> bool {
    *v == cheeks()
}
fn cheek_shapes() -> Vec<String> {
    vec!["cheekSquintLeft".into(), "cheekSquintRight".into()]
}
fn is_cheek_shapes(v: &[String]) -> bool {
    v == cheek_shapes()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracks_and_faces_parse_with_defaults() {
        let l: LipSync = serde_json::from_str(
            r#"{"target": "hero", "audio": "vo.wav", "visemes": [{"t": 0, "v": "X"}, {"t": 0.1, "v": "D", "w": 0.5}]}"#,
        )
        .unwrap();
        assert_eq!(l.audio, AudioRef::Src("vo.wav".into()));
        assert_eq!(l.visemes[1].v, Viseme::D);
        assert_eq!(l.visemes[1].w, 0.5);
        assert_eq!(l.visemes[0].w, 1.0);
        assert_eq!(l.blend, 0.08);
        assert!(l.shape(Viseme::D).contains(&("jawOpen", 0.75)));
        let l: LipSync = serde_json::from_str(
            r#"{"target": "hero", "audio": 2, "shapes": {"D": {"jawOpen": 1}}}"#,
        )
        .unwrap();
        assert_eq!(l.audio, AudioRef::Index(2));
        assert_eq!(l.shape(Viseme::D), vec![("jawOpen", 1.0)]);
        let f: Face = serde_json::from_str(
            r#"{"blink": {}, "eyes": {"look_at": "$camera"}, "head": {"node": "h", "look_at": "cam"}, "breathe": {}}"#,
        )
        .unwrap();
        assert_eq!(f.blink.as_ref().unwrap().shapes, blink_shapes());
        assert_eq!(f.eyes.as_ref().unwrap().saccade, Saccade::default());
        assert!(f.eyes.as_ref().unwrap().shapes);
        assert_eq!(f.head.as_ref().unwrap().range, [45.0, 25.0]);
        assert_eq!(f.breathe.as_ref().unwrap().rate, 14.0);
        // Defaults stay out of the serialized form.
        assert_eq!(
            serde_json::to_string(&f.blink.unwrap()).unwrap(),
            "{}",
            "defaults are skipped"
        );
    }

    #[test]
    fn every_viseme_has_a_letter_and_rest_is_empty() {
        for v in Viseme::ALL {
            assert_eq!(Viseme::from_letter(v.letter()), Some(v));
            assert_eq!(
                serde_json::to_string(&v).unwrap(),
                format!("\"{}\"", v.letter())
            );
        }
        assert!(Viseme::X.arkit().is_empty());
        assert!(Viseme::A.arkit().iter().all(|(n, _)| *n != "jawOpen"));
    }
}
