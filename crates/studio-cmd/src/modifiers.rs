//! The managed `modifiers` property of the main scene script: edits to a modifier stack that no
//! other literal in the scripts can express. Mirrors src/engine/modifiers.ts.

use crate::apply::modifier_param;
use crate::command::CommandError;
use crate::format;
use crate::script::{code_mask, find_block};
use serde_json::{Map, Value};
use std::collections::BTreeSet;
use studio_db::{BindingTarget, Modifier, ModifierKind, SceneObject, SceneStore};

const KINDS: [(ModifierKind, &str); 5] = [
    (ModifierKind::Bevel, "bevel"),
    (ModifierKind::RadialKnurl, "radialKnurl"),
    (ModifierKind::Subdivision, "subdivision"),
    (ModifierKind::Mirror, "mirror"),
    (ModifierKind::Array, "array"),
];

const PARAMS: [(&str, &str); 9] = [
    ("axis", "axis"),
    ("count", "count"),
    ("depth_mm", "depthMm"),
    ("levels", "levels"),
    ("offset_mm", "offsetMm"),
    ("pitch_mm", "pitchMm"),
    ("segments", "segments"),
    ("teeth", "teeth"),
    ("width_mm", "widthMm"),
];

const AXIS_NAMES: [&str; 3] = ["x", "y", "z"];

struct Entry {
    name: String,
    value: Value,
    /// Byte range of `name: value`.
    start: usize,
    end: usize,
}

struct Managed {
    /// The `}` of the modifiers object.
    close: usize,
    /// Start of the whole property or statement.
    start: usize,
    entries: Vec<Entry>,
}

fn invalid(message: impl Into<String>) -> CommandError {
    CommandError::Invalid(message.into())
}

fn byte(source: &str, i: usize) -> u8 {
    source.as_bytes().get(i).copied().unwrap_or(0)
}

/// Offset of the next code byte at or after `i`, skipping whitespace and comments.
fn skip(source: &str, mut i: usize) -> usize {
    loop {
        while byte(source, i).is_ascii_whitespace() {
            i += 1;
        }
        if source[i..].starts_with("//") {
            while i < source.len() && byte(source, i) != b'\n' {
                i += 1;
            }
        } else if source[i..].starts_with("/*") {
            i = source[i + 2..]
                .find("*/")
                .map_or(source.len(), |p| i + 2 + p + 2);
        } else {
            return i;
        }
    }
}

fn word(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

/// An identifier or quoted string used as an object key. Returns the key and its end.
fn key(source: &str, i: usize) -> Option<(String, usize)> {
    let first = byte(source, i);
    if first == b'"' || first == b'\'' {
        let close = source[i + 1..].find([first as char, '\n'])? + i + 1;
        if byte(source, close) != first || source[i + 1..close].contains('\\') {
            return None;
        }
        return Some((source[i + 1..close].to_string(), close + 1));
    }
    if !(first.is_ascii_alphabetic() || first == b'_' || first == b'$') {
        return None;
    }
    let mut end = i;
    while word(byte(source, end)) || byte(source, end) == b'$' {
        end += 1;
    }
    Some((source[i..end].to_string(), end))
}

/// A plain data literal: numbers, strings, booleans, arrays and objects.
fn literal(source: &str, at: usize) -> Result<(Value, usize), CommandError> {
    let fail = || invalid("`modifiers` holds plain values only");
    let mut i = skip(source, at);
    let c = byte(source, i);
    if c == b'{' || c == b'[' {
        let close = if c == b'{' { b'}' } else { b']' };
        let mut object = Map::new();
        let mut array = Vec::new();
        i = skip(source, i + 1);
        while byte(source, i) != close {
            if i >= source.len() {
                return Err(fail());
            }
            let mut name = String::new();
            if c == b'{' {
                let (found, end) = key(source, i).ok_or_else(fail)?;
                name = found;
                i = skip(source, end);
                if byte(source, i) != b':' {
                    return Err(fail());
                }
                i += 1;
            }
            let (item, end) = literal(source, i)?;
            if c == b'{' {
                object.insert(name, item);
            } else {
                array.push(item);
            }
            i = skip(source, end);
            if byte(source, i) == b',' {
                i = skip(source, i + 1);
            } else if byte(source, i) != close {
                return Err(fail());
            }
        }
        let value = if c == b'{' {
            Value::Object(object)
        } else {
            Value::Array(array)
        };
        return Ok((value, i + 1));
    }
    if c == b'"' || c == b'\'' {
        let (text, end) = key(source, i).ok_or_else(fail)?;
        return Ok((Value::String(text), end));
    }
    for (text, value) in [("true", true), ("false", false)] {
        if source[i..].starts_with(text) && !word(byte(source, i + text.len())) {
            return Ok((Value::Bool(value), i + text.len()));
        }
    }
    let mut end = i + usize::from(c == b'+' || c == b'-');
    while byte(source, end).is_ascii_digit() || byte(source, end) == b'.' {
        end += 1;
    }
    let number: f64 = source[i..end].parse().map_err(|_| fail())?;
    Ok((number.into(), end))
}

/// The object literal of `export default …({ … })`, as the offsets of its braces.
fn scene_object(source: &str, mask: &[bool]) -> Option<(usize, usize)> {
    let (start, end) = find_block(source, "export default")?;
    let mut depth = 0;
    let mut open = None;
    for (i, mask) in mask.iter().enumerate().take(end).skip(start) {
        if !mask {
            continue;
        }
        match byte(source, i) {
            b'{' => {
                open.get_or_insert(i);
                depth += 1;
            }
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some((open?, i));
                }
            }
            _ => {}
        }
    }
    None
}

