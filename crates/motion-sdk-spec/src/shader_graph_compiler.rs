//! Shader graph compiler: validates graphs and compiles them to WGSL and GLSL ES 3.0.

use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::fmt::Write as FmtWrite;

use crate::material::*;
use crate::validate::Report;

/// Validate a shader graph for cycles, type mismatches, and dangling references.
pub fn validate_shader_graph(graph: &ShaderGraph, path: &str, report: &mut Report) {
    if graph.nodes.is_empty() {
        report.error(
            "shader_graph_empty",
            format!("{path}/nodes"),
            "shader graph must have at least an output node",
            format!("add an output node: {{\"op\":\"add\",\"path\":\"{path}/nodes/out\",\"value\":{{\"output\":{{}}}}}}"),
        );
        return;
    }

    // Check for required output node
    if !graph.nodes.contains_key("out") {
        report.error(
            "shader_graph_no_output",
            format!("{path}/nodes"),
            "shader graph must have a node with id 'out' that is an output node",
            format!("add an output node: {{\"op\":\"add\",\"path\":\"{path}/nodes/out\",\"value\":{{\"output\":{{}}}}}}"),
        );
        return;
    }

    // Validate output node is actually an output
    if !matches!(graph.nodes.get("out"), Some(ShaderNode::Output(_))) {
        report.error(
            "shader_graph_out_not_output",
            format!("{path}/nodes/out"),
            "node 'out' must be an output node",
            format!("change to output node: {{\"op\":\"replace\",\"path\":\"{path}/nodes/out\",\"value\":{{\"output\":{{}}}}}}"),
        );
    }

    // Check for dangling references
    for (id, node) in &graph.nodes {
        let refs = get_node_inputs(node);
        for input_ref in refs {
            if !graph.nodes.contains_key(&input_ref) {
                let suggestion = did_you_mean(&input_ref, graph.nodes.keys().map(|s| s.as_str()));
                let fix = if let Some(suggested) = suggestion {
                    format!("did you mean '{suggested}'? {{\"op\":\"replace\",\"path\":\"{path}/nodes/{id}\",...}}")
                } else {
                    format!("add the referenced node or fix the reference in {path}/nodes/{id}")
                };
                report.error(
                    "shader_graph_dangling_ref",
                    format!("{path}/nodes/{id}"),
                    format!("node '{id}' references non-existent node '{input_ref}'"),
                    fix,
                );
            }
        }
    }

    // Check for cycles
    if let Some(cycle) = detect_cycle(graph) {
        let cycle_str = cycle.join(" -> ");
        report.error(
            "shader_graph_cycle",
            format!("{path}/nodes"),
            format!("shader graph contains a cycle: {cycle_str}"),
            format!("remove one of the connections in the cycle"),
        );
    }

    // Type check connections
    for (id, node) in &graph.nodes {
        type_check_node(graph, id, node, path, report);
    }
}

/// Get all node ids that this node references as inputs.
fn get_node_inputs(node: &ShaderNode) -> Vec<String> {
    match node {
        ShaderNode::Input(_) => vec![],
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } | MathOp::Mul { a, b } => vec![a.clone(), b.clone()],
            MathOp::Mix { a, b, t } => vec![a.clone(), b.clone(), t.clone()],
            MathOp::Clamp { value, .. } | MathOp::Sin { value } | MathOp::Remap { value, .. } => {
                vec![value.clone()]
            }
            MathOp::Smoothstep { edge0, edge1, x } => vec![edge0.clone(), edge1.clone(), x.clone()],
        },
        ShaderNode::Noise(n) => match &n.noise {
            NoiseKind::Value { coord, .. }
            | NoiseKind::Perlin { coord, .. }
            | NoiseKind::Voronoi { coord, .. }
            | NoiseKind::Fbm { coord, .. } => vec![coord.clone()],
        },
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { t, .. } => vec![t.clone()],
            ColorOp::Hsv { h, s, v } => vec![h.clone(), s.clone(), v.clone()],
        },
        ShaderNode::Texture(t) => vec![t.uv.clone()],
        ShaderNode::Fresnel(f) => vec![f.fresnel.normal.clone(), f.fresnel.view_dir.clone()],
        ShaderNode::Output(o) => {
            let mut refs = vec![];
            if let Some(r) = &o.output.base_color {
                refs.push(r.clone());
            }
            if let Some(r) = &o.output.roughness {
                refs.push(r.clone());
            }
            if let Some(r) = &o.output.metalness {
                refs.push(r.clone());
            }
            if let Some(r) = &o.output.emissive {
                refs.push(r.clone());
            }
            if let Some(r) = &o.output.normal {
                refs.push(r.clone());
            }
            if let Some(r) = &o.output.alpha {
                refs.push(r.clone());
            }
            refs
        }
    }
}

