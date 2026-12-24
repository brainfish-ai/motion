//! What a running turn reports while it works.

use serde::Serialize;
use studio_cmd::PreviewShot;

/// One live update of a turn. Text and reasoning arrive in pieces as the model
/// writes them.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TurnEvent {
    /// A model request begins. It replaces this step and any after it, so a
    /// fallback model starts clean.
    StepStart {
        step: u32,
        provider: String,
        model: String,
    },
    /// The request is being sent again, so what this step wrote so far is dropped.
    StepReset,
    TextDelta {
        text: String,
    },
    ThinkingDelta {
        text: String,
    },
    ToolStart {
        id: String,
        name: String,
    },
    ToolEnd {
        id: String,
        name: String,
        ok: bool,
        summary: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        preview: Option<PreviewShot>,
    },
    TurnDone,
    Error {
        message: String,
    },
}