/// The first `modifiers: {` or `modifiers = {` in code, as (name offset, brace offset).
fn declaration(source: &str) -> Option<(usize, usize)> {
    let (mask, _) = code_mask(source);
    source.match_indices("modifiers").find_map(|(at, name)| {
        if !mask[at] || (at > 0 && word(byte(source, at - 1))) {
            return None;
        }
        let space = |mut i: usize| {
            while byte(source, i).is_ascii_whitespace() {
                i += 1;
            }
            i
        };
        let sign = space(at + name.len());
        if byte(source, sign) != b':' && byte(source, sign) != b'=' {
            return None;
        }
        let open = space(sign + 1);
        (byte(source, open) == b'{').then_some((at, open))
    })
}

fn managed(source: &str) -> Result<Option<Managed>, CommandError> {
    let Some((found, open)) = declaration(source) else {
        return Ok(None);
    };
    let mut entries = Vec::new();
    let mut i = skip(source, open + 1);
    while byte(source, i) != b'}' {
        let named = key(source, i).map(|(name, end)| (name, skip(source, end)));
        let Some((name, colon)) = named.filter(|(_, colon)| byte(source, *colon) == b':') else {
            return Err(invalid("`modifiers` lists one stack per object name"));
        };
        let (value, end) = literal(source, colon + 1)?;
        entries.push(Entry {
            name,
            value,
            start: i,
            end,
        });
        i = skip(source, end);
        if byte(source, i) == b',' {
            i = skip(source, i + 1);
        } else if byte(source, i) != b'}' {
            return Err(invalid("expected `,` or `}` in `modifiers`"));
        }
    }
    let start = source[..found]
        .rfind("export const ")
        .filter(|at| source[*at..found].trim_end() == "export const")
        .unwrap_or(found);
    Ok(Some(Managed {
        close: i,
        start,
        entries,
    }))
}

/// Modifier ids that another literal in the scripts holds for this object, in binding order.
fn bound_modifiers(store: &SceneStore, object: &str) -> Vec<(String, BTreeSet<String>)> {
    let mut bound: Vec<(String, BTreeSet<String>)> = Vec::new();
    for binding in &store.settings.bindings {
        let BindingTarget::Modifier {
            object: target,
            modifier,
            param,
        } = &binding.target
        else {
            continue;
        };
        if target != object {
            continue;
        }
        match bound.iter_mut().find(|(id, _)| id == modifier) {
            Some((_, params)) => {
                params.insert(param.clone());
            }
            None => bound.push((modifier.clone(), BTreeSet::from([param.clone()]))),
        }
    }
    bound
}

fn kind_name(kind: ModifierKind) -> &'static str {
    KINDS
        .iter()
        .find(|(k, _)| *k == kind)
        .map_or("", |(_, name)| name)
}

fn param_name(param: &str) -> &str {
    PARAMS
        .iter()
        .find(|(p, _)| *p == param)
        .map_or(param, |(_, name)| name)
}