/// Detect cycles in the graph using DFS.
fn detect_cycle(graph: &ShaderGraph) -> Option<Vec<String>> {
    let mut visited = BTreeSet::new();
    let mut rec_stack = BTreeSet::new();
    let mut path = Vec::new();

    for id in graph.nodes.keys() {
        if !visited.contains(id) {
            if let Some(cycle) = dfs_cycle(graph, id, &mut visited, &mut rec_stack, &mut path) {
                return Some(cycle);
            }
        }
    }
    None
}

fn dfs_cycle(
    graph: &ShaderGraph,
    id: &str,
    visited: &mut BTreeSet<String>,
    rec_stack: &mut BTreeSet<String>,
    path: &mut Vec<String>,
) -> Option<Vec<String>> {
    visited.insert(id.to_string());
    rec_stack.insert(id.to_string());
    path.push(id.to_string());

    if let Some(node) = graph.nodes.get(id) {
        for dep in get_node_inputs(node) {
            if !visited.contains(&dep) {
                if let Some(cycle) = dfs_cycle(graph, &dep, visited, rec_stack, path) {
                    return Some(cycle);
                }
            } else if rec_stack.contains(&dep) {
                // Found a cycle
                let cycle_start = path.iter().position(|x| x == &dep).unwrap();
                let mut cycle = path[cycle_start..].to_vec();
                cycle.push(dep);
                return Some(cycle);
            }
        }
    }

    path.pop();
    rec_stack.remove(id);
    None
}

