//! IPC surface. The WebView sends typed commands and never receives a credential.

use crate::export;
use crate::mcp::{Mcp, McpInfo};
use crate::session::{Result, Session, lock};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use studio_agent::assets;
use studio_agent::routing::role_for;
use studio_agent::secrets::account;
use studio_agent::{
    AgentError, AssetDirs, AssetPipeline, ConnectionReport, FrameRenderer, FrameSpec, KeyringStore,
    Notes, Role, Routing, SceneHost, Secret, SecretStore, TurnControl, TurnEvent, propose,
};
use studio_cmd::{Command, Snapshot, TurnRequest};
use studio_db::Document;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tokio::sync::oneshot;

/// Longest the agent waits for the WebView to draw a review frame.
const RENDER_TIMEOUT: Duration = Duration::from_secs(90);

/// Review frames the agent is waiting on.
#[derive(Default)]
pub struct Renders {
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, oneshot::Sender<Option<String>>>>,
}

#[derive(Clone, Serialize)]
struct RenderRequest {
    id: u64,
    document: Document,
    frame: u32,
    width: u32,
    height: u32,
}

/// Asks the WebView, which owns the renderer, to draw a scene.
struct WebviewRenderer {
    app: AppHandle,
}

#[async_trait]
impl FrameRenderer for WebviewRenderer {
    async fn render(&self, document: Document, spec: FrameSpec) -> Option<String> {
        let renders = self.app.state::<Renders>();
        let id = renders.next.fetch_add(1, Ordering::Relaxed);
        let (send, receive) = oneshot::channel();
        lock(&renders.waiting).ok()?.insert(id, send);
        let sent = self
            .app
            .emit(
                "render-request",
                RenderRequest {
                    id,
                    document,
                    frame: spec.frame,
                    width: spec.width,
                    height: spec.height,
                },
            )
            .is_ok();
        let image = if sent {
            tokio::time::timeout(RENDER_TIMEOUT, receive)
                .await
                .ok()
                .and_then(|r| r.ok())
                .flatten()
        } else {
            None
        };
        lock(&renders.waiting).ok()?.remove(&id);
        image
    }
}

#[tauri::command]
pub fn submit_render(renders: State<'_, Renders>, id: u64, image: Option<String>) -> Result<()> {
    // Only an image small enough to send to a model is accepted.
    let image = image
        .filter(|url| export::decode(url, &["image/png", "image/jpeg"], 8 * 1024 * 1024).is_ok());
    if let Some(send) = lock(&renders.waiting)?.remove(&id) {
        let _ = send.send(image);
    }
    Ok(())
}

/// Cloud spend since the app started, checked against the session cap.
#[derive(Default)]
pub struct Spend(Mutex<f64>);

/// The turns running now, by thread, so they can be cancelled or steered.
#[derive(Default)]
pub struct Running(Mutex<HashMap<String, TurnControl>>);

impl Running {
    fn start(&self, thread: &str) -> Result<TurnControl> {
        let mut turns = lock(&self.0)?;
        if turns.contains_key(thread) {
            return Err("A turn is already running in this thread".into());
        }
        let control = TurnControl::default();
        turns.insert(thread.to_string(), control.clone());
        Ok(control)
    }

    fn finish(&self, thread: &str) {
        if let Ok(mut turns) = lock(&self.0) {
            turns.remove(thread);
        }
    }

    fn get(&self, thread: &str) -> Result<Option<TurnControl>> {
        Ok(lock(&self.0)?.get(thread).cloned())
    }
}

#[tauri::command]
pub fn cancel_turn(running: State<'_, Running>, thread: String) -> Result<bool> {
    let control = running.get(&thread)?;
    if let Some(control) = &control {
        control.cancel();
    }
    Ok(control.is_some())
}

#[tauri::command]
pub fn steer_turn(running: State<'_, Running>, thread: String, text: String) -> Result<bool> {
    Ok(running
        .get(&thread)?
        .is_some_and(|control| control.steer(&text)))
}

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
        blocked: Blocked,
    },
}

/// Why no model answered.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Blocked {
    NoModel,
    Budget,
}

/// A live update, tagged so the window can tell concurrent turns apart.
#[derive(Clone, Serialize)]
struct TurnUpdate<'a> {
    thread: &'a str,
    turn_id: &'a str,
    #[serde(flatten)]
    event: TurnEvent,
}