/// The entry that describes an object's stack, or `None` when there is nothing to say.
fn describe(store: &SceneStore, object: &SceneObject) -> Option<String> {
    let bound = bound_modifiers(store, &object.id);
    let mut items = Vec::new();
    for m in &object.modifiers {
        let mut fields = vec![format!("type: \"{}\"", kind_name(m.kind))];
        if !m.enabled {
            fields.push("enabled: false".into());
        }
        let held = bound.iter().find(|(id, _)| *id == m.id);
        for (param, value) in &m.params {
            if held.is_some_and(|(_, params)| params.contains(param)) {
                continue;
            }
            let text = if param == "axis" {
                format!("\"{}\"", AXIS_NAMES.get(*value as usize).unwrap_or(&"x"))
            } else {
                format::num(*value, 0)
            };
            fields.push(format!("{}: {text}", param_name(param)));
        }
        items.push(format!("{{ {} }}", fields.join(", ")));
    }
    for (id, _) in &bound {
        if !object.modifiers.iter().any(|m| m.id == *id) {
            let name = KINDS
                .iter()
                .find(|(k, _)| k.id() == id)
                .map_or(id.as_str(), |(_, name)| name);
            items.push(format!("{{ type: \"{name}\", removed: true }}"));
        }
    }
    if items.is_empty() {
        return None;
    }
    let identifier = object
        .name
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$')
        && !object.name.starts_with(|c: char| c.is_ascii_digit());
    let name = if identifier {
        object.name.clone()
    } else {
        format!("\"{}\"", object.name)
    };
    let lines: Vec<String> = items.iter().map(|item| format!("      {item},")).collect();
    Some(format!("{name}: [\n{}\n    ]", lines.join("\n")))
}

fn trimmed(head: &str) -> &str {
    head.trim_end_matches([' ', '\t', '\n'])
}

/// Writes, replaces or removes one object's entry.
fn write(source: &str, name: &str, text: Option<&str>) -> Result<String, CommandError> {
    let block = managed(source)?;
    if let Some(block) = &block
        && let Some(entry) = block.entries.iter().find(|e| e.name == name)
    {
        if let Some(text) = text {
            return Ok(format!(
                "{}{text}{}",
                &source[..entry.start],
                &source[entry.end..]
            ));
        }
        if block.entries.len() == 1 {
            let from = source[..block.start].rfind('\n').map_or(0, |p| p + 1);
            let mut to = block.close + 1;
            if matches!(byte(source, to), b';' | b',') {
                to += 1;
            }
            if byte(source, to) == b'\n' {
                to += 1;
            }
            let mut head = source[..from].to_string();
            if head.ends_with("\n\n") {
                head.pop();
            }
            return Ok(head + &source[to..]);
        }
        let from = source[..entry.start].rfind('\n').map_or(0, |p| p + 1);
        let mut to = entry.end;
        if byte(source, to) == b',' {
            to += 1;
        }
        if byte(source, to) == b'\n' {
            to += 1;
        }
        return Ok(format!("{}{}", &source[..from], &source[to..]));
    }
    let Some(text) = text else {
        return Ok(source.to_string());
    };
    if let Some(block) = &block {
        let head = match block.entries.last() {
            Some(last) => {
                let comma = if byte(source, skip(source, last.end)) == b',' {
                    ""
                } else {
                    ","
                };
                format!(
                    "{}{comma}{}",
                    &source[..last.end],
                    &source[last.end..block.close]
                )
            }
            None => source[..block.close].to_string(),
        };
        return Ok(format!(
            "{}\n    {text},\n  {}",
            trimmed(&head),
            &source[block.close..]
        ));
    }
    let (mask, _) = code_mask(source);
    let Some((open, close)) = scene_object(source, &mask) else {
        return Ok(format!(
            "{}\n\nexport const modifiers = {{\n    {text},\n  }};\n",
            source.trim_end()
        ));
    };
    let mut last = close - 1;
    while last > open && (!mask[last] || byte(source, last).is_ascii_whitespace()) {
        last -= 1;
    }
    let comma = if last == open || byte(source, last) == b',' {
        ""
    } else {
        ","
    };
    let head = format!("{}{comma}{}", &source[..last + 1], &source[last + 1..close]);
    Ok(format!(
        "{}\n  modifiers: {{\n    {text},\n  }},\n{}",
        trimmed(&head),
        &source[close..]
    ))
}

/// Rewrites the entries of objects whose modifier stack changed between two stores.
pub(crate) fn sync(before: &SceneStore, after: &mut SceneStore) {
    let main = after.settings.main_script.clone();
    let changes: Vec<(String, Option<String>)> = after
        .objects()
        .filter_map(|object| {
            let old = before.object(&object.id)?;
            let next = describe(after, object);
            (describe(before, old) != next).then(|| (object.name.clone(), next))
        })
        .collect();
    for (name, text) in changes {
        // A block the user left half-typed is not overwritten.
        if let Some(source) = after.script(&main)
            && let Ok(patched) = write(source, &name, text.as_deref())
        {
            after.set_script(&main, patched);
        }
    }
}

