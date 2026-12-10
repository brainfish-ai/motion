//! The Motion SDK asset library: reusable props, buildings, plants,
//! characters, skies and effects that scenes place by stable id
//! (`{"asset": "street/lamp-post-iron"}`).
//!
//! Each asset has a manifest under `assets/library/<category>/` (what it
//! is, its licence and source, and computed facts: hashes, real-world size,
//! pivot, bounds, LODs, material slots, clips, rig). Most assets are made
//! by seeded generators in [`gen`] and never stored as binaries; the rest
//! are CC0 files downloaded from a pinned URL and checked against their
//! sha256 ([`fetch`]).
//!
//! [`resolve`] turns `asset` references into prefabs of glTF model parts,
//! materials and lights before a scene is validated, so the engine (and
//! every browser bundle) only ever sees ordinary scene JSON. Native only.

pub mod build;
pub mod check;
pub mod fetch;
pub mod gen;
pub mod glb;
pub mod hdri;
pub mod library;
pub mod manifest;
pub mod material;
pub mod math;
pub mod mesh;
pub mod resolve;
pub mod sha256;
pub mod thumb;

pub use library::Library;
pub use manifest::{Category, Index, Kind, Manifest, Source};
pub use resolve::{resolve, Resolution, ResolveOptions};
