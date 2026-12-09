//! Table-driven shader graph compiler for WGSL and GLSL ES 3.0.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use crate::material::*;
use crate::validate::Report;

// Node type encoding: F=float, 2=vec2, 3=vec3, 4=vec4
const F: u8 = 1;
const V2: u8 = 2;
const V3: u8 = 3;
const V4: u8 = 4;

// Template table: (output_type, shared_template, wgsl_specific, glsl_specific)
// Placeholders: $0, $1, $2 for inputs; {f} for float literal; {u} for uint literal
const TEMPLATES: &[(&str, u8, &str, &str, &str)] = &[
    // Math ops
    ("add", F, "$0+$1", "", ""),
    ("mul", F, "$0*$1", "", ""),
    ("mix", F, "mix($0,$1,$2)", "", ""),
    ("clamp", F, "clamp($0,{f},{f})", "", ""),
    ("sin", F, "sin($0)", "", ""),
    ("remap", F, "{f}+({f}-{f})*($0-{f})/({f}-{f})", "", ""),
    ("smoothstep", F, "smoothstep($0,$1,$2)", "", ""),
    // Noise (coord is $0, rest are literals)
    ("value", F, "value_noise($0*{f},{u})", "", ""),
    ("perlin", F, "perlin_noise($0*{f},{u})", "", ""),
    ("voronoi", F, "voronoi_noise($0*{f},{u})", "", ""),
    ("fbm", F, "fbm_noise($0*{f},{u},{u})", "", ""),
    // Color
    (
        "hsv",
        V3,
        "hsv2rgb(",
        "vec3<f32>($0,$1,$2)",
        "vec3($0,$1,$2)",
    ),
    // Texture
    (
        "texture",
        V3,
        "",
        "textureSample(tex_{n},samp_{n},$0).rgb",
        "texture(tex_{n},$0).rgb",
    ),
    // Fresnel
    (
        "fresnel",
        F,
        "pow(1.0-max(dot(normalize($0),normalize($1)),0.0),{f})",
        "",
        "",
    ),
];

pub fn validate_shader_graph(graph: &ShaderGraph, path: &str, report: &mut Report) {
    if graph.nodes.is_empty() {
        report.error(
            "shader_graph_empty",
            path.to_string() + "/nodes",
            "needs output".to_string(),
            "add output".to_string(),
        );
        return;
    }
    if !graph.nodes.contains_key("out") {
        report.error(
            "shader_graph_no_output",
            path.to_string() + "/nodes",
            "needs 'out'".to_string(),
            "add 'out'".to_string(),
        );
        return;
    }
    if !matches!(graph.nodes.get("out"), Some(ShaderNode::Output(_))) {
        report.error(
            "shader_graph_out_not_output",
            path.to_string() + "/nodes/out",
            "'out' wrong type".to_string(),
            "make output".to_string(),
        );
    }

    // Check dangling refs
    for (id, node) in &graph.nodes {
        for r in refs(node) {
            if !graph.nodes.contains_key(&r) {
                report.error(
                    "shader_graph_dangling_ref",
                    path.to_string() + "/nodes/" + id,
                    "missing ref".to_string(),
                    "add node".to_string(),
                );
            }
        }
    }

    // Cycle check
    if has_cycle(graph) {
        report.error(
            "shader_graph_cycle",
            path.to_string() + "/nodes",
            "cycle detected".to_string(),
            "remove cycle".to_string(),
        );
    }

    // Type check (compact)
    for (id, node) in &graph.nodes {
        check_types(graph, id, node, path, report);
    }
}

fn refs(node: &ShaderNode) -> Vec<String> {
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
            let mut v = vec![];
            if let Some(r) = &o.output.base_color {
                v.push(r.clone());
            }
            if let Some(r) = &o.output.roughness {
                v.push(r.clone());
            }
            if let Some(r) = &o.output.metalness {
                v.push(r.clone());
            }
            if let Some(r) = &o.output.emissive {
                v.push(r.clone());
            }
            if let Some(r) = &o.output.normal {
                v.push(r.clone());
            }
            if let Some(r) = &o.output.alpha {
                v.push(r.clone());
            }
            v
        }
    }
}

