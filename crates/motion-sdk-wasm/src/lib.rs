//! # motion-sdk-wasm
//!
//! Motion SDK in the browser. The renderer draws into a canvas on WebGPU, or
//! on WebGL2 through the fallback build (feature `webgl`), and JavaScript
//! drives it with **one call per frame**:
//!
//! ```js
//! engine.frame(t, width, height, inputCount, messages /* NDJSON or undefined */)
//! ```
//!
//! * Pointer and scroll input is written into a shared `Float32Array`
//!   ([`input`] records) before the call, so no objects cross the boundary.
//! * `messages` batches everything textual that arrived since the last frame:
//!   JSON patches (an op object or an array of ops per line) plus `key` and
//!   `event` inputs. It is `undefined` on most frames.
//! * Frame counters come back through a shared stats array.
//! * Hosts that drive nodes every frame (games, physics, drag handles) write
//!   transform [`overrides`] into a second shared array and set the camera
//!   directly, skipping patch parsing and validation.
//!
//! The input and message handling in this crate is platform independent and
//! tested natively; only the canvas glue in `web` is wasm-specific.

pub mod input;
pub mod messages;
pub mod overrides;

#[cfg(target_arch = "wasm32")]
mod web;

pub use motion_sdk_render as render;
