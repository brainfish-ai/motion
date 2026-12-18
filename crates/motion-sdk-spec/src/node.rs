//! Scene nodes: meshes, text, particles and plain transform groups.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use std::collections::BTreeMap;

use serde_json::Value;

use crate::{Color, Instances, Repeat, Vec3};

/// A node in the scene graph.
///
/// Nodes live in a flat map keyed by id (`/nodes/<id>`), which keeps JSON
/// patches short and stable. Hierarchy is expressed with `parent`. A node with
/// none of `mesh`, `text` or `particles` is a plain group/empty.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Node {
    /// Id of the parent node. Omit for root nodes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    #[serde(default)]
    pub transform: Transform,
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub visible: bool,
    /// Node opacity multiplier, 0..1 (inherited by children).
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub opacity: f32,
    /// Whether pointer events (hover/click triggers) hit this node.
    #[serde(default = "yes", skip_serializing_if = "is_true")]
    pub interactive: bool,
    /// 2D stacking order: each layer sits 0.01 world units nearer the
    /// viewer (+Z), so with an orthographic camera looking down -Z higher
    /// layers draw on top. Inherited by children (a group's layer lifts
    /// everything in it).
    /// Authoring builds only (the browser loads the authoring bundle for it).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "is_zero_i32")]
    #[schemars(range(min = -1000, max = 1000))]
    pub layer: i32,
    /// Keep this node and its children out of `post.stylise` and
    /// `post.rays`: drawn crisp on top of the stylised frame (captions,
    /// titles, UI). Overlays always draw over the scene.
    #[cfg(feature = "stylise")]
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub overlay: bool,
    /// 2D mask: only the part of this node and its descendants inside this
    /// rectangle (in the node's XY plane, moving with it) is drawn. Slide
    /// content in from outside it for reveals. The nearest clip wins.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<Clip>,
    /// Replaces the material's base color for this node only, so one
    /// material can serve many differently colored nodes (animated `color`
    /// tracks still win). Per-instance colors multiply it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mesh: Option<Mesh>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<Text>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub particles: Option<Particles>,
    /// Ride a path from `paths` (adds to `transform.position`; turns to
    /// face along the path).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follow: Option<crate::Follow>,
    /// Visible only while a signal shows one of these states.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_when: Option<crate::ShowWhen>,
    /// Place a prefab here: its nodes become children of this node.
    #[serde(rename = "use", default, skip_serializing_if = "Option::is_none")]
    pub use_prefab: Option<String>,
    /// Prefab parameter values for this placement (may be `=` expressions
    /// using `i`, `n`, `ix`, `iy`, `iz` when repeated).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[schemars(with = "BTreeMap<String, Value>")]
    pub params: BTreeMap<String, Value>,
    /// Per-template overrides, keyed by the prefab's node ids and merged
    /// into those templates (`{"body": {"visible": false}}`).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[schemars(with = "BTreeMap<String, Value>")]
    pub with: BTreeMap<String, Value>,
    /// Stamp out copies of this node (and its prefab) as `<id>.<k>`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat: Option<Repeat>,
    /// Make it a rigid body: it falls, tumbles and collides (see `physics`).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body: Option<crate::Body>,
    /// Break this box into chunks at a given time (see `Shatter`).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shatter: Option<crate::Shatter>,
    /// Simulated water over an area around this node (see `Flood`).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flood: Option<crate::Flood>,
    /// Inverse kinematics: turn the bones above this node so it reaches a
    /// goal (see `Ik`). Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ik: Option<crate::Ik>,
    /// Constraints applied in order after the keyed pose and IK: `attach`,
    /// `aim`, `limit` (see `Constraint`). Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub constrain: Vec<crate::Constraint>,
    /// Foot contacts: `[start, end]` seconds windows in which this goal's
    /// keyed position holds still (the value at `start`), so a foot solved
    /// onto it can't slide. Root-level nodes only (their position is their
    /// world position). Applied to the main timeline when the scene
    /// expands. Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub plant: Vec<[f64; 2]>,
    /// Simulated cloth sheet on this node (see `Cloth`).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloth: Option<crate::Cloth>,
    /// Articulated XPBD joint connecting this node's `body` to another rigid body (see `Joint`).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub joint: Option<crate::Joint>,
    /// PhysHand-style layered soft tissue pad on this node (see `SoftTissue`).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub soft: Option<crate::SoftTissue>,
    /// An SVG drawing, expanded into shape nodes `<id>#<svg id>` under this
    /// one (see `Svg`). In the browser it loads the authoring bundle (or the
    /// WebGL2 fallback); `motion-sdk expand` turns it into plain shapes.
    #[cfg(feature = "svg")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub svg: Option<crate::Svg>,
    /// An HTML + CSS Flexbox/Grid layout expanded into 3D `rounded_box` and
    /// `text` nodes `<id>#<element id>` under this one (see `Html`).
    #[cfg(feature = "html")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub html: Option<crate::Html>,
    /// A cloud of Gaussian splats: signed-distance shapes sampled into soft
    /// discs, and/or a `.ply` / `.splat` file (see `Splats`). Opt-in: native
    /// tools and the splat browser bundles draw it.
    #[cfg(feature = "splat")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub splats: Option<crate::Splats>,
    /// Face life for a character: blinks, eye saccades, eyes and head
    /// that look at something, breathing (see `Face`). Mouths move with
    /// `timeline.lipsync`. Native renders and exports.
    #[cfg(feature = "face")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub face: Option<crate::Face>,
    /// Rain, snow or ground mist over an area around this node, expanded
    /// into particle systems `<id>#rain`, `<id>#splashes`, ... under it
    /// (see `Weather`). Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weather: Option<crate::Weather>,
    /// A soft shadow on the ground under this node (`<id>#contact`), so it
    /// sits on the floor. Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub contact_shadow: Option<crate::ContactShadow>,
    /// A light that belongs to this prop and moves with it: a lamp's pool
    /// or a glowing prop's spill (`lighting.lights["<id>_practical"]`).
    /// Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub practical: Option<crate::Practical>,
    /// A sky dome around this node (node `<id>#dome`, material and texture
    /// `<id>_dome`) so no shot looks past the set into the void. Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dome: Option<crate::Dome>,
    /// A library asset by id (`"street/lamp-post-iron"`, or `{"id": ...,
    /// "seed": 3}`): native tools resolve it into model parts, materials
    /// and lights under this node. `motion-sdk assets search` finds ids.
    #[cfg(feature = "assets")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset: Option<crate::AssetRef>,
}