/// Type check a node's inputs against expected types.
fn type_check_node(
    graph: &ShaderGraph,
    id: &str,
    node: &ShaderNode,
    path: &str,
    report: &mut Report,
) {
    match node {
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } | MathOp::Mul { a, b } => {
                check_type(graph, id, a, NodeType::Float, path, report);
                check_type(graph, id, b, NodeType::Float, path, report);
            }
            MathOp::Mix { a, b, t } => {
                check_type(graph, id, a, NodeType::Float, path, report);
                check_type(graph, id, b, NodeType::Float, path, report);
                check_type(graph, id, t, NodeType::Float, path, report);
            }
            MathOp::Clamp { value, .. } | MathOp::Sin { value } | MathOp::Remap { value, .. } => {
                check_type(graph, id, value, NodeType::Float, path, report);
            }
            MathOp::Smoothstep { edge0, edge1, x } => {
                check_type(graph, id, edge0, NodeType::Float, path, report);
                check_type(graph, id, edge1, NodeType::Float, path, report);
                check_type(graph, id, x, NodeType::Float, path, report);
            }
        },
        ShaderNode::Noise(n) => match &n.noise {
            NoiseKind::Value { coord, .. }
            | NoiseKind::Perlin { coord, .. }
            | NoiseKind::Voronoi { coord, .. }
            | NoiseKind::Fbm { coord, .. } => {
                // Accept Vec2 or Vec3 for noise coordinates
                if let Some(input_node) = graph.nodes.get(coord) {
                    let input_type = input_node.output_type();
                    if input_type != NodeType::Vec2 && input_type != NodeType::Vec3 {
                        report.error(
                            "shader_graph_type_mismatch",
                            format!("{path}/nodes/{id}"),
                            format!(
                                "noise node expects vec2 or vec3 input, got {:?} from '{coord}'",
                                input_type
                            ),
                            format!("connect a vec2 or vec3 node to the coord input"),
                        );
                    }
                }
            }
        },
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { t, .. } => {
                check_type(graph, id, t, NodeType::Float, path, report);
            }
            ColorOp::Hsv { h, s, v } => {
                check_type(graph, id, h, NodeType::Float, path, report);
                check_type(graph, id, s, NodeType::Float, path, report);
                check_type(graph, id, v, NodeType::Float, path, report);
            }
        },
        ShaderNode::Texture(t) => {
            check_type(graph, id, &t.uv, NodeType::Vec2, path, report);
        }
        ShaderNode::Fresnel(f) => {
            check_type(graph, id, &f.fresnel.normal, NodeType::Vec3, path, report);
            check_type(graph, id, &f.fresnel.view_dir, NodeType::Vec3, path, report);
        }
        ShaderNode::Output(o) => {
            if let Some(r) = &o.output.base_color {
                // Accept Vec3 or Vec4 for base_color
                if let Some(input_node) = graph.nodes.get(r) {
                    let input_type = input_node.output_type();
                    if input_type != NodeType::Vec3 && input_type != NodeType::Vec4 {
                        report.error(
                            "shader_graph_type_mismatch",
                            format!("{path}/nodes/out"),
                            format!(
                                "base_color expects vec3 or vec4, got {:?} from '{r}'",
                                input_type
                            ),
                            format!("connect a vec3 or vec4 node to base_color"),
                        );
                    }
                }
            }
            if let Some(r) = &o.output.roughness {
                check_type(graph, "out", r, NodeType::Float, path, report);
            }
            if let Some(r) = &o.output.metalness {
                check_type(graph, "out", r, NodeType::Float, path, report);
            }
            if let Some(r) = &o.output.emissive {
                // Accept Vec3 or Vec4 for emissive
                if let Some(input_node) = graph.nodes.get(r) {
                    let input_type = input_node.output_type();
                    if input_type != NodeType::Vec3 && input_type != NodeType::Vec4 {
                        report.error(
                            "shader_graph_type_mismatch",
                            format!("{path}/nodes/out"),
                            format!(
                                "emissive expects vec3 or vec4, got {:?} from '{r}'",
                                input_type
                            ),
                            format!("connect a vec3 or vec4 node to emissive"),
                        );
                    }
                }
            }
            if let Some(r) = &o.output.normal {
                check_type(graph, "out", r, NodeType::Vec3, path, report);
            }
            if let Some(r) = &o.output.alpha {
                check_type(graph, "out", r, NodeType::Float, path, report);
            }
        }
        _ => {}
    }
}

fn check_type(
    graph: &ShaderGraph,
    node_id: &str,
    input_ref: &str,
    expected: NodeType,
    path: &str,
    report: &mut Report,
) {
    if let Some(input_node) = graph.nodes.get(input_ref) {
        let actual = input_node.output_type();
        if actual != expected {
            report.error(
                "shader_graph_type_mismatch",
                format!("{path}/nodes/{node_id}"),
                format!(
                    "expected {:?} from '{input_ref}', got {:?}",
                    expected, actual
                ),
                format!("connect a {:?} node or add a conversion", expected),
            );
        }
    }
}

/// Simple did-you-mean for suggestions.
fn did_you_mean<'a>(input: &str, candidates: impl Iterator<Item = &'a str>) -> Option<&'a str> {
    let input_lower = input.to_lowercase();
    candidates
        .filter(|c| {
            c.to_lowercase()
                .starts_with(&input_lower[..input_lower.len().min(3)])
        })
        .next()
}

