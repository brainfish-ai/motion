//! Shader graphs: a small reader over the material's JSON (no serde
//! derives, so the authoring wasm pays only for what it compiles),
//! validation and the WGSL (and native-only GLSL ES 3.0) emitter.
//!
//! The emitted WGSL is a block of statements for `fs_mesh`/`fs_matte` in
//! mesh.wgsl: it reads the fragment inputs (`in.uv`, `in.world_pos`, ...)
//! and assigns the connected outputs to `base`, `emissive`, `opacity`,
//! `sg_r` (roughness) and `sg_m` (metalness). Every operand is cast to the
//! type its operation takes, so any graph that reads compiles.

use std::collections::BTreeMap;
#[cfg(feature = "shader-graph-validate")]
use std::collections::BTreeSet;
use std::fmt::Write;

use serde_json::{Map, Value};

use crate::material::*;
#[cfg(feature = "shader-graph-validate")]
use crate::validate::Report;
use crate::Color;

const F: u8 = 1;
const V2: u8 = 2;
const V3: u8 = 3;
const V4: u8 = 4;

/// Where a graph failed to read (a JSON Pointer below the graph) and why.
pub type ReadError = (String, String);

/// Read a material's `shader_graph` JSON.
pub fn read_graph(v: &Value) -> Result<ShaderGraph, ReadError> {
    let g = obj(v, "")?;
    keys(g, "", &["nodes"])?;
    let mut nodes = BTreeMap::new();
    if let Some(n) = g.get("nodes") {
        for (id, node) in obj(n, "/nodes")? {
            if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
                return Err((
                    "/nodes".into(),
                    format!("node id `{id}` must use only letters, digits and `_`"),
                ));
            }
            nodes.insert(id.clone(), read_node(node, &format!("/nodes/{id}"))?);
        }
    }
    Ok(ShaderGraph { nodes })
}

fn obj<'a>(v: &'a Value, p: &str) -> Result<&'a Map<String, Value>, ReadError> {
    v.as_object()
        .ok_or_else(|| (p.into(), "expected an object".into()))
}

fn keys(m: &Map<String, Value>, p: &str, allowed: &[&str]) -> Result<(), ReadError> {
    match m.keys().find(|k| !allowed.contains(&k.as_str())) {
        Some(k) => Err((
            format!("{p}/{k}"),
            format!("unknown field `{k}`, expected {}", allowed.join(", ")),
        )),
        None => Ok(()),
    }
}

/// `{"name": body}` with `name` one of `names`.
fn variant<'a>(
    v: &'a Value,
    p: &str,
    names: &[&str],
) -> Result<(&'a str, &'a Value, String), ReadError> {
    if let Some(m) = v.as_object() {
        let mut it = m.iter();
        if let (Some((k, body)), None) = (it.next(), it.next()) {
            if names.contains(&k.as_str()) {
                return Ok((k, body, format!("{p}/{k}")));
            }
        }
    }
    Err((
        p.into(),
        format!("expected one key of {}", names.join(", ")),
    ))
}

fn id(m: &Map<String, Value>, k: &str, p: &str) -> Result<String, ReadError> {
    match m.get(k) {
        Some(Value::String(s)) => Ok(s.clone()),
        Some(_) => Err((format!("{p}/{k}"), "expected a node id".into())),
        None => Err((p.into(), format!("missing `{k}`"))),
    }
}

fn opt_id(m: &Map<String, Value>, k: &str, p: &str) -> Result<Option<String>, ReadError> {
    m.get(k).map(|_| id(m, k, p)).transpose()
}

fn num(m: &Map<String, Value>, k: &str, default: f32, p: &str) -> Result<f32, ReadError> {
    match m.get(k) {
        None => Ok(default),
        Some(v) => v
            .as_f64()
            .map(|x| x as f32)
            .ok_or_else(|| (format!("{p}/{k}"), "expected a number".into())),
    }
}

fn uint(m: &Map<String, Value>, k: &str, default: u32, p: &str) -> Result<u32, ReadError> {
    match m.get(k) {
        None => Ok(default),
        Some(v) => v
            .as_u64()
            .and_then(|x| u32::try_from(x).ok())
            .ok_or_else(|| (format!("{p}/{k}"), "expected a whole number".into())),
    }
}

