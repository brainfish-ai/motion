//! Two-way binding between literals in a scene script and document values.
//!
//! This is not a TypeScript compiler. It understands comments, strings and
//! bracket depth, which is enough to locate and rewrite bound literals.

use crate::format;
use serde::Serialize;
use studio_db::{BindingTarget, SceneStore, ScriptBinding};

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Diagnostic {
    pub file: String,
    pub line: usize,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Num(f64),
    Text(String),
    Vec3([f64; 3]),
}

impl Value {
    fn literal(&self, min_decimals: usize) -> String {
        match self {
            Self::Num(n) => format::num(*n, min_decimals),
            Self::Text(t) => format!("\"{t}\""),
            Self::Vec3(v) => format::vec3(*v, min_decimals),
        }
    }

    fn parse(literal: &str) -> Option<Self> {
        if let Some(rest) = literal.strip_prefix(['"', '\'']) {
            return Some(Self::Text(rest.strip_suffix(['"', '\''])?.to_string()));
        }
        if let Some(rest) = literal.strip_prefix('[') {
            let parts: Vec<f64> = rest
                .strip_suffix(']')?
                .split(',')
                .map(|p| p.trim().parse())
                .collect::<Result<_, _>>()
                .ok()?;
            return Some(Self::Vec3(parts.try_into().ok()?));
        }
        literal.parse().ok().map(Self::Num)
    }

    pub fn same(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Num(a), Self::Num(b)) => (a - b).abs() < 1.0e-9,
            (Self::Text(a), Self::Text(b)) => a.eq_ignore_ascii_case(b),
            (Self::Vec3(a), Self::Vec3(b)) => a.iter().zip(b).all(|(x, y)| (x - y).abs() < 1.0e-9),
            _ => false,
        }
    }
}

/// Byte mask that is false inside comments and string contents.
pub(crate) fn code_mask(source: &str) -> (Vec<bool>, Option<(usize, &'static str)>) {
    let bytes = source.as_bytes();
    let mut mask = vec![true; bytes.len()];
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'/' if bytes.get(i + 1) == Some(&b'/') => {
                while i < bytes.len() && bytes[i] != b'\n' {
                    mask[i] = false;
                    i += 1;
                }
            }
            b'/' if bytes.get(i + 1) == Some(&b'*') => {
                let start = i;
                let end = source[i + 2..].find("*/").map(|p| i + 2 + p + 2);
                let stop = end.unwrap_or(bytes.len());
                mask[start..stop].fill(false);
                if end.is_none() {
                    return (mask, Some((start, "unterminated comment")));
                }
                i = stop;
            }
            quote @ (b'"' | b'\'' | b'`') => {
                let start = i;
                i += 1;
                loop {
                    match bytes.get(i) {
                        None => return (mask, Some((start, "unterminated string"))),
                        Some(b'\n') if quote != b'`' => {
                            return (mask, Some((start, "unterminated string")));
                        }
                        Some(b'\\') => {
                            mask[i] = false;
                            if i + 1 < bytes.len() {
                                mask[i + 1] = false;
                            }
                            i += 2;
                        }
                        Some(c) if *c == quote => {
                            i += 1;
                            break;
                        }
                        Some(_) => {
                            mask[i] = false;
                            i += 1;
                        }
                    }
                }
            }
            _ => i += 1,
        }
    }
    (mask, None)
}

fn line_of(source: &str, offset: usize) -> usize {
    source.as_bytes()[..offset]
        .iter()
        .filter(|b| **b == b'\n')
        .count()
        + 1
}

