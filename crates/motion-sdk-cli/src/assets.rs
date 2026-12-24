//! `motion-sdk assets ...`: browse, add, build, check and render the asset
//! library, and resolve `asset` references in scenes.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use clap::Subcommand;
use motion_sdk_assets::build::{build_dir, compute, pretty};
use motion_sdk_assets::check::{check, CheckOptions};
use motion_sdk_assets::library::find_library_dir;
use motion_sdk_assets::manifest::{Category, Kind, Manifest, Source, Thumbnail};
use motion_sdk_assets::{fetch, gen, resolve, sha256, thumb, Library, ResolveOptions};
use motion_sdk_export::FrameRenderer;
use motion_sdk_render::{Gpu, Output, Renderer};
use motion_sdk_spec::{validate_value, ExportTarget, Mode};
use serde_json::{json, Value};

use crate::BoxError;

#[derive(Subcommand)]
pub enum AssetsCommand {
    /// List assets (all, or one category).
    List {
        #[arg(long, short = 'c')]
        category: Option<String>,
        #[arg(long)]
        json: bool,
    },
    /// Find assets by words in their id, name, tags and description.
    Search {
        #[arg(required = true)]
        query: Vec<String>,
        #[arg(long, short = 'c')]
        category: Option<String>,
        #[arg(long, default_value_t = 10)]
        limit: usize,
        #[arg(long)]
        json: bool,
    },
    /// Everything about one asset: size, pivot, slots, LODs, clips, rig,
    /// parameters, licence and source.
    Info {
        id: String,
        #[arg(long)]
        json: bool,
    },
    /// Add a manifest: a new procedural variant (`--generator`) or a
    /// download (`--download URL`, fetched now to pin its sha256).
    Add(Box<AddArgs>),
    /// Recompute every manifest's computed facts and the index.
    Build,
    /// Check the library: manifests, licence allow-list, hashes, index and
    /// thumbnails. Exits 1 on any problem.
    Check {
        /// Also download every pinned file and verify its sha256.
        #[arg(long)]
        fetch: bool,
        #[arg(long)]
        json: bool,
    },
    /// Download pinned files into the cache (all, or the ids given).
    Fetch { ids: Vec<String> },
    /// Render missing or stale thumbnails (or `--force` all, or the ids
    /// given), and optionally the contact sheet.
    Thumbnails {
        ids: Vec<String>,
        #[arg(long)]
        force: bool,
        /// Also render every thumbnail onto one contact sheet PNG.
        #[arg(long)]
        sheet: Option<PathBuf>,
    },
    /// Resolve a scene's `asset` references into plain scene JSON (what
    /// `render`, `validate` and `verify` do on the fly), with the bytes
    /// each asset adds.
    Resolve {
        scene: PathBuf,
        #[arg(long, short = 'o')]
        output: Option<PathBuf>,
        /// Write `.glb` files into this folder (relative to the output)
        /// instead of embedding them as data URIs.
        #[arg(long)]
        files: Option<PathBuf>,
    },
}

fn library_dir() -> Result<PathBuf, BoxError> {
    if let Some(d) = std::env::var_os("MOTION_SDK_LIBRARY") {
        return Ok(PathBuf::from(d));
    }
    find_library_dir().ok_or_else(|| {
        "no assets/library folder here or above (run inside a checkout, or set MOTION_SDK_LIBRARY)"
            .into()
    })
}

fn category(c: &Option<String>) -> Result<Option<Category>, BoxError> {
    match c {
        None => Ok(None),
        Some(s) => Category::from_name(s).map(Some).ok_or_else(|| {
            let names: Vec<_> = Category::ALL.iter().map(|c| c.name()).collect();
            format!("unknown category `{s}` (one of: {})", names.join(", ")).into()
        }),
    }
}

fn summary(m: &Manifest) -> Value {
    let b = m.build.as_ref();
    json!({
        "id": m.id,
        "name": m.name,
        "category": m.category.name(),
        "kind": m.kind.name(),
        "description": m.description,
        "tags": m.tags,
        "size": b.and_then(|b| b.size),
        "slots": b.map(|b| b.materials.keys().cloned().collect::<Vec<_>>()),
        "bytes": b.map(|b| b.bytes),
        "source": m.source.label(),
        "licence": m.licence,
    })
}

