//! # motion-sdk-render
//!
//! Lean, deterministic wgpu renderer for Motion SDK scenes. Renders headless
//! natively today; the same pipelines target WebGPU and WebGL2 in the browser
//! (device limits are WebGL2-compatible).

mod bloom;
pub mod geometry;
pub mod gpu;
pub mod image;
mod mesh_pass;
pub mod particles;
mod renderer;
mod sprites;
mod targets;
pub mod text;

pub use gpu::{Gpu, RenderError};
pub use image::{Diff, Image};
pub use mesh_pass::Frustum;
pub use motion_sdk_core as core;
pub use renderer::{FrameStats, RenderOptions, Renderer};

/// HDR scene color format.
pub const HDR_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba16Float;
pub const DEPTH_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;
/// Final 8-bit sRGB output.
pub const OUTPUT_FORMAT: wgpu::TextureFormat = wgpu::TextureFormat::Rgba8UnormSrgb;

/// sRGB to linear for one channel.
pub fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// Linear RGBA (alpha untouched) from a spec color.
pub fn linear(c: motion_sdk_spec::Color) -> [f32; 4] {
    [
        srgb_to_linear(c.r),
        srgb_to_linear(c.g),
        srgb_to_linear(c.b),
        c.a,
    ]
}