fn stack(
    store: &SceneStore,
    object: &SceneObject,
    value: Option<&Value>,
) -> Result<Vec<Modifier>, CommandError> {
    let bound = bound_modifiers(store, &object.id);
    let items = match value {
        None => &[][..],
        Some(Value::Array(items)) => items,
        Some(_) => {
            return Err(invalid(format!(
                "`{}` expects a list of modifiers",
                object.name
            )));
        }
    };
    let mut next: Vec<Modifier> = Vec::new();
    let mut removed = BTreeSet::new();
    let mut listed = BTreeSet::new();
    for item in items {
        let Value::Object(fields) = item else {
            return Err(invalid("each modifier is `{ type: … }`"));
        };
        let type_name = fields.get("type").and_then(Value::as_str).unwrap_or("");
        let Some((kind, _)) = KINDS.iter().find(|(_, name)| *name == type_name) else {
            return Err(invalid(format!("unknown modifier type `{type_name}`")));
        };
        let kind = *kind;
        if !listed.insert(kind.id().to_string()) {
            return Err(invalid(format!(
                "{} lists {} twice",
                object.name,
                kind.label()
            )));
        }
        if fields.get("removed") == Some(&Value::Bool(true)) {
            removed.insert(kind.id().to_string());
            continue;
        }
        let enabled = match fields.get("enabled") {
            None => true,
            Some(value) => value
                .as_bool()
                .ok_or_else(|| invalid("enabled expects true or false"))?,
        };
        let existing = object.modifiers.iter().find(|m| m.id == kind.id());
        let mut params = existing.map_or_else(|| kind.default_params(), |m| m.params.clone());
        for (name, raw) in fields {
            if matches!(name.as_str(), "type" | "enabled" | "removed") {
                continue;
            }
            let param = PARAMS
                .iter()
                .find(|(_, n)| n == name)
                .map(|(p, _)| *p)
                .filter(|p| params.contains_key(*p))
                .ok_or_else(|| invalid(format!("{} has no parameter `{name}`", kind.label())))?;
            if bound
                .iter()
                .any(|(id, held)| id == kind.id() && held.contains(param))
            {
                return Err(invalid(format!(
                    "`{name}` is set by its own line in the script; change it there"
                )));
            }
            let number = match raw {
                Value::String(axis) if param == "axis" => AXIS_NAMES
                    .iter()
                    .position(|a| a.eq_ignore_ascii_case(axis))
                    .map(|i| i as f64),
                other => other.as_f64(),
            };
            let number = number.ok_or_else(|| {
                invalid(if param == "axis" {
                    "axis is \"x\", \"y\" or \"z\"".to_string()
                } else {
                    format!("{name} expects a number")
                })
            })?;
            params.insert(param.to_string(), modifier_param(param, number)?);
        }
        next.push(Modifier {
            id: kind.id().to_string(),
            kind,
            label: existing.map_or_else(|| kind.label().to_string(), |m| m.label.clone()),
            enabled,
            params,
        });
    }
    // Modifiers the rest of the script declares stay unless the entry removes them.
    for (id, _) in &bound {
        if listed.contains(id) || removed.contains(id) {
            continue;
        }
        let existing = object.modifiers.iter().position(|m| m.id == *id);
        match existing {
            Some(index) => next.insert(index.min(next.len()), object.modifiers[index].clone()),
            None => {
                let Some((kind, _)) = KINDS.iter().find(|(k, _)| k.id() == id) else {
                    continue;
                };
                next.push(Modifier {
                    id: id.clone(),
                    kind: *kind,
                    label: kind.label().to_string(),
                    enabled: true,
                    params: kind.default_params(),
                });
            }
        }
    }
    Ok(next)
}

/// Applies what changed in the main script's `modifiers` property to the store.
pub(crate) fn read(
    store: &mut SceneStore,
    previous: &str,
    source: &str,
) -> Result<(), CommandError> {
    // A half-typed stored source makes every entry in the new one count as changed.
    let before = managed(previous)
        .ok()
        .flatten()
        .map_or_else(Vec::new, |m| m.entries);
    let after = managed(source)?.map_or_else(Vec::new, |m| m.entries);
    let mut names: Vec<&str> = Vec::new();
    for entry in before.iter().chain(&after) {
        if !names.contains(&entry.name.as_str()) {
            names.push(&entry.name);
        }
    }
    for name in names {
        let entry = after.iter().find(|e| e.name == name);
        let old = before.iter().find(|e| e.name == name);
        if entry.zip(old).is_some_and(|(a, b)| a.value == b.value) {
            continue;
        }
        let Some(object) = store.objects().find(|o| o.name == name) else {
            if entry.is_none() {
                continue;
            }
            return Err(invalid(format!("unknown object `{name}`")));
        };
        let next = stack(store, object, entry.map(|e| &e.value))?;
        if next == object.modifiers {
            continue;
        }
        if object.locked {
            return Err(CommandError::Locked(object.name.clone()));
        }
        let id = object.id.clone();
        if let Some(object) = store.object_mut(&id) {
            object.modifiers = next;
        }
    }
    Ok(())
}
