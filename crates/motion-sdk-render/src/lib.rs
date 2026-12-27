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

/// Keep the lines between `#name` and `#.` (with `#~` for else) only when
/// `name` is on: `key` bit `i` for `names[i]`. build.rs rewrites the
/// readable `/*#if name*/` markers in the shader sources to these short
/// tokens, which ship in the wasm as text. This is how a pipeline drops
/// the shader code for features its scene does not use: a software
/// rasterizer (SwiftShader, lavapipe) pays for every branch of an
/// uber-shader on every pixel.
pub(crate) fn specialize(src: &str, key: u32) -> String {
    let mut out = String::with_capacity(src.len());
    // Bit `d` of `off`: the block open at depth `d` is dropped.
    let (mut depth, mut off) = (0u32, 0u32);
    for line in src.split('\n') {
        if let Some(name) = line.strip_prefix('#') {
            if name == "~" {
                off ^= 1 << depth;
            } else if name == "." {
                off &= !(1 << depth);
                depth -= 1;
            } else if let Ok(i) = name.parse::<u32>() {
                depth += 1;
                if key >> i & 1 == 0 {
                    off |= 1 << depth;
                }
            }
        } else if off == 0 && !line.is_empty() {
            out.push_str(line);
            out.push('\n');
        }
    }
    debug_assert_eq!(depth, 0, "unbalanced #if in a shader");
    out
}

#[cfg(test)]
mod specialize_tests {
    use super::specialize;
    // `#4` is fog, `#5` is shadow, matching `feature::` bit order.
    const SRC: &str = "keep\n#4\nin-fog\n#~\nno-fog\n#.\nafter\n#5\nin-shadow\n#.\nend\n";
    #[test]
    fn keeps_on_branches() {
        let s = specialize(SRC, 1 << 4);
        assert_eq!(s, "keep\nin-fog\nafter\nend\n");
        let s = specialize(SRC, 1 << 5);
        assert_eq!(s, "keep\nno-fog\nafter\nin-shadow\nend\n");
        let s = specialize(SRC, 0);
        assert_eq!(s, "keep\nno-fog\nafter\nend\n");
    }
}

mod bloom;
#[cfg(feature = "path-trace-cpu")]
pub mod bvh;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub mod bvh_compute;
mod clip;
#[cfg(feature = "controlnet")]
pub mod controlnet;
#[cfg(feature = "shader-graph")]
mod custom_post;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub mod denoise;
mod dof;
#[cfg(any(feature = "text3d", feature = "motion-graphics"))]
mod fill;
pub mod geometry;
pub mod gpu;
#[cfg(feature = "humanoid")]
pub mod humanoid;
pub mod image;
mod mesh_pass;
#[cfg(any(feature = "controlnet", feature = "humanoid"))]
pub mod mocap;
#[cfg(feature = "models")]
pub mod model;
#[cfg(feature = "motion-blur")]
mod motion_blur;
pub mod particles;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub mod path_trace;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub mod path_trace_config;
#[cfg(feature = "path-trace-cpu")]
pub mod path_trace_cpu;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub mod path_trace_film;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub mod path_trace_grade;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub mod path_trace_noise;
#[cfg(feature = "path-trace-cpu")]
pub mod path_trace_scene;
mod renderer;
#[cfg(feature = "motion-graphics")]
pub mod shape2d;
#[cfg(feature = "face")]
mod skin;
#[cfg(feature = "gpu-skin")]
mod skin_gpu;
#[cfg(feature = "splat")]
pub mod splat;
mod sprites;
#[cfg(feature = "face")]
pub mod strands;
#[cfg(feature = "studio")]
pub mod studio;
mod targets;
pub mod text;
#[cfg(feature = "text3d")]
pub mod text3d;
pub mod texture;

#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub use denoise::DenoiserBackend;
pub use gpu::{Gpu, RenderError};
pub use image::{Diff, Image};
pub use mesh_pass::Frustum;
pub use motion_sdk_core as core;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub use path_trace_config::{PathTraceConfig, PathTraceDevice};
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub use path_trace_film::FilmToneMapping;
#[cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]
pub use path_trace_grade::FilmGrade;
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
