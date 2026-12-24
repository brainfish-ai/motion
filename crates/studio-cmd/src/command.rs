use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use studio_db::ModifierKind;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MaterialParam {
    Roughness,
    Metallic,
    Anisotropy,
    Bump,
    BaseColor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LightParam {
    Intensity,
    Kelvin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CameraParam {
    FocalMm,
    Aperture,
    Iso,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PostParam {
    Ao,
    AoEnabled,
    ExposureEv,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum RenderParam {
    Shading,
    PathTracer,
    Bounces,
    MaxSpp,
}

/// Every mutation of a project goes through one of these.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type")]
pub enum Command {
    SetMaterialParam {
        material: String,
        param: MaterialParam,
        value: Value,
    },
    SetTransform {
        object: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        position: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rotation: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scale: Option<[f64; 3]>,
    },
    MoveLight {
        light: String,
        position: [f64; 3],
    },
    SetLightParam {
        light: String,
        param: LightParam,
        value: f64,
    },
    SetCameraParam {
        camera: String,
        param: CameraParam,
        value: f64,
    },
    AddModifier {
        object: String,
        kind: ModifierKind,
    },
    RemoveModifier {
        object: String,
        modifier: String,
    },
    RestoreModifier {
        object: String,
        modifier: studio_db::Modifier,
        index: usize,
    },
    SetModifierParam {
        object: String,
        modifier: String,
        param: String,
        value: f64,
    },
    SetModifierEnabled {
        object: String,
        modifier: String,
        enabled: bool,
    },
    SetVisibility {
        object: String,
        visible: bool,
    },
    SetLocked {
        object: String,
        locked: bool,
    },
    SetPostParam {
        param: PostParam,
        value: Value,
    },
    SetRenderParam {
        param: RenderParam,
        value: Value,
    },
    SelectNode {
        object: Option<String>,
    },
    UpdateSceneScript {
        file: String,
        source: String,
    },
    RevertTurn {
        turn_id: String,
    },
    CreateBranch {
        name: String,
    },
    SwitchBranch {
        name: String,
    },
}

impl Command {
    /// Whether the command edits the scene, and so may appear inside a bot turn.
    pub fn is_scene_edit(&self) -> bool {
        !matches!(
            self,
            Self::SelectNode { .. }
                | Self::RevertTurn { .. }
                | Self::CreateBranch { .. }
                | Self::SwitchBranch { .. }
        )
    }
}

#[derive(Debug, thiserror::Error, PartialEq)]
pub enum CommandError {
    #[error("unknown object `{0}`")]
    UnknownObject(String),
    #[error("unknown material `{0}`")]
    UnknownMaterial(String),
    #[error("unknown modifier `{0}`")]
    UnknownModifier(String),
    #[error("unknown script `{0}`")]
    UnknownScript(String),
    #[error("unknown turn `{0}`")]
    UnknownTurn(String),
    #[error("unknown branch `{0}`")]
    UnknownBranch(String),
    #[error("`{object}` is locked, so its material `{material}` cannot change")]
    LockedMaterial { object: String, material: String },
    #[error("`{0}` is locked")]
    Locked(String),
    #[error("{0}")]
    Invalid(String),
}
