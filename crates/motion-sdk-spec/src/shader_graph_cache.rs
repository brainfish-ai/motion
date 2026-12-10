//! Shader graph compilation and caching for runtime use.

use crate::{Material, Scene};

#[cfg(feature = "authoring")]
use crate::shader_graph_compiler::compile_wgsl;

#[cfg(all(feature = "authoring", feature = "webgl"))]
use crate::shader_graph_compiler::compile_glsl;

/// Compile all shader graphs in a scene and populate their cached code fields.
/// This runs at authoring/export time to prepare scenes for the player.
#[cfg(feature = "authoring")]
pub fn compile_shader_graphs(scene: &mut Scene) {
    for material in scene.materials.values_mut() {
        compile_material_shader_graph(material);
    }
}

/// Compile the shader graph in a material and cache the results.
#[cfg(feature = "authoring")]
pub fn compile_material_shader_graph(material: &mut Material) {
    if let Some(ref mut graph) = material.shader_graph {
        // Only compile if not already cached
        if graph._wgsl.is_none() {
            if let Ok(wgsl) = compile_wgsl(graph) {
                graph._wgsl = Some(wgsl);
            }
        }
        #[cfg(feature = "webgl")]
        if graph._glsl.is_none() {
            if let Ok(glsl) = compile_glsl(graph) {
                graph._glsl = Some(glsl);
            }
        }
    }
}

/// For non-authoring builds, provide a no-op function.
#[cfg(not(feature = "authoring"))]
pub fn compile_shader_graphs(_scene: &mut Scene) {
    // No-op in player builds
}

#[cfg(not(feature = "authoring"))]
pub fn compile_material_shader_graph(_material: &mut Material) {
    // No-op in player builds
}
