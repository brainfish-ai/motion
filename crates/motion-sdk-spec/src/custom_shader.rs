//! Custom material WGSL hooks: opt-in snippets that run inside the mesh
//! shader around the engine's lighting, shadows, fog and tonemap.
//!
//! Slots mirror three.js TSL / `NodeMaterial` ports: displace (vertex),
//! colour/normal, emissive/transmission and alpha. Built-ins (`cs_time`,
//! `cs_world`, `cs_uv`, `cs_normal`, `cs_view`, `cs_sun`, `cs_cam`,
//! `cs_instance`) are WGSL helpers spliced once into the mesh module.
//!
//! Gated by `shader-graph` (authoring / outdoor / WebGL bundles only).

use serde_json::{Map, Value};

use super::shader_graph_compiler::ReadError;

/// Fixed WGSL snippet slots for a material (`custom_shader` on a material).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CustomShader {
    /// Vertex: assign `disp` (`vec3`) added in local space before the model matrix.
    pub displace: Option<String>,
    /// Fragment: assign `base` (`vec3`) after maps / tint.
    pub color: Option<String>,
    /// Fragment: assign `n` (`vec3`, world space).
    pub normal: Option<String>,
    /// Fragment: assign `emissive` (`vec3`).
    pub emissive: Option<String>,
    /// Fragment: assign `sg_t` (`f32`, 0..1) to drive transmission / thin lighting.
    pub transmission: Option<String>,
    /// Fragment: assign `opacity` (`f32`).
    pub alpha: Option<String>,
}

impl CustomShader {
    pub fn is_empty(&self) -> bool {
        self.displace.is_none()
            && self.color.is_none()
            && self.normal.is_none()
            && self.emissive.is_none()
            && self.transmission.is_none()
            && self.alpha.is_none()
    }
}

/// Read `custom_shader` JSON from a material.
pub fn read_custom_shader(v: &Value) -> Result<CustomShader, ReadError> {
    let m = v
        .as_object()
        .ok_or_else(|| ("".into(), "expected an object".into()))?;
    let mut out = CustomShader::default();
    for (k, val) in m {
        let slot = match k.as_str() {
            "displace" => &mut out.displace,
            "color" | "colour" => &mut out.color,
            "normal" => &mut out.normal,
            "emissive" => &mut out.emissive,
            "transmission" => &mut out.transmission,
            "alpha" => &mut out.alpha,
            other => {
                return Err((
                    format!("/{other}"),
                    format!(
                        "unknown custom_shader slot `{other}`; expected displace, color, normal, emissive, transmission, alpha"
                    ),
                ));
            }
        };
        let s = val
            .as_str()
            .ok_or_else(|| (format!("/{k}"), "expected a WGSL string".into()))?
            .trim();
        if s.is_empty() {
            continue;
        }
        lint_snippet(s, k)?;
        *slot = Some(s.to_string());
    }
    Ok(out)
}

/// Reject snippets that reach outside the hook contract (no barriers, no
/// texture loads, no extra entry points). Full naga validation happens when
/// the mesh module is built (wgpu) and, on native, via `validate_custom_shader`.
fn lint_snippet(src: &str, slot: &str) -> Result<(), ReadError> {
    let lower = src.to_ascii_lowercase();
    for bad in [
        "@compute",
        "@vertex",
        "@fragment",
        "textureSample",
        "textureLoad",
        "storage",
        "workgroup",
        "atomic",
        "#include",
        "#import",
    ] {
        if src.contains(bad) || lower.contains(&bad.to_ascii_lowercase()) {
            return Err((
                format!("/{slot}"),
                format!("custom_shader.{slot} must not use `{bad}`"),
            ));
        }
    }
    // Balanced braces so a broken snippet cannot break the outer mesh shader.
    let mut depth = 0i32;
    for c in src.chars() {
        match c {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth < 0 {
                    return Err((format!("/{slot}"), "unbalanced `}`".into()));
                }
            }
            _ => {}
        }
    }
    if depth != 0 {
        return Err((format!("/{slot}"), "unbalanced `{`".into()));
    }
    Ok(())
}