fn line(m: &Manifest) -> String {
    let size = m
        .build
        .as_ref()
        .and_then(|b| b.size)
        .map(|s| format!("{:.2} x {:.2} x {:.2} m", s[0], s[1], s[2]))
        .unwrap_or_else(|| m.kind.name().to_string());
    format!("{:<36} {:<26} {}", m.id, size, m.description)
}

pub fn run(cmd: AssetsCommand) -> Result<ExitCode, BoxError> {
    match cmd {
        AssetsCommand::List { category: c, json } => {
            let lib = Library::locate();
            let cat = category(&c)?;
            let items: Vec<&Manifest> = lib
                .assets
                .iter()
                .filter(|m| cat.is_none_or(|c| m.category == c))
                .collect();
            if json {
                let v: Vec<Value> = items.iter().map(|m| summary(m)).collect();
                println!("{}", serde_json::to_string_pretty(&v)?);
            } else {
                for m in &items {
                    println!("{}", line(m));
                }
                eprintln!("{} assets", items.len());
            }
            Ok(ExitCode::SUCCESS)
        }
        AssetsCommand::Search {
            query,
            category: c,
            limit,
            json,
        } => {
            let lib = Library::locate();
            let hits = lib.search(&query.join(" "), category(&c)?);
            let hits: Vec<&Manifest> = hits.into_iter().take(limit).collect();
            if json {
                let v: Vec<Value> = hits.iter().map(|m| summary(m)).collect();
                println!("{}", serde_json::to_string_pretty(&v)?);
            } else if hits.is_empty() {
                println!("no assets match `{}`; model it from primitives (`motion-sdk assets list` shows everything)", query.join(" "));
            } else {
                for m in &hits {
                    println!("{}", line(m));
                }
            }
            Ok(ExitCode::SUCCESS)
        }
        AssetsCommand::Info { id, json } => {
            let lib = Library::locate();
            let Some(m) = lib.get(&id) else {
                let hint = lib
                    .suggest(&id)
                    .map(|s| format!("; did you mean `{s}`?"))
                    .unwrap_or_default();
                return Err(format!("no asset `{id}`{hint}").into());
            };
            if json {
                println!("{}", serde_json::to_string_pretty(m)?);
            } else {
                print_info(m);
            }
            Ok(ExitCode::SUCCESS)
        }
        AssetsCommand::Add(a) => add(*a),
        AssetsCommand::Build => {
            let dir = library_dir()?;
            let changed = build_dir(&dir, None)?;
            for c in &changed {
                println!("updated {c}");
            }
            eprintln!("{} file(s) changed", changed.len());
            Ok(ExitCode::SUCCESS)
        }
        AssetsCommand::Check { fetch, json } => {
            let dir = library_dir()?;
            let problems = check(&dir, &CheckOptions { fetch, cache: None });
            let lib = Library::from_dir(&dir)?;
            if json {
                let v: Vec<Value> = problems
                    .iter()
                    .map(|p| json!({"id": p.id, "code": p.code, "message": p.message, "suggested_fix": p.fix}))
                    .collect();
                println!("{}", serde_json::to_string_pretty(&v)?);
            } else {
                for p in &problems {
                    println!("{p}");
                }
                let by_cat: BTreeMap<&str, usize> =
                    lib.assets.iter().fold(BTreeMap::new(), |mut m, a| {
                        *m.entry(a.category.name()).or_default() += 1;
                        m
                    });
                let counts: Vec<String> = by_cat.iter().map(|(c, n)| format!("{c} {n}")).collect();
                eprintln!(
                    "{} assets ({}): {}",
                    lib.assets.len(),
                    counts.join(", "),
                    if problems.is_empty() {
                        "ok".to_string()
                    } else {
                        format!("{} problem(s)", problems.len())
                    }
                );
            }
            Ok(if problems.is_empty() {
                ExitCode::SUCCESS
            } else {
                ExitCode::FAILURE
            })
        }
        AssetsCommand::Fetch { ids } => {
            let lib = Library::locate();
            let mut n = 0;
            for m in lib
                .assets
                .iter()
                .filter(|m| matches!(m.source, Source::Download { .. }))
            {
                if !ids.is_empty() && !ids.contains(&m.id) {
                    continue;
                }
                let p = fetch::fetch(m, None)?;
                if m.kind == Kind::Hdri {
                    motion_sdk_assets::hdri::backdrop(m, &p)?;
                }
                println!("{}\t{}", m.id, p.display());
                n += 1;
            }
            eprintln!("{n} file(s) in {}", fetch::cache_dir().display());
            Ok(ExitCode::SUCCESS)
        }
        AssetsCommand::Thumbnails { ids, force, sheet } => {
            thumbnails(&ids, force, sheet.as_deref())
        }
        AssetsCommand::Resolve {
            scene,
            output,
            files,
        } => {
            let text = std::fs::read_to_string(&scene)?;
            let mut doc: Value = serde_json::from_str(&text)?;
            let out_dir = output
                .as_ref()
                .and_then(|o| o.parent().map(Path::to_path_buf))
                .unwrap_or_else(|| PathBuf::from("."));
            let opts = ResolveOptions {
                files: files.map(|f| out_dir.join(f)),
                relative_to: Some(out_dir.clone()),
                cache: None,
                fetch: true,
            };
            let r = resolve(&mut doc, &Library::locate(), &opts);
            for n in &r.notes {
                eprintln!("note: {n}");
            }
            if !r.issues.is_empty() {
                for i in &r.issues {
                    eprintln!("{i}");
                }
                return Ok(ExitCode::FAILURE);
            }
            for u in &r.used {
                eprintln!(
                    "{:<36} {:>3} placement(s) {:>9} bytes  sha256 {}",
                    u.id,
                    u.placements,
                    u.bytes,
                    &u.sha256[..16]
                );
            }
            eprintln!("{} asset(s), {} bytes", r.used.len(), r.bytes());
            let json = serde_json::to_string(&doc)?;
            match output {
                Some(p) => std::fs::write(p, json + "\n")?,
                None => println!("{json}"),
            }
            Ok(ExitCode::SUCCESS)
        }
    }
}

