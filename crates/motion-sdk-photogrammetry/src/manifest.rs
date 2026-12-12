//! The run manifest (`manifest.json`): every input, stage and output by
//! SHA-256. A stage's `key` hashes its name, the algorithm version, its
//! config and its inputs' hashes; a rerun skips a stage when the previous
//! manifest has the same key and the outputs on disk still hash to what it
//! recorded. No timestamps or cache flags, so the same recipe and inputs
//! always give the same manifest bytes.

use std::path::Path;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{io_err, sha256_hex, Error};

/// A file and its hash. Paths use `/` and are relative to the output
/// directory (stage outputs) or the recipe's directory (inputs).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FileHash {
    /// Relative to the output directory.
    pub path: String,
    /// SHA-256 of the contents.
    pub sha256: String,
    /// Size in bytes.
    pub bytes: u64,
}

/// An input file and what it is for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Input {
    /// `mesh`, `view:<id>` or `expression:<name>:<view>`.
    pub role: String,
    /// Relative to the output directory.
    pub path: String,
    /// SHA-256 of the contents.
    pub sha256: String,
    /// Size in bytes.
    pub bytes: u64,
}

/// One stage of the run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Stage {
    /// `generate:<id>`, `mesh`, `cameras`, `albedo`, `maps`,
    /// `wrinkle:<expression>` or `pack`.
    pub name: String,
    /// SHA-256 of the stage name, algorithm version, config and input
    /// hashes: the cache key.
    pub key: String,
    /// SHA-256 of the stage's config (canonical JSON).
    pub config_sha256: String,
    /// Hashes of the files and earlier outputs the stage read.
    pub inputs: Vec<String>,
    /// Files the stage wrote.
    pub outputs: Vec<FileHash>,
    /// Numbers the stage measured (coverage, fit error, wrinkle energy per
    /// region, ...).
    #[serde(default)]
    pub stats: serde_json::Value,
}

/// A photogrammetry run.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    /// `motion-sdk-photogrammetry/1`.
    pub format: String,
    /// Algorithm version; outputs from a different one are never reused.
    pub algorithm: u32,
    /// Pack name.
    pub name: String,
    /// The recipe as read (path relative to the output directory).
    pub recipe: FileHash,
    /// Every input image and mesh.
    pub inputs: Vec<Input>,
    /// Stages in run order.
    pub stages: Vec<Stage>,
    /// Every final output, sorted by path.
    pub outputs: Vec<FileHash>,
}

impl Manifest {
    pub fn read(path: &Path) -> Result<Manifest, Error> {
        let text = std::fs::read_to_string(path).map_err(|e| io_err(path, e))?;
        serde_json::from_str(&text).map_err(|e| Error::Input(format!("{}: {e}", path.display())))
    }

    pub fn stage(&self, name: &str) -> Option<&Stage> {
        self.stages.iter().find(|s| s.name == name)
    }

    /// Pretty JSON with a trailing newline.
    pub fn to_json(&self) -> String {
        let mut s = serde_json::to_string_pretty(self).expect("manifest serialises");
        s.push('\n');
        s
    }
}

/// Hash a file on disk.
pub fn hash_file(path: &Path, rel: &str) -> Result<FileHash, Error> {
    let bytes = std::fs::read(path).map_err(|e| io_err(path, e))?;
    Ok(FileHash {
        path: rel.to_string(),
        sha256: sha256_hex(&bytes),
        bytes: bytes.len() as u64,
    })
}

/// SHA-256 of a value's canonical JSON (object keys sorted, compact).
pub fn hash_json(v: &impl Serialize) -> String {
    let value = serde_json::to_value(v).expect("config serialises");
    sha256_hex(canonical(&value).as_bytes())
}

/// Compact JSON with object keys sorted at every level.
pub fn canonical(v: &serde_json::Value) -> String {
    use serde_json::Value;
    match v {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            let body: Vec<String> = keys
                .into_iter()
                .map(|k| format!("{}:{}", Value::String(k.clone()), canonical(&map[k])))
                .collect();
            format!("{{{}}}", body.join(","))
        }
        Value::Array(a) => format!(
            "[{}]",
            a.iter().map(canonical).collect::<Vec<_>>().join(",")
        ),
        other => other.to_string(),
    }
}

/// Round every float in `v` to 10 significant digits. serde_json's default
/// parser can be one ulp off on 17-digit numbers, so full-precision stats
/// read back from an old manifest would print differently than freshly
/// computed ones; short decimals parse back exactly.
pub fn tidy(v: serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    match v {
        Value::Number(n) if n.is_f64() => {
            let x = n.as_f64().unwrap_or(0.0);
            let r: f64 = format!("{x:.9e}").parse().unwrap_or(x);
            serde_json::Number::from_f64(r).map_or(Value::Null, Value::Number)
        }
        Value::Array(a) => Value::Array(a.into_iter().map(tidy).collect()),
        Value::Object(m) => Value::Object(m.into_iter().map(|(k, v)| (k, tidy(v))).collect()),
        other => other,
    }
}

/// The cache key of a stage.
pub fn stage_key(name: &str, config_sha256: &str, inputs: &[String]) -> String {
    let v = serde_json::json!({
        "stage": name,
        "algorithm": crate::ALGORITHM,
        "config": config_sha256,
        "inputs": inputs,
    });
    sha256_hex(canonical(&v).as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn canonical_json_sorts_keys() {
        let a: serde_json::Value =
            serde_json::from_str(r#"{"b":1,"a":{"d":[1,2],"c":"x"}}"#).unwrap();
        assert_eq!(canonical(&a), r#"{"a":{"c":"x","d":[1,2]},"b":1}"#);
    }

    #[test]
    fn tidy_stats_survive_a_round_trip() {
        let v = tidy(
            serde_json::json!({ "g": [0.9435015916824341f64, 0.23437442601351094f64], "n": 3 }),
        );
        let s = serde_json::to_string(&v).unwrap();
        let back: serde_json::Value = serde_json::from_str(&s).unwrap();
        assert_eq!(serde_json::to_string(&back).unwrap(), s);
        assert_eq!(s, r#"{"g":[0.9435015917,0.234374426],"n":3}"#);
    }

    #[test]
    fn stage_keys_change_with_inputs() {
        let k1 = stage_key("albedo", "abc", &["1".into()]);
        let k2 = stage_key("albedo", "abc", &["2".into()]);
        assert_ne!(k1, k2);
        assert_eq!(k1, stage_key("albedo", "abc", &["1".into()]));
    }
}
