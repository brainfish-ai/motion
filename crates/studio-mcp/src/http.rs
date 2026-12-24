//! Streamable HTTP on loopback with a per-run bearer token.

use crate::server::MotionServer;
use axum::Router;
use axum::extract::{Request, State};
use axum::http::{StatusCode, header};
use axum::middleware::{self, Next};
use axum::response::Response;
use rmcp::transport::streamable_http_server::session::local::LocalSessionManager;
use rmcp::transport::streamable_http_server::{StreamableHttpServerConfig, StreamableHttpService};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;

pub const DEFAULT_PORT: u16 = 7420;

/// A running server. Dropping it stops the listener.
pub struct HttpServer {
    pub address: SocketAddr,
    pub token: String,
    shutdown: CancellationToken,
}

impl HttpServer {
    pub fn url(&self) -> String {
        format!("http://{}/mcp", self.address)
    }
}

impl Drop for HttpServer {
    fn drop(&mut self) {
        self.shutdown.cancel();
    }
}

#[derive(Clone)]
struct Guard {
    /// Hash of the expected header, so the comparison is constant time.
    expected: blake3::Hash,
    allowed_origins: Arc<Vec<String>>,
}

async fn guard(
    State(guard): State<Guard>,
    request: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let headers = request.headers();
    if let Some(origin) = headers.get(header::ORIGIN) {
        let origin = origin.to_str().map_err(|_| StatusCode::FORBIDDEN)?;
        if !guard.allowed_origins.iter().any(|o| o == origin) {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    let presented = headers
        .get(header::AUTHORIZATION)
        .map(|v| v.as_bytes())
        .unwrap_or_default();
    if blake3::hash(presented) != guard.expected {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(next.run(request).await)
}

pub fn new_token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}

/// Binds `127.0.0.1:port` only. Pass port 0 for an ephemeral port.
pub async fn serve(
    server: MotionServer,
    port: u16,
    allowed_origins: Vec<String>,
) -> std::io::Result<HttpServer> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
    let address = listener.local_addr()?;
    let token = new_token();
    let shutdown = CancellationToken::new();
    let mut config = StreamableHttpServerConfig::default();
    config.cancellation_token = shutdown.child_token();
    let service = StreamableHttpService::new(
        move || Ok(server.clone()),
        Arc::new(LocalSessionManager::default()),
        config,
    );
    let state = Guard {
        expected: blake3::hash(format!("Bearer {token}").as_bytes()),
        allowed_origins: Arc::new(allowed_origins),
    };
    let router = Router::new()
        .nest_service("/mcp", service)
        .layer(middleware::from_fn_with_state(state, guard));
    let stop = shutdown.clone();
    tokio::spawn(async move {
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(stop.cancelled_owned())
            .await;
    });
    Ok(HttpServer {
        address,
        token,
        shutdown,
    })
}
