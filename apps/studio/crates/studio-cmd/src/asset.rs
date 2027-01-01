//! Record of an image asset requested during a bot turn.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetKind {
    Albedo,
    Normal,
    Roughness,
    Metallic,
    Detail,
    Texture,
    Sky,
    Decal,
    Concept,
}

impl AssetKind {
    pub const ALL: [AssetKind; 9] = [
        Self::Albedo,
        Self::Normal,
        Self::Roughness,
        Self::Metallic,
        Self::Detail,
        Self::Texture,
        Self::Sky,
        Self::Decal,
        Self::Concept,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Albedo => "albedo",
            Self::Normal => "normal",
            Self::Roughness => "roughness",
            Self::Metallic => "metallic",
            Self::Detail => "detail",
            Self::Texture => "texture",
            Self::Sky => "sky",
            Self::Decal => "decal",
            Self::Concept => "concept",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AssetStatus {
    Generated,
    Cached,
    NeedsKey,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AssetStep {
    pub kind: AssetKind,
    pub prompt: String,
    pub status: AssetStatus,
    /// Provider and model that served the asset, or the primary ones when nothing did.
    pub provider: String,
    pub model: String,
    /// Project-relative path such as `assets/albedo-walnut-0f3a9c21be.png`.
    pub path: Option<String>,
    pub width: u32,
    pub height: u32,
    /// `None` when the provider did not report a price.
    pub cost_usd: Option<f64>,
    pub latency_ms: u64,
    pub message: Option<String>,
}
