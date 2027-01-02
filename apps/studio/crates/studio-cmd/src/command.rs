use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use studio_db::{
    ClipRect, Components, Easing, Environment, Geometry, LightKind, Material, ModifierKind,
    Projection, SceneObject, Shot, SvgProps, TextProps, Track,
};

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
    OrthoHeight,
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

/// Parts of a transform to set; anything left out keeps its default or current value.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct TransformPatch {
    #[serde(default, alias = "pos", skip_serializing_if = "Option::is_none")]
    pub position: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rotation: Option<[f64; 3]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<[f64; 3]>,
}

/// Material values a command sets. Anything left out is unchanged.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct MaterialFields {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_color: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metallic: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roughness: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clearcoat: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clearcoat_roughness: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transmission: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ior: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub opacity: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal_scale: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emissive: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emissive_intensity: Option<f64>,
    /// Slot (`albedo`, `normal`, `roughness`, `metallic`, `decal`) to an `assets/` path
    /// (or a procedural gradient/pattern string for `albedo`). `null` or an empty string unbinds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub textures: Option<BTreeMap<String, Option<String>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decal_rect: Option<[f64; 4]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unlit: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct RemovedObject {
    pub index: usize,
    pub object: SceneObject,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct RemovedTrack {
    pub index: usize,
    pub track: Track,
}

/// Every mutation of a project goes through one of these.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(tag = "type")]
#[allow(clippy::large_enum_variant)]
pub enum Command {
    SetMaterialParam {
        material: String,
        param: MaterialParam,
        value: Value,
    },
    SetTransform {
        object: String,
        #[serde(default, alias = "pos", skip_serializing_if = "Option::is_none")]
        position: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rotation: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        scale: Option<[f64; 3]>,
    },
    MoveLight {
        light: String,
        #[serde(alias = "pos")]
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
    AddObject {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent: Option<String>,
        /// Without geometry/svg/text the object is an empty group.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        geometry: Option<Geometry>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        svg: Option<SvgProps>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<TextProps>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        layer: Option<i32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        clip: Option<ClipRect>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        opacity: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, rename = "with", skip_serializing_if = "Option::is_none")]
        with_overrides: Option<BTreeMap<String, Value>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        transform: Option<TransformPatch>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        material_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        visible: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        locked: Option<bool>,
    },
    /// Removes an object, its children and their keyframes.
    DeleteObject {
        id: String,
    },
    /// The inverse of an add: removes what was added, even if it has since been locked, and
    /// does nothing if it is already gone.
    UndoAdd {
        id: String,
    },
    UndoAddMaterial {
        id: String,
    },
    RestoreObjects {
        objects: Vec<RemovedObject>,
        tracks: Vec<RemovedTrack>,
        active_camera: Option<String>,
    },
    SetGeometry {
        id: String,
        geometry: Option<Geometry>,
    },
    SetComponents {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        components: Option<Components>,
    },
    SetSvg {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        svg: Option<SvgProps>,
    },
    SetText {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<TextProps>,
    },
    SetNode2d {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        layer: Option<i32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        clip: Option<ClipRect>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        clear_clip: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        opacity: Option<f64>,
        /// Empty string clears `color`.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, rename = "with", skip_serializing_if = "Option::is_none")]
        with_overrides: Option<BTreeMap<String, Value>>,
    },
    SetShots {
        shots: Vec<Shot>,
    },
    AddMaterial {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(flatten)]
        fields: MaterialFields,
    },
    UpdateMaterial {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(flatten)]
        fields: MaterialFields,
    },
    DeleteMaterial {
        id: String,
    },
    RestoreMaterial {
        material: Material,
        index: usize,
    },
    AssignMaterial {
        object_id: String,
        material_id: Option<String>,
    },
    AddLight {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<LightKind>,
        #[serde(rename = "position", alias = "pos")]
        pos: [f64; 3],
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kelvin: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        intensity: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        angle: Option<f64>,
    },
    RemoveLight {
        id: String,
    },
    /// Re-aims or restyles a light. An empty `color` returns to the `kelvin` colour.
    SetLight {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        kind: Option<LightKind>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        color: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        angle: Option<f64>,
    },
    AddCamera {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(rename = "position", alias = "pos")]
        pos: [f64; 3],
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        focal_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        aperture: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        projection: Option<Projection>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ortho_height: Option<f64>,
    },
    /// Looks through a camera, optionally repositioning it first.
    SetActiveCamera {
        id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        label: Option<String>,
        #[serde(
            default,
            rename = "position",
            alias = "pos",
            skip_serializing_if = "Option::is_none"
        )]
        pos: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        target: Option<[f64; 3]>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        focal_mm: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        aperture: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        projection: Option<Projection>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        ortho_height: Option<f64>,
    },
    RestoreObject {
        object: SceneObject,
        active_camera: Option<String>,
    },
    SetEnvironment {
        /// An empty string removes the sky.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sky_asset: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        intensity: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rotation: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cyclorama_color: Option<String>,
    },
    RestoreEnvironment {
        environment: Option<Environment>,
    },
    SetTimeline {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fps: Option<u32>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        frames: Option<u32>,
        #[serde(default, rename = "loop", skip_serializing_if = "Option::is_none")]
        looped: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        markers: Option<Vec<f64>>,
    },
    RestoreTimeline {
        fps: u32,
        frames: u32,
        #[serde(rename = "loop")]
        looped: Option<bool>,
        markers: Vec<f64>,
    },
    /// Adds or replaces a key. Without `track_id` the object's track for the property is used.
    SetKeyframe {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        track_id: Option<String>,
        object_id: String,
        property: String,
        frame: f64,
        value: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        easing: Option<Easing>,
    },
    DeleteKeyframe {
        track_id: String,
        frame: f64,
    },
    RestoreTrack {
        track_id: String,
        index: usize,
        previous: Option<Track>,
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn places_are_written_as_position_and_still_read_from_pos() {
        let at = json!([1.0, 2.0, 3.0]);
        let with = |mut op: Value, key: &str| {
            op[key] = at.clone();
            serde_json::from_value::<Command>(op).unwrap()
        };
        for op in [
            json!({"type": "MoveLight", "light": "key"}),
            json!({"type": "SetTransform", "object": "can"}),
            json!({"type": "AddLight", "id": "key"}),
            json!({"type": "AddCamera", "id": "cam"}),
            json!({"type": "SetActiveCamera", "id": "cam"}),
        ] {
            let command = with(op.clone(), "position");
            assert_eq!(command, with(op.clone(), "pos"), "{op}");
            let written = serde_json::to_value(&command).unwrap();
            assert_eq!(written["position"], at, "{op}");
            assert!(written.get("pos").is_none(), "{op}");
        }
        let add = |key: &str| {
            serde_json::from_value::<Command>(
                json!({"type": "AddObject", "id": "can", "transform": {key: [1.0, 2.0, 3.0]}}),
            )
            .unwrap()
        };
        assert_eq!(add("position"), add("pos"));
    }

    #[test]
    fn the_command_schema_names_only_position() {
        let schema = serde_json::to_string(&schemars::schema_for!(Command)).unwrap();
        assert!(schema.contains("\"position\""));
        assert!(!schema.contains("\"pos\""));
    }
}