fn read_node(v: &Value, p: &str) -> Result<ShaderNode, ReadError> {
    let m = obj(v, p)?;
    if m.contains_key("texture") {
        keys(m, p, &["texture", "uv"])?;
        return Ok(ShaderNode::Texture(ShaderTexture {
            texture: id(m, "texture", p)?,
            uv: id(m, "uv", p)?,
        }));
    }
    let (kind, body, p) = variant(
        v,
        p,
        &[
            "input", "math", "noise", "color", "texture", "fresnel", "output",
        ],
    )?;
    let p = p.as_str();
    Ok(match kind {
        "input" => ShaderNode::Input(ShaderInput {
            input: match body.as_str().unwrap_or("") {
                "uv" => InputKind::Uv,
                "position" => InputKind::Position,
                "normal" => InputKind::Normal,
                "time" => InputKind::Time,
                "view_dir" => InputKind::ViewDir,
                "vertex_color" => InputKind::VertexColor,
                _ => {
                    return Err((
                        p.into(),
                        "expected uv, position, normal, time, view_dir or vertex_color".into(),
                    ))
                }
            },
        }),
        "math" => {
            let (op, b, p) = variant(
                body,
                p,
                &[
                    "add",
                    "mul",
                    "mix",
                    "clamp",
                    "smoothstep",
                    "remap",
                    "sin",
                    "component",
                ],
            )?;
            let p = p.as_str();
            let m = obj(b, p)?;
            ShaderNode::Math(ShaderMath {
                math: match op {
                    "add" | "mul" => {
                        keys(m, p, &["a", "b"])?;
                        let (a, b) = (id(m, "a", p)?, id(m, "b", p)?);
                        if op == "add" {
                            MathOp::Add { a, b }
                        } else {
                            MathOp::Mul { a, b }
                        }
                    }
                    "mix" => {
                        keys(m, p, &["a", "b", "t"])?;
                        MathOp::Mix {
                            a: id(m, "a", p)?,
                            b: id(m, "b", p)?,
                            t: id(m, "t", p)?,
                        }
                    }
                    "clamp" => {
                        keys(m, p, &["value", "min", "max"])?;
                        MathOp::Clamp {
                            value: id(m, "value", p)?,
                            min: num(m, "min", 0.0, p)?,
                            max: num(m, "max", 1.0, p)?,
                        }
                    }
                    "smoothstep" => {
                        keys(m, p, &["edge0", "edge1", "x"])?;
                        MathOp::Smoothstep {
                            edge0: id(m, "edge0", p)?,
                            edge1: id(m, "edge1", p)?,
                            x: id(m, "x", p)?,
                        }
                    }
                    "remap" => {
                        keys(m, p, &["value", "from_min", "from_max", "to_min", "to_max"])?;
                        MathOp::Remap {
                            value: id(m, "value", p)?,
                            from_min: num(m, "from_min", 0.0, p)?,
                            from_max: num(m, "from_max", 1.0, p)?,
                            to_min: num(m, "to_min", 0.0, p)?,
                            to_max: num(m, "to_max", 1.0, p)?,
                        }
                    }
                    "sin" => {
                        keys(m, p, &["value"])?;
                        MathOp::Sin {
                            value: id(m, "value", p)?,
                        }
                    }
                    _ => {
                        keys(m, p, &["value", "axis"])?;
                        MathOp::Component {
                            value: id(m, "value", p)?,
                            axis: match m.get("axis").and_then(Value::as_str) {
                                Some("x") => VectorAxis::X,
                                Some("y") => VectorAxis::Y,
                                Some("z") => VectorAxis::Z,
                                Some("w") => VectorAxis::W,
                                _ => {
                                    return Err((
                                        format!("{p}/axis"),
                                        "expected x, y, z or w".into(),
                                    ))
                                }
                            },
                        }
                    }
                },
            })
        }
        "noise" => {
            let (kind, b, p) = variant(body, p, &["value", "perlin", "voronoi", "fbm"])?;
            let p = p.as_str();
            let m = obj(b, p)?;
            let fbm = kind == "fbm";
            keys(
                m,
                p,
                if fbm {
                    &["coord", "scale", "octaves", "seed"]
                } else {
                    &["coord", "scale", "seed"]
                },
            )?;
            let (coord, scale, seed) = (
                id(m, "coord", p)?,
                num(m, "scale", 1.0, p)?,
                uint(m, "seed", 0, p)?,
            );
            ShaderNode::Noise(ShaderNoise {
                noise: match kind {
                    "value" => NoiseKind::Value { coord, scale, seed },
                    "perlin" => NoiseKind::Perlin { coord, scale, seed },
                    "voronoi" => NoiseKind::Voronoi { coord, scale, seed },
                    _ => NoiseKind::Fbm {
                        coord,
                        scale,
                        octaves: uint(m, "octaves", 4, p)?,
                        seed,
                    },
                },
            })
        }
        "color" => {
            let (op, b, p) = variant(body, p, &["ramp", "hsv"])?;
            let p = p.as_str();
            let m = obj(b, p)?;
            ShaderNode::Color(ShaderColor {
                color: if op == "ramp" {
                    keys(m, p, &["t", "colors"])?;
                    let mut colors = Vec::new();
                    for (i, c) in m
                        .get("colors")
                        .and_then(Value::as_array)
                        .into_iter()
                        .flatten()
                        .enumerate()
                    {
                        colors.push(
                            c.as_str()
                                .and_then(|s| Color::from_hex(s).ok())
                                .ok_or_else(|| {
                                    (
                                        format!("{p}/colors/{i}"),
                                        "expected a hex colour like \"#ff8800\"".to_string(),
                                    )
                                })?,
                        );
                    }
                    ColorOp::Ramp {
                        t: id(m, "t", p)?,
                        colors,
                    }
                } else {
                    keys(m, p, &["h", "s", "v"])?;
                    ColorOp::Hsv {
                        h: id(m, "h", p)?,
                        s: id(m, "s", p)?,
                        v: id(m, "v", p)?,
                    }
                },
            })
        }
        "fresnel" => {
            let m = obj(body, p)?;
            keys(m, p, &["normal", "view_dir", "power"])?;
            ShaderNode::Fresnel(ShaderFresnel {
                fresnel: FresnelParams {
                    normal: id(m, "normal", p)?,
                    view_dir: id(m, "view_dir", p)?,
                    power: num(m, "power", 5.0, p)?,
                },
            })
        }
        // "output" (a one-key `{"texture": ...}` was read above).
        _ => {
            let m = obj(body, p)?;
            keys(
                m,
                p,
                &[
                    "base_color",
                    "roughness",
                    "metalness",
                    "emissive",
                    "normal",
                    "alpha",
                ],
            )?;
            ShaderNode::Output(ShaderOutput {
                output: OutputConnections {
                    base_color: opt_id(m, "base_color", p)?,
                    roughness: opt_id(m, "roughness", p)?,
                    metalness: opt_id(m, "metalness", p)?,
                    emissive: opt_id(m, "emissive", p)?,
                    normal: opt_id(m, "normal", p)?,
                    alpha: opt_id(m, "alpha", p)?,
                },
            })
        }
    })
}