fn has_cycle(graph: &ShaderGraph) -> bool {
    let mut visited = BTreeSet::new();
    let mut stack = BTreeSet::new();
    for id in graph.nodes.keys() {
        if !visited.contains(id) && dfs(graph, id, &mut visited, &mut stack) {
            return true;
        }
    }
    false
}

fn dfs(
    graph: &ShaderGraph,
    id: &str,
    visited: &mut BTreeSet<String>,
    stack: &mut BTreeSet<String>,
) -> bool {
    visited.insert(id.to_string());
    stack.insert(id.to_string());
    if let Some(node) = graph.nodes.get(id) {
        for dep in refs(node) {
            if !visited.contains(&dep) {
                if dfs(graph, &dep, visited, stack) {
                    return true;
                }
            } else if stack.contains(&dep) {
                return true;
            }
        }
    }
    stack.remove(id);
    false
}

fn check_types(graph: &ShaderGraph, id: &str, node: &ShaderNode, path: &str, report: &mut Report) {
    fn chk(graph: &ShaderGraph, id: &str, r: &str, t: u8, path: &str, report: &mut Report) {
        if let Some(n) = graph.nodes.get(r) {
            if type_of(n) != t && !(t == V3 && type_of(n) == V4) && !(t == V2 && type_of(n) == V3) {
                report.error(
                    "shader_graph_type_mismatch",
                    path.to_string() + "/nodes/" + id,
                    "type".to_string(),
                    "fix".to_string(),
                );
            }
        }
    }
    match node {
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } | MathOp::Mul { a, b } => {
                chk(graph, id, a, F, path, report);
                chk(graph, id, b, F, path, report);
            }
            MathOp::Mix { a, b, t } => {
                chk(graph, id, a, F, path, report);
                chk(graph, id, b, F, path, report);
                chk(graph, id, t, F, path, report);
            }
            MathOp::Clamp { value, .. } | MathOp::Sin { value } | MathOp::Remap { value, .. } => {
                chk(graph, id, value, F, path, report)
            }
            MathOp::Smoothstep { edge0, edge1, x } => {
                chk(graph, id, edge0, F, path, report);
                chk(graph, id, edge1, F, path, report);
                chk(graph, id, x, F, path, report);
            }
        },
        ShaderNode::Noise(n) => match &n.noise {
            NoiseKind::Value { coord, .. }
            | NoiseKind::Perlin { coord, .. }
            | NoiseKind::Voronoi { coord, .. }
            | NoiseKind::Fbm { coord, .. } => chk(graph, id, coord, V2, path, report),
        },
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { t, .. } => chk(graph, id, t, F, path, report),
            ColorOp::Hsv { h, s, v } => {
                chk(graph, id, h, F, path, report);
                chk(graph, id, s, F, path, report);
                chk(graph, id, v, F, path, report);
            }
        },
        ShaderNode::Texture(t) => chk(graph, id, &t.uv, V2, path, report),
        ShaderNode::Fresnel(f) => {
            chk(graph, id, &f.fresnel.normal, V3, path, report);
            chk(graph, id, &f.fresnel.view_dir, V3, path, report);
        }
        ShaderNode::Output(o) => {
            if let Some(r) = &o.output.base_color {
                chk(graph, id, r, V3, path, report);
            }
            if let Some(r) = &o.output.roughness {
                chk(graph, id, r, F, path, report);
            }
            if let Some(r) = &o.output.metalness {
                chk(graph, id, r, F, path, report);
            }
            if let Some(r) = &o.output.emissive {
                chk(graph, id, r, V3, path, report);
            }
            if let Some(r) = &o.output.normal {
                chk(graph, id, r, V3, path, report);
            }
            if let Some(r) = &o.output.alpha {
                chk(graph, id, r, F, path, report);
            }
        }
        _ => {}
    }
}

fn type_of(node: &ShaderNode) -> u8 {
    match node {
        ShaderNode::Input(i) => match i.input {
            InputKind::Uv => V2,
            InputKind::Position | InputKind::Normal | InputKind::ViewDir => V3,
            InputKind::Time => F,
            InputKind::VertexColor => V4,
        },
        ShaderNode::Math(_) => F,
        ShaderNode::Noise(_) => F,
        ShaderNode::Color(_) => V3,
        ShaderNode::Texture(_) => V3,
        ShaderNode::Fresnel(_) => F,
        ShaderNode::Output(_) => 0,
    }
}

