//! # motion-sdk-core
//!
//! Runtime core for Motion SDK. Builds a flat, index-based scene graph from a
//! validated [`motion_sdk_spec::Scene`], evaluates the timeline, camera moves
//! and state machines at a time `t`, and writes the result into a reusable
//! [`FrameState`].
//!
//! Evaluation is a pure function of `(scene, t, input events)`: no wall clock
//! and no unseeded randomness, so the same inputs always give the same frame.
//! After warm-up, [`Evaluator::evaluate_into`] does not allocate.

pub mod camera;
#[cfg(feature = "physics")]
mod cloth;
#[cfg(feature = "contact")]
mod contact;
pub mod eval;
#[cfg(feature = "face")]
pub mod face;
#[cfg(feature = "film")]
pub mod film;
#[cfg(feature = "physics")]
mod flood;
pub mod follow;
pub mod graph;
#[cfg(feature = "physics")]
mod joints;
#[cfg(feature = "physics")]
pub mod physics;
#[cfg(feature = "rig")]
pub mod rig;
pub mod runtime;
#[cfg(feature = "physics")]
mod soft;
pub mod state_machine;

pub use camera::{CameraState, Projection};
pub use eval::{ClothFrame, Evaluator, FloodFrame, FrameState, NodeAnim, SoftFrame};
pub use follow::Traffic;
pub use graph::{NodeIndex, SceneGraph};
pub use motion_sdk_spec as spec;
pub use runtime::{CameraOverride, NodeOverride, Overrides};
pub use state_machine::{Inputs, MachineRuntime};