fn yes() -> bool {
    true
}
fn one() -> f32 {
    1.0
}
fn is_true(b: &bool) -> bool {
    *b
}
fn is_one(v: &f32) -> bool {
    *v == 1.0
}

/// What kind of content a node carries.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NodeKind {
    Group,
    Mesh,
    Text,
    Particles,
    /// A Gaussian splat cloud.
    #[cfg(feature = "splat")]
    Splats,
}

impl Node {
    /// The node's kind. If several content fields are set (a validation
    /// error) the first of mesh, text, particles wins.
    pub fn kind(&self) -> NodeKind {
        if self.mesh.is_some() {
            NodeKind::Mesh
        } else if self.text.is_some() {
            NodeKind::Text
        } else if self.particles.is_some() {
            NodeKind::Particles
        } else if self.splats_set() {
            #[cfg(feature = "splat")]
            return NodeKind::Splats;
            #[cfg(not(feature = "splat"))]
            NodeKind::Group
        } else {
            NodeKind::Group
        }
    }

    /// Number of content fields set; anything above 1 is invalid.
    pub fn content_count(&self) -> usize {
        self.mesh.is_some() as usize
            + self.text.is_some() as usize
            + self.particles.is_some() as usize
            + self.splats_set() as usize
    }

    fn splats_set(&self) -> bool {
        #[cfg(feature = "splat")]
        return self.splats.is_some();
        #[cfg(not(feature = "splat"))]
        false
    }