fn print_info(m: &Manifest) {
    println!("{}  ({})", m.id, m.name);
    println!("  {}", m.description);
    println!(
        "  category {}, kind {}, tags: {}",
        m.category.name(),
        m.kind.name(),
        m.tags.join(", ")
    );
    println!(
        "  licence {} by {}{}",
        m.licence,
        m.author,
        m.attribution
            .as_ref()
            .map(|a| format!(" (credit: {a})"))
            .unwrap_or_default()
    );
    println!("  source {} {}", m.source.label(), m.source_url);
    match &m.source {
        Source::Procedural {
            generator, seed, ..
        } => println!("  generator `{generator}`, seed {seed}"),
        Source::Download {
            url, sha256, bytes, ..
        } => println!("  {url} ({bytes} bytes, sha256 {sha256})"),
        Source::File { path } => println!("  file {path}"),
        Source::Textures {
            model,
            tile,
            tint,
            files,
            ..
        } => {
            println!(
                "  generated with {model}; one repeat covers {} x {} m{}",
                tile[0],
                tile[1],
                if *tint { "; takes `tint`" } else { "" }
            );
            for (role, f) in files {
                println!(
                    "    {role:<8} {} ({}x{}, {} bytes)",
                    f.file, f.width, f.height, f.bytes
                );
            }
            println!("  use it on a mesh: \"material\": \"{}\"", m.id);
        }
    }
    let Some(b) = &m.build else {
        println!("  (not built)");
        return;
    };
    if let Some(s) = b.size {
        println!(
            "  size {:.3} x {:.3} x {:.3} m (w x h x d), pivot {:?}",
            s[0], s[1], s[2], b.pivot
        );
    }
    for l in &b.lods {
        println!(
            "  lod {}: {} triangles, {} vertices, {} bytes",
            l.level, l.triangles, l.vertices, l.bytes
        );
    }
    if !b.materials.is_empty() {
        println!("  slots:");
        for (k, s) in &b.materials {
            println!(
                "    {k:<14} {}{}{}",
                s.material,
                s.preset
                    .as_ref()
                    .map(|p| format!("  (looks like preset `{p}`)"))
                    .unwrap_or_default(),
                if s.tint { "  (takes `tint`)" } else { "" }
            );
            if let Some(l) = &s.library {
                println!("    {:<14} textured by {l}", "");
            }
        }
    }
    for l in &b.lights {
        println!("  light {l}");
    }
    for a in &b.animations {
        println!(
            "  clip {} ({:.2} s{})",
            a.name,
            a.duration,
            if a.looped { ", loops" } else { "" }
        );
    }
    if let Some(r) = &b.rig {
        println!(
            "  rig {} with {} joints, default clip {:?}",
            r.skeleton, r.joints, r.default_clip
        );
    }
    if !b.params.is_empty() {
        println!("  params (override with \"asset\": {{\"id\": ..., \"params\": {{...}}}}):");
        for (k, v) in &b.params {
            println!("    {k} = {v}");
        }
    }
    if !matches!(m.source, Source::Textures { .. }) {
        println!("  use: {{\"asset\": \"{}\"}}", m.id);
    }
}

