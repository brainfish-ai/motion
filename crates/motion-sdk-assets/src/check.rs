//! `motion-sdk assets check`: everything CI holds the library to.

use std::path::Path;

use motion_sdk_spec::{validate_value, Mode};

use crate::build::{compute, index, pretty};
use crate::library::Library;
use crate::manifest::*;
use crate::resolve::{resolve, ResolveOptions};
use crate::{sha256, thumb};

/// One thing wrong with the library.
#[derive(Debug, Clone, PartialEq)]
pub struct Problem {
    pub id: String,
    pub code: &'static str,
    pub message: String,
    pub fix: String,
}

impl std::fmt::Display for Problem {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{}: [{}] {} (fix: {})",
            self.id, self.code, self.message, self.fix
        )
    }
}

pub struct CheckOptions<'a> {
    /// Verify downloads by fetching them (else only cached files are hashed).
    pub fetch: bool,
    pub cache: Option<&'a Path>,
}

/// Check the library at `dir` (`assets/library`).
pub fn check(dir: &Path, opts: &CheckOptions) -> Vec<Problem> {
    let mut out = Vec::new();
    let mut p = |id: &str, code: &'static str, message: String, fix: String| {
        out.push(Problem {
            id: id.to_string(),
            code,
            message,
            fix,
        })
    };
    // Every manifest must parse; collect them by hand so one bad file
    // doesn't hide the rest.
    let mut assets = Vec::new();
    let mut webps: Vec<String> = Vec::new();
    for cat in Category::ALL {
        let Ok(rd) = std::fs::read_dir(dir.join(cat.name())) else {
            continue;
        };
        let mut files: Vec<_> = rd.filter_map(|e| e.ok().map(|e| e.path())).collect();
        files.sort();
        for f in files {
            let name = f
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if name.ends_with(".png") {
                continue;
            }
            if name.ends_with(".webp") && cat == Category::Materials {
                webps.push(name);
                continue;
            }
            let Some(stem) = name.strip_suffix(".asset.json") else {
                p(
                    &format!("{}/{name}", cat.name()),
                    "stray_file",
                    format!("{} is not a manifest or thumbnail", f.display()),
                    "remove it, or name manifests `<name>.asset.json`".into(),
                );
                continue;
            };
            let id = format!("{}/{stem}", cat.name());
            let text = match std::fs::read_to_string(&f) {
                Ok(t) => t,
                Err(e) => {
                    p(&id, "unreadable", e.to_string(), "check the file".into());
                    continue;
                }
            };
            let m: Manifest = match serde_json::from_str(&text) {
                Ok(m) => m,
                Err(e) => {
                    p(
                        &id,
                        "invalid_manifest",
                        e.to_string(),
                        "match schema/asset.schema.json".into(),
                    );
                    continue;
                }
            };
            if m.id != id {
                p(
                    &id,
                    "id_mismatch",
                    format!("manifest says `{}` but lives at {id}", m.id),
                    format!("set \"id\": \"{id}\" or move the file"),
                );
            }
            if m.category != cat {
                p(
                    &id,
                    "category_mismatch",
                    format!(
                        "category `{}` in the `{}` folder",
                        m.category.name(),
                        cat.name()
                    ),
                    format!("set \"category\": \"{}\"", cat.name()),
                );
            }
            if let Some(fixed) = motion_sdk_spec::asset_id_fix(&m.id) {
                p(
                    &id,
                    "invalid_id",
                    format!(
                        "`{}` is not `<category>/<name>` in lowercase, digits and dashes",
                        m.id
                    ),
                    format!("rename to `{fixed}`"),
                );
            }
            if text != pretty(&m) {
                p(
                    &id,
                    "not_formatted",
                    "manifest is not in canonical form".into(),
                    "run `motion-sdk assets build`".into(),
                );
            }
            assets.push(m);
        }
    }
    assets.sort_by(|a, b| a.id.cmp(&b.id));
    for w in &webps {
        let used = assets.iter().any(|m| match &m.source {
            Source::Textures { files, .. } => files.values().any(|f| f.file == *w),
            _ => false,
        });
        if !used {
            p(
                &format!("materials/{w}"),
                "stray_file",
                format!("{w} is not a texture of any material"),
                "remove it, or list it in a material's `source.textures.files`".into(),
            );
        }
    }
    let library = Library {
        assets: assets.clone(),
        root: Some(dir.to_path_buf()),
    };
    for m in &assets {
        let id = m.id.as_str();
        if m.description.trim().len() < 20 {
            p(
                id,
                "short_description",
                "description is too short for search".into(),
                "describe what it is, its style and where it goes in a sentence".into(),
            );
        }
        if m.tags.len() < 3 {
            p(
                id,
                "few_tags",
                format!("{} tag(s)", m.tags.len()),
                "add at least 3 search tags".into(),
            );
        }
        if m.tags.iter().any(|t| t != &t.to_lowercase()) {
            p(
                id,
                "tag_case",
                "tags must be lowercase".into(),
                "lowercase the tags".into(),
            );
        }
        if let Some(why) = licence_problem(&m.licence, m.attribution.as_deref()) {
            p(
                id,
                "licence_not_allowed",
                why,
                "use a CC0 or permissive source, or drop the asset".into(),
            );
        }
        if !m.source_url.starts_with("https://") {
            p(
                id,
                "source_url",
                format!("source_url `{}` must be an https link", m.source_url),
                "link the generator source or the asset's page".into(),
            );
        }
        if m.author.trim().is_empty() {
            p(
                id,
                "no_author",
                "author is empty".into(),
                "credit who made it".into(),
            );
        }
        match (&m.source, m.kind) {
            (Source::Procedural { .. }, Kind::Hdri) => p(
                id,
                "kind_source",
                "an `hdri` must be a download".into(),
                "use `source.download`".into(),
            ),
            (Source::Download { url, sha256: s, .. }, _) => {
                if !url.starts_with("https://") {
                    p(
                        id,
                        "download_url",
                        format!("`{url}` is not https"),
                        "use the https link".into(),
                    );
                }
                if s.len() != 64
                    || !s
                        .chars()
                        .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
                {
                    p(
                        id,
                        "download_sha256",
                        "sha256 must be 64 lowercase hex digits".into(),
                        "pin the file's sha256".into(),
                    );
                }
                if m.licence != "CC0-1.0" && m.attribution.is_none() {
                    p(
                        id,
                        "download_licence",
                        "downloads need CC0 or an attribution line".into(),
                        "record the licence and credit".into(),
                    );
                }
                if opts.fetch {
                    if let Err(e) = crate::fetch::fetch(m, opts.cache) {
                        p(
                            id,
                            "hash_mismatch",
                            e,
                            "re-pin the URL and sha256 of the exact file".into(),
                        );
                    }
                }
            }
            (
                Source::Textures {
                    model,
                    prompt,
                    files,
                    material,
                    tile,
                    ..
                },
                kind,
            ) => {
                if kind != Kind::Material || m.category != Category::Materials {
                    p(
                        id,
                        "kind_source",
                        "generated textures are a `material` in `materials/`".into(),
                        "set \"kind\": \"material\" and move it to materials/".into(),
                    );
                }
                if model.trim().is_empty() || prompt.trim().len() < 20 {
                    p(
                        id,
                        "texture_provenance",
                        "record the image model and the full prompt".into(),
                        "fill `source.textures.model` and `prompt`".into(),
                    );
                }
                if tile.iter().any(|t| *t <= 0.0) {
                    p(
                        id,
                        "texture_tile",
                        "tile sizes must be positive metres".into(),
                        "set `tile` to the metres one repeat covers".into(),
                    );
                }
                for (role, f) in files {
                    match std::fs::read(dir.join("materials").join(&f.file)) {
                        Err(e) => p(
                            id,
                            "texture_missing",
                            format!("`{role}` texture {}: {e}", f.file),
                            "run scripts/asset-textures.py for it, or restore the file".into(),
                        ),
                        Ok(b) if sha256::hex(&b) != f.sha256 || b.len() as u64 != f.bytes => p(
                            id,
                            "hash_mismatch",
                            format!(
                                "`{role}` texture {} does not match its sha256 and size",
                                f.file
                            ),
                            "re-run scripts/asset-textures.py, which records them".into(),
                        ),
                        Ok(_) => {}
                    }
                }
                let mut roles_ok = true;
                for key in [
                    "map",
                    "emissive_map",
                    "occlusion_map",
                    "alpha_map",
                    "normal_map",
                    "metallic_roughness_map",
                ] {
                    if let Some(role) = material
                        .pointer(&format!("/{key}/texture"))
                        .and_then(|v| v.as_str())
                    {
                        if !files.contains_key(role) {
                            roles_ok = false;
                            p(
                                id,
                                "texture_role",
                                format!("`{key}` names texture `{role}`, which is not in `files`"),
                                format!(
                                    "use one of: {}",
                                    files.keys().cloned().collect::<Vec<_>>().join(", ")
                                ),
                            );
                        }
                    }
                }
                if roles_ok {
                    if let Err(e) =
                        serde_json::from_value::<motion_sdk_spec::Material>(material.clone())
                    {
                        p(
                            id,
                            "invalid_material",
                            e.to_string(),
                            "match the scene material shape (schema/scene.schema.json)".into(),
                        );
                    }
                }
            }
            _ => {}
        }
        if let Some(b) = &m.build {
            for (slot, s) in &b.materials {
                if let Some(lid) = &s.library {
                    let ok = library
                        .get(lid)
                        .is_some_and(|l| matches!(l.source, Source::Textures { .. }));
                    if !ok {
                        p(
                            id,
                            "unknown_library_material",
                            format!("slot `{slot}` names `{lid}`, which is not a library material"),
                            "point `library` at a `materials/<name>` asset".into(),
                        );
                    }
                }
            }
        }
        // The recorded build must be what the generator makes today (this
        // is the hash check for procedural assets: same code, same bytes).
        match compute(m, opts.cache) {
            Ok(b) => match &m.build {
                None => p(
                    id,
                    "not_built",
                    "no `build` section".into(),
                    "run `motion-sdk assets build`".into(),
                ),
                Some(have) if *have != b => {
                    let what = if have.sha256 != b.sha256 {
                        format!(
                            "sha256 is {} but the asset now makes {}",
                            have.sha256, b.sha256
                        )
                    } else {
                        "computed facts changed".into()
                    };
                    p(id, "build_stale", what, "run `motion-sdk assets build` (and `motion-sdk assets thumbnails`) and commit".into())
                }
                _ => {}
            },
            Err(e) => p(
                id,
                "build_failed",
                e,
                "fix the generator or manifest".into(),
            ),
        }
        match m.build.as_ref().and_then(|b| b.thumbnail.as_ref()) {
            None => p(
                id,
                "no_thumbnail",
                "no thumbnail".into(),
                "run `motion-sdk assets thumbnails`".into(),
            ),
            Some(t) => {
                let path = dir.join(m.category.name()).join(&t.file);
                match std::fs::read(&path) {
                    Err(_) => p(
                        id,
                        "no_thumbnail",
                        format!("{} is missing", path.display()),
                        "run `motion-sdk assets thumbnails`".into(),
                    ),
                    Ok(png) if sha256::hex(&png) != t.sha256 => p(
                        id,
                        "thumbnail_changed",
                        "thumbnail file does not match its sha256".into(),
                        "run `motion-sdk assets thumbnails`".into(),
                    ),
                    _ => {}
                }
                if thumb::key(m, &library).as_deref() != Some(t.key.as_str()) {
                    p(
                        id,
                        "thumbnail_stale",
                        "the asset changed since its thumbnail was rendered".into(),
                        "run `motion-sdk assets thumbnails` and commit".into(),
                    );
                }
            }
        }
        // Placing it must give a scene that validates clean.
        if m.kind != Kind::Hdri || crate::fetch::cached(m, opts.cache).is_some() {
            let lib = &library;
            let mut s = thumb::scene(m);
            let r = resolve(
                &mut s,
                lib,
                &ResolveOptions {
                    cache: opts.cache.map(Path::to_path_buf),
                    ..Default::default()
                },
            );
            for i in &r.issues {
                p(
                    id,
                    "resolve_failed",
                    i.to_string(),
                    "fix the manifest".into(),
                );
            }
            let v = validate_value(&s, Mode::Final);
            for i in v
                .report
                .issues
                .iter()
                .filter(|i| i.severity == motion_sdk_spec::Severity::Error)
            {
                p(
                    id,
                    "resolved_invalid",
                    i.to_string(),
                    "fix the generator's materials or lights".into(),
                );
            }
        }
    }
    let want = pretty(&index(&assets));
    let have = std::fs::read_to_string(dir.join("index.json")).unwrap_or_default();
    if want != have {
        p(
            "index.json",
            "index_stale",
            "assets/library/index.json is out of date".into(),
            "run `motion-sdk assets build` and commit".into(),
        );
    }
    out
}