    /// The material reference used by this node, if any.
    pub fn material(&self) -> Option<&str> {
        let m = self
            .mesh
            .as_ref()
            .and_then(|m| m.material.as_deref())
            .or_else(|| self.text.as_ref().and_then(|t| t.material.as_deref()));
        #[cfg(feature = "authoring")]
        let m = m
            .or_else(|| self.flood.as_ref().and_then(|f| f.material.as_deref()))
            .or_else(|| self.cloth.as_ref().and_then(|c| c.material.as_deref()))
            .or_else(|| self.soft.as_ref().and_then(|s| s.material.as_deref()));
        m
    }

    /// Expands into generated nodes: a prefab placement, a `repeat`, a
    /// `shatter`, an SVG drawing (`svg`), or an HTML 3D layout (`html`).
    pub fn templated(&self) -> bool {
        #[cfg(feature = "svg")]
        if self.svg.is_some() {
            return true;
        }
        #[cfg(feature = "html")]
        if self.html.is_some() {
            return true;
        }
        #[cfg(feature = "film")]
        if self.weather.is_some() {
            return true;
        }
        self.use_prefab.is_some() || self.repeat.is_some() || self.shatters()
    }

    /// Visit the node ids this node's `ik` and `constrain` refer to.
    #[cfg(feature = "authoring")]
    pub fn rig_refs(&mut self, mut f: impl FnMut(&mut String)) {
        if let Some(ik) = &mut self.ik {
            f(&mut ik.target);
            if let Some(p) = &mut ik.pole {
                f(p);
            }
        }
        for c in &mut self.constrain {
            match c {
                crate::Constraint::Attach(a) => f(&mut a.to),
                crate::Constraint::Aim(a) => f(&mut a.at),
                crate::Constraint::LookAt(a) => f(&mut a.at),
                crate::Constraint::Limit(_) => {}
            }
        }
        #[cfg(feature = "face")]
        if let Some(face) = &mut self.face {
            face.refs(&mut f);
        }
    }

    /// Breaks apart at some point (`shatter`, authoring builds only).
    pub fn shatters(&self) -> bool {
        #[cfg(feature = "authoring")]
        return self.shatter.is_some();
        #[cfg(not(feature = "authoring"))]
        false
    }
}

/// Position, rotation (Euler XYZ, degrees) and scale.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Transform {
    pub position: Vec3,
    /// Euler angles in degrees, applied X then Y then Z.
    pub rotation: Vec3,
    pub scale: Vec3,
}

impl Default for Transform {
    fn default() -> Self {
        Self {
            position: [0.0; 3],
            rotation: [0.0; 3],
            scale: [1.0; 3],
        }
    }
}

/// A primitive mesh with a material.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Mesh {
    pub geometry: Geometry,
    /// Name of an entry in `materials`, or `"preset:<name>"` (e.g.
    /// `"preset:chrome"`). Omit for the default material.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    #[serde(default = "yes")]
    pub cast_shadows: bool,
    #[serde(default = "yes")]
    pub receive_shadows: bool,
    /// Draw many copies with a single instanced draw call.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instances: Option<Instances>,
    /// Bend the mesh with a procedural rig: other nodes act as bones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skin: Option<Skin>,
    /// Turn the mesh to face the camera every frame, keeping its position
    /// and scale: `spherical` points its +z at the camera (its +y stays as
    /// close to the node's up as it can), `cylindrical` turns it only about
    /// its own +y (trees, flames, standing impostors). Use it on planes with
    /// `angle` flipbooks so they never go edge-on; the flipbook still picks
    /// its frame from the node's own facing. Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub billboard: Option<Billboard>,
    /// Bend this mesh in the global wind (`environment.wind`): grass blades,
    /// trees, flags. Vertices with local y > 0 tip along +x/+z; the root
    /// stays put. Off by default. Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub wind: bool,
}

/// How a mesh turns to face the camera.
#[cfg(feature = "authoring")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Billboard {
    /// Face the camera fully.
    Spherical,
    /// Turn only about the node's own +y.
    Cylindrical,
}

