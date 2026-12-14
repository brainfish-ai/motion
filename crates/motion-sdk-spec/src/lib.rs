//! # motion-sdk-spec
//!
//! The declarative, agent-facing scene + timeline specification for Motion SDK.
//! Agents write (or stream, as small JSON patches) a JSON document conforming to
//! this spec; the runtime renders it deterministically.

// Player builds (no `authoring`) keep the template expander, the semantic
// validator and path-tracking deserialisation compiled but unreferenced, so
// the linker drops them.
#![cfg_attr(not(feature = "authoring"), allow(dead_code, unused_imports))]

#[cfg(feature = "authoring")]
pub mod audio;
#[cfg(feature = "authoring")]
pub mod beats;
pub mod camera;
pub mod color;
#[cfg(feature = "shader-graph")]
pub mod custom_shader;
pub mod easing;
pub mod export;
pub mod expr;
#[cfg(feature = "face")]
pub mod eye;
#[cfg(feature = "face")]
pub mod face;
#[cfg(feature = "film")]
pub mod film;
#[cfg(feature = "film")]
pub mod finish;
#[cfg(feature = "authoring")]
pub mod gradient;
#[cfg(feature = "face")]
pub mod hair;
#[cfg(feature = "html")]
pub mod html;
#[cfg(feature = "authoring")]
pub mod humanoid;
pub mod instancing;
pub mod light;
pub mod material;
pub mod node;
pub mod noise;
pub mod patch;
pub mod path;
#[cfg(feature = "authoring")]
pub mod pattern;
pub mod physics;
pub mod prefab;
#[cfg(feature = "authoring")]
pub mod rig;
pub mod scene;
pub mod schema;
#[cfg(feature = "shader-graph")]
pub mod shader_graph_compiler;
#[cfg(feature = "authoring")]
pub mod shader_noise;
#[cfg(feature = "authoring")]
pub mod shape;
pub mod shot;
#[cfg(feature = "face")]
pub mod skin;
#[cfg(feature = "splat")]
pub mod splat;
#[cfg(feature = "film")]
pub mod staging;
pub mod state_machine;
#[cfg(feature = "stylise")]
pub mod stylise;
#[cfg(feature = "svg")]
pub mod svg;
#[cfg(feature = "authoring")]
pub mod text_dynamic;
pub mod timeline;
pub mod validate;
pub mod value_de;
#[cfg(all(feature = "authoring", feature = "stylise"))]
pub mod wiggle;

#[cfg(feature = "authoring")]
pub use audio::{AudioClip, AudioSource};
#[cfg(feature = "authoring")]
pub use beats::{Beats, Pulse};
pub use camera::*;
pub use color::*;
pub use easing::*;
pub use export::*;
#[cfg(feature = "face")]
pub use eye::{CatchlightShape, Cornea, EyeMaterial, Iris, LidShade, Sclera, TearFilm};
#[cfg(feature = "face")]
pub use face::{
    Accent, AudioRef, Blink, Breathe, Coarticulation, Corrective, Cue, Eyes, Face, Head, Jaw,
    LipSync, Saccade, Speech, Viseme,
};
#[cfg(feature = "film")]
pub use film::{
    Glow, GlowPulse, Mist, PostOverride, PulseShape, Rain, RemapKey, Sequence, Snow, TimeRemap,
    Weather, WetSurfaces,
};
#[cfg(feature = "film")]
pub use finish::{Finish, FinishOptions};
#[cfg(feature = "authoring")]
pub use gradient::Gradient;
#[cfg(feature = "face")]
pub use hair::{HairFlow, HairGeometry, HairMaterial, HairStrand};
#[cfg(feature = "html")]
pub use html::Html;
#[cfg(feature = "authoring")]
pub use humanoid::{RootMotion, HUMANOID_BONES, LIBRARY_CLIPS};
pub use instancing::*;
pub use light::*;
pub use material::*;
pub use node::*;
pub use noise::{FlatArea, Terrain};
#[cfg(feature = "authoring")]
pub use noise::{TerrainBowl, TerrainValley};
pub use patch::*;
pub use path::*;
#[cfg(feature = "authoring")]
pub use pattern::Pattern;
pub use physics::*;
pub use prefab::*;
#[cfg(feature = "authoring")]
pub use rig::{Aim, AimAxis, Attach, Bend, Constraint, Ground, Ik, Keep, Limit, LookAt, LookAxis};
pub use scene::*;
pub use schema::{all_schemas, patch_schema, report_schema, scene_schema};
#[cfg(feature = "authoring")]
pub use shape::Shape;
pub use shot::*;
#[cfg(feature = "face")]
pub use skin::{Cavity, Lips, Mouth, Pores, SkinMaterial, SkinZones, Wrinkles};
#[cfg(feature = "splat")]
pub use splat::{SplatLamp, SplatLight, SplatMesh, SplatPart, SplatSdf, SplatShape, Splats};
#[cfg(feature = "film")]
pub use staging::{ContactShadow, Dome, Lamp, Practical, PracticalGlow};
pub use state_machine::*;
#[cfg(feature = "print")]
pub use stylise::{DitherMode, HalftoneMode, InkMode, Riso};
#[cfg(feature = "stylise")]
pub use stylise::{PixelArt, Rays, Stylise};
#[cfg(feature = "svg")]
pub use svg::{Svg, SvgBone};
#[cfg(feature = "authoring")]
pub use text_dynamic::TextDynamic;
pub use timeline::*;
pub use validate::{
    did_you_mean, validate_scene, validate_str, validate_value, Issue, Mode, Report, Severity,
    Validated,
};
#[cfg(all(feature = "authoring", feature = "stylise"))]
pub use wiggle::Wiggle;

/// Version of the scene spec understood by this crate.
pub const SPEC_VERSION: &str = "0.1";

/// A 3D vector `[x, y, z]`.
pub type Vec3 = [f32; 3];

/// Compiles and runs the Rust snippets in the repository README.
#[doc = include_str!("../../../README.md")]
#[cfg(all(doctest, feature = "authoring"))]
pub struct ReadmeDoctests;

#[cfg(feature = "assets")]
pub mod asset;
#[cfg(feature = "assets")]
pub use asset::{asset_id_fix, AssetRef, AssetUse};