#[derive(clap::Args)]
pub struct AddArgs {
    id: String,
    #[arg(long)]
    name: Option<String>,
    #[arg(long)]
    description: String,
    #[arg(long, value_delimiter = ',', required = true)]
    tags: Vec<String>,
    #[arg(long, conflicts_with = "download")]
    generator: Option<String>,
    /// Generator parameter `key=value` (value parsed as JSON, else a string).
    #[arg(long = "param", value_name = "KEY=VALUE")]
    params: Vec<String>,
    #[arg(long, default_value_t = 0)]
    seed: u64,
    #[arg(long)]
    download: Option<String>,
    /// `hdri` for skies; `model` otherwise.
    #[arg(long)]
    kind: Option<String>,
    #[arg(long)]
    licence: Option<String>,
    #[arg(long)]
    author: Option<String>,
    #[arg(long)]
    attribution: Option<String>,
    /// The asset's page (downloads).
    #[arg(long)]
    source_url: Option<String>,
}

fn add(a: AddArgs) -> Result<ExitCode, BoxError> {
    if let Some(fixed) = motion_sdk_spec::asset_id_fix(&a.id) {
        return Err(format!("`{}` is not `<category>/<name>`; try `{fixed}`", a.id).into());
    }
    let (cat, name) = a.id.split_once('/').ok_or("id needs a category")?;
    let category = Category::from_name(cat).ok_or_else(|| format!("unknown category `{cat}`"))?;
    let dir = library_dir()?;
    let path = dir.join(cat).join(format!("{name}.asset.json"));
    if path.exists() {
        return Err(format!("{} already exists", path.display()).into());
    }
    let title = a.name.unwrap_or_else(|| {
        let mut s = name.replace('-', " ");
        if let Some(c) = s.get_mut(0..1) {
            c.make_ascii_uppercase();
        }
        s
    });
    let mut m = match (&a.generator, &a.download) {
        (Some(g), None) => {
            if gen::find(g).is_none() {
                let names: Vec<_> = gen::GENERATORS.iter().map(|g| g.0).collect();
                return Err(
                    format!("unknown generator `{g}` (one of: {})", names.join(", ")).into(),
                );
            }
            let mut params = BTreeMap::new();
            for kv in &a.params {
                let (k, v) = kv
                    .split_once('=')
                    .ok_or_else(|| format!("--param `{kv}` needs KEY=VALUE"))?;
                let v = serde_json::from_str(v).unwrap_or_else(|_| Value::String(v.to_string()));
                params.insert(k.to_string(), v);
            }
            let kind = match g.as_str() {
                "humanoid" => Kind::Character,
                "sky" => Kind::Environment,
                "weather" => Kind::Effect,
                _ => Kind::Model,
            };
            Manifest {
                schema: Some("../../../schema/asset.schema.json".into()),
                id: a.id.clone(),
                name: title,
                category,
                kind,
                description: a.description,
                tags: a.tags.iter().map(|t| t.to_lowercase()).collect(),
                licence: a.licence.unwrap_or_else(|| "MIT OR Apache-2.0".into()),
                author: a.author.unwrap_or_else(|| "Motion SDK contributors".into()),
                attribution: a.attribution,
                source_url: a.source_url.unwrap_or_else(|| format!("https://github.com/brainfish-ai/motion/blob/main/crates/motion-sdk-assets/src/gen/{}.rs", generator_file(g))),
                source: Source::Procedural { generator: g.clone(), seed: a.seed, params },
                build: None,
            }
        }
        (None, Some(url)) => {
            let licence = a
                .licence
                .ok_or("--licence is required for downloads (exact SPDX id, e.g. CC0-1.0)")?;
            if let Some(why) =
                motion_sdk_assets::manifest::licence_problem(&licence, a.attribution.as_deref())
            {
                return Err(why.into());
            }
            let tmp = std::env::temp_dir().join(format!("motion-sdk-add-{}", std::process::id()));
            let status = std::process::Command::new("curl")
                .args(["-fsSL", "--retry", "3", "-o"])
                .arg(&tmp)
                .arg(url)
                .status()?;
            if !status.success() {
                return Err(format!("downloading {url} failed").into());
            }
            let data = std::fs::read(&tmp)?;
            let _ = std::fs::remove_file(&tmp);
            let kind = match a.kind.as_deref() {
                Some("hdri") => Kind::Hdri,
                Some("model") | None => Kind::Model,
                Some(k) => return Err(format!("unknown kind `{k}` (hdri, model)").into()),
            };
            Manifest {
                schema: Some("../../../schema/asset.schema.json".into()),
                id: a.id.clone(),
                name: title,
                category,
                kind,
                description: a.description,
                tags: a.tags.iter().map(|t| t.to_lowercase()).collect(),
                licence,
                author: a.author.ok_or("--author is required for downloads")?,
                attribution: a.attribution,
                source_url: a
                    .source_url
                    .ok_or("--source-url (the asset's page) is required for downloads")?,
                source: Source::Download {
                    url: url.clone(),
                    sha256: sha256::hex(&data),
                    bytes: data.len() as u64,
                    width: (kind == Kind::Hdri).then_some(2048),
                    exposure: None,
                },
                build: None,
            }
        }
        _ => return Err("give --generator NAME or --download URL".into()),
    };
    if let Source::Download { .. } = m.source {
        fetch::fetch(&m, None)?;
    }
    m.build = Some(compute(&m, None)?);
    std::fs::create_dir_all(path.parent().unwrap_or(&dir))?;
    std::fs::write(&path, pretty(&m))?;
    println!("wrote {}", path.display());
    println!(
        "next: `motion-sdk assets thumbnails {}` and `motion-sdk assets build`",
        m.id
    );
    Ok(ExitCode::SUCCESS)
}

