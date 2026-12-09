//! Splice shader graph code into mesh shaders.

#![cfg(feature = "shader-graph")]

use std::collections::BTreeMap;

/// Splice compiled shader graph code into the mesh fragment shader.
/// Inserts the code after material properties are read but before PBR calculations.
pub fn splice_shader_graphs(
    src: &str,
    graphs: &BTreeMap<u32, (String, String)>, // material_index -> (wgsl, glsl)
) -> String {
    if graphs.is_empty() {
        return src.to_string();
    }

    // Find the anchor point: after iridescence is set, before PBR calculations begin
    let anchor = "\n    let irid = clamp(mat.extra.y, 0.0, 1.0);\n";

    if let Some(pos) = src.find(anchor) {
        let insert_point = pos + anchor.len();

        // Build shader graph evaluation code for all materials with graphs
        let mut splice_code = String::from("\n    // Shader graph evaluation\n");
        splice_code.push_str("    let mat_idx = u32(in.params.x + 0.5);\n");

        for (mat_idx, (wgsl, _)) in graphs.iter() {
            splice_code.push_str(&format!("    if (mat_idx == {}u) {{\n", mat_idx));
            splice_code.push_str("        // Material inputs\n");
            splice_code.push_str("        let sg_uv = in.uv;\n");
            splice_code.push_str("        let sg_position = in.world_pos;\n");
            splice_code.push_str("        let sg_normal = n;\n");
            splice_code.push_str("        let sg_time = frame.cam_pos.w;\n");
            splice_code.push_str("        let sg_view_dir = v;\n");
            splice_code.push_str("        let sg_vertex_color = in.tint;\n");
            splice_code.push('\n');

            // Insert the compiled graph code
            for line in wgsl.lines() {
                splice_code.push_str("        ");
                splice_code.push_str(line);
                splice_code.push('\n');
            }

            splice_code.push_str("    }\n");
        }

        // Insert the splice code at the anchor point
        let mut result = String::with_capacity(src.len() + splice_code.len());
        result.push_str(&src[..insert_point]);
        result.push_str(&splice_code);
        result.push_str(&src[insert_point..]);
        result
    } else {
        // Anchor not found, return original shader with a warning comment
        eprintln!("Warning: Could not find shader graph splice anchor in mesh.wgsl");
        src.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splice_inserts_at_correct_location() {
        let src = "\n    let irid = clamp(mat.extra.y, 0.0, 1.0);\n    let next_line = 1;";
        let mut graphs = BTreeMap::new();
        graphs.insert(0, ("let n_out = 1.0;".to_string(), String::new()));

        let result = splice_shader_graphs(src, &graphs);
        assert!(result.contains("// Shader graph evaluation"));
        assert!(result.contains("n_out"));
        assert!(result.contains("let next_line"));
    }
}