/// Validate a material's `shader_graph` JSON; `path` points at it.
#[cfg(feature = "shader-graph-validate")]
pub fn validate_shader_graph_json(v: &Value, path: &str, report: &mut Report) {
    match read_graph(v) {
        Ok(graph) => validate_shader_graph(&graph, path, report),
        Err((at, msg)) => report.error(
            "shader_graph_invalid",
            format!("{path}{at}"),
            msg,
            r#"use one node shape per id, e.g. {"input": "uv"}, {"math": {"add": {"a": "x", "b": "y"}}} or {"output": {"base_color": "x"}} (docs/features/shader-graphs)"#,
        ),
    }
}

#[cfg(feature = "shader-graph-validate")]
pub fn validate_shader_graph(graph: &ShaderGraph, path: &str, report: &mut Report) {
    let nodes = format!("{path}/nodes");
    const OUT: &str =
        r#"add "out": {"output": {"base_color": "<node id>"}} wiring nodes to material properties"#;
    if graph.nodes.is_empty() {
        report.error(
            "shader_graph_empty",
            nodes,
            "the shader graph has no nodes",
            OUT,
        );
        return;
    }
    if !graph.nodes.contains_key("out") {
        report.error(
            "shader_graph_no_output",
            nodes,
            "the shader graph has no \"out\" node",
            OUT,
        );
        return;
    }
    if !matches!(graph.nodes.get("out"), Some(ShaderNode::Output(_))) {
        report.error(
            "shader_graph_out_not_output",
            format!("{nodes}/out"),
            "\"out\" must be an output node",
            r#"give this node another id and make "out" an {"output": {...}} node"#,
        );
    }
    for (id, node) in &graph.nodes {
        for r in refs(node) {
            if !graph.nodes.contains_key(r) {
                report.error(
                    "shader_graph_dangling_ref",
                    format!("{nodes}/{id}"),
                    format!("`{id}` reads node `{r}`, which does not exist"),
                    format!("add a node `{r}` or point `{id}` at an existing node"),
                );
            }
        }
    }
    if has_cycle(graph) {
        report.error(
            "shader_graph_cycle",
            nodes,
            "nodes depend on each other in a loop",
            "break the loop: no node may read itself, directly or through other nodes",
        );
        return;
    }
    let mut ty = BTreeMap::new();
    for id in graph.nodes.keys() {
        type_of(graph, id, &mut ty);
    }
    for (id, node) in &graph.nodes {
        check_types(&ty, id, node, path, report);
    }
}

