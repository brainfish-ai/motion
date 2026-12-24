//! IPC surface. The WebView sends typed commands and never receives a credential.

use crate::mcp::{Mcp, McpInfo};
use crate::session::{Result, Session, lock};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use studio_agent::assets;
use studio_agent::routing::role_for;
use studio_agent::secrets::account;
use studio_agent::{
    AgentError, AssetDirs, AssetPipeline, ConnectionReport, KeyringStore, Role, Routing, SceneHost,
    Secret, SecretStore, propose,
};
use studio_cmd::{Command, Snapshot, TurnRequest};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// Cloud spend since the app started, checked against the session cap.
#[derive(Default)]
pub struct Spend(Mutex<f64>);

fn changed(session: &Session) -> Result<Snapshot> {
    session.persist()?;
    session.snapshot()
}

#[tauri::command]
pub fn get_snapshot(session: State<'_, Session>) -> Result<Snapshot> {
    session.snapshot()
}

#[tauri::command]
pub fn open_sample(session: State<'_, Session>, id: String) -> Result<Snapshot> {
    session.open_sample(&id)
}

fn choose_folder(app: &AppHandle) -> Result<Option<PathBuf>> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .map(|path| path.into_path().map_err(|e| e.to_string()))
        .transpose()
}

// Async so the blocking dialog runs off the main thread.
#[tauri::command]
pub async fn open_folder(app: AppHandle) -> Result<Option<Snapshot>> {
    let Some(dir) = choose_folder(&app)? else {
        return Ok(None);
    };
    app.state::<Session>().open_folder(dir).map(Some)
}

#[tauri::command]
pub async fn pick_folder(app: AppHandle) -> Result<Option<String>> {
    Ok(choose_folder(&app)?.map(|p| p.display().to_string()))
}

#[tauri::command]
pub fn create_project(
    app: AppHandle,
    session: State<'_, Session>,
    template: String,
    prompt: String,
    name: String,
    folder: Option<String>,
) -> Result<Snapshot> {
    let parent = match folder {
        Some(folder) => PathBuf::from(folder),
        None => app
            .path()
            .home_dir()
            .map_err(|e| e.to_string())?
            .join("Projects"),
    };
    session.create(&template, &prompt, &name, &parent)
}

#[tauri::command]
pub fn dispatch(
    session: State<'_, Session>,
    command: Command,
    coalesce: Option<String>,
) -> Result<Snapshot> {
    lock(&session.studio)?
        .dispatch(command, coalesce.as_deref())
        .map_err(|e| e.to_string())?;
    changed(&session)
}

#[tauri::command]
pub fn undo(session: State<'_, Session>) -> Result<Snapshot> {
    lock(&session.studio)?.undo();
    changed(&session)
}

#[tauri::command]
pub fn redo(session: State<'_, Session>) -> Result<Snapshot> {
    lock(&session.studio)?.redo();
    changed(&session)
}

#[derive(Serialize)]
pub struct NewThread {
    id: String,
    snapshot: Snapshot,
}

#[tauri::command]
pub fn create_thread(session: State<'_, Session>, title: String) -> Result<NewThread> {
    let id = lock(&session.studio)?.create_thread(&title);
    Ok(NewThread {
        id,
        snapshot: session.snapshot()?,
    })
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum TurnOutcome {
    Applied {
        snapshot: Box<Snapshot>,
    },
    NeedsLocal {
        snapshot: Box<Snapshot>,
        reason: String,
    },
}

fn asset_dirs(app: &AppHandle) -> Result<AssetDirs> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    app.state::<Session>().asset_dirs(&cache, &data)
}

/// A project asset as a data URL, which the WebView's content policy allows.
#[tauri::command]
pub fn asset_preview(app: AppHandle, path: String) -> Result<String> {
    assets::preview_data_url(&asset_dirs(&app)?, &path)
}