/// A procedural rig. Each vertex follows the bones nearest to it (weights
/// blend smoothly across joints), measured in the bind pose: every node's
/// `transform` without animation. Animate the bones (usually their
/// rotation) and the mesh bends with them. A bone reaches from its origin
/// to the origin of its first child in the list; the last bone in a chain
/// is a point. Give the mesh enough rings to bend (capsules and cylinders
/// have them).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Skin {
    /// Node ids, root first, e.g. `["hip", "knee", "ankle"]` where each is a
    /// child of the one before.
    pub bones: Vec<String>,
    /// How far (world units) weights blend across a joint. Default: a
    /// quarter of the average bone length.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend: Option<f32>,
    /// Hand weights that override the automatic ones: `[vertex, bone]`
    /// pins a vertex to a bone (its index in `bones`); a fraction blends to
    /// the next bone, e.g. `[12, 1.5]` is half `bones[1]`, half `bones[2]`.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub weights: Vec<[f32; 2]>,
}

/// Built-in procedural geometry. Written as `{"sphere": {"radius": 1}}`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Geometry {
    Box {
        #[serde(default = "unit3")]
        size: Vec3,
    },
    RoundedBox {
        #[serde(default = "unit3")]
        size: Vec3,
        #[serde(default = "bevel")]
        radius: f32,
    },
    Sphere {
        #[serde(default = "one")]
        radius: f32,
        #[serde(default = "segments")]
        segments: u32,
    },
    Plane {
        #[serde(default = "unit2")]
        size: [f32; 2],
    },
    Cylinder {
        #[serde(default = "half")]
        radius: f32,
        #[serde(default = "one")]
        height: f32,
        /// Sides around the axis (3..=64). Use 5-8 for thin stems and
        /// scattered copies: far fewer triangles.
        #[serde(default = "lathe_segments", skip_serializing_if = "is_lathe_segments")]
        segments: u32,
    },
    Cone {
        #[serde(default = "half")]
        radius: f32,
        #[serde(default = "one")]
        height: f32,
        /// Sides around the axis (3..=64). Use 5-8 for thin stems and
        /// scattered copies: far fewer triangles.
        #[serde(default = "lathe_segments", skip_serializing_if = "is_lathe_segments")]
        segments: u32,
    },
    /// A vertical card standing on y = 0, tapered to a point at the tip:
    /// grass blades, leaf cards. Face +z; pair with `double_sided` and
    /// `mesh.wind`. Authoring builds.
    #[cfg(feature = "authoring")]
    Blade {
        /// Root width in metres (tapers to a point at the tip).
        #[serde(default = "blade_width")]
        width: f32,
        /// Height in metres.
        #[serde(default = "one")]
        height: f32,
        /// Cross-sections from root to tip (1..=16).
        #[serde(default = "blade_segments", skip_serializing_if = "is_blade_segments")]
        segments: u32,
    },
    Capsule {
        #[serde(default = "quarter")]
        radius: f32,
        #[serde(default = "one")]
        length: f32,
    },
    Torus {
        #[serde(default = "one")]
        radius: f32,
        #[serde(default = "tube")]
        tube: f32,
    },
    TorusKnot {
        #[serde(default = "one")]
        radius: f32,
        #[serde(default = "tube")]
        tube: f32,
        #[serde(default = "two")]
        p: u32,
        #[serde(default = "three")]
        q: u32,
    },
    Icosahedron {
        #[serde(default = "one")]
        radius: f32,
        /// Subdivision level, 0 = faceted.
        #[serde(default)]
        detail: u32,
    },
    /// Seeded noise heightfield on the XZ plane: rolling ground, or ridged
    /// mountains with `"ridged": true`. Scatter rocks on it with the
    /// `on_terrain` instance layout.
    Terrain(crate::Terrain),
    /// A flat 2D vector shape in the XY plane (rect, circle, ellipse,
    /// polygon or Bézier; filled, or stroked with `stroke`). Authoring
    /// builds only (the browser loads the authoring bundle for it).
    #[cfg(feature = "authoring")]
    Shape(crate::Shape),
    /// A glTF 2.0 model (`.glb`, or `.gltf` with embedded buffers). Nothing
    /// draws until it loads.
    Model(Model),
    /// Strand hair: curves (root first) drawn as tapered ribbons facing the
    /// camera, for scalp hair, baby hair, flyaways, brows and lashes. Shade
    /// it with a material that has `hair`. Native renders.
    #[cfg(feature = "face")]
    Hair(crate::HairGeometry),
}