fn send_update(app: &AppHandle, thread: &str, turn_id: &str, event: TurnEvent) {
    let _ = app.emit(
        "turn-event",
        TurnUpdate {
            thread,
            turn_id,
            event,
        },
    );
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

/// The image files under the project's `assets/` folder.
#[tauri::command]
pub fn list_assets(app: AppHandle) -> Result<Vec<String>> {
    Ok(assets::list(&asset_dirs(&app)?))
}

#[tauri::command]
pub async fn propose_turn(
    app: AppHandle,
    thread: String,
    prompt: String,
    turn_id: String,
) -> Result<TurnOutcome> {
    let control = app.state::<Running>().start(&thread)?;
    let outcome = run_propose(&app, thread.clone(), prompt, &turn_id, control).await;
    app.state::<Running>().finish(&thread);
    let done = match &outcome {
        Ok(_) => TurnEvent::TurnDone,
        Err(message) => TurnEvent::Error {
            message: message.clone(),
        },
    };
    send_update(&app, &thread, &turn_id, done);
    outcome
}

async fn run_propose(
    app: &AppHandle,
    thread: String,
    prompt: String,
    turn_id: &str,
    control: TurnControl,
) -> Result<TurnOutcome> {
    let session = app.state::<Session>();
    let spend = app.state::<Spend>();
    let mut routing = lock(&session.routing)?.clone();
    let generation = session.generation()?;
    let already = *lock(&spend.0)?;
    let dirs = asset_dirs(app)?;
    let project = session.project_dir()?;
    let notes = project
        .as_deref()
        .and_then(|dir| Notes::open(dir, &routing.harness.notes).ok());
    let host = {
        let studio = lock(&session.studio)?;
        SceneHost::new(&studio)
            .with_thread(&studio, &thread)
            .with_assets(assets::list(&dirs))
            .with_session_spent(already)
            .with_control(control.clone())
            .with_renderer(Arc::new(WebviewRenderer { app: app.clone() }))
    };
    let host = match notes {
        Some(notes) => host.with_notes(notes),
        None => host,
    };
    let host = match project {
        Some(dir) => host.with_project(dir),
        None => host,
    };

    let remaining = (routing.budgets.session_cap_usd - already).max(0.0);
    // A single turn may not take the session past its cap either.
    routing.budgets.turn_cap_usd = routing.budgets.turn_cap_usd.min(remaining);
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &KeyringStore,
        dirs,
    };

    let image = assets::intent(&prompt);
    // Image requests are open-ended, so they go to the planner.
    let role = match image {
        Some(_) => Role::Planner,
        None => role_for(&prompt),
    };
    let events = {
        let (app, thread) = (app.clone(), thread.clone());
        let turn_id = turn_id.to_string();
        move |event: TurnEvent| send_update(&app, &thread, &turn_id, event)
    };
    let mut blocked = Blocked::NoModel;
    let result = if remaining <= 0.0 {
        blocked = Blocked::Budget;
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
            &events,
        )
        .await
        .map_err(|error| match error {
            AgentError::Unavailable(reason) => {
                AgentError::Unavailable(format!("No model was available: {reason}"))
            }
            AgentError::NotConnected(reason) => AgentError::Unavailable(reason),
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
            memory: proposal.memory,
            thinking: proposal.thinking,
            previews: proposal.previews,
            unreviewed: proposal.unreviewed,
            project_skills: proposal.project_skills,
            no_model: None,
        },
        // A direct image request does not need a chat model.
        (Err(_), Some(image)) if !control.is_cancelled() => {
            let budget = routing
                .roles
                .get(&Role::AssetGen)
                .map_or(0.0, |c| c.turn_budget_usd)
                .min(routing.budgets.turn_cap_usd);
            let step = tokio::select! {
                () = control.token().cancelled() => return Err("The turn was stopped".into()),
                step = pipeline.generate(&image, budget) => step,
            };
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
                ..TurnRequest::default()
            }
        }
        (Err(AgentError::Unavailable(reason)), _) if !control.is_cancelled() => {
            return Ok(TurnOutcome::NeedsLocal {
                snapshot: Box::new(session.snapshot()?),
                reason,
                blocked,
            });
        }
        (Err(error), _) => return Err(error.to_string()),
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

// Linux without XDG user directories has no download folder to report.
fn downloads(app: &AppHandle) -> Result<PathBuf> {
    let dir = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir().map(|home| home.join("Downloads")))
        .map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn export_cache(app: &AppHandle) -> Result<PathBuf> {
    app.path().app_cache_dir().map_err(|e| e.to_string())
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
    let file = downloads(&app)?.join(format!(
        "{}.scene-bundle.ts",
        studio_cmd::templates::slug(&document.id)
    ));
    std::fs::write(&file, contents).map_err(|e| e.to_string())?;
    Ok(format!("Saved {}", file.display()))
}

#[tauri::command]
pub fn export_still(app: AppHandle, name: String, image: String) -> Result<String> {
    let bytes = export::png(&image)?;
    let file = export::free_file(
        &downloads(&app)?,
        &studio_cmd::templates::slug(&name),
        "png",
    );
    std::fs::write(&file, bytes).map_err(|e| e.to_string())?;
    Ok(format!("Saved {}", file.display()))
}

/// Stages one rendered frame for [`export_video`].
#[tauri::command]
pub async fn export_video_frame(
    app: AppHandle,
    job: String,
    index: u32,
    image: String,
) -> Result<()> {
    export::stage_frame(&export::job_dir(&export_cache(&app)?, &job)?, index, &image)
}

/// Optional audio picker for MP4 muxing.
#[tauri::command]
pub async fn pick_audio_file(app: AppHandle) -> Result<Option<String>> {
    let picked = app
        .dialog()
        .file()
        .add_filter("Audio", &["mp3", "wav", "m4a", "aac"])
        .blocking_pick_file();
    Ok(picked.map(|p| p.to_string()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportVideoRequest {
    pub job: String,
    pub fps: u32,
    pub format: String,
    pub name: String,
    pub video: Option<String>,
    pub audio_path: Option<String>,
    pub fade_out_sec: Option<f64>,
    pub beat_markers: Option<Vec<f64>>,
}

/// Writes `webm` bytes as they are, or encodes the staged frames as H.264 MP4
/// with an optional stereo AAC audio track and validated beat markers.
#[tauri::command]
pub async fn export_video(app: AppHandle, request: ExportVideoRequest) -> Result<String> {
    let ExportVideoRequest {
        job,
        fps,
        format,
        name,
        video,
        audio_path,
        fade_out_sec,
        beat_markers,
    } = request;
    let frames = export::job_dir(&export_cache(&app)?, &job)?;
    let dir = downloads(&app)?;
    let slug = studio_cmd::templates::slug(&name);
    let file = match (format.as_str(), video) {
        ("webm", Some(video)) => {
            let bytes = export::video(&video)?;
            let extension = if video.starts_with("data:video/mp4") {
                "mp4"
            } else {
                "webm"
            };
            let file = export::free_file(&dir, &slug, extension);
            std::fs::write(&file, bytes).map_err(|e| e.to_string())?;
            file
        }
        ("mp4", _) => {
            let audio = audio_path
                .map(|p| p.trim().to_string())
                .filter(|p| !p.is_empty())
                .map(|path| export::AudioOptions {
                    path: std::path::PathBuf::from(path),
                    fade_in_sec: 0.0,
                    fade_out_sec: fade_out_sec.unwrap_or(1.0),
                    volume: 1.0,
                    beat_markers_sec: beat_markers.clone().unwrap_or_default(),
                });
            if let Some(markers) = beat_markers.as_deref() {
                export::validate_beat_markers(markers)?;
            }
            let file = export::free_file(&dir, &slug, "mp4");
            let result = export::mux_mp4_with_audio(&frames, fps, &file, audio.as_ref());
            let _ = std::fs::remove_dir_all(&frames);
            result?;
            file
        }
        _ => return Err(format!("{format} export is not supported")),
    };
    Ok(format!("Saved {}", file.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_updates_name_their_thread_and_turn() {
        let update = TurnUpdate {
            thread: "thread_2",
            turn_id: "turn-a",
            event: TurnEvent::ThinkingDelta { text: "Hmm".into() },
        };
        assert_eq!(
            serde_json::to_value(update).unwrap(),
            serde_json::json!({
                "thread": "thread_2", "turn_id": "turn-a",
                "type": "thinking_delta", "text": "Hmm",
            })
        );
        assert_eq!(
            serde_json::to_value(Blocked::NoModel).unwrap(),
            serde_json::json!("no_model")
        );
    }

    #[test]
    fn a_running_turn_can_be_reached_until_it_ends() {
        let running = Running::default();
        let control = running.start("thread_main").unwrap();
        assert!(running.start("thread_main").is_err());
        assert!(running.get("thread_2").unwrap().is_none());

        let found = running.get("thread_main").unwrap().unwrap();
        assert!(found.steer("warmer"));
        assert_eq!(control.take_steers(), ["warmer"]);
        found.cancel();
        assert!(control.is_cancelled());

        running.finish("thread_main");
        assert!(running.get("thread_main").unwrap().is_none());
        assert!(running.start("thread_main").is_ok());
    }
}