#[tauri::command]
pub async fn propose_turn(app: AppHandle, thread: String, prompt: String) -> Result<TurnOutcome> {
    let session = app.state::<Session>();
    let spend = app.state::<Spend>();
    let mut routing = lock(&session.routing)?.clone();
    let generation = session.generation()?;
    let host = SceneHost::new(&*lock(&session.studio)?);

    let remaining = (routing.budgets.session_cap_usd - *lock(&spend.0)?).max(0.0);
    // A single turn may not take the session past its cap either.
    routing.budgets.turn_cap_usd = routing.budgets.turn_cap_usd.min(remaining);
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &KeyringStore,
        dirs: asset_dirs(&app)?,
    };

    let image = assets::intent(&prompt);
    // Image requests are open-ended, so they go to the planner.
    let role = match image {
        Some(_) => Role::Planner,
        None => role_for(&prompt),
    };
    let result = if remaining <= 0.0 {
        Err(AgentError::Unavailable(
            "Session budget reached, so no model was called".into(),
        ))
    } else {
        propose(
            &routing,
            role,
            &KeyringStore,
            &host,
            Some(&pipeline),
            &prompt,
            &|_| {},
        )
        .await
        .map_err(|error| match error {
            AgentError::Unavailable(reason) => {
                AgentError::Unavailable(format!("No model was available: {reason}"))
            }
            other => other,
        })
    };
    *lock(&spend.0)? += host.spent();

    let request = match (result, image) {
        (Ok(proposal), _) => TurnRequest {
            thread,
            prompt,
            reply: proposal.reply,
            commands: proposal.commands,
            title: proposal.title,
            provider: format!("{}/{}", proposal.target.provider, proposal.target.model),
            verify_source: "scene rule check · local".into(),
            cost_usd: proposal.cost_usd,
            assets: proposal.assets,
        },
        // A direct image request does not need a chat model.
        (Err(_), Some(image)) => {
            let budget = routing
                .roles
                .get(&Role::AssetGen)
                .map_or(0.0, |c| c.turn_budget_usd)
                .min(routing.budgets.turn_cap_usd);
            let step = pipeline.generate(&image, budget).await;
            let cost = step.cost_usd.unwrap_or(0.0);
            *lock(&spend.0)? += cost;
            let steps = vec![step];
            TurnRequest {
                thread,
                prompt,
                reply: assets::describe(&steps),
                commands: Vec::new(),
                title: assets::title(&steps),
                provider: "local rules".into(),
                verify_source: "scene rule check · local".into(),
                cost_usd: cost,
                assets: steps,
            }
        }
        (Err(AgentError::Unavailable(reason)), None) => {
            return Ok(TurnOutcome::NeedsLocal {
                snapshot: Box::new(session.snapshot()?),
                reason,
            });
        }
        (Err(error), None) => return Err(error.to_string()),
    };
    if session.generation()? != generation {
        return Err("Another project was opened while the model was working".into());
    }
    lock(&session.studio)?.run_turn(request);
    Ok(TurnOutcome::Applied {
        snapshot: Box::new(changed(&session)?),
    })
}

#[tauri::command]
pub fn apply_turn(session: State<'_, Session>, request: TurnRequest) -> Result<Snapshot> {
    lock(&session.studio)?.run_turn(request);
    changed(&session)
}

#[tauri::command]
pub fn get_routing(session: State<'_, Session>) -> Result<Routing> {
    Ok(lock(&session.routing)?.clone())
}

#[tauri::command]
pub async fn save_routing(app: AppHandle, routing: Routing) -> Result<()> {
    let enabled = routing.permissions.mcp_http;
    app.state::<Session>().save_routing(routing)?;
    app.state::<Mcp>().set(&app, enabled).await.map(|_| ())
}

/// Keys are looked up through the saved routing, so they stay bound to the endpoint they were saved for.
fn key_account(session: &Session, provider: &str) -> Result<String> {
    lock(&session.routing)?
        .provider(provider)
        .map(account)
        .ok_or_else(|| "Save the routing before adding a key to a new endpoint".to_string())
}

#[tauri::command]
pub fn set_api_key(session: State<'_, Session>, provider: String, key: String) -> Result<()> {
    let account = key_account(&session, &provider)?;
    KeyringStore
        .set(&account, &Secret::new(key))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn delete_api_key(session: State<'_, Session>, provider: String) -> Result<()> {
    let account = key_account(&session, &provider)?;
    KeyringStore.delete(&account).map_err(|e| e.to_string())
}

/// Which providers have a stored key. Only the yes or no crosses to the WebView.
#[tauri::command]
pub fn key_status(session: State<'_, Session>) -> Result<HashMap<String, bool>> {
    let routing = lock(&session.routing)?;
    Ok(routing
        .providers
        .iter()
        .filter(|p| p.needs_key)
        .map(|p| {
            let stored = matches!(KeyringStore.get(&account(p)), Ok(Some(_)));
            (p.id.clone(), stored)
        })
        .collect())
}

#[tauri::command]
pub async fn test_connection(routing: Routing, provider: String) -> Result<ConnectionReport> {
    routing.validate()?;
    let config = routing.provider(&provider).ok_or("unknown provider")?;
    Ok(studio_agent::test_connection(config, &KeyringStore).await)
}

#[tauri::command]
pub async fn mcp_info(app: AppHandle) -> Result<McpInfo> {
    app.state::<Mcp>().info()
}

#[tauri::command]
pub async fn mcp_set_enabled(app: AppHandle, enabled: bool) -> Result<McpInfo> {
    app.state::<Mcp>().set(&app, enabled).await
}

#[tauri::command]
pub fn export_bundle(
    app: AppHandle,
    session: State<'_, Session>,
    format: String,
    contents: String,
) -> Result<String> {
    if format != "ts" {
        return Err(format!(
            "{} export is not implemented yet",
            format.to_uppercase()
        ));
    }
    let document = session.snapshot()?.document;
    // Linux without XDG user directories has no download folder to report.
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir().map(|home| home.join("Downloads")))
        .map_err(|e| e.to_string())?;
    let file = dir.join(format!(
        "{}.scene-bundle.ts",
        studio_cmd::templates::slug(&document.id)
    ));
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(&file, contents).map_err(|e| e.to_string())?;
    Ok(format!("Saved {}", file.display()))
}