/// Compile a shader graph to WGSL code.
pub fn compile_wgsl(graph: &ShaderGraph) -> Result<String, String> {
    let mut code = String::new();

    // Add noise functions if any noise nodes are present
    if graph
        .nodes
        .values()
        .any(|n| matches!(n, ShaderNode::Noise(_)))
    {
        code.push_str(crate::shader_noise::WGSL_NOISE_FUNCTIONS);
        code.push('\n');
    }

    // Topologically sort nodes
    let sorted = match topological_sort(graph) {
        Ok(s) => s,
        Err(e) => return Err(e),
    };

    // Generate WGSL code for each node
    for id in &sorted {
        if id == "out" {
            continue; // Output is handled separately
        }
        if let Some(node) = graph.nodes.get(id) {
            writeln!(&mut code, "let n_{id} = {};", node_to_wgsl(node, graph)).unwrap();
        }
    }

    Ok(code)
}

/// Compile a shader graph to GLSL ES 3.0 code.
pub fn compile_glsl(graph: &ShaderGraph) -> Result<String, String> {
    let mut code = String::new();

    // Topologically sort nodes
    let sorted = match topological_sort(graph) {
        Ok(s) => s,
        Err(e) => return Err(e),
    };

    // Generate GLSL code for each node
    for id in &sorted {
        if id == "out" {
            continue; // Output is handled separately
        }
        if let Some(node) = graph.nodes.get(id) {
            let type_str = match node.output_type() {
                NodeType::Float => "float",
                NodeType::Vec2 => "vec2",
                NodeType::Vec3 => "vec3",
                NodeType::Vec4 => "vec4",
            };
            writeln!(
                &mut code,
                "{} n_{} = {};",
                type_str,
                id,
                node_to_glsl(node, graph)
            )
            .unwrap();
        }
    }

    Ok(code)
}

/// Topologically sort nodes for code generation.
fn topological_sort(graph: &ShaderGraph) -> Result<Vec<String>, String> {
    let mut in_degree: BTreeMap<String, usize> = BTreeMap::new();
    let mut adj: BTreeMap<String, Vec<String>> = BTreeMap::new();

    // Build adjacency list and in-degree count
    for (id, node) in &graph.nodes {
        in_degree.entry(id.clone()).or_insert(0);
        adj.entry(id.clone()).or_insert_with(Vec::new);

        for dep in get_node_inputs(node) {
            *in_degree.entry(dep.clone()).or_insert(0) += 1;
            adj.entry(id.clone()).or_insert_with(Vec::new).push(dep);
        }
    }

    let mut queue: VecDeque<String> = VecDeque::new();
    for (id, &degree) in &in_degree {
        if degree == 0 {
            queue.push_back(id.clone());
        }
    }

    let mut result = Vec::new();
    while let Some(id) = queue.pop_front() {
        result.push(id.clone());
        if let Some(neighbors) = adj.get(&id) {
            for neighbor in neighbors {
                if let Some(degree) = in_degree.get_mut(neighbor) {
                    *degree -= 1;
                    if *degree == 0 {
                        queue.push_back(neighbor.clone());
                    }
                }
            }
        }
    }

    if result.len() != graph.nodes.len() {
        return Err("graph contains cycles".to_string());
    }

    Ok(result)
}