/// The type `id` compiles to (see `node_type`), memoized in `ty`. The
/// graph has no cycles here.
#[cfg(feature = "shader-graph-validate")]
fn type_of<'a>(graph: &'a ShaderGraph, id: &str, ty: &mut BTreeMap<&'a str, u8>) -> u8 {
    let Some((key, node)) = graph.nodes.get_key_value(id) else {
        return F;
    };
    if let Some(&t) = ty.get(key.as_str()) {
        return t;
    }
    for r in refs(node) {
        type_of(graph, r, ty);
    }
    let t = node_type(node, ty);
    ty.insert(key, t);
    t
}

fn refs(node: &ShaderNode) -> Vec<&str> {
    match node {
        ShaderNode::Input(_) => vec![],
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } | MathOp::Mul { a, b } => vec![a, b],
            MathOp::Mix { a, b, t } => vec![a, b, t],
            MathOp::Clamp { value, .. }
            | MathOp::Sin { value }
            | MathOp::Remap { value, .. }
            | MathOp::Component { value, .. } => vec![value],
            MathOp::Smoothstep { edge0, edge1, x } => vec![edge0, edge1, x],
        },
        ShaderNode::Noise(n) => match &n.noise {
            NoiseKind::Value { coord, .. }
            | NoiseKind::Perlin { coord, .. }
            | NoiseKind::Voronoi { coord, .. }
            | NoiseKind::Fbm { coord, .. } => vec![coord],
        },
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { t, .. } => vec![t],
            ColorOp::Hsv { h, s, v } => vec![h, s, v],
        },
        ShaderNode::Texture(t) => vec![&t.uv],
        ShaderNode::Fresnel(f) => vec![&f.fresnel.normal, &f.fresnel.view_dir],
        ShaderNode::Output(o) => {
            let o = &o.output;
            [
                &o.base_color,
                &o.roughness,
                &o.metalness,
                &o.emissive,
                &o.normal,
                &o.alpha,
            ]
            .into_iter()
            .flatten()
            .map(String::as_str)
            .collect()
        }
    }
}

#[cfg(feature = "shader-graph-validate")]
fn has_cycle(graph: &ShaderGraph) -> bool {
    let mut visited = BTreeSet::new();
    let mut stack = BTreeSet::new();
    graph
        .nodes
        .keys()
        .any(|id| !visited.contains(id.as_str()) && dfs(graph, id, &mut visited, &mut stack))
}

