//! Image assets for scenes: the `asset_gen` chain, a content-addressed cache and
//! the project's `assets/` folder. Models, providers and endpoints all come from
//! the routing configuration.

use crate::images::{self, Image, ImageJob, ImageReply};
use crate::provider::{HttpProvider, ProviderError};
use crate::retry;
use crate::routing::{ImageApi, ModelRef, ProviderConfig, ProviderKind, Role, RoleConfig, Routing};
use crate::secrets::{self, Secret, SecretStore};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Instant;
use studio_cmd::{AssetKind, AssetStatus, AssetStep};

const PREFIX: &str = "assets";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AssetRequest {
    pub kind: AssetKind,
    pub prompt: String,
    #[serde(default)]
    pub name: Option<String>,
    /// `0` means use `routing.assets.default_size`.
    #[serde(default)]
    pub width: u32,
    /// `0` means use `routing.assets.default_size`.
    #[serde(default)]
    pub height: u32,
    #[serde(default)]
    pub seed: Option<u64>,
    /// Project-relative paths of earlier assets to use as references.
    #[serde(default)]
    pub refs: Vec<String>,
}

/// Batch request: optional style seed plate generated first and shared across all items.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AssetBatchRequest {
    #[serde(default)]
    pub style_seed: Option<AssetRequest>,
    /// Existing project-relative asset path to prepend as a style reference on every item.
    #[serde(default)]
    pub seed_ref: Option<String>,
    pub items: Vec<AssetRequest>,
}

/// Where a project's generated images live.
#[derive(Debug, Clone)]
pub struct AssetDirs {
    pub cache: PathBuf,
    /// Served to scripts as `assets/<file>`.
    pub assets: PathBuf,
}

pub struct AssetPipeline<'a> {
    pub routing: &'a Routing,
    pub secrets: &'a dyn SecretStore,
    pub dirs: AssetDirs,
}

#[derive(Serialize)]
struct CacheKey<'a> {
    provider: &'a str,
    model: &'a str,
    prompt: &'a str,
    kind: AssetKind,
    width: u32,
    height: u32,
    seed: Option<u64>,
    refs: &'a [String],
    format: &'a str,
    /// Set when the saved file is cropped and resized, so an earlier raw reply is not reused.
    #[serde(skip_serializing_if = "Option::is_none")]
    fit: Option<&'a str>,
}

struct Candidate<'a> {
    target: ModelRef,
    provider: &'a ProviderConfig,
    key: String,
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn extension(mime: &str) -> &'static str {
    match mime {
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        _ => "png",
    }
}

fn normalise(prompt: &str) -> String {
    prompt.split_whitespace().collect::<Vec<_>>().join(" ")
}

const PANORAMA: &str = "Seamless 360 degree equirectangular panorama, not a photo: the left \
                        and right edges join and the horizon is level and centred. Only smooth \
                        surroundings and soft light, with no ceiling trusses, lighting rigs, room \
                        corners, wall or floor edges, or perspective vanishing lines. Keep the top \
                        and bottom tenth plain, since they are trimmed.";

fn guidance(kind: AssetKind) -> &'static str {
    match kind {
        AssetKind::Albedo => {
            "Seamless tileable albedo map, flat even lighting, no shadows or highlights."
        }
        AssetKind::Normal => "Seamless tileable tangent-space normal map in OpenGL convention.",
        AssetKind::Roughness => {
            "Seamless tileable grayscale roughness map, black is smooth and white is rough."
        }
        AssetKind::Metallic => {
            "Seamless tileable grayscale metalness map, white is metal and black is not."
        }
        AssetKind::Detail => "Seamless tileable grayscale detail map centred on mid gray.",
        AssetKind::Texture => "Seamless tileable material texture, flat even lighting.",
        AssetKind::Sky => PANORAMA,
        AssetKind::Decal => "Single centred decal on a plain background with clean edges.",
        AssetKind::Concept => "Reference sheet for a 3D artist with clear, well separated views.",
    }
}