/// Convert a node to WGSL expression.
fn node_to_wgsl(node: &ShaderNode, graph: &ShaderGraph) -> String {
    match node {
        ShaderNode::Input(i) => match i.input {
            InputKind::Uv => "v_uv".to_string(),
            InputKind::Position => "v_world_pos".to_string(),
            InputKind::Normal => "v_normal".to_string(),
            InputKind::Time => "frame.cam_pos.w".to_string(),
            InputKind::ViewDir => "normalize(frame.cam_pos.xyz - v_world_pos)".to_string(),
            InputKind::VertexColor => "v_tint".to_string(),
        },
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } => format!("(n_{a} + n_{b})"),
            MathOp::Mul { a, b } => format!("(n_{a} * n_{b})"),
            MathOp::Mix { a, b, t } => format!("mix(n_{a}, n_{b}, n_{t})"),
            MathOp::Clamp { value, min, max } => format!("clamp(n_{value}, {min}, {max})"),
            MathOp::Smoothstep { edge0, edge1, x } => {
                format!("smoothstep(n_{edge0}, n_{edge1}, n_{x})")
            }
            MathOp::Remap {
                value,
                from_min,
                from_max,
                to_min,
                to_max,
            } => {
                let range = from_max - from_min;
                format!("({to_min} + (n_{value} - {from_min}) / {range} * ({to_max} - {to_min}))")
            }
            MathOp::Sin { value } => format!("sin(n_{value})"),
        },
        ShaderNode::Noise(n) => match &n.noise {
            NoiseKind::Value { coord, scale, seed } => {
                let coord_node = graph.nodes.get(coord);
                let dim = coord_node
                    .map(|n| n.output_type())
                    .unwrap_or(NodeType::Vec2);
                match dim {
                    NodeType::Vec2 => format!("value_noise_2d(n_{coord} * {scale}, {seed}u)"),
                    NodeType::Vec3 => format!("value_noise_3d(n_{coord} * {scale}, {seed}u)"),
                    _ => "0.5".to_string(),
                }
            }
            NoiseKind::Perlin { coord, scale, seed }
            | NoiseKind::Voronoi { coord, scale, seed } => {
                // Use value noise as a simple substitute for now
                let coord_node = graph.nodes.get(coord);
                let dim = coord_node
                    .map(|n| n.output_type())
                    .unwrap_or(NodeType::Vec2);
                match dim {
                    NodeType::Vec2 => format!("value_noise_2d(n_{coord} * {scale}, {seed}u)"),
                    NodeType::Vec3 => format!("value_noise_3d(n_{coord} * {scale}, {seed}u)"),
                    _ => "0.5".to_string(),
                }
            }
            NoiseKind::Fbm {
                coord,
                scale,
                octaves,
                seed,
            } => {
                let coord_node = graph.nodes.get(coord);
                let dim = coord_node
                    .map(|n| n.output_type())
                    .unwrap_or(NodeType::Vec2);
                match dim {
                    NodeType::Vec2 => format!("fbm_2d(n_{coord} * {scale}, {octaves}u, {seed}u)"),
                    NodeType::Vec3 => format!("fbm_3d(n_{coord} * {scale}, {octaves}u, {seed}u)"),
                    _ => "0.5".to_string(),
                }
            }
        },
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { colors, .. } => {
                if colors.len() >= 2 {
                    format!(
                        "vec3<f32>({}, {}, {})",
                        colors[0].r, colors[0].g, colors[0].b
                    )
                } else {
                    "vec3<f32>(1.0)".to_string()
                }
            }
            ColorOp::Hsv { h, s, v } => {
                format!("hsv_to_rgb(vec3<f32>(n_{h}, n_{s}, n_{v}))")
            }
        },
        ShaderNode::Texture(t) => {
            format!("textureSample(tex_array, tex_samp, n_{}, 0)", t.uv)
        }
        ShaderNode::Fresnel(f) => {
            let p = f.fresnel.power;
            format!(
                "pow(1.0 - max(dot(n_{}, n_{}), 0.0), {p})",
                f.fresnel.normal, f.fresnel.view_dir
            )
        }
        ShaderNode::Output(_) => "vec4<f32>(1.0)".to_string(),
    }
}