/// Triangles from a glTF file, with its node transforms applied. Without a
/// `material` on the mesh, the CLI and native renders shade it with the
/// file's own materials: base colour, metal/rough, normal, occlusion and
/// emissive factors and textures (embedded, data URIs or files next to the
/// model; PNG and JPEG), `KHR_texture_transform`, alpha modes and
/// `doubleSided`, one draw per material, also while a clip plays. A
/// `material` on the mesh shades the whole model instead; set one in
/// browser builds, which use the default material when it is missing, or
/// give each part its own node with `mesh` and `material`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Model {
    /// A data URI, a path next to the scene, or (in the browser) a URL.
    pub src: String,
    /// Only the glTF meshes or nodes with this name (default: all of them).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mesh: Option<String>,
    /// Scale it so its largest side is this long, centred on the node with
    /// its base at y = 0 (default: the file's own units, metres in glTF).
    /// glTF models face +z.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fit: Option<f32>,
    /// Play one of the file's animation clips: skinned characters bend
    /// with their skeleton, and animated parts move with their nodes. The
    /// clip runs on scene time, so it scrubs and loops with the timeline.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animation: Option<ModelAnimation>,
    /// Drive glTF skin joints from scene nodes (glTF joint node name -> scene
    /// node id). Unmapped joints stay in their glTF rest pose (or follow their
    /// parent joint). Each mapped joint inherits the scene node's world delta
    /// from its rest transform, so articulated physics bodies or keyframed
    /// nodes can directly deform a rigged `.glb`. With an `animation` playing,
    /// that delta is layered on the clip's pose instead (a look-at head on
    /// a walking body), and morph weights still apply.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub bones: BTreeMap<String, String>,
    /// Morph target (Blender shape key) weights, by target name (glTF
    /// `extras.targetNames`, which Blender writes) or index (`"0"`), usually
    /// 0..1. They win over the file's own weights and a playing clip's
    /// `weights` channels; targets left out keep those. Players can also set
    /// them every frame without patches (`Player.setMorphWeights`).
    /// Authoring builds (the lean player has no models).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub morph: BTreeMap<String, f32>,
    /// Humanoid bones the automatic detection gets wrong or misses:
    /// canonical bone (`hips`, `spine`, `chest`, `upper_chest`, `neck`,
    /// `head`, `left_shoulder`, `left_upper_arm`, `left_lower_arm`,
    /// `left_hand`, `left_upper_leg`, `left_lower_leg`, `left_foot`,
    /// `left_toes`, the `right_` ones, and optional fingers such as
    /// `left_index_proximal`) -> glTF node name. Most rigs need none: bones
    /// are found from common naming conventions and the skeleton's shape.
    /// `library:` clips retarget through this map. Native renders (the CLI
    /// and video export).
    #[cfg(feature = "humanoid")]
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub humanoid: BTreeMap<String, String>,
    /// Read and ignored: only native builds act on it.
    #[cfg(all(feature = "authoring", not(feature = "humanoid")))]
    #[serde(default, skip_serializing)]
    #[schemars(skip)]
    pub humanoid: serde::de::IgnoredAny,
}