#[cfg(feature = "shader-graph-validate")]
fn dfs<'a>(
    graph: &'a ShaderGraph,
    id: &'a str,
    visited: &mut BTreeSet<&'a str>,
    stack: &mut BTreeSet<&'a str>,
) -> bool {
    visited.insert(id);
    stack.insert(id);
    if let Some(node) = graph.nodes.get(id) {
        for dep in refs(node) {
            if !visited.contains(dep) {
                if dfs(graph, dep, visited, stack) {
                    return true;
                }
            } else if stack.contains(dep) {
                return true;
            }
        }
    }
    stack.remove(id);
    false
}

#[cfg(feature = "shader-graph-validate")]
fn check_types(
    ty: &BTreeMap<&str, u8>,
    id: &str,
    node: &ShaderNode,
    path: &str,
    report: &mut Report,
) {
    let name = |t: u8| ["output", "float", "vec2", "vec3", "vec4"][t as usize];
    let chk = |r: &str, t: u8, report: &mut Report| {
        let Some(&actual) = ty.get(r) else { return };
        if actual != t && !(t == V3 && actual == V4) && !(t == V2 && actual == V3) {
            report.error(
                "shader_graph_type_mismatch",
                format!("{path}/nodes/{id}"),
                format!("`{id}` takes a {} but `{r}` is a {}", name(t), name(actual)),
                format!("connect a {} node to `{id}` (e.g. noise or math for a float, position for a vec3)", name(t)),
            );
        }
    };
    match node {
        ShaderNode::Noise(_) | ShaderNode::Texture(_) => chk(refs(node)[0], V2, report),
        // Math works on floats and vectors alike (the widest operand wins).
        ShaderNode::Math(m) => match &m.math {
            MathOp::Mix { t, .. } => chk(t, F, report),
            MathOp::Component { value, axis } => {
                let width = ty.get(value.as_str()).copied().unwrap_or(V4);
                if *axis as u8 >= width {
                    report.error(
                        "shader_graph_type_mismatch",
                        format!("{path}/nodes/{id}/math/component/axis"),
                        format!(
                            "`{value}` is a {} and has no {} component",
                            name(width),
                            ["x", "y", "z", "w"][*axis as usize]
                        ),
                        "take x, y or z of a vec3 (position, normal), x or y of a vec2 (uv)",
                    );
                }
            }
            _ => {}
        },
        ShaderNode::Color(_) => {
            for r in refs(node) {
                chk(r, F, report);
            }
        }
        ShaderNode::Fresnel(f) => {
            chk(&f.fresnel.normal, V3, report);
            chk(&f.fresnel.view_dir, V3, report);
        }
        ShaderNode::Output(o) => {
            let o = &o.output;
            for (r, t) in [
                (&o.base_color, V3),
                (&o.roughness, F),
                (&o.metalness, F),
                (&o.emissive, V3),
                (&o.normal, V3),
                (&o.alpha, F),
            ] {
                if let Some(r) = r {
                    chk(r, t, report);
                }
            }
        }
        ShaderNode::Input(_) => {}
    }
}

fn input_type(i: InputKind) -> u8 {
    match i {
        InputKind::Uv => V2,
        InputKind::Position | InputKind::Normal | InputKind::ViewDir => V3,
        InputKind::Time => F,
        InputKind::VertexColor => V4,
    }
}

/// The type a node compiles to: math keeps the widest operand.
fn node_type(node: &ShaderNode, ty: &BTreeMap<&str, u8>) -> u8 {
    let t = |r: &String| ty.get(r.as_str()).copied().unwrap_or(F);
    match node {
        ShaderNode::Input(i) => input_type(i.input),
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a, b } | MathOp::Mul { a, b } | MathOp::Mix { a, b, .. } => {
                t(a).max(t(b))
            }
            MathOp::Smoothstep { edge0, edge1, x } => t(edge0).max(t(edge1)).max(t(x)),
            MathOp::Clamp { value, .. } | MathOp::Sin { value } | MathOp::Remap { value, .. } => {
                t(value)
            }
            MathOp::Component { .. } => F,
        },
        ShaderNode::Noise(_) | ShaderNode::Fresnel(_) => F,
        ShaderNode::Color(_) => V3,
        ShaderNode::Texture(_) => V4,
        ShaderNode::Output(_) => 0,
    }
}