pub fn compile_wgsl(graph: &ShaderGraph) -> Result<String, String> {
    compile(graph, true)
}

pub fn compile_glsl(graph: &ShaderGraph) -> Result<String, String> {
    compile(graph, false)
}

fn compile(graph: &ShaderGraph, wgsl: bool) -> Result<String, String> {
    let order = topo_sort(graph)?;
    let mut code = String::with_capacity(2048);
    for id in order.iter().filter(|i| *i != "out") {
        if let Some(node) = graph.nodes.get(id) {
            emit(&mut code, id, node, wgsl);
        }
    }
    Ok(code)
}

fn emit(code: &mut String, id: &str, node: &ShaderNode, wgsl: bool) {
    let ty = match type_of(node) {
        F => "float",
        V2 => "vec2",
        V3 => "vec3",
        V4 => "vec4",
        _ => return,
    };
    if wgsl {
        code.push_str("let n_");
    } else {
        code.push_str(ty);
        code.push(' ');
        code.push_str("n_");
    }
    code.push_str(id);
    code.push_str("=");
    emit_expr(code, node, wgsl);
    code.push_str(";\n");
}

fn emit_expr(code: &mut String, node: &ShaderNode, wgsl: bool) {
    match node {
        ShaderNode::Input(i) => {
            let var = match (wgsl, i.input) {
                (true, InputKind::Uv) => "v_uv",
                (true, InputKind::Position) => "v_world_pos",
                (true, InputKind::Normal) => "v_normal",
                (true, InputKind::Time) => "frame.cam_pos.w",
                (true, InputKind::ViewDir) => "normalize(frame.cam_pos.xyz-v_world_pos)",
                (true, InputKind::VertexColor) => "v_tint",
                (false, InputKind::Uv) => "v_uv",
                (false, InputKind::Position) => "v_world_pos",
                (false, InputKind::Normal) => "v_normal",
                (false, InputKind::Time) => "u_time",
                (false, InputKind::ViewDir) => "normalize(u_camera_pos-v_world_pos)",
                (false, InputKind::VertexColor) => "v_tint",
            };
            code.push_str(var);
        }
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } => sub(code, "add", &[a, b], &[], wgsl),
            MathOp::Mul { a, b } => sub(code, "mul", &[a, b], &[], wgsl),
            MathOp::Mix { a, b, t } => sub(code, "mix", &[a, b, t], &[], wgsl),
            MathOp::Clamp { value, min, max } => sub(code, "clamp", &[value], &[*min, *max], wgsl),
            MathOp::Sin { value } => sub(code, "sin", &[value], &[], wgsl),
            MathOp::Remap {
                value,
                from_min,
                from_max,
                to_min,
                to_max,
            } => sub(
                code,
                "remap",
                &[value],
                &[*to_min, *to_max, *from_min, *from_max],
                wgsl,
            ),
            MathOp::Smoothstep { edge0, edge1, x } => {
                sub(code, "smoothstep", &[edge0, edge1, x], &[], wgsl)
            }
        },
        ShaderNode::Noise(n) => match &n.noise {
            NoiseKind::Value { coord, scale, seed } => {
                code.push_str("value_noise(n_");
                code.push_str(coord);
                code.push('*');
                code.push_str(&scale.to_string());
                code.push(',');
                code.push_str(&seed.to_string());
                code.push_str("u)");
            }
            NoiseKind::Perlin { coord, scale, seed } => {
                code.push_str("perlin_noise(n_");
                code.push_str(coord);
                code.push('*');
                code.push_str(&scale.to_string());
                code.push(',');
                code.push_str(&seed.to_string());
                code.push_str("u)");
            }
            NoiseKind::Voronoi { coord, scale, seed } => {
                code.push_str("voronoi_noise(n_");
                code.push_str(coord);
                code.push('*');
                code.push_str(&scale.to_string());
                code.push(',');
                code.push_str(&seed.to_string());
                code.push_str("u)");
            }
            NoiseKind::Fbm {
                coord,
                scale,
                octaves,
                seed,
            } => {
                code.push_str("fbm_noise(n_");
                code.push_str(coord);
                code.push('*');
                code.push_str(&scale.to_string());
                code.push(',');
                code.push_str(&octaves.to_string());
                code.push_str("u,");
                code.push_str(&seed.to_string());
                code.push_str("u)");
            }
        },
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { t, colors } => {
                if colors.len() < 2 {
                    code.push_str(if wgsl { "vec3<f32>(1.0)" } else { "vec3(1.0)" });
                } else {
                    code.push_str("color_ramp_");
                    code.push_str(&colors.len().to_string());
                    code.push_str("(n_");
                    code.push_str(t);
                    for c in colors {
                        code.push_str(if wgsl { ",vec3<f32>(" } else { ",vec3(" });
                        code.push_str(&c.r.to_string());
                        code.push(',');
                        code.push_str(&c.g.to_string());
                        code.push(',');
                        code.push_str(&c.b.to_string());
                        code.push(')');
                    }
                    code.push(')');
                }
            }
            ColorOp::Hsv { h, s, v } => {
                code.push_str("hsv2rgb(vec3");
                if wgsl {
                    code.push_str("<f32>");
                }
                code.push_str("(n_");
                code.push_str(h);
                code.push_str(",n_");
                code.push_str(s);
                code.push_str(",n_");
                code.push_str(v);
                code.push_str("))");
            }
        },
        ShaderNode::Texture(t) => {
            for (name, _, _shared, wgsl_spec, glsl_spec) in TEMPLATES {
                if *name == "texture" {
                    let spec = if wgsl { wgsl_spec } else { glsl_spec };
                    let s = spec
                        .replace("$0", &format!("n_{}", t.uv))
                        .replace("{n}", &t.texture);
                    code.push_str(&s);
                    return;
                }
            }
        }
        ShaderNode::Fresnel(f) => sub(
            code,
            "fresnel",
            &[&f.fresnel.normal, &f.fresnel.view_dir],
            &[f.fresnel.power],
            wgsl,
        ),
        ShaderNode::Output(_) => {}
    }
}

