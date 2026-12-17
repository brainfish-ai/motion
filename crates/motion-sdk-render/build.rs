//! Ship the WGSL shaders without comments and indentation: they are linked
//! into the wasm player as text, so every comment byte is download size.

use std::path::Path;
use std::{env, fs};

/// Keep the lines between `// #if <feature>` and `// #else` / `// #endif`
/// only when the crate feature is on (and the `#else` lines when it is off),
/// so the lean player ships only the shader code it can reach.
fn select_features(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let mut keep = vec![true];
    for line in src.lines() {
        let t = line.trim();
        if let Some(feature) = t.strip_prefix("// #if ") {
            let var = format!(
                "CARGO_FEATURE_{}",
                feature.trim().to_uppercase().replace('-', "_")
            );
            let on = env::var_os(var).is_some();
            let outer = *keep.last().unwrap();
            keep.push(outer && on);
        } else if t == "// #else" {
            let inner = keep.pop().unwrap();
            let outer = *keep.last().unwrap();
            keep.push(outer && !inner);
        } else if t == "// #endif" {
            keep.pop();
        } else if *keep.last().unwrap() {
            out.push_str(line);
            out.push('\n');
        }
    }
    assert_eq!(keep.len(), 1, "unbalanced #if in a shader");
    out
}

/// Strip `//` comments, indentation, blank lines and the spaces beside
/// punctuation (WGSL has no string literals, so `//` always starts a
/// comment). One statement stays per line so line-based `#` feature markers,
/// splices, and cross-shader brotli back-references match.
fn minify(src: &str) -> String {
    let mut out = String::with_capacity(src.len() / 2);
    for line in src.lines() {
        let stripped = line
            .split("//")
            .next()
            .unwrap_or("")
            .trim()
            .replace("vec2<f32>", "vec2f")
            .replace("vec3<f32>", "vec3f")
            .replace("vec4<f32>", "vec4f")
            .replace("vec2<i32>", "vec2i")
            .replace("vec3<i32>", "vec3i")
            .replace("vec4<i32>", "vec4i")
            .replace("vec2<u32>", "vec2u")
            .replace("vec3<u32>", "vec3u")
            .replace("vec4<u32>", "vec4u")
            .replace("mat2x2<f32>", "mat2x2f")
            .replace("mat3x3<f32>", "mat3x3f")
            .replace("mat4x4<f32>", "mat4x4f");
        let code = compact(&stripped)
            .replace("vec2f(0.0,0.0)", "vec2f()")
            .replace("vec3f(0.0,0.0,0.0)", "vec3f()")
            .replace("vec4f(0.0,0.0,0.0,0.0)", "vec4f()")
            .replace("vec2f(0.0)", "vec2f()")
            .replace("vec3f(0.0)", "vec3f()")
            .replace("vec4f(0.0)", "vec4f()")
            .replace("vec2f(1.0,1.0)", "vec2f(1.0)")
            .replace("vec3f(1.0,1.0,1.0)", "vec3f(1.0)");
        if !code.is_empty() {
            out.push_str(&code);
            out.push('\n');
        }
    }
    out
}

/// Drop runs of spaces next to punctuation. A space between two operator
/// characters stays, so `a - -b` and `vec4<f32> = x` keep their tokens.
fn compact(line: &str) -> String {
    const PUNCT: &str = ",;:(){}[]=+-*/<>&|!%^";
    const OPS: &str = "+-*/<>=!&|%^";
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == ' ' || c == '\t' {
            let mut j = i;
            while j < chars.len() && (chars[j] == ' ' || chars[j] == '\t') {
                j += 1;
            }
            let prev = out.chars().last();
            let next = chars.get(j).copied();
            let drop = match (prev, next) {
                (Some(a), Some(b)) => {
                    (PUNCT.contains(a) || PUNCT.contains(b))
                        && !(OPS.contains(a) && OPS.contains(b))
                }
                _ => true,
            };
            if !drop {
                out.push(' ');
            }
            i = j;
        } else {
            out.push(c);
            i += 1;
        }
    }
    out
}

/// Rewrite `/*#if name*/` / `/*#else*/` / `/*#endif*/` to short whole-line
/// tokens (`#<bit>`, `#~`, `#.`). Bit numbers must match `feature::` / `fx::`
/// in the renderer. These markers ship in the wasm as text, so the shorter
/// form is worth the bytes.
fn compact_markers(src: &str, names: &[&str]) -> String {
    let mut out = String::with_capacity(src.len());
    for line in src.lines() {
        let mapped = if let Some(name) = line
            .strip_prefix("/*#if ")
            .and_then(|s| s.strip_suffix("*/"))
        {
            let i = names
                .iter()
                .position(|n| *n == name)
                .unwrap_or_else(|| panic!("unknown shader marker {name}"));
            format!("#{i}")
        } else if line == "/*#else*/" {
            "#~".into()
        } else if line == "/*#endif*/" {
            "#.".into()
        } else {
            line.to_string()
        };
        out.push_str(&mapped);
        out.push('\n');
    }
    out
}

// Must stay in bit order with `feature::` in mesh_pass.rs and `fx::` in renderer.rs.
const MESH_MARKERS: &[&str] = &[
    "env1",
    "env2",
    "env3",
    "env4",
    "fog",
    "shadow",
    "water",
    "clearcoat",
    "irid",
    "transmission",
    "env5",
    "sheen",
    "flipbook",
    "pbrmaps",
    "skin",
    "hair",
    "eye",
    "coverage",
];
const FX_MARKERS: &[&str] = &[
    "ca",
    "dof",
    "bloom",
    "grade",
    "vignette",
    "grain",
    "legacy",
    "sky",
    "gradient",
    "neutral",
    "aces",
    "agx",
    "transition",
    "stylise",
    "boil",
    "rays",
    "overlay",
    "pixel",
    "light",
];

fn main() {
    let dir = Path::new("src/shaders");
    println!("cargo:rerun-if-changed={}", dir.display());
    let out = Path::new(&env::var("OUT_DIR").unwrap()).join("shaders");
    fs::create_dir_all(&out).unwrap();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|e| e == "wgsl") {
            println!("cargo:rerun-if-changed={}", path.display());
            let src = fs::read_to_string(&path).unwrap();
            let name = path.file_name().unwrap().to_string_lossy();
            let minified = minify(&select_features(&src));
            let body = match name.as_ref() {
                "mesh.wgsl" | "skin_shading.wgsl" | "hair.wgsl" | "eye.wgsl" => {
                    compact_markers(&minified, MESH_MARKERS)
                }
                "composite.wgsl" => compact_markers(&minified, FX_MARKERS),
                _ => minified,
            };
            fs::write(out.join(path.file_name().unwrap()), body).unwrap();
        }
    }
}