pub fn check_syntax(file: &str, source: &str) -> Vec<Diagnostic> {
    let diagnostic = |offset: usize, message: String| Diagnostic {
        file: file.to_string(),
        line: line_of(source, offset),
        message,
    };
    if source.trim().is_empty() {
        return vec![diagnostic(
            0,
            "file is empty, so the scene keeps its last values".to_string(),
        )];
    }
    let (mask, error) = code_mask(source);
    if let Some((offset, message)) = error {
        return vec![diagnostic(offset, message.to_string())];
    }
    let mut stack: Vec<(u8, usize)> = Vec::new();
    for (i, byte) in source.bytes().enumerate() {
        if !mask[i] {
            continue;
        }
        match byte {
            b'{' => stack.push((b'}', i)),
            b'(' => stack.push((b')', i)),
            b'[' => stack.push((b']', i)),
            b'}' | b')' | b']' => match stack.pop() {
                Some((expected, _)) if expected == byte => {}
                _ => return vec![diagnostic(i, format!("unexpected `{}`", byte as char))],
            },
            _ => {}
        }
    }
    match stack.pop() {
        Some((expected, offset)) => {
            vec![diagnostic(
                offset,
                format!("missing `{}`", expected as char),
            )]
        }
        None => {
            let ident = |c: Option<&u8>| c.is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_');
            let bytes = source.as_bytes();
            let exports = source.match_indices("export").any(|(i, word)| {
                mask[i]
                    && !ident(i.checked_sub(1).and_then(|p| bytes.get(p)))
                    && !ident(bytes.get(i + word.len()))
            });
            if exports {
                Vec::new()
            } else {
                vec![diagnostic(
                    0,
                    "nothing is exported, so the scene keeps its last values".to_string(),
                )]
            }
        }
    }
}

/// Byte range of the statement or property block that starts at `anchor`.
pub fn find_block(source: &str, anchor: &str) -> Option<(usize, usize)> {
    let (mask, _) = code_mask(source);
    let found = source
        .match_indices(anchor)
        .map(|(i, _)| i)
        .find(|i| mask[*i])?;
    let start = source[..found].rfind('\n').map_or(0, |p| p + 1);
    let line_end = |from: usize| source[from..].find('\n').map_or(source.len(), |p| from + p);
    let mut depth = 0i32;
    let mut opened = false;
    for (i, byte) in source.bytes().enumerate().skip(found) {
        if byte == b'\n' && !opened {
            return Some((start, i));
        }
        if !mask[i] {
            continue;
        }
        match byte {
            b'{' | b'(' | b'[' => {
                depth += 1;
                opened = true;
            }
            b'}' | b')' | b']' => {
                depth -= 1;
                if opened && depth <= 0 {
                    return Some((start, line_end(i)));
                }
            }
            _ => {}
        }
    }
    Some((start, source.len()))
}

/// Byte range of the literal assigned to `key` inside the anchored block.
fn find_literal(source: &str, anchor: &str, key: &str) -> Option<(usize, usize)> {
    let (start, end) = find_block(source, anchor)?;
    let (mask, _) = code_mask(source);
    let bytes = source.as_bytes();
    let ident = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    for (offset, _) in source[start..end].match_indices(key) {
        let at = start + offset;
        if !mask[at] || (at > 0 && ident(bytes[at - 1])) {
            continue;
        }
        let mut i = at + key.len();
        while bytes.get(i) == Some(&b' ') {
            i += 1;
        }
        if bytes.get(i) != Some(&b':') {
            continue;
        }
        i += 1;
        while bytes.get(i) == Some(&b' ') {
            i += 1;
        }
        let from = i;
        let to = match bytes.get(i)? {
            q @ (b'"' | b'\'') => i + 2 + source[i + 1..end].find(*q as char)?,
            b'[' => i + 1 + source[i..end].find(']')?,
            _ => {
                while i < end && (bytes[i].is_ascii_alphanumeric() || b"+-._".contains(&bytes[i])) {
                    i += 1;
                }
                i
            }
        };
        return (to > from).then_some((from, to));
    }
    None
}

pub fn read(source: &str, binding: &ScriptBinding) -> Option<Value> {
    let (from, to) = find_literal(source, &binding.block, &binding.key)?;
    Value::parse(&source[from..to])
}

pub fn patch(source: &str, binding: &ScriptBinding, value: &Value) -> Option<String> {
    let (from, to) = find_literal(source, &binding.block, &binding.key)?;
    let mut out = String::with_capacity(source.len() + 8);
    out.push_str(&source[..from]);
    out.push_str(&value.literal(binding.min_decimals));
    out.push_str(&source[to..]);
    Some(out)
}