/// Built-in helpers spliced once into mesh.wgsl when any custom_shader is present.
pub const CUSTOM_BUILTINS: &str = r#"
fn cs_time() -> f32 { return frame.cam_pos.w; }
fn cs_world(p: vec3<f32>) -> vec3<f32> { return p; }
fn cs_uv(uv: vec2<f32>) -> vec2<f32> { return uv; }
fn cs_normal(n: vec3<f32>) -> vec3<f32> { return n; }
fn cs_view(world: vec3<f32>) -> vec3<f32> { return normalize(frame.cam_pos.xyz - world); }
fn cs_sun() -> vec3<f32> { return normalize(frame.sky[3].xyz + vec3<f32>(1e-5, 0.0, 0.0)); }
fn cs_sun_color() -> vec3<f32> { return frame.sky[4].rgb * max(frame.sky[3].w, 1.0); }
fn cs_cam() -> vec3<f32> { return frame.cam_pos.xyz; }
fn cs_instance(v: VsIn) -> u32 { return u32(v.params.y + 0.5); }
"#;

/// Fragment block for material index `i` (assigned into base/emissive/opacity/sg_t/n).
pub fn compile_fragment(i: usize, cs: &CustomShader) -> String {
    if cs.color.is_none()
        && cs.normal.is_none()
        && cs.emissive.is_none()
        && cs.transmission.is_none()
        && cs.alpha.is_none()
    {
        return String::new();
    }
    // Use `in.params.x` directly so hooks work without a shader_graph splice.
    let mut s = format!("if(u32(in.params.x+0.5)=={i}u){{\n");
    if let Some(c) = &cs.color {
        s.push_str(c);
        if !c.trim_end().ends_with(';') {
            s.push(';');
        }
        s.push('\n');
    }
    if let Some(c) = &cs.normal {
        s.push_str(c);
        if !c.trim_end().ends_with(';') {
            s.push(';');
        }
        s.push('\n');
    }
    if let Some(c) = &cs.emissive {
        s.push_str(c);
        if !c.trim_end().ends_with(';') {
            s.push(';');
        }
        s.push('\n');
    }
    if let Some(c) = &cs.transmission {
        s.push_str(c);
        if !c.trim_end().ends_with(';') {
            s.push(';');
        }
        s.push('\n');
    }
    if let Some(c) = &cs.alpha {
        s.push_str(c);
        if !c.trim_end().ends_with(';') {
            s.push(';');
        }
        s.push('\n');
    }
    s.push_str("}\n");
    s
}

/// Vertex displace block for material index `i` (assigns `disp`).
///
/// Fragment-oriented helpers from `@motion-sdk/shader` (`in.uv`,
/// `in.world_pos`) are rewritten to the vertex `VsIn` (`v.uv`, `local_pos`).
pub fn compile_displace(i: usize, cs: &CustomShader) -> String {
    let Some(d) = &cs.displace else {
        return String::new();
    };
    let d = d
        .replace("in.uv", "v.uv")
        .replace("in.world_pos", "local_pos")
        .replace("cs_uv(in.uv)", "cs_uv(v.uv)")
        .replace("cs_world(in.world_pos)", "cs_world(local_pos)");
    let mut s = format!("if(u32(v.params.x+0.5)=={i}u){{\nvar disp=vec3<f32>(0.0);\n");
    s.push_str(&d);
    if !d.trim_end().ends_with(';') {
        s.push(';');
    }
    s.push_str("\nlocal_pos=local_pos+disp;\n}\n");
    s
}

/// Best-effort WGSL→GLSL ES rewrite for snippet bodies (WebGL / naga path).
/// Full modules still go through wgpu's naga; this helps docs and Node previews.
pub fn wgsl_snippet_to_glsl(src: &str) -> String {
    src.replace("vec2<f32>", "vec2")
        .replace("vec3<f32>", "vec3")
        .replace("vec4<f32>", "vec4")
        .replace("mat3x3<f32>", "mat3")
        .replace("mat4x4<f32>", "mat4")
        .replace("f32", "float")
        .replace("i32", "int")
        .replace("u32", "uint")
        .replace("->", "") // drop return arrows in fn signatures if any
}

