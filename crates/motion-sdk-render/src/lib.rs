//! # motion-sdk-render
//!
//! Lean, deterministic wgpu renderer for Motion SDK scenes. Renders headless
//! natively and into canvas surfaces in the browser (WebGPU or WebGL2; device
//! limits are WebGL2-compatible).

/// A shader from `src/shaders`, minified by build.rs (no comments or
/// indentation; one statement per line).
macro_rules! shader {
    ($name:literal) => {
        include_str!(concat!(env!("OUT_DIR"), "/shaders/", $name))
    };
}
pub(crate) use shader;

/// Swap the `return <stub>;` body of WGSL function `name` for `call` and
/// append `extra` (how authoring-only shader code stays out of the lean
/// player: its shaders keep the stub).
#[cfg(feature = "motion-graphics")]
pub(crate) fn splice_stub(src: &str, name: &str, stub: &str, call: &str, extra: &str) -> String {
    let at = src.find(name).expect("shader stub missing");
    let ret = at + src[at..].find(stub).expect("shader stub body missing");
    let mut out = String::with_capacity(src.len() + extra.len() + call.len());
    out.push_str(&src[..ret]);
    out.push_str(call);
    out.push_str(&src[ret + stub.len()..]);
    out.push_str(extra);
    out
}

/// Keep the lines between `/*#if name*/` and `/*#else*/` / `/*#endif*/`
/// only when `name` is on: `key` bit `i` for `names[i]` (and the `#else`
/// lines when not). This is how a pipeline drops the shader code for
/// features its scene does not use: a software rasterizer (SwiftShader,
/// lavapipe) pays for every branch of an uber-shader on every pixel. The markers are block comments, so the
/// unspecialized source is still valid WGSL and survives build.rs.
pub(crate) fn specialize(src: &str, names: &[&str], key: u32) -> String {
    let mut out = String::with_capacity(src.len());
    // Bit `d` of `off`: the block open at depth `d` is dropped. Markers are
    // whole lines (build.rs strips their indentation).
    let (mut depth, mut off) = (0u32, 0u32);
    for line in src.split('\n') {
        if let Some(m) = line.strip_prefix("/*#") {
            if let Some(name) = m.strip_prefix("if ").and_then(|n| n.strip_suffix("*/")) {
                depth += 1;
                if !names
                    .iter()
                    .position(|n| *n == name)
                    .is_some_and(|i| key >> i & 1 != 0)
                {
                    off |= 1 << depth;
                }
            } else if m == "else*/" {
                off ^= 1 << depth;
            } else {
                off &= !(1 << depth);
                depth -= 1;
            }
        } else if off == 0 && !line.is_empty() {
            out.push_str(line);
            out.push('\n');
        }
    }
    debug_assert_eq!(depth, 0, "unbalanced /*#if*/ in a shader");
    out
}

mod bloom;
mod clip;
mod dof;
#[cfg(any(feature = "text3d", feature = "motion-graphics"))]
mod fill;
pub mod geometry;
pub mod gpu;
pub mod image;
mod mesh_pass;
#[cfg(feature = "models")]
pub mod model;
pub mod particles;
mod renderer;
#[cfg(feature = "motion-graphics")]
pub mod shape2d;
mod sprites;
mod targets;
pub mod text;
#[cfg(feature = "text3d")]
pub mod text3d;
pub mod texture;

pub use gpu::{Gpu, RenderError};
pub use image::{Diff, Image};
pub use mesh_pass::Frustum;
pub use motion_sdk_core as core;
pub use renderer::{FrameStats, Output, RenderOptions, Renderer};
pub use wgpu;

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

/// Linear to sRGB for one channel.
pub fn linear_to_srgb(c: f32) -> f32 {
    if c <= 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.powf(1.0 / 2.4) - 0.055
    }
}

/// A spec color in the renderer's working space: linear light normally, or
/// the raw sRGB values under legacy color management.
pub fn working(c: motion_sdk_spec::Color, legacy: bool) -> [f32; 4] {
    if legacy {
        [c.r, c.g, c.b, c.a]
    } else {
        linear(c)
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