/// WGSL for a graph; textures sample nothing (white).
pub fn compile_wgsl(graph: &ShaderGraph) -> Result<String, String> {
    compile(graph, true, &|_| "-1.0")
}

/// WGSL for a material's `shader_graph` JSON, or `None` when it doesn't
/// read or compile (validation reports why). `tex` gives the mesh.wgsl
/// texture slot expression for a texture name.
pub fn compile_wgsl_json(v: &Value, tex: &dyn Fn(&str) -> &'static str) -> Option<String> {
    compile(&read_graph(v).ok()?, true, tex).ok()
}

/// GLSL ES 3.0 for a graph (native only: wgpu draws WGSL on both backends).
#[cfg(not(target_arch = "wasm32"))]
pub fn compile_glsl(graph: &ShaderGraph) -> Result<String, String> {
    compile(graph, false, &|_| "")
}

/// Nodes reachable from `out`, dependencies first.
fn order(graph: &ShaderGraph) -> Result<Vec<&str>, String> {
    fn visit<'a>(
        g: &'a ShaderGraph,
        id: &str,
        state: &mut BTreeMap<&'a str, bool>,
        out: &mut Vec<&'a str>,
    ) -> Result<(), String> {
        let (key, node) = g
            .nodes
            .get_key_value(id)
            .ok_or_else(|| format!("missing node `{id}`"))?;
        match state.get(key.as_str()) {
            Some(true) => return Ok(()),
            Some(false) => return Err(format!("cycle through `{id}`")),
            None => {}
        }
        state.insert(key, false);
        for r in refs(node) {
            visit(g, r, state, out)?;
        }
        state.insert(key, true);
        out.push(key);
        Ok(())
    }
    let mut state = BTreeMap::new();
    let mut out = Vec::with_capacity(graph.nodes.len());
    visit(graph, "out", &mut state, &mut out)?;
    Ok(out)
}

fn compile(
    graph: &ShaderGraph,
    wgsl: bool,
    tex: &dyn Fn(&str) -> &'static str,
) -> Result<String, String> {
    let wgsl = wgsl || cfg!(target_arch = "wasm32");
    let Some(ShaderNode::Output(out)) = graph.nodes.get("out") else {
        return Err("\"out\" must be an output node".into());
    };
    let mut ty = BTreeMap::new();
    let mut code = String::with_capacity(1024);
    for id in order(graph)? {
        let node = &graph.nodes[id];
        if matches!(node, ShaderNode::Output(_)) {
            continue;
        }
        let t = node_type(node, &ty);
        if wgsl {
            code.push_str("let ");
        } else {
            code.push_str(["", "float ", "vec2 ", "vec3 ", "vec4 "][t as usize]);
        }
        code.push_str("n_");
        code.push_str(id);
        code.push('=');
        expr(&mut code, node, t, &ty, wgsl, tex);
        code.push_str(";\n");
        ty.insert(id, t);
    }
    let o = &out.output;
    let at = |code: &mut String, r: &String, t: u8| arg(code, r, ty[r.as_str()], t, wgsl);
    if let Some(r) = &o.base_color {
        code.push_str("base=");
        at(&mut code, r, V3);
        code.push_str(";\n");
    }
    if let Some(r) = &o.emissive {
        code.push_str("emissive=");
        at(&mut code, r, V3);
        code.push_str(if wgsl {
            "*select(1.0,emissive_k,emissive_k>0.0);\n"
        } else {
            "*(emissive_k>0.0?emissive_k:1.0);\n"
        });
    }
    for (r, name) in [(&o.roughness, "sg_r="), (&o.metalness, "sg_m=")] {
        if let Some(r) = r {
            code.push_str(name);
            at(&mut code, r, F);
            code.push_str(";\n");
        }
    }
    if let Some(r) = &o.alpha {
        code.push_str("opacity=clamp(");
        at(&mut code, r, F);
        code.push_str(",0.0,1.0);\n");
    }
    Ok(code)
}