/// Writes through a unique temporary file so concurrent writers never collide.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    static NEXT_TMP: AtomicU64 = AtomicU64::new(1);
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let id = NEXT_TMP.fetch_add(1, Ordering::Relaxed);
    let temporary = path.with_extension(format!("tmp-{}-{id}", std::process::id()));
    let written = fs::write(&temporary, bytes).and_then(|()| fs::rename(&temporary, path));
    if written.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    written
}

/// Resolves `assets/<file>` inside the asset folder and nowhere else.
pub(crate) fn resolve(dirs: &AssetDirs, path: &str) -> Result<PathBuf, String> {
    let relative = Path::new(path)
        .strip_prefix(PREFIX)
        .ok()
        .filter(|p| {
            p.components().count() > 0 && p.components().all(|c| matches!(c, Component::Normal(_)))
        })
        .ok_or_else(|| format!("`{path}` is not a project asset"))?;
    Ok(dirs.assets.join(relative))
}

/// Resolves `assets/<file>` and rejects symlinks, non-regular files, and escapes
/// outside the canonical `assets/` directory.
pub(crate) fn resolve_regular_file(dirs: &AssetDirs, path: &str) -> Result<PathBuf, String> {
    let file = resolve(dirs, path)?;
    let meta = fs::symlink_metadata(&file).map_err(|_| format!("`{path}` does not exist"))?;
    if !meta.file_type().is_file() {
        return Err(format!(
            "`{path}` must be a regular file inside assets/ (symlinks are not allowed)"
        ));
    }
    let root = fs::canonicalize(&dirs.assets)
        .map_err(|_| "project assets directory does not exist".to_string())?;
    let canonical = fs::canonicalize(&file).map_err(|_| format!("`{path}` does not exist"))?;
    if !canonical.starts_with(&root) {
        return Err(format!("`{path}` escapes the project assets directory"));
    }
    Ok(canonical)
}

pub(crate) fn read_image(dirs: &AssetDirs, path: &str, max_bytes: usize) -> Result<Image, String> {
    let file = resolve_regular_file(dirs, path)?;
    let size = fs::symlink_metadata(&file)
        .map_err(|_| format!("`{path}` does not exist"))?
        .len();
    if size > max_bytes as u64 {
        return Err(format!("`{path}` is too large"));
    }
    let bytes = fs::read(&file).map_err(|e| format!("`{path}`: {e}"))?;
    let mime = images::sniff(&bytes).ok_or_else(|| format!("`{path}` is not an image"))?;
    Ok(Image { bytes, mime })
}

pub(crate) fn data_url(image: &Image) -> String {
    format!(
        "data:{};base64,{}",
        image.mime,
        STANDARD.encode(&image.bytes)
    )
}

/// Every image under the project's `assets/` folder, as the paths scenes use.
pub fn list(dirs: &AssetDirs) -> Vec<String> {
    fn walk(dir: &Path, prefix: &str, depth: usize, out: &mut Vec<String>) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let path = format!("{prefix}/{name}");
            // Only regular files and folders: a link could point outside the project.
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            if kind.is_dir() && depth < 3 {
                walk(&entry.path(), &path, depth + 1, out);
            } else if kind.is_file()
                && (studio_cmd::asset_path(&path).is_ok()
                    || studio_cmd::svg_asset_path(&path).is_ok())
            {
                out.push(path);
            }
        }
    }
    let mut out = Vec::new();
    walk(&dirs.assets, PREFIX, 0, &mut out);
    out.sort();
    out.truncate(500);
    out
}

/// A saved asset as a data URL, for showing it in the app or inlining SVG markup.
pub fn preview_data_url(dirs: &AssetDirs, path: &str) -> Result<String, String> {
    let file = resolve(dirs, path)?;
    let bytes = fs::read(file).map_err(|_| format!("`{path}` does not exist"))?;
    if studio_cmd::svg_asset_path(path).is_ok() {
        let text =
            std::str::from_utf8(&bytes).map_err(|_| format!("`{path}` is not valid UTF-8 SVG"))?;
        if !text.contains("<svg") || !text.contains("</svg>") {
            return Err(format!("`{path}` is not a valid SVG file"));
        }
        return Ok(data_url(&Image {
            bytes,
            mime: "image/svg+xml",
        }));
    }
    let mime = images::sniff(&bytes).ok_or_else(|| format!("`{path}` is not an image"))?;
    Ok(data_url(&Image { bytes, mime }))
}

