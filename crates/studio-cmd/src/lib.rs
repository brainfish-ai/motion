//! Command bus for Motion Studio.

mod apply;
pub mod asset;
pub mod command;
pub mod diff;
pub mod engine;
pub mod format;
mod modifiers;
pub mod overlays;
mod scene;
pub mod script;
pub mod templates;
pub mod verify;

pub use asset::{AssetKind, AssetStatus, AssetStep};
pub use command::{
    CameraParam, Command, CommandError, LightParam, MaterialFields, MaterialParam, PostParam,
    RenderParam, TransformPatch,
};
pub use engine::{
    PreviewShot, PreviewViewer, Snapshot, Studio, Thinking, Thread, Turn, TurnMemory, TurnRequest,
    TurnStatus,
};
pub use scene::{asset_path, is_procedural_texture, svg_asset_path};

/// JSON Schema of every command, for tool definitions.
pub fn command_schema() -> serde_json::Value {
    serde_json::to_value(schemars::schema_for!(Command)).expect("schema serialises")
}