fn ctor(code: &mut String, t: u8, wgsl: bool) {
    code.push_str(["", "", "vec2", "vec3", "vec4"][t as usize]);
    code.push_str(if wgsl { "<f32>(" } else { "(" });
}

/// Node `id` (of type `from`) as a `to`.
fn arg(code: &mut String, id: &str, from: u8, to: u8, wgsl: bool) {
    if from == to || to == F || from > to {
        code.push_str("n_");
        code.push_str(id);
        if from != to {
            code.push_str([".x", ".xy", ".xyz"][to as usize - 1]);
        }
        return;
    }
    ctor(code, to, wgsl);
    code.push_str("n_");
    code.push_str(id);
    code.push_str(match (from, to) {
        (F, _) => ")",
        (V2, V3) => ",0.0)",
        (V2, _) => ",0.0,1.0)",
        _ => ",1.0)",
    });
}

/// A float literal (always with a point or exponent, as GLSL needs).
fn lit(code: &mut String, x: f32) {
    let x = if x.is_finite() { x } else { 0.0 };
    if x < 0.0 {
        let _ = write!(code, "({x:?})");
    } else {
        let _ = write!(code, "{x:?}");
    }
}

/// `x` as a `t` (scalars splat).
fn lit_as(code: &mut String, x: f32, t: u8, wgsl: bool) {
    if t == F {
        lit(code, x);
    } else {
        ctor(code, t, wgsl);
        lit(code, x);
        code.push(')');
    }
}