/// Which glTF clip a model plays, and how fast.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ModelAnimation {
    /// The clip's name in the file (default: its first clip), or
    /// `library:<name>` for a clip from the bundled CC0 humanoid library
    /// (`library:walk`, `library:sit`, `library:wave`, ...), retargeted onto
    /// this model's skeleton: any humanoid rig plays any library clip.
    /// Library clips play in native renders (CLI, export).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clip: Option<String>,
    /// Playback rate: 2 is double speed, negative plays backwards.
    #[serde(default = "one")]
    pub speed: f32,
    /// Clip time, in seconds, at scene time 0 (offset copies so they don't
    /// move in step).
    #[serde(default)]
    pub offset: f32,
    /// Repeat the clip (default); `false` plays it once and holds the last
    /// pose.
    #[serde(default = "yes", rename = "loop")]
    pub looped: bool,
    /// Seconds to crossfade when `clip` changes (a patch or a state
    /// machine switching Walk to Run): the old clip keeps playing and fades
    /// out over this long, so the switch doesn't snap. 0 (default) snaps.
    /// Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = 0.0, max = 10.0))]
    pub fade: f32,
    /// More clips mixed over the first, in order: a `weight`ed blend (half
    /// walk, half run) or an `additive` layer (a wave or a breath on top of
    /// any walk). Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub layers: Vec<ClipLayer>,
    /// The ground a `library:` clip covers (a walk's stride): `apply`
    /// (default) moves the model forward from its node as it plays, a
    /// stride further every loop; `in_place` keeps it over the node, for
    /// moving it with the timeline or a path. Native renders.
    #[cfg(feature = "humanoid")]
    #[serde(default, skip_serializing_if = "is_default")]
    pub root_motion: crate::humanoid::RootMotion,
    /// Read and ignored: only native builds act on it.
    #[cfg(all(feature = "authoring", not(feature = "humanoid")))]
    #[serde(default, skip_serializing)]
    #[schemars(skip)]
    pub root_motion: serde::de::IgnoredAny,
    /// Keep a `library:` clip's feet still while they're on the ground:
    /// each planted foot holds its spot and the leg bends to reach it, so
    /// retargeted walks don't slide. Native renders.
    #[cfg(feature = "humanoid")]
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub plant_feet: bool,
    /// Read and ignored: only native builds act on it.
    #[cfg(all(feature = "authoring", not(feature = "humanoid")))]
    #[serde(default, skip_serializing)]
    #[schemars(skip)]
    pub plant_feet: serde::de::IgnoredAny,
}

/// A clip mixed over a model's main clip.
#[cfg(feature = "authoring")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ClipLayer {
    /// The clip's name in the file, or `library:<name>` (see
    /// `ModelAnimation.clip`).
    pub clip: String,
    /// 0..1: how much it wins. A blend moves the pose this far toward the
    /// layer's; an additive layer adds this much of its motion.
    #[serde(default = "one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub weight: f32,
    /// Add the clip's motion (its difference from its own first frame) on
    /// top, instead of blending toward its pose. For gestures, breathing
    /// and recoil over a locomotion clip.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub additive: bool,
    /// Playback rate (default 1).
    #[serde(default = "one")]
    pub speed: f32,
    /// Clip time, in seconds, at scene time 0.
    #[serde(default)]
    pub offset: f32,
    /// Repeat the clip (default); `false` plays it once and holds.
    #[serde(default = "yes", rename = "loop")]
    pub looped: bool,
}

#[cfg(feature = "humanoid")]
fn is_default<T: Default + PartialEq>(v: &T) -> bool {
    *v == T::default()
}

#[cfg(feature = "authoring")]
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}

#[cfg(feature = "authoring")]
fn is_zero_i32(v: &i32) -> bool {
    *v == 0
}

fn unit3() -> Vec3 {
    [1.0; 3]
}
fn unit2() -> [f32; 2] {
    [1.0; 2]
}
fn half() -> f32 {
    0.5
}
fn quarter() -> f32 {
    0.25
}
fn tube() -> f32 {
    0.3
}
fn bevel() -> f32 {
    0.1
}
fn two() -> u32 {
    2
}
fn three() -> u32 {
    3
}
fn lathe_segments() -> u32 {
    64
}
fn is_lathe_segments(n: &u32) -> bool {
    *n == 64
}
fn segments() -> u32 {
    48
}
#[cfg(feature = "authoring")]
fn blade_width() -> f32 {
    0.08
}
#[cfg(feature = "authoring")]
fn blade_segments() -> u32 {
    4
}
#[cfg(feature = "authoring")]
fn is_blade_segments(n: &u32) -> bool {
    *n == 4
}

/// A rectangular (optionally rounded) 2D clip region.
#[cfg(feature = "authoring")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Clip {
    /// `[width, height]`, centred on the node (plus `offset`).
    pub rect: [f32; 2],
    /// Corner radius.
    #[serde(default)]
    pub radius: f32,
    /// Centre offset from the node, `[x, y]`.
    #[serde(default)]
    pub offset: [f32; 2],
}