/// The document value a binding points at.
pub fn current(store: &SceneStore, target: &BindingTarget) -> Option<Value> {
    Some(match target {
        BindingTarget::Material { material, param } => {
            let m = store.material(material)?;
            match param.as_str() {
                "roughness" => Value::Num(m.roughness),
                "metallic" => Value::Num(m.metallic),
                "anisotropy" => Value::Num(m.anisotropy),
                "bump" => Value::Num(m.bump?),
                "base_color" => Value::Text(m.base_color.clone()),
                _ => return None,
            }
        }
        BindingTarget::Modifier {
            object,
            modifier,
            param,
        } => {
            let m = store
                .object(object)?
                .modifiers
                .iter()
                .find(|m| m.id == *modifier)?;
            Value::Num(*m.params.get(param)?)
        }
        BindingTarget::Position { object } => Value::Vec3(store.object(object)?.transform.position),
        BindingTarget::Light { light, param } => {
            let l = store.object(light)?.light.as_ref()?;
            match param.as_str() {
                "intensity" => Value::Num(l.intensity),
                "kelvin" => Value::Num(l.kelvin),
                _ => return None,
            }
        }
        BindingTarget::Camera { camera, param } => {
            let c = store.object(camera)?.camera?;
            match param.as_str() {
                "focal_mm" => Value::Num(c.focal_mm),
                "aperture" => Value::Num(c.aperture),
                "iso" => Value::Num(c.iso),
                _ => return None,
            }
        }
        BindingTarget::Post { param } => match param.as_str() {
            "ao" => Value::Num(store.settings.post.ao.unwrap_or(0.0)),
            "exposure_ev" => Value::Num(store.settings.post.exposure_ev),
            _ => return None,
        },
        BindingTarget::Size { object, dim } => {
            let size = store.object(object)?.size_mm?;
            match dim.as_str() {
                "radius" => Value::Num(size.diameter / 2.0),
                "height" => Value::Num(size.height),
                _ => return None,
            }
        }
    })
}

/// Keeps notes such as `48-tooth` beside a knurl in step with its tooth count.
fn sync_notes(before: &SceneStore, after: &mut SceneStore) {
    for binding in after.settings.bindings.clone() {
        if !matches!(&binding.target, BindingTarget::Modifier { param, .. } if param == "teeth") {
            continue;
        }
        let Some(Value::Num(teeth)) = current(after, &binding.target) else {
            continue;
        };
        if current(before, &binding.target).is_some_and(|old| old.same(&Value::Num(teeth))) {
            continue;
        }
        let Some(source) = after.script(&binding.script) else {
            continue;
        };
        let Some((start, end)) = find_block(source, &binding.block) else {
            continue;
        };
        let (mask, _) = code_mask(source);
        let mut out = source[..start].to_string();
        let mut copied = start;
        for (offset, word) in source[start..end].match_indices("-tooth") {
            let at = start + offset;
            let digits = source[copied..at]
                .bytes()
                .rev()
                .take_while(u8::is_ascii_digit)
                .count();
            if digits == 0 || mask[at - digits] {
                continue;
            }
            out.push_str(&source[copied..at - digits]);
            out.push_str(&format::num(teeth, 0));
            out.push_str(word);
            copied = at + word.len();
        }
        out.push_str(&source[copied..]);
        after.set_script(&binding.script, out);
    }
}

/// Rewrites every bound literal whose value changed between two stores, except in the script
/// named `typed`, which the user is editing.
pub fn sync(before: &SceneStore, after: &mut SceneStore, typed: Option<&str>) {
    for binding in after.settings.bindings.clone() {
        if typed == Some(binding.script.as_str()) {
            continue;
        }
        let old = current(before, &binding.target);
        let Some(new) = current(after, &binding.target) else {
            continue;
        };
        if old.is_some_and(|old| old.same(&new)) {
            continue;
        }
        if let Some(source) = after.script(&binding.script)
            && let Some(patched) = patch(source, &binding, &new)
        {
            after.set_script(&binding.script, patched);
        }
    }
    sync_notes(before, after);
}
