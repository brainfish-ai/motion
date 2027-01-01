//! Headless MCP server: `motion-studio-mcp --stdio|--http [--project DIR] [--port N]`.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::{Arc, Mutex};
use studio_cmd::Studio;
use studio_db::seeds::{self, Seed};
use studio_mcp::{ChangeHook, DEFAULT_PORT, MotionServer, SharedStudio};

const USAGE: &str = "usage: motion-studio-mcp (--stdio | --http) [--project DIR] [--port N]";

struct Options {
    stdio: bool,
    project: Option<PathBuf>,
    port: u16,
}

fn options() -> Option<Options> {
    let mut args = std::env::args().skip(1);
    let mut mode = None;
    let mut project = None;
    let mut port = DEFAULT_PORT;
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--stdio" => mode = Some(true),
            "--http" => mode = Some(false),
            "--project" => project = Some(PathBuf::from(args.next()?)),
            "--port" => port = args.next()?.parse().ok()?,
            _ => return None,
        }
    }
    Some(Options {
        stdio: mode?,
        project,
        port,
    })
}

/// Opens the project folder, or the built-in sample when none is given.
fn open(project: Option<PathBuf>) -> Result<(SharedStudio, ChangeHook), String> {
    let Some(dir) = project else {
        let seed = seeds::load("architectural-desk-lamp").ok_or("missing sample")?;
        let studio = Studio::open(seed).map_err(|e| e.to_string())?;
        return Ok((Arc::new(Mutex::new(studio)), Arc::new(|| {})));
    };
    let (file, document) = studio_db::project::load(&dir).map_err(|e| e.to_string())?;
    let studio = Studio::open(Seed {
        branch: file.branch,
        document,
        main_branch_script: None,
        threads: Vec::new(),
        turns: Vec::new(),
    })
    .map_err(|e| e.to_string())?;
    let shared = Arc::new(Mutex::new(studio));
    let saved = shared.clone();
    let roles: BTreeMap<String, String> = file.roles;
    let hook: ChangeHook = Arc::new(move || {
        let Ok(studio) = saved.lock() else { return };
        let snapshot = studio.snapshot();
        if let Err(error) =
            studio_db::project::save(&dir, &snapshot.document, &snapshot.branch, roles.clone())
        {
            eprintln!("could not save project: {error}");
        }
    });
    Ok((shared, hook))
}

async fn run(options: Options) -> Result<(), String> {
    let (studio, on_change) = open(options.project)?;
    let server = MotionServer::new(studio, on_change);
    if options.stdio {
        return studio_mcp::serve_stdio(server).await;
    }
    let http = studio_mcp::http::serve(server, options.port, Vec::new())
        .await
        .map_err(|e| e.to_string())?;
    // Printed once for the operator to copy into their client. Never logged elsewhere.
    eprintln!("MCP listening on {}", http.url());
    eprintln!("Authorization: Bearer {}", http.token);
    tokio::signal::ctrl_c().await.map_err(|e| e.to_string())
}

#[tokio::main]
async fn main() -> ExitCode {
    let Some(options) = options() else {
        eprintln!("{USAGE}");
        return ExitCode::from(2);
    };
    match run(options).await {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
