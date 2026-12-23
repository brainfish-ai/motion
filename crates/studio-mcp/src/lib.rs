//! MCP server for Motion Studio.

pub mod http;
pub mod server;

pub use http::{DEFAULT_PORT, HttpServer};
pub use server::{ChangeHook, MotionServer, SharedStudio};

/// Serves newline-delimited JSON-RPC on stdin and stdout until the client disconnects.
pub async fn serve_stdio(server: MotionServer) -> Result<(), String> {
    use rmcp::ServiceExt;
    let running = server
        .serve(rmcp::transport::stdio())
        .await
        .map_err(|e| e.to_string())?;
    running.waiting().await.map_err(|e| e.to_string())?;
    Ok(())
}
