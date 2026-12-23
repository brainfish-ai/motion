//! The local MCP server, serving the same scene the window shows.

use crate::session::{Result, Session, lock};
use serde::Serialize;
use std::sync::{Arc, Mutex};
use studio_mcp::{ChangeHook, DEFAULT_PORT, HttpServer, MotionServer};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct Mcp(Mutex<Option<HttpServer>>);

#[derive(Serialize)]
pub struct McpInfo {
    running: bool,
    url: String,
    /// Shown to the user so they can configure their client. New every time the server starts.
    token: Option<String>,
}

impl Mcp {
    pub fn info(&self) -> Result<McpInfo> {
        Ok(match lock(&self.0)?.as_ref() {
            Some(server) => McpInfo {
                running: true,
                url: server.url(),
                token: Some(server.token.clone()),
            },
            None => McpInfo {
                running: false,
                url: format!("http://127.0.0.1:{DEFAULT_PORT}/mcp"),
                token: None,
            },
        })
    }

    pub async fn set(&self, app: &AppHandle, enabled: bool) -> Result<McpInfo> {
        let running = lock(&self.0)?.is_some();
        if enabled && !running {
            let studio = app.state::<Session>().studio.clone();
            let handle = app.clone();
            let on_change: ChangeHook = Arc::new(move || {
                if let Err(error) = handle.state::<Session>().persist() {
                    eprintln!("{error}");
                }
                let _ = handle.emit("scene-changed", ());
            });
            // No browser origin is allowed; native MCP clients do not send one.
            let server = studio_mcp::http::serve(
                MotionServer::new(studio, on_change),
                DEFAULT_PORT,
                Vec::new(),
            )
            .await
            .map_err(|e| format!("MCP server could not use port {DEFAULT_PORT}: {e}"))?;
            *lock(&self.0)? = Some(server);
        } else if !enabled {
            *lock(&self.0)? = None;
        }
        self.info()
    }
}
