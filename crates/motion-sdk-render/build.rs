//! Ship the WGSL shaders without comments and indentation: they are linked
//! into the wasm player as text, so every comment byte is download size.

use std::path::Path;
use std::{env, fs};

/// Strip `//` comments, indentation, blank lines and the spaces beside
/// punctuation (WGSL has no string literals, so `//` always starts a
/// comment). One statement stays per line. Runtime hooks that splice the
/// source match these minified lines.
fn minify(src: &str) -> String {
    let mut out = String::with_capacity(src.len() / 2);
    for line in src.lines() {
        let code = compact(line.split("//").next().unwrap_or("").trim());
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
            fs::write(out.join(path.file_name().unwrap()), minify(&src)).unwrap();
        }
    }
}
