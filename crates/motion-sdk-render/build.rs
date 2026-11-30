//! Ship the WGSL shaders without comments and indentation: they are linked
//! into the wasm player as text, so every comment byte is download size.

use std::path::Path;
use std::{env, fs};

/// Strip `//` comments, indentation and blank lines (WGSL has no string
/// literals, so `//` always starts a comment). One statement stays per line.
fn minify(src: &str) -> String {
    let mut out = String::with_capacity(src.len() / 2);
    for line in src.lines() {
        let code = line.split("//").next().unwrap_or("").trim();
        if !code.is_empty() {
            out.push_str(code);
            out.push('\n');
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