/// Extrudable 3D (or flat) text using bundled fonts.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Text {
    pub content: String,
    #[serde(default)]
    pub font: Font,
    /// Cap height in world units.
    #[serde(default = "one")]
    pub size: f32,
    /// Extrusion depth in world units: the letters become solid, lit glyphs
    /// that cast shadows and keep their entrance animation. 0 renders flat
    /// text. In the browser this needs the authoring bundle (the lean player
    /// draws it flat).
    #[serde(default)]
    pub depth: f32,
    #[serde(default)]
    pub align: TextAlign,
    /// Extra letter spacing in em.
    #[serde(default)]
    pub letter_spacing: f32,
    /// Wrap width in world units (0 = no wrapping).
    #[serde(default)]
    pub max_width: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub material: Option<String>,
    /// Built-in entrance animation.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animate_in: Option<TextAnimation>,
    /// Content that changes over time: a counter, a scramble reveal or
    /// word swaps (authoring builds).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dynamic: Option<crate::TextDynamic>,
    /// A solid stroke drawn behind flat text, e.g. dark-edged captions
    /// (authoring builds; extruded text ignores it).
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke: Option<TextStroke>,
}

/// A solid stroke around flat text.
#[cfg(feature = "authoring")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TextStroke {
    /// Stroke colour (black by default).
    #[serde(default = "stroke_color")]
    pub color: Color,
    /// Thickness in world units, about 0.05-0.15 of the text `size`.
    pub width: f32,
}

#[cfg(feature = "authoring")]
fn stroke_color() -> Color {
    Color::BLACK
}

/// Bundled, license-clean fonts (deterministic glyph output).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Font {
    Inter,
    #[default]
    InterBold,
    SpaceGrotesk,
    JetbrainsMono,
    PlayfairDisplay,
    /// Heavy display face for hooks and titles.
    DisplayBlack,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextAlign {
    Left,
    #[default]
    Center,
    Right,
}

/// Per-glyph entrance animations.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TextAnimation {
    pub preset: TextAnimationPreset,
    #[serde(default)]
    pub start: f64,
    /// Seconds between consecutive glyphs.
    #[serde(default = "stagger")]
    pub stagger: f64,
}

fn stagger() -> f64 {
    0.04
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TextAnimationPreset {
    Typewriter,
    FadeUp,
    PopIn,
    BlurIn,
    SplitFlip,
    /// Each letter tips up from lying flat, overshooting a little (best on
    /// extruded text).
    #[cfg(feature = "authoring")]
    FlipIn,
    /// Each letter drops in from above and bounces to rest.
    #[cfg(feature = "authoring")]
    DropIn,
    /// Each letter spins half a turn about its upright axis as it grows in.
    #[cfg(feature = "authoring")]
    SpinIn,
    /// Each letter tumbles in from a scattered, tilted start towards the
    /// camera (seeded, so every render matches).
    #[cfg(feature = "authoring")]
    TumbleIn,
}

/// A deterministic (seeded) GPU particle system.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Particles {
    /// Tuned look; explicit fields override it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<ParticlePreset>,
    #[serde(default = "particle_count")]
    #[schemars(range(min = 1, max = 100000))]
    pub count: u32,
    #[serde(default)]
    pub emitter: Emitter,
    /// Particle lifetime in seconds.
    #[serde(default = "two_f64")]
    pub lifetime: f64,
    /// Initial speed in units/second.
    #[serde(default = "one")]
    pub speed: f32,
    /// Particle size in world units.
    #[serde(default = "particle_size")]
    pub size: f32,
    /// Color over lifetime (evenly spaced gradient stops).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub colors: Vec<Color>,
    #[serde(default)]
    pub gravity: Vec3,
    /// Overrides the scene seed for this system.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
    /// Emit in a cone around this direction (node-local) instead of every
    /// way; `spread` is the cone's half-angle in degrees.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<Vec3>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0, max = 180))]
    pub spread: Option<f32>,
    /// Air drag per second: particles shoot out and slow down (spray, sparks).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0))]
    pub drag: Option<f32>,
    /// Size multiplier at the end of life (spray and smoke billow, sparks shrink).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0))]
    pub grow: Option<f32>,
    /// Brightness multiplier; above 1 the particles glow through bloom.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0))]
    pub glow: Option<f32>,
    /// Motion streaks: draw each particle stretched along its velocity over
    /// this many seconds of travel (0.05 to 0.1 for rain-like snow, sparks,
    /// tracer fire). Sparks streak by default; 0 turns that off.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0, max = 1))]
    pub stretch: Option<f32>,
    /// Leave particles where they were born when the node moves (engine
    /// spray, exhaust, snow around a moving camera) instead of carrying them along.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub trail: bool,
    /// Shade particles with the scene's lights, sky/ambient bounce and
    /// directional shadow map (soft volumetric wrap lighting + forward
    /// scattering). Default `false` (unlit). Enabled automatically by `dust`.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub lit: bool,
    /// Emit once as a burst from `start` instead of cycling continuously.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub burst: bool,
    /// Delay emission until this time in seconds (default 0).
    #[serde(default, skip_serializing_if = "is_zero_f64")]
    pub start: f64,
}