/// Convert a node to GLSL expression.
fn node_to_glsl(node: &ShaderNode, _graph: &ShaderGraph) -> String {
    match node {
        ShaderNode::Input(i) => match i.input {
            InputKind::Uv => "v_uv".to_string(),
            InputKind::Position => "v_world_pos".to_string(),
            InputKind::Normal => "v_normal".to_string(),
            InputKind::Time => "u_time".to_string(),
            InputKind::ViewDir => "normalize(u_cam_pos - v_world_pos)".to_string(),
            InputKind::VertexColor => "v_tint".to_string(),
        },
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } => format!("(n_{a} + n_{b})"),
            MathOp::Mul { a, b } => format!("(n_{a} * n_{b})"),
            MathOp::Mix { a, b, t } => format!("mix(n_{a}, n_{b}, n_{t})"),
            MathOp::Clamp { value, min, max } => format!("clamp(n_{value}, {min}, {max})"),
            MathOp::Smoothstep { edge0, edge1, x } => {
                format!("smoothstep(n_{edge0}, n_{edge1}, n_{x})")
            }
            MathOp::Remap {
                value,
                from_min,
                from_max,
                to_min,
                to_max,
            } => {
                let range = from_max - from_min;
                format!("({to_min} + (n_{value} - {from_min}) / {range} * ({to_max} - {to_min}))")
            }
            MathOp::Sin { value } => format!("sin(n_{value})"),
        },
        ShaderNode::Noise(n) => match &n.noise {
            NoiseKind::Value { coord, scale, seed } => {
                let coord_node = _graph.nodes.get(coord);
                let dim = coord_node
                    .map(|n| n.output_type())
                    .unwrap_or(NodeType::Vec2);
                match dim {
                    NodeType::Vec2 => format!("value_noise_2d(n_{coord} * {scale}, {seed}u)"),
                    NodeType::Vec3 => format!("value_noise_3d(n_{coord} * {scale}, {seed}u)"),
                    _ => "0.5".to_string(),
                }
            }
            NoiseKind::Perlin { coord, scale, seed }
            | NoiseKind::Voronoi { coord, scale, seed } => {
                let coord_node = _graph.nodes.get(coord);
                let dim = coord_node
                    .map(|n| n.output_type())
                    .unwrap_or(NodeType::Vec2);
                match dim {
                    NodeType::Vec2 => format!("value_noise_2d(n_{coord} * {scale}, {seed}u)"),
                    NodeType::Vec3 => format!("value_noise_3d(n_{coord} * {scale}, {seed}u)"),
                    _ => "0.5".to_string(),
                }
            }
            NoiseKind::Fbm {
                coord,
                scale,
                octaves,
                seed,
            } => {
                let coord_node = _graph.nodes.get(coord);
                let dim = coord_node
                    .map(|n| n.output_type())
                    .unwrap_or(NodeType::Vec2);
                match dim {
                    NodeType::Vec2 => format!("fbm_2d(n_{coord} * {scale}, {octaves}u, {seed}u)"),
                    NodeType::Vec3 => format!("fbm_3d(n_{coord} * {scale}, {octaves}u, {seed}u)"),
                    _ => "0.5".to_string(),
                }
            }
        },
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { colors, .. } => {
                if colors.len() >= 2 {
                    format!("vec3({}, {}, {})", colors[0].r, colors[0].g, colors[0].b)
                } else {
                    "vec3(1.0)".to_string()
                }
            }
            ColorOp::Hsv { h, s, v } => {
                format!("hsv_to_rgb(vec3(n_{h}, n_{s}, n_{v}))")
            }
        },
        ShaderNode::Texture(t) => {
            format!("texture(u_tex, n_{})", t.uv)
        }
        ShaderNode::Fresnel(f) => {
            let p = f.fresnel.power;
            format!(
                "pow(1.0 - max(dot(n_{}, n_{}), 0.0), {p})",
                f.fresnel.normal, f.fresnel.view_dir
            )
        }
        ShaderNode::Output(_) => "vec4(1.0)".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_empty_graph() {
        let graph = ShaderGraph::default();
        let mut report = Report::default();
        validate_shader_graph(&graph, "/materials/test", &mut report);
        assert!(report.errors().count() > 0);
    }

    #[test]
    fn test_simple_graph() {
        let mut nodes = BTreeMap::new();
        nodes.insert(
            "uv".to_string(),
            ShaderNode::Input(ShaderInput {
                input: InputKind::Uv,
            }),
        );
        nodes.insert(
            "out".to_string(),
            ShaderNode::Output(ShaderOutput {
                output: OutputConnections {
                    base_color: Some("uv".to_string()),
                    ..Default::default()
                },
            }),
        );
        let graph = ShaderGraph {
            nodes,
            _wgsl: None,
            _glsl: None,
        };
        let mut report = Report::default();
        validate_shader_graph(&graph, "/materials/test", &mut report);
        // Type mismatch: UV is vec2, base_color expects vec3/vec4
        assert!(report.errors().count() > 0);
    }
}