fn generator_file(g: &str) -> &'static str {
    match g {
        "facade" | "door" | "window" | "roof" | "bridge" | "fence" | "stairs" => "buildings",
        "tree" | "bush" | "grass" | "rock" | "flowers" | "terrain_tile" => "nature",
        "chair" | "table" | "bed" | "shelf" | "lamp" | "cup" | "book" | "sofa" | "plant_pot" => {
            "interior"
        }
        "humanoid" => "characters",
        "sky" => "skies",
        "lantern" | "candle" | "weather" => "fx",
        _ => "street",
    }
}

/// Render a scene (already resolved) to PNG bytes.
pub fn render_png(scene: &Value, base: &Path, w: u32, h: u32, t: f64) -> Result<Vec<u8>, BoxError> {
    let v = validate_value(scene, Mode::Final);
    let Some(parsed) = v.renderable() else {
        let errs: Vec<String> = v.report.errors().map(|i| i.to_string()).collect();
        return Err(errs.join("\n").into());
    };
    // One device for every thumbnail: creating one per asset cost more
    // than rendering it.
    let mut renderer = Renderer::with_gpu(Gpu::shared()?, parsed, Output::Headless);
    for err in renderer.load_textures(parsed, base) {
        eprintln!("warning: {err}");
    }
    for err in renderer.load_models(parsed, base) {
        eprintln!("warning: {err}");
    }
    let target = ExportTarget {
        width: Some(w),
        height: Some(h),
        ..ExportTarget::default()
    };
    let r = target.resolve(&parsed.canvas, parsed.timeline.duration);
    let image = FrameRenderer::new(&mut renderer, r).at(t)?;
    Ok(image.encode_png())
}