impl AssetPipeline<'_> {
    /// Whether a model is assigned to asset generation, with or without a key.
    pub fn assigned(&self) -> bool {
        !self.routing.chain(Role::AssetGen).is_empty()
    }

    fn cached(&self, key: &str) -> Option<Image> {
        let bytes = fs::read(self.dirs.cache.join(key)).ok()?;
        let mime = images::sniff(&bytes)?;
        Some(Image { bytes, mime })
    }

    fn publish(&self, request: &AssetRequest, key: &str, image: &Image) -> std::io::Result<String> {
        let label = request.name.as_deref().unwrap_or(&request.prompt);
        let label = if label.chars().any(|c| c.is_ascii_alphanumeric()) {
            label
        } else {
            "image"
        };
        let slug: String = studio_cmd::templates::slug(label)
            .chars()
            .take(32)
            .collect();
        let file = format!(
            "{}-{}-{}.{}",
            request.kind.id(),
            slug.trim_end_matches('-'),
            &key[..10],
            extension(image.mime)
        );
        let path = self.dirs.assets.join(&file);
        if fs::read(&path).ok().as_deref() != Some(image.bytes.as_slice()) {
            write_atomic(&path, &image.bytes)?;
        }
        Ok(format!("{PREFIX}/{file}"))
    }

    pub(crate) fn key_for(&self, provider: &ProviderConfig) -> Result<Option<Secret>, String> {
        if !provider.needs_key {
            return Ok(None);
        }
        match self.secrets.get(&secrets::account(provider)) {
            Ok(Some(key)) => Ok(Some(key)),
            Ok(None) => Err("no API key".into()),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Returns the cached image for an identical request, or generates one with the
    /// first provider in the chain that works. `budget_usd` is what this turn may
    /// still spend. Failures are reported in the step, never as a made-up image.
    pub async fn generate(&self, request: &AssetRequest, budget_usd: f64) -> AssetStep {
        let mut request = request.clone();
        if request.width == 0 {
            request.width = self.routing.assets.default_size;
        }
        if request.height == 0 {
            request.height = self.routing.assets.default_size;
        }
        let started = Instant::now();
        let chain = self.routing.chain(Role::AssetGen);
        let primary = chain.first().cloned().unwrap_or(ModelRef {
            provider: String::new(),
            model: String::new(),
        });
        let mut step = AssetStep {
            kind: request.kind,
            prompt: request.prompt.clone(),
            status: AssetStatus::Failed,
            provider: primary.provider,
            model: primary.model,
            path: None,
            width: request.width,
            height: request.height,
            cost_usd: None,
            latency_ms: 0,
            message: None,
        };
        self.run(&request, budget_usd, chain, &mut step).await;
        step.latency_ms = started.elapsed().as_millis() as u64;
        step
    }

    /// Generates an optional style-seed plate first, then runs each item in the batch
    /// with the seed path prepended to `refs` (deduplicated and capped to `assets.max_refs`).
    /// Fails fast if `style_seed` fails so unseeded items are not paid for, and appends
    /// explicit failure steps if items exceed `max_batch_size` or remaining turn slots.
    pub async fn generate_batch(
        &self,
        batch: &AssetBatchRequest,
        remaining_budget: f64,
        remaining_turn_slots: usize,
    ) -> Vec<AssetStep> {
        let limits = &self.routing.assets;
        let max_slots = remaining_turn_slots.min(limits.max_per_turn);
        let mut budget = remaining_budget;
        let mut out = Vec::new();
        let mut seed_path = batch.seed_ref.clone().filter(|s| !s.trim().is_empty());

        if let Some(seed_req) = &batch.style_seed {
            if out.len() >= max_slots {
                out.push(AssetStep {
                    kind: seed_req.kind,
                    prompt: seed_req.prompt.clone(),
                    status: AssetStatus::Failed,
                    provider: String::new(),
                    model: String::new(),
                    path: None,
                    width: seed_req.width,
                    height: seed_req.height,
                    cost_usd: Some(0.0),
                    latency_ms: 0,
                    message: Some("Skipped style seed: turn asset limit reached".into()),
                });
                return out;
            }
            let step = self.generate(seed_req, budget).await;
            budget = (budget - step.cost_usd.unwrap_or(0.0)).max(0.0);
            let ok = step.path.is_some();
            if seed_path.is_none() {
                seed_path = step.path.clone();
            }
            out.push(step);
            if !ok {
                for item in &batch.items {
                    out.push(AssetStep {
                        kind: item.kind,
                        prompt: item.prompt.clone(),
                        status: AssetStatus::Failed,
                        provider: String::new(),
                        model: String::new(),
                        path: None,
                        width: item.width,
                        height: item.height,
                        cost_usd: Some(0.0),
                        latency_ms: 0,
                        message: Some(
                            "Skipped because style seed failed; refusing to generate unseeded plates"
                                .into(),
                        ),
                    });
                }
                return out;
            }
        }

        let item_slots = max_slots.saturating_sub(out.len());
        let cap = limits.max_batch_size.min(item_slots);
        for (idx, item) in batch.items.iter().enumerate() {
            if idx >= cap {
                let reason = if idx >= limits.max_batch_size {
                    format!(
                        "Dropped: batch exceeds assets.max_batch_size ({})",
                        limits.max_batch_size
                    )
                } else {
                    format!("Dropped: turn exceeds remaining asset slots ({item_slots})")
                };
                out.push(AssetStep {
                    kind: item.kind,
                    prompt: item.prompt.clone(),
                    status: AssetStatus::Failed,
                    provider: String::new(),
                    model: String::new(),
                    path: None,
                    width: item.width,
                    height: item.height,
                    cost_usd: Some(0.0),
                    latency_ms: 0,
                    message: Some(reason),
                });
                continue;
            }
            let mut req = item.clone();
            if let Some(seed) = &seed_path {
                req.refs.retain(|r| r != seed);
                req.refs.insert(0, seed.clone());
            }
            if limits.max_refs == 0 {
                req.refs.clear();
            } else {
                req.refs.truncate(limits.max_refs);
            }
            let step = self.generate(&req, budget).await;
            budget = (budget - step.cost_usd.unwrap_or(0.0)).max(0.0);
            out.push(step);
        }
        out
    }

    async fn run(
        &self,
        request: &AssetRequest,
        budget_usd: f64,
        chain: Vec<ModelRef>,
        step: &mut AssetStep,
    ) {
        let limits = &self.routing.assets;
        let prompt = normalise(&request.prompt);
        if prompt.is_empty() || prompt.chars().count() > limits.max_prompt_chars {
            step.message = Some(format!(
                "The prompt must be 1 to {} characters",
                limits.max_prompt_chars
            ));
            return;
        }
        let sizes = limits.min_edge..=limits.max_edge;
        if !sizes.contains(&request.width) || !sizes.contains(&request.height) {
            step.message = Some(format!(
                "Width and height must be between {} and {}",
                limits.min_edge, limits.max_edge
            ));
            return;
        }
        if request.refs.len() > limits.max_refs {
            step.message = Some(format!("At most {} reference images", limits.max_refs));
            return;
        }
        let references = match request
            .refs
            .iter()
            .map(|path| read_image(&self.dirs, path, limits.max_ref_bytes))
            .collect::<Result<Vec<_>, _>>()
        {
            Ok(references) => references,
            Err(error) => {
                step.message = Some(error);
                return;
            }
        };
        let (Some(config), false) = (self.routing.roles.get(&Role::AssetGen), chain.is_empty())
        else {
            step.status = AssetStatus::NeedsKey;
            step.message = Some(match self.routing.active() {
                Some(active) => format!(
                    "{}, the active provider, has no image model mapped for Asset Generation",
                    active.label
                ),
                None => "No model is assigned to Asset Generation".into(),
            });
            return;
        };

        let panorama = images::is_panorama(
            request.kind == AssetKind::Sky,
            &prompt,
            request.width,
            request.height,
        );
        let reference_hashes: Vec<String> = references.iter().map(|r| hex(&r.bytes)).collect();
        let candidates: Vec<Candidate> = chain
            .into_iter()
            .filter_map(|target| {
                let provider = self.routing.provider(&target.provider)?;
                let key = CacheKey {
                    provider: &target.provider,
                    model: &target.model,
                    prompt: &prompt,
                    kind: request.kind,
                    width: request.width,
                    height: request.height,
                    seed: request.seed,
                    refs: &reference_hashes,
                    format: &limits.output_format,
                    fit: panorama.then_some("panorama"),
                };
                let key = hex(&serde_json::to_vec(&key).ok()?);
                Some(Candidate {
                    target,
                    provider,
                    key,
                })
            })
            .collect();
        if candidates.is_empty() {
            step.message = Some("Asset Generation names a provider that does not exist".into());
            return;
        }

        // Every candidate is checked first, so an asset a fallback served earlier
        // is not paid for twice.
        for candidate in &candidates {
            if let Some(image) = self.cached(&candidate.key) {
                self.finish(request, candidate, &image, AssetStatus::Cached, step);
                step.cost_usd = Some(0.0);
                return;
            }
        }

        let job = |model: &str, config: &RoleConfig| ImageJob {
            model: model.to_string(),
            prompt: format!(
                "{prompt}\n\n{} Target size {}x{}.",
                if panorama {
                    PANORAMA
                } else {
                    guidance(request.kind)
                },
                request.width,
                request.height
            ),
            width: request.width,
            height: request.height,
            aspect_ratio: images::aspect_ratio(
                request.width,
                request.height,
                &self.routing.image_aspect_ratios,
                panorama,
            ),
            seed: request.seed,
            refs: references.iter().map(data_url).collect(),
            temperature: config.temperature,
            max_tokens: config.max_tokens,
        };
        let mut notes = Vec::new();
        let mut missing_key = Vec::new();
        let mut spent = 0.0;
        let mut billed = false;
        for candidate in &candidates {
            let label = &candidate.provider.label;
            if candidate.provider.kind != ProviderKind::OpenaiCompatible {
                notes.push(format!("{label}: image generation is not supported"));
                continue;
            }
            let key = match self.key_for(candidate.provider) {
                Ok(key) => key,
                Err(reason) => {
                    if reason == "no API key" {
                        missing_key.push(label.clone());
                    }
                    notes.push(format!("{label}: {reason}"));
                    continue;
                }
            };
            if spent >= budget_usd {
                notes.push("the turn or session budget is used up".into());
                break;
            }
            let client = match HttpProvider::new(candidate.provider, key) {
                Ok(client) => client,
                Err(error) => {
                    notes.push(format!("{label}: {error}"));
                    continue;
                }
            };
            let api = candidate.provider.image_api.unwrap_or_default();
            let reply = self
                .send(&client, api, &job(&candidate.target.model, config))
                .await;
            if let Some(cost) = reply.cost_usd {
                spent += cost;
                billed = true;
                step.cost_usd = Some(spent);
            }
            let image = match reply.image {
                Ok(image) if panorama => {
                    let (width, height) = (request.width, request.height);
                    tokio::task::spawn_blocking(move || images::fit(image, width, height))
                        .await
                        .unwrap_or_else(|e| Err(e.to_string()))
                }
                other => other.map_err(|e| e.to_string()),
            };
            match image {
                Ok(image) => {
                    if let Err(error) =
                        write_atomic(&self.dirs.cache.join(&candidate.key), &image.bytes)
                    {
                        notes.push(format!("could not cache the image: {error}"));
                    }
                    self.finish(request, candidate, &image, AssetStatus::Generated, step);
                    step.cost_usd = (billed && reply.cost_usd.is_some()).then_some(spent);
                    return;
                }
                Err(error) => notes.push(format!("{label}: {error}")),
            }
        }
        if !missing_key.is_empty() && missing_key.len() == notes.len() {
            step.status = AssetStatus::NeedsKey;
            step.message = Some(format!(
                "No API key is stored for {}",
                missing_key.join(" or ")
            ));
        } else {
            step.message = Some(notes.join("; "));
        }
    }

    /// Retries on the same model while the endpoint refuses the request without
    /// billing it. A timed-out image may still have been billed, so it is not
    /// sent again.
    async fn send(&self, client: &HttpProvider, api: ImageApi, job: &ImageJob) -> ImageReply {
        let policy = &self.routing.harness.retry;
        let mut attempt = 0;
        loop {
            let reply = client.generate_image(api, job).await;
            let retry_after = match &reply.image {
                Err(error @ ProviderError::Status { retry_after, .. })
                    if reply.cost_usd.is_none() && retry::is_transient(error) =>
                {
                    *retry_after
                }
                _ => return reply,
            };
            if attempt >= policy.max_retries {
                return reply;
            }
            tokio::time::sleep(retry::delay(policy, attempt, retry_after)).await;
            attempt += 1;
        }
    }

    fn finish(
        &self,
        request: &AssetRequest,
        candidate: &Candidate,
        image: &Image,
        status: AssetStatus,
        step: &mut AssetStep,
    ) {
        step.provider.clone_from(&candidate.target.provider);
        step.model.clone_from(&candidate.target.model);
        match self.publish(request, &candidate.key, image) {
            Ok(path) => {
                step.status = status;
                step.path = Some(path);
            }
            Err(error) => {
                step.status = AssetStatus::Failed;
                step.message = Some(format!("Could not save the image: {error}"));
            }
        }
    }
}

/// One or two sentences describing what happened to a turn's assets.
pub fn describe(steps: &[AssetStep]) -> String {
    steps
        .iter()
        .map(|step| {
            let kind = step.kind.id();
            let why = step.message.as_deref().unwrap_or("unknown error");
            match (step.status, step.path.as_deref()) {
                (AssetStatus::Generated, Some(path)) => {
                    format!("Saved the {kind} image to `{path}`.")
                }
                (AssetStatus::Cached, Some(path)) => {
                    format!("Reused the cached {kind} image at `{path}`.")
                }
                (AssetStatus::NeedsKey, _) => {
                    format!("No {kind} image was generated. {why}. Add one in Models & Providers.")
                }
                _ => format!("No {kind} image was generated: {why}."),
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// A short history label for a turn that only produced assets.
pub fn title(steps: &[AssetStep]) -> Option<String> {
    let first = steps.first()?;
    let verb = match first.status {
        AssetStatus::Generated => "Generate",
        AssetStatus::Cached => "Reuse",
        AssetStatus::NeedsKey | AssetStatus::Failed => "Request",
    };
    Some(format!("{verb} {} image", first.kind.id()))
}

/// Recognises a direct request for an image, so it works without a chat model.
/// `fixtures/asset-intents.json` keeps this in step with the TypeScript version.
pub fn intent(prompt: &str) -> Option<AssetRequest> {
    let lower = prompt.to_lowercase();
    let words: Vec<&str> = lower
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect();
    let spaced = format!(" {} ", words.join(" "));
    let has = |phrase: &str| spaced.contains(&format!(" {phrase} "));
    let asks = ["generate", "create", "paint", "draw", "design"]
        .iter()
        .any(|verb| has(verb))
        || has("make a")
        || has("make an")
        || has("make me");
    if !asks {
        return None;
    }
    let kind = [
        (AssetKind::Albedo, &["albedo", "base color map"][..]),
        (AssetKind::Normal, &["normal map"]),
        (AssetKind::Roughness, &["roughness map"]),
        (AssetKind::Metallic, &["metallic map", "metalness map"]),
        (AssetKind::Detail, &["detail map"]),
        (AssetKind::Decal, &["decal"]),
        (
            AssetKind::Concept,
            &["concept sheet", "concept art", "reference sheet"],
        ),
        (AssetKind::Sky, &["hdri", "skybox", "sky"]),
        (AssetKind::Texture, &["texture"]),
    ]
    .into_iter()
    .find(|(_, phrases)| phrases.iter().any(|p| has(p)))?
    .0;
    let edge = if has("4k") {
        4096
    } else if has("2k") || kind == AssetKind::Sky {
        2048
    } else {
        1024
    };
    Some(AssetRequest {
        kind,
        prompt: prompt.trim().to_string(),
        name: None,
        width: edge,
        height: if kind == AssetKind::Sky {
            edge / 2
        } else {
            edge
        },
        seed: None,
        refs: Vec::new(),
    })
}
