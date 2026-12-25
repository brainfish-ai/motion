//! Model access for Motion Studio.

pub mod assets;
pub mod control;
pub mod events;
pub mod images;
mod loop_guard;
mod memory;
pub mod notes;
pub mod preview;
pub mod provider;
mod retry;
pub mod routing;
pub mod runner;
pub mod secrets;
pub mod skills;
mod snapshot;
pub mod svg_gen;
pub mod tooling;
pub mod vectorize;

pub use assets::{AssetBatchRequest, AssetDirs, AssetPipeline, AssetRequest};
pub use control::TurnControl;
pub use events::TurnEvent;
pub use memory::History;
pub use notes::Notes;
pub use routing::{ModelRef, ProviderConfig, Role, RoleConfig, Routing, ToolMode};
pub use runner::{AgentError, FrameRenderer, FrameSpec, Proposal, SceneHost, TurnHost, propose};
pub use secrets::{KeyringStore, MemoryStore, Secret, SecretStore};
pub use skills::Library as SkillLibrary;
pub use svg_gen::{
    SvgGenError, SvgGenRequest, SvgGenResult, generate_svg, generate_svg_cancellable, sanitize_svg,
};
pub use vectorize::{
    VectorizePreset, VectorizeRequest, VectorizeResult, vectorize_asset,
    vectorize_asset_cancellable,
};

use provider::{HttpProvider, ModelProvider};
use serde::Serialize;
use std::time::Instant;

#[derive(Debug, Clone, Serialize)]
pub struct ConnectionReport {
    pub ok: bool,
    pub message: String,
    pub latency_ms: Option<u64>,
}

impl ConnectionReport {
    fn failed(message: impl Into<String>) -> Self {
        Self {
            ok: false,
            message: message.into(),
            latency_ms: None,
        }
    }
}

/// Lists models at the provider endpoint. Never returns or logs the key.
pub async fn test_connection(
    provider: &ProviderConfig,
    secrets: &dyn SecretStore,
) -> ConnectionReport {
    let key = if provider.needs_key {
        match secrets.get(&secrets::account(provider)) {
            Ok(Some(key)) => Some(key),
            Ok(None) => return ConnectionReport::failed("No API key stored, not tested"),
            Err(e) => return ConnectionReport::failed(e.to_string()),
        }
    } else {
        None
    };
    let client = match HttpProvider::new(provider, key) {
        Ok(client) => client,
        Err(e) => return ConnectionReport::failed(e.to_string()),
    };
    let started = Instant::now();
    match client.ping().await {
        Ok(message) => ConnectionReport {
            ok: true,
            message,
            latency_ms: Some(started.elapsed().as_millis() as u64),
        },
        Err(e) => ConnectionReport::failed(e.to_string()),
    }
}
