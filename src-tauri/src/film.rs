//! Film export: path traces the frames the WebView compiles, reporting progress and stopping
//! when asked. The WebView writes the PNG or video from them as it does for raster frames.

use crate::export;
use crate::session::{Result, lock};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct Films {
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// One frame at a time: each already uses the whole GPU or every core.
    rendering: Arc<tokio::sync::Mutex<()>>,
}

impl Films {
    fn flag(&self, job: &str) -> Result<Arc<AtomicBool>> {
        Ok(lock(&self.cancels)?
            .entry(job.to_string())
            .or_default()
            .clone())
    }
}

#[derive(Debug, Deserialize)]
pub struct FilmFrameRequest {
    job: String,
    /// The compiled scene, as Motion SDK JSON.
    scene: String,
    /// Seconds on the scene timeline.
    time: f64,
    width: u32,
    height: u32,
    settings: studio_film::Settings,
}

#[derive(Debug, Serialize)]
pub struct FilmFrame {
    image: String,
    device: String,
    denoiser: String,
}

#[derive(Clone, Serialize)]
struct FilmProgress<'a> {
    job: &'a str,
    done: u32,
    total: u32,
}

#[tauri::command]
pub async fn render_film_frame(
    app: AppHandle,
    films: State<'_, Films>,
    request: FilmFrameRequest,
) -> Result<FilmFrame> {
    let cancel = films.flag(&request.job)?;
    let turn = films.rendering.clone().lock_owned().await;
    let job = request.job.clone();
    let rendered = tauri::async_runtime::spawn_blocking(move || {
        let _turn = turn;
        let frame = studio_film::Frame {
            scene: &request.scene,
            time: request.time,
            width: request.width,
            height: request.height,
        };
        studio_film::render(&frame, &request.settings, &cancel, |done, total| {
            let progress = FilmProgress {
                job: &request.job,
                done,
                total,
            };
            // A lost progress report only leaves the bar behind.
            let _ = app.emit("film-progress", progress);
        })
    })
    .await;
    lock(&films.cancels)?.remove(&job);
    let rendered = rendered
        .map_err(|_| "Film export stopped unexpectedly".to_string())?
        .map_err(|e| e.to_string())?;
    Ok(FilmFrame {
        image: format!("data:image/png;base64,{}", STANDARD.encode(rendered.png)),
        device: rendered.device,
        denoiser: rendered.denoiser,
    })
}

/// Stops the job's render and discards any frames it staged for a video.
#[tauri::command]
pub fn cancel_film_render(app: AppHandle, films: State<'_, Films>, job: String) -> Result<()> {
    films.flag(&job)?.store(true, Ordering::Relaxed);
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    match std::fs::remove_dir_all(export::job_dir(&cache, &job)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}