fn srgb_to_linear(c: f32) -> f32 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn expr(
    code: &mut String,
    node: &ShaderNode,
    t: u8,
    ty: &BTreeMap<&str, u8>,
    wgsl: bool,
    tex: &dyn Fn(&str) -> &'static str,
) {
    let a = |code: &mut String, r: &String, to: u8| arg(code, r, ty[r.as_str()], to, wgsl);
    match node {
        ShaderNode::Input(i) => code.push_str(match (wgsl, i.input) {
            (true, InputKind::Uv) => "in.uv",
            (true, InputKind::Position) => "in.world_pos",
            (true, InputKind::Normal) => "normalize(select(-in.normal,in.normal,front))",
            (true, InputKind::Time) => "frame.cam_pos.w",
            (true, InputKind::ViewDir) => "normalize(frame.cam_pos.xyz-in.world_pos)",
            (true, InputKind::VertexColor) => "in.tint",
            (false, InputKind::Uv) => "v_uv",
            (false, InputKind::Position) => "v_world_pos",
            (false, InputKind::Normal) => "normalize(v_normal)",
            (false, InputKind::Time) => "u_time",
            (false, InputKind::ViewDir) => "normalize(u_camera_pos-v_world_pos)",
            (false, InputKind::VertexColor) => "v_tint",
        }),
        ShaderNode::Math(m) => match &m.math {
            MathOp::Add { a: x, b: y } | MathOp::Mul { a: x, b: y } => {
                code.push('(');
                a(code, x, t);
                code.push(if matches!(m.math, MathOp::Add { .. }) {
                    '+'
                } else {
                    '*'
                });
                a(code, y, t);
                code.push(')');
            }
            MathOp::Mix { a: x, b: y, t: k } => {
                code.push_str("mix(");
                a(code, x, t);
                code.push(',');
                a(code, y, t);
                code.push(',');
                a(code, k, F);
                code.push(')');
            }
            MathOp::Clamp { value, min, max } => {
                code.push_str("clamp(");
                a(code, value, t);
                code.push(',');
                lit_as(code, *min, t, wgsl);
                code.push(',');
                lit_as(code, *max, t, wgsl);
                code.push(')');
            }
            MathOp::Smoothstep { edge0, edge1, x } => {
                code.push_str("smoothstep(");
                a(code, edge0, t);
                code.push(',');
                a(code, edge1, t);
                code.push(',');
                a(code, x, t);
                code.push(')');
            }
            MathOp::Remap {
                value,
                from_min,
                from_max,
                to_min,
                to_max,
            } => {
                let span = from_max - from_min;
                let k = if span == 0.0 {
                    0.0
                } else {
                    (to_max - to_min) / span
                };
                code.push_str("((");
                a(code, value, t);
                code.push('-');
                lit(code, *from_min);
                code.push_str(")*");
                lit(code, k);
                code.push('+');
                lit(code, *to_min);
                code.push(')');
            }
            MathOp::Sin { value } => {
                code.push_str("sin(");
                a(code, value, t);
                code.push(')');
            }
            MathOp::Component { value, axis } => {
                // A float has only x; a missing component reads 0.
                let (from, i) = (ty[value.as_str()], *axis as u8);
                if i >= from {
                    code.push_str("0.0");
                } else {
                    code.push_str("n_");
                    code.push_str(value);
                    if from > F {
                        code.push('.');
                        code.push(['x', 'y', 'z', 'w'][i as usize]);
                    }
                }
            }
        },
        ShaderNode::Noise(n) => {
            let (f, coord, scale, seed) = match &n.noise {
                NoiseKind::Value { coord, scale, seed } => ("sg_value(", coord, scale, seed),
                NoiseKind::Perlin { coord, scale, seed } => ("sg_perlin(", coord, scale, seed),
                NoiseKind::Voronoi { coord, scale, seed } => ("sg_voronoi(", coord, scale, seed),
                NoiseKind::Fbm {
                    coord, scale, seed, ..
                } => ("sg_fbm(", coord, scale, seed),
            };
            code.push_str(f);
            a(code, coord, V3);
            code.push('*');
            lit(code, *scale);
            code.push(',');
            if let NoiseKind::Fbm { octaves, .. } = &n.noise {
                let _ = write!(code, "{}u,", (*octaves).clamp(1, 8));
            }
            // Small seeds keep the hash precise.
            lit(code, (seed % 1009) as f32);
            code.push(')');
        }
        ShaderNode::Color(c) => match &c.color {
            ColorOp::Ramp { t: k, colors } => {
                let rgb = |code: &mut String, c: &Color| {
                    ctor(code, V3, wgsl);
                    lit(code, srgb_to_linear(c.r));
                    code.push(',');
                    lit(code, srgb_to_linear(c.g));
                    code.push(',');
                    lit(code, srgb_to_linear(c.b));
                    code.push(')');
                };
                let Some(first) = colors.first() else {
                    lit_as(code, 1.0, V3, wgsl);
                    return;
                };
                // Piecewise-linear stops: mix(mix(c0, c1, x), c2, x - 1)...
                for _ in 1..colors.len() {
                    code.push_str("mix(");
                }
                rgb(code, first);
                for (i, c) in colors.iter().enumerate().skip(1) {
                    code.push(',');
                    rgb(code, c);
                    code.push_str(",clamp(clamp(");
                    a(code, k, F);
                    code.push_str(",0.0,1.0)*");
                    lit(code, (colors.len() - 1) as f32);
                    code.push('-');
                    lit(code, (i - 1) as f32);
                    code.push_str(",0.0,1.0))");
                }
            }
            ColorOp::Hsv { h, s, v } => {
                code.push_str("sg_hsv(");
                ctor(code, V3, wgsl);
                a(code, h, F);
                code.push(',');
                a(code, s, F);
                code.push(',');
                a(code, v, F);
                code.push_str("))");
            }
        },
        ShaderNode::Texture(x) => {
            if wgsl {
                code.push_str("sample_map(");
                code.push_str(tex(&x.texture));
                code.push(',');
                a(code, &x.uv, V2);
                code.push_str(",duv_dx,duv_dy,in.params.w)");
            } else {
                code.push_str("texture(u_");
                code.push_str(&x.texture);
                code.push(',');
                a(code, &x.uv, V2);
                code.push(')');
            }
        }
        ShaderNode::Fresnel(f) => {
            code.push_str("pow(1.0-max(dot(normalize(");
            a(code, &f.fresnel.normal, V3);
            code.push_str("),normalize(");
            a(code, &f.fresnel.view_dir, V3);
            code.push_str(")),0.0),");
            lit(code, f.fresnel.power);
            code.push(')');
        }
        ShaderNode::Output(_) => {}
    }
}
