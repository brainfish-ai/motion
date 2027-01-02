//! Live physics for games and other per-frame hosts.
//!
//! A [`World`] holds spheres, planes, boxes, capsules and nets; spheres and
//! boxes can be dynamic. `step(dt)`
//! runs fixed ticks through an accumulator, so the result does not depend on
//! the frame rate, and every computation uses only IEEE exact operations, so a
//! replay gives identical bits on native and wasm builds.
//!
//! This is separate from the timeline's baked simulation in `motion-sdk-core`:
//! that one bakes a scene's declared bodies on load; this one is driven by a
//! host every frame.

pub mod aero;
pub mod impact;
pub mod math;
pub mod rigid;
pub mod world;

pub use aero::{Drag, Lift};
pub use impact::{Impulse, Material};
pub use math::{Quat, V3};
pub use world::{Body, BodyId, Config, Contact, Kind, Prediction, RayHit, Shape, Surface, World};
