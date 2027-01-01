//! JSON Schema export that drives the property inspector.

use crate::model::{
    CameraProps, LightProps, Material, Modifier, PostSettings, RenderSettings, SceneObject,
    Transform,
};
use schemars::schema_for;
use serde_json::{Value, json};

pub const SCHEMA_VERSION: &str = "schemars v1";

pub fn inspector_schema() -> Value {
    json!({
        "version": SCHEMA_VERSION,
        "types": {
            "SceneObject": schema_for!(SceneObject),
            "Transform": schema_for!(Transform),
            "Material": schema_for!(Material),
            "Modifier": schema_for!(Modifier),
            "Light": schema_for!(LightProps),
            "Camera": schema_for!(CameraProps),
            "Post": schema_for!(PostSettings),
            "Render": schema_for!(RenderSettings),
        }
    })
}