fn thumbnails(ids: &[String], force: bool, sheet: Option<&Path>) -> Result<ExitCode, BoxError> {
    let dir = library_dir()?;
    let lib = Library::from_dir(&dir)?;
    let mut done = 0;
    for m in &lib.assets {
        if !ids.is_empty() && !ids.contains(&m.id) {
            continue;
        }
        let key = thumb::key(m, &lib)
            .ok_or_else(|| format!("`{}` is not built; run `motion-sdk assets build`", m.id))?;
        let file = thumb::file_name(m);
        let png_path = dir.join(m.category.name()).join(&file);
        let have = m.build.as_ref().and_then(|b| b.thumbnail.as_ref());
        let fresh = have.is_some_and(|t| t.key == key) && png_path.is_file();
        if fresh && !force && ids.is_empty() {
            continue;
        }
        let mut scene = thumb::scene(m);
        let r = resolve(
            &mut scene,
            &lib,
            &ResolveOptions {
                fetch: true,
                ..Default::default()
            },
        );
        if let Some(i) = r.issues.first() {
            return Err(format!("{}: {i}", m.id).into());
        }
        let png = render_png(&scene, &dir, thumb::SIZE, thumb::SIZE, thumb::TIME)?;
        let png = shrink_png(&png)?;
        std::fs::write(&png_path, &png)?;
        let mut m2 = m.clone();
        if let Some(b) = m2.build.as_mut() {
            b.thumbnail = Some(Thumbnail {
                file: file.clone(),
                sha256: sha256::hex(&png),
                key,
            });
        }
        let path = lib.manifest_path(&m.id).ok_or("no manifest path")?;
        std::fs::write(&path, pretty(&m2))?;
        println!("{} -> {} ({} bytes)", m.id, png_path.display(), png.len());
        done += 1;
    }
    if done > 0 {
        build_dir(&dir, None)?;
    }
    eprintln!("{done} thumbnail(s) rendered");
    if let Some(out) = sheet {
        let lib = Library::from_dir(&dir)?;
        let out_dir = out
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        std::fs::create_dir_all(out_dir)?;
        let abs = |p: &Path| std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
        let lib_abs = abs(&dir);
        let bands = thumb::contact_sheet(&lib.assets, &|m| {
            lib_abs
                .join(m.category.name())
                .join(thumb::file_name(m))
                .to_string_lossy()
                .into_owned()
        });
        let mut rgb = Vec::new();
        let mut h = 0;
        for (scene, w, bh) in &bands {
            let png = render_png(scene, out_dir, *w, *bh, 0.0)?;
            rgb.extend(decode_rgb(&png)?);
            h += bh;
        }
        let w = thumb::SHEET_WIDTH;
        let mut png = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut png, w, h);
            enc.set_color(png::ColorType::Rgb);
            enc.set_depth(png::BitDepth::Eight);
            enc.write_header()?.write_image_data(&rgb)?;
        }
        std::fs::write(out, &png)?;
        println!(
            "contact sheet -> {} ({w}x{h}, {} assets)",
            out.display(),
            lib.assets.len()
        );
    }
    Ok(ExitCode::SUCCESS)
}

/// The pixels of an 8-bit RGBA PNG (as the renderer writes them), as RGB.
fn decode_rgb(png: &[u8]) -> Result<Vec<u8>, BoxError> {
    let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info()?;
    let mut buf = vec![0; reader.output_buffer_size().ok_or("png too large")?];
    let info = reader.next_frame(&mut buf)?;
    Ok(buf[..info.buffer_size()]
        .chunks_exact(4)
        .flat_map(|p| [p[0], p[1], p[2]])
        .collect())
}

/// Re-encode an RGBA PNG as RGB with the strongest compression (thumbnails
/// are committed, so every byte counts).
fn shrink_png(png: &[u8]) -> Result<Vec<u8>, BoxError> {
    let info = png::Decoder::new(std::io::Cursor::new(png)).read_info()?;
    let (width, height) = (info.info().width, info.info().height);
    let rgb = decode_rgb(png)?;
    let mut out = Vec::new();
    {
        let mut enc = png::Encoder::new(&mut out, width, height);
        enc.set_color(png::ColorType::Rgb);
        enc.set_depth(png::BitDepth::Eight);
        enc.set_compression(png::Compression::High);
        enc.set_filter(png::Filter::Adaptive);
        let mut w = enc.write_header()?;
        w.write_image_data(&rgb)?;
    }
    Ok(out)
}
