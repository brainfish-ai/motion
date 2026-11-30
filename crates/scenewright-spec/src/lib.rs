//! # scenewright-spec
//!
//! The declarative, agent-facing scene + timeline specification for Scenewright.
//! Agents write (or stream, as small JSON patches) a JSON document conforming to
//! this spec; the runtime renders it deterministically.

/// Version of the scene spec understood by this crate.
pub const SPEC_VERSION: &str = "0.1";