fn is_zero_f64(v: &f64) -> bool {
    *v == 0.0
}

fn particle_count() -> u32 {
    500
}
fn two_f64() -> f64 {
    2.0
}
fn particle_size() -> f32 {
    0.03
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ParticlePreset {
    Confetti,
    Sparkles,
    Embers,
    Snow,
    Starfield,
    Bokeh,
    Smoke,
    /// White water or wheel spray: bursts out fast, billows and fades.
    Spray,
    /// Hot sparks: bright, fast, falling and shrinking.
    Sparks,
    /// Sun-lit, shadowed volumetric dust / stone smoke: wispy multi-octave puffs
    /// that billow, grow, rotate slowly, and catch directional sunlight and shadows.
    Dust,
}

/// Where particles spawn.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Emitter {
    Point,
    Sphere {
        radius: f32,
    },
    Box {
        size: Vec3,
    },
    /// Spawn on the surface of another node's mesh.
    Surface {
        node: String,
    },
}

impl Default for Emitter {
    fn default() -> Self {
        Emitter::Sphere { radius: 1.0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn minimal_mesh_node() {
        let n: Node = serde_json::from_str(r#"{"mesh":{"geometry":{"sphere":{}}}}"#).unwrap();
        assert_eq!(n.kind(), NodeKind::Mesh);
        assert_eq!(n.transform.scale, [1.0; 3]);
        assert!(matches!(
            n.mesh.unwrap().geometry,
            Geometry::Sphere { radius, segments: 48 } if radius == 1.0
        ));
    }

    #[test]
    fn empty_node_is_a_group() {
        let n: Node = serde_json::from_str("{}").unwrap();
        assert_eq!(n.kind(), NodeKind::Group);
        assert!(!serde_json::to_string(&n).unwrap().contains("visible"));
    }

    #[test]
    fn unknown_fields_are_rejected() {
        let err = serde_json::from_str::<Node>(r#"{"transfrom":{}}"#).unwrap_err();
        assert!(err.to_string().contains("unknown field `transfrom`"));
    }

    #[test]
    fn text_and_particles() {
        let n: Node = serde_json::from_str(
            r#"{"text":{"content":"Hello","animate_in":{"preset":"fade_up"}}}"#,
        )
        .unwrap();
        assert_eq!(n.kind(), NodeKind::Text);
        let n: Node =
            serde_json::from_str(r#"{"particles":{"preset":"sparkles","emitter":"point"}}"#)
                .unwrap();
        assert_eq!(n.particles.unwrap().emitter, Emitter::Point);
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn blade_and_wind_round_trip() {
        let n: Node = serde_json::from_str(
            r#"{"mesh":{"geometry":{"blade":{"width":0.08,"height":1.2}},"wind":true}}"#,
        )
        .unwrap();
        let m = n.mesh.unwrap();
        assert!(m.wind);
        assert!(matches!(
            m.geometry,
            Geometry::Blade { width, height, segments: 4 }
                if (width - 0.08).abs() < 1e-6 && (height - 1.2).abs() < 1e-6
        ));
    }
}