fn sub(code: &mut String, op: &str, inputs: &[&str], floats: &[f32], wgsl: bool) {
    for (name, _, shared, wgsl_spec, glsl_spec) in TEMPLATES {
        if *name == op {
            let mut s = shared.to_string();
            for (i, inp) in inputs.iter().enumerate() {
                s = s.replace(&format!("${}", i), &format!("n_{}", inp));
            }
            let mut fi = 0;
            while s.contains("{f}") && fi < floats.len() {
                s = s.replacen("{f}", &floats[fi].to_string(), 1);
                fi += 1;
            }
            if !wgsl_spec.is_empty() {
                s.push_str(if wgsl { wgsl_spec } else { glsl_spec });
            }
            code.push_str(&s);
            return;
        }
    }
}

fn topo_sort(graph: &ShaderGraph) -> Result<Vec<String>, String> {
    let mut in_deg: BTreeMap<String, usize> = BTreeMap::new();
    let mut adj: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for (id, node) in &graph.nodes {
        in_deg.entry(id.clone()).or_insert(0);
        adj.entry(id.clone()).or_default();
        for dep in refs(node) {
            *in_deg.entry(dep.clone()).or_insert(0) += 1;
            adj.entry(id.clone()).or_default().push(dep);
        }
    }
    let mut q: VecDeque<String> = VecDeque::new();
    for (id, &d) in &in_deg {
        if d == 0 {
            q.push_back(id.clone());
        }
    }
    let mut res = Vec::new();
    while let Some(id) = q.pop_front() {
        res.push(id.clone());
        if let Some(neighbors) = adj.get(&id) {
            for n in neighbors {
                if let Some(d) = in_deg.get_mut(n) {
                    *d -= 1;
                    if *d == 0 {
                        q.push_back(n.clone());
                    }
                }
            }
        }
    }
    if res.len() != graph.nodes.len() {
        return Err("cycle".to_string());
    }
    Ok(res)
}

pub fn infer_node_type(graph: &ShaderGraph, id: &str) -> Option<NodeType> {
    graph.nodes.get(id).map(|n| match type_of(n) {
        F => NodeType::Float,
        V2 => NodeType::Vec2,
        V3 => NodeType::Vec3,
        V4 => NodeType::Vec4,
        _ => NodeType::Float,
    })
}