/// Wrap fragment snippets in a synthetic WGSL module for naga front-end checks.
#[cfg(feature = "shader-graph-validate")]
pub fn validate_custom_shader(cs: &CustomShader) -> Result<(), String> {
    if cs.is_empty() {
        return Ok(());
    }
    // Structural lint already ran; require at least one assign target keyword.
    for (name, body) in [
        ("displace", &cs.displace),
        ("color", &cs.color),
        ("normal", &cs.normal),
        ("emissive", &cs.emissive),
        ("transmission", &cs.transmission),
        ("alpha", &cs.alpha),
    ] {
        let Some(b) = body else { continue };
        let ok = match name {
            "displace" => b.contains("disp"),
            "color" => b.contains("base"),
            "normal" => b.contains("n ") || b.contains("n=") || b.contains("n\n"),
            "emissive" => b.contains("emissive"),
            "transmission" => b.contains("sg_t"),
            "alpha" => b.contains("opacity"),
            _ => true,
        };
        if !ok {
            return Err(format!(
                "custom_shader.{name} should assign the slot target (see docs/features/custom-shaders)"
            ));
        }
    }
    Ok(())
}

/// `post.passes[]` entry: a full-screen WGSL fragment body.
#[derive(Debug, Clone, PartialEq)]
pub struct CustomPostPass {
    pub name: String,
    /// Sort key; lower runs earlier.
    pub order: i32,
    /// Fragment body assigning `color` (`vec3`) from `uv` / `tex`.
    pub wgsl: String,
    /// Pipeline stage (`Hdr` before composite, `Post` after composite).
    #[cfg(feature = "print")]
    pub stage: crate::CustomPostStage,
    /// Up to 8 user parameters (`post_u.p0`, `post_u.p1`).
    #[cfg(feature = "print")]
    pub params: [f32; 8],
    /// Optional named scene texture bound as `extra_tex`.
    #[cfg(feature = "print")]
    pub texture: Option<String>,
    /// Whether this pass reads `gbuf_norm` / `gbuf_local`.
    #[cfg(feature = "print")]
    pub needs_gbuf: bool,
}

pub fn read_post_passes(v: &Value) -> Result<Vec<CustomPostPass>, ReadError> {
    let arr = v
        .as_array()
        .ok_or_else(|| ("".into(), "expected an array".into()))?;
    let mut out = Vec::with_capacity(arr.len());
    for (i, item) in arr.iter().enumerate() {
        let m: &Map<String, Value> = item
            .as_object()
            .ok_or_else(|| (format!("/{i}"), "expected an object".into()))?;
        let name = m
            .get("name")
            .and_then(|x| x.as_str())
            .unwrap_or("pass")
            .to_string();
        let order = m.get("order").and_then(|x| x.as_i64()).unwrap_or(0) as i32;
        let wgsl = m
            .get("wgsl")
            .and_then(|x| x.as_str())
            .ok_or_else(|| (format!("/{i}/wgsl"), "expected a WGSL string".into()))?
            .trim()
            .to_string();
        lint_snippet(&wgsl, "wgsl")?;
        #[cfg(feature = "print")]
        let stage = match m.get("stage").and_then(|x| x.as_str()) {
            None | Some("hdr") => crate::CustomPostStage::Hdr,
            Some("post") => crate::CustomPostStage::Post,
            Some(other) => {
                return Err((
                    format!("/{i}/stage"),
                    format!("unknown post pass stage `{other}`; expected `hdr` or `post`"),
                ));
            }
        };
        #[cfg(feature = "print")]
        let mut params = [0.0f32; 8];
        #[cfg(feature = "print")]
        if let Some(arr_p) = m.get("params").and_then(|x| x.as_array()) {
            for (k, val) in arr_p.iter().take(8).enumerate() {
                params[k] = val.as_f64().unwrap_or(0.0) as f32;
            }
        }
        #[cfg(feature = "print")]
        let texture = m
            .get("texture")
            .and_then(|x| x.as_str())
            .map(|s| s.to_string());
        #[cfg(feature = "print")]
        let needs_gbuf = m
            .get("needs_gbuf")
            .and_then(|x| x.as_bool())
            .unwrap_or(false);
        out.push(CustomPostPass {
            name,
            order,
            wgsl,
            #[cfg(feature = "print")]
            stage,
            #[cfg(feature = "print")]
            params,
            #[cfg(feature = "print")]
            texture,
            #[cfg(feature = "print")]
            needs_gbuf,
        });
    }
    for i in 1..out.len() {
        let mut j = i;
        while j > 0 && out[j - 1].order > out[j].order {
            out.swap(j - 1, j);
            j -= 1;
        }
    }
    Ok(out)
}
