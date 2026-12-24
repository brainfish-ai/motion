//! Number and value formatting shared by labels, diffs and script patching.

use serde_json::Value;
use studio_db::Shading;

/// Up to three decimals, trailing zeros trimmed down to `min_decimals`.
pub fn num(value: f64, min_decimals: usize) -> String {
    let rounded = (value * 1000.0).round() / 1000.0;
    let rounded = if rounded == 0.0 { 0.0 } else { rounded };
    let mut text = format!("{rounded:.3}");
    let dot = text.find('.').expect("fixed precision has a dot");
    while text.len() > dot + 1 + min_decimals && text.ends_with('0') {
        text.pop();
    }
    if text.ends_with('.') {
        text.pop();
    }
    text
}

pub fn vec3(value: [f64; 3], min_decimals: usize) -> String {
    format!(
        "[{}, {}, {}]",
        num(value[0], min_decimals),
        num(value[1], min_decimals),
        num(value[2], min_decimals)
    )
}

pub fn value(v: &Value) -> String {
    match v {
        Value::Null => "none".into(),
        Value::Number(n) => num(n.as_f64().unwrap_or_default(), 0),
        Value::String(s) => s.clone(),
        other => other.to_string(),
    }
}

/// What each viewport mode is called. Every mode is a WebGL 2 raster pass.
pub fn shading(mode: Shading) -> &'static str {
    match mode {
        Shading::Solid => "Solid",
        Shading::Lit => "Lit",
        Shading::PathTrace => "Final (raster)",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trims_to_minimum_decimals() {
        assert_eq!(num(0.24, 0), "0.24");
        assert_eq!(num(9.0, 1), "9.0");
        assert_eq!(num(48.0, 0), "48");
        assert_eq!(num(-0.0001, 0), "0");
        assert_eq!(vec3([-1.8, 2.6, 1.0], 1), "[-1.8, 2.6, 1.0]");
    }
}
