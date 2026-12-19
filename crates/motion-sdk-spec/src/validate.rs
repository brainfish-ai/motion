//! Validation with agent-friendly, structured issues.
//!
//! Every issue carries a JSON Pointer `path`, a human `message` and a concrete
//! `suggested_fix` an agent can apply directly (often a ready-made JSON patch
//! or a "did you mean" correction).
//!
//! Validation runs in two phases:
//! 1. **Structural** - typed deserialization with path tracking. Typos, wrong
//!    types and unknown enum values are reported with did-you-mean fixes.
//!    This phase stops at the first structural error.
//! 2. **Semantic** - references, ranges, ordering, hierarchy cycles, loop
//!    seams, export constraints. All issues are collected.
//!
//! In [`Mode::Streaming`] dangling references (a node using a material the
//! agent hasn't written yet, a transition to a state not yet declared, ...)
//! are warnings, so partially streamed scenes stay renderable. In
//! [`Mode::Final`] they are errors.

use std::collections::BTreeMap;
use std::fmt;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::*;

/// How strict validation is about not-yet-written references.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Mode {
    /// While an agent is streaming patches: dangling references are warnings.
    #[default]
    Streaming,
    /// Finished document: dangling references are errors.
    Final,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    /// The scene cannot be rendered as written.
    Error,
    /// Renders, but probably not what was intended.
    Warning,
}

/// A single validation finding.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Issue {
    pub severity: Severity,
    /// Stable machine-readable code, e.g. `unknown_field`, `dangling_ref`.
    pub code: String,
    /// JSON Pointer (RFC 6901) to the offending value; `""` is the root.
    pub path: String,
    pub message: String,
    /// A concrete correction the agent can apply.
    pub suggested_fix: String,
}

impl fmt::Display for Issue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let sev = match self.severity {
            Severity::Error => "error",
            Severity::Warning => "warning",
        };
        let path = if self.path.is_empty() {
            "/"
        } else {
            &self.path
        };
        write!(
            f,
            "{sev}[{}] {path}: {} (fix: {})",
            self.code, self.message, self.suggested_fix
        )
    }
}

/// All findings for a document.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
pub struct Report {
    pub issues: Vec<Issue>,
}

impl Report {
    pub fn errors(&self) -> impl Iterator<Item = &Issue> {
        self.issues.iter().filter(|i| i.severity == Severity::Error)
    }

    pub fn warnings(&self) -> impl Iterator<Item = &Issue> {
        self.issues
            .iter()
            .filter(|i| i.severity == Severity::Warning)
    }

    /// No errors (warnings allowed): the scene can be rendered.
    pub fn is_ok(&self) -> bool {
        self.errors().next().is_none()
    }

    /// No issues at all.
    pub fn is_clean(&self) -> bool {
        self.issues.is_empty()
    }

    fn push(&mut self, severity: Severity, code: &str, path: String, message: String, fix: String) {
        self.issues.push(Issue {
            severity,
            code: code.to_string(),
            path,
            message,
            suggested_fix: fix,
        });
    }

    pub fn error(
        &mut self,
        code: &str,
        path: String,
        message: impl Into<String>,
        fix: impl Into<String>,
    ) {
        self.push(Severity::Error, code, path, message.into(), fix.into());
    }

    pub fn warn(
        &mut self,
        code: &str,
        path: String,
        message: impl Into<String>,
        fix: impl Into<String>,
    ) {
        self.push(Severity::Warning, code, path, message.into(), fix.into());
    }
}

impl fmt::Display for Report {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for i in &self.issues {
            writeln!(f, "{i}")?;
        }
        Ok(())
    }
}

/// Result of validating a document: the typed scene (when it parsed) and the
/// report.
#[derive(Debug, Clone)]
pub struct Validated {
    pub scene: Option<Scene>,
    pub report: Report,
}

impl Validated {
    /// The scene, only if it parsed and has no errors.
    pub fn renderable(&self) -> Option<&Scene> {
        self.scene.as_ref().filter(|_| self.report.is_ok())
    }
}

/// Validate JSON text.
pub fn validate_str(json: &str, mode: Mode) -> Validated {
    match serde_json::from_str::<Value>(json) {
        Ok(v) => validate_value(&v, mode),
        Err(e) => {
            let mut report = Report::default();
            report.error(
                "invalid_json",
                String::new(),
                format!("not valid JSON: {e}"),
                "send a single complete JSON object; check for trailing commas, unquoted keys or truncated output",
            );
            Validated {
                scene: None,
                report,
            }
        }
    }
}

/// Validate a JSON value (structural + semantic).
pub fn validate_value(value: &Value, mode: Mode) -> Validated {
    #[cfg(feature = "authoring")]
    let parsed = serde_path_to_error::deserialize::<_, Scene>(crate::value_de::Objects(value))
        .map_err(|err| structural_issue(&err));
    // Player builds: plain serde (no JSON Pointer to the bad value, but a
    // fraction of the code size).
    #[cfg(not(feature = "authoring"))]
    let parsed = crate::value_de::from_value::<Scene>(value).map_err(|err| Issue {
        severity: Severity::Error,
        code: "invalid_scene".into(),
        path: String::new(),
        message: err.to_string(),
        suggested_fix: "validate with an authoring build (the CLI) for the exact path and a fix"
            .into(),
    });
    match parsed {
        Ok(scene) => {
            let report = validate_scene(&scene, mode);
            Validated {
                scene: Some(scene),
                report,
            }
        }
        Err(issue) => {
            let mut report = Report::default();
            report.issues.push(issue);
            Validated {
                scene: None,
                report,
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Structural errors
// ---------------------------------------------------------------------------

fn pointer_from_path(path: &serde_path_to_error::Path) -> String {
    use serde_path_to_error::Segment;
    let mut out = String::new();
    for seg in path.iter() {
        match seg {
            Segment::Seq { index } => {
                out.push('/');
                out.push_str(&index.to_string());
            }
            Segment::Map { key } => {
                out.push('/');
                out.push_str(&escape_pointer(key));
            }
            Segment::Enum { variant } => {
                out.push('/');
                out.push_str(&escape_pointer(variant));
            }
            Segment::Unknown => {}
        }
    }
    out
}

/// Escape a single JSON Pointer reference token.
pub fn escape_pointer(token: &str) -> String {
    token.replace('~', "~0").replace('/', "~1")
}

/// Build a JSON Pointer from raw tokens.
pub fn pointer<I, S>(tokens: I) -> String
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    tokens
        .into_iter()
        .map(|t| format!("/{}", escape_pointer(t.as_ref())))
        .collect()
}

/// Extract backtick-quoted words from a serde message.
fn backticked(msg: &str) -> Vec<&str> {
    msg.split('`').skip(1).step_by(2).collect()
}

fn structural_issue(err: &serde_path_to_error::Error<serde_json::Error>) -> Issue {
    structural_issue_at(err, "")
}

/// A structural (serde) error for a value that lives at `base` in the
/// document, e.g. a prefab template.
pub(crate) fn structural_issue_at(
    err: &serde_path_to_error::Error<serde_json::Error>,
    base: &str,
) -> Issue {
    let path = format!("{base}{}", pointer_from_path(err.path()));
    let msg = err.inner().to_string();
    let words = backticked(&msg);
    let (code, fix) = if msg.starts_with("unknown field") {
        let bad = words.first().copied().unwrap_or("");
        let expected: Vec<&str> = words.iter().skip(1).copied().collect();
        let parent = path.rsplit_once('/').map(|(p, _)| p).unwrap_or("");
        let fix = match did_you_mean(bad, expected.iter().copied()) {
            Some(s) => format!(
                "did you mean `{s}`? rename the key: {{\"op\":\"move\",\"from\":\"{path}\",\"path\":\"{parent}/{}\"}}",
                escape_pointer(s)
            ),
            None if expected.is_empty() => format!("remove `{bad}`: this object takes no fields"),
            None => format!("remove `{bad}`; allowed fields: {}", expected.join(", ")),
        };
        ("unknown_field", fix)
    } else if msg.starts_with("unknown variant") {
        let bad = words.first().copied().unwrap_or("");
        let expected: Vec<&str> = words.iter().skip(1).copied().collect();
        let fix = if matches!(bad, "type" | "kind") {
            format!(
                "variants are written as a single key, e.g. {{\"{}\": {{...}}}} instead of {{\"{bad}\": \"...\"}}; options: {}",
                expected.first().copied().unwrap_or("name"),
                expected.join(", ")
            )
        } else {
            match did_you_mean(bad, expected.iter().copied()) {
                Some(s) => format!("did you mean `{s}`?"),
                None => format!("use one of: {}", expected.join(", ")),
            }
        };
        ("unknown_variant", fix)
    } else if msg.starts_with("missing field") {
        let field = words.first().copied().unwrap_or("");
        (
            "missing_field",
            format!("add the required field `{field}` at {path}/{field}"),
        )
    } else if msg.starts_with("invalid type") {
        let expected = msg
            .rsplit_once("expected ")
            .map(|(_, e)| e)
            .unwrap_or("another type");
        (
            "invalid_type",
            format!("replace the value with {}", humanize_expected(expected)),
        )
    } else if msg.starts_with("invalid length") {
        let expected = msg.rsplit_once("expected ").map(|(_, e)| e).unwrap_or("");
        (
            "invalid_length",
            format!(
                "use {}, e.g. [0, 1, 0] for a vector",
                humanize_expected(expected)
            ),
        )
    } else if msg.starts_with("invalid color") {
        (
            "invalid_color",
            "use a hex string like \"#ff3366\" (or \"#ff336680\" with alpha)".to_string(),
        )
    } else if msg.contains("untagged enum AnimValue") {
        (
            "invalid_value",
            "a keyframe/state value must be a number, an [x, y, z] array, or a hex color like \"#ff3366\"".to_string(),
        )
    } else {
        (
            "invalid_value",
            "check the value against schema/scene.schema.json".to_string(),
        )
    };
    Issue {
        severity: Severity::Error,
        code: code.to_string(),
        path,
        message: msg,
        suggested_fix: fix,
    }
}

fn humanize_expected(e: &str) -> String {
    match e {
        "f32" | "f64" => "a number".to_string(),
        "u32" | "u64" | "u8" => "a non-negative integer".to_string(),
        "a boolean" | "a string" | "a sequence" | "a map" => e.to_string(),
        other => other.trim_end_matches('.').to_string(),
    }
}

/// Closest candidate by edit distance (or prefix), if reasonably close.
pub fn did_you_mean<'a>(
    input: &str,
    candidates: impl IntoIterator<Item = &'a str>,
) -> Option<&'a str> {
    let input_l = input.to_ascii_lowercase();
    let mut best: Option<(&str, usize)> = None;
    for c in candidates {
        let cl = c.to_ascii_lowercase();
        let mut d = levenshtein(&input_l, &cl);
        if !input_l.is_empty() && (cl.starts_with(&input_l) || input_l.starts_with(&cl)) {
            d = d.min(1);
        }
        if best.is_none_or(|(_, bd)| d < bd) {
            best = Some((c, d));
        }
    }
    let limit = (input.chars().count() / 3).max(2);
    best.filter(|(_, d)| *d <= limit).map(|(c, _)| c)
}

fn levenshtein(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    let mut cur = vec![0; b.len() + 1];
    for (i, ca) in a.chars().enumerate() {
        cur[0] = i + 1;
        for (j, cb) in b.iter().enumerate() {
            let cost = usize::from(ca != *cb);
            cur[j + 1] = (prev[j] + cost).min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        std::mem::swap(&mut prev, &mut cur);
    }
    prev[b.len()]
}

// ---------------------------------------------------------------------------
// Semantic validation
// ---------------------------------------------------------------------------

#[cfg(feature = "film")]
#[path = "validate_film.rs"]
mod film_checks;

struct Ctx<'a> {
    /// The expanded scene (prefabs and repeats flattened).
    scene: &'a Scene,
    mode: Mode,
    report: Report,
    /// Generated node ids and where they came from.
    origins: &'a BTreeMap<String, Origin>,
}

impl Ctx<'_> {
    /// Missing reference: warning while streaming, error when final.
    fn dangling(&mut self, path: String, message: String, fix: String) {
        let sev = match self.mode {
            Mode::Streaming => Severity::Warning,
            Mode::Final => Severity::Error,
        };
        self.report.push(sev, "dangling_ref", path, message, fix);
    }

    fn range(&mut self, path: String, what: &str, v: f64, min: f64, max: f64) {
        if !(v >= min && v <= max) {
            let clamped = v.clamp(min, max);
            self.report.error(
                "out_of_range",
                path.clone(),
                format!("{what} is {v}, must be between {min} and {max}"),
                format!("{{\"op\":\"replace\",\"path\":\"{path}\",\"value\":{clamped}}}"),
            );
        }
    }

    /// `range` for an f32 field, with the bounds held in f32: 0.2 written
    /// in JSON reads as 0.2000000030, which must still pass at 0.2.
    #[cfg(feature = "face")]
    fn range32(&mut self, path: String, what: &str, v: f32, min: f64, max: f64) {
        let v = if v >= min as f32 && v <= max as f32 {
            (v as f64).clamp(min, max)
        } else {
            v as f64
        };
        self.range(path, what, v, min, max);
    }

    fn positive(&mut self, path: String, what: &str, v: f64) {
        if v <= 0.0 {
            self.report.error(
                "out_of_range",
                path.clone(),
                format!("{what} must be greater than 0 (got {v})"),
                format!("{{\"op\":\"replace\",\"path\":\"{path}\",\"value\":1}}"),
            );
        }
    }

    fn node_ids(&self) -> impl Iterator<Item = &str> {
        self.scene.nodes.keys().map(String::as_str)
    }

    fn suggest_node(&self, missing: &str) -> String {
        match did_you_mean(missing, self.node_ids()) {
            Some(s) => format!("did you mean node `{s}`? otherwise add it: {{\"op\":\"add\",\"path\":\"/nodes/{}\",\"value\":{{}}}}", escape_pointer(missing)),
            None => format!("add the node first: {{\"op\":\"add\",\"path\":\"/nodes/{}\",\"value\":{{}}}}", escape_pointer(missing)),
        }
    }
}

/// Semantic validation of an already-parsed scene.
pub fn validate_scene(scene: &Scene, mode: Mode) -> Report {
    #[cfg(not(feature = "authoring"))]
    {
        // Player builds trust scenes checked at authoring time; they only
        // refuse templates they cannot expand.
        let _ = mode;
        Report {
            issues: crate::prefab::expand(scene).issues,
        }
    }
    #[cfg(feature = "authoring")]
    validate_scene_full(scene, mode)
}

#[cfg(feature = "authoring")]
fn validate_scene_full(scene: &Scene, mode: Mode) -> Report {
    let ex = crate::prefab::expand(scene);
    let mut cx = Ctx {
        scene: &ex.scene,
        mode,
        report: Report::default(),
        origins: &ex.origins,
    };
    if scene.version != SPEC_VERSION {
        cx.report.warn(
            "version_mismatch",
            "/version".into(),
            format!(
                "document targets spec {}, this runtime implements {SPEC_VERSION}",
                scene.version
            ),
            format!("{{\"op\":\"replace\",\"path\":\"/version\",\"value\":\"{SPEC_VERSION}\"}}"),
        );
    }
    check_canvas(&mut cx);
    check_camera(&mut cx);
    check_shots(&mut cx);
    #[cfg(feature = "film")]
    film_checks::check(&mut cx);
    check_lighting(&mut cx);
    check_post(&mut cx);
    check_textures(&mut cx);
    check_materials(&mut cx);
    check_nodes(&mut cx);
    check_paths(&mut cx);
    check_timeline(&mut cx, &scene.timeline, "/timeline".to_string());
    for (name, clip) in &scene.clips {
        check_timeline(&mut cx, clip, pointer(["clips", name]));
    }
    check_state_machines(&mut cx);
    check_exports(&mut cx);
    #[cfg(feature = "authoring")]
    check_audio(&mut cx);
    check_templates(&mut cx, scene);
    let mut report = cx.report;
    remap_generated(&mut report, &ex.origins);
    report.issues.splice(
        0..0,
        ex.issues.iter().cloned().map(|mut i| {
            if i.code == "dangling_ref" && mode == Mode::Final {
                i.severity = Severity::Error;
            }
            i
        }),
    );
    let mut seen = std::collections::BTreeSet::new();
    report
        .issues
        .retain(|i| seen.insert((i.code.clone(), i.path.clone())));
    report
}

/// Point issues found on generated nodes (`/nodes/cars.3.body/...`) back at
/// the authored JSON they came from (`/prefabs/car/nodes/body/...`),
/// including the pointers inside suggested fixes.
fn remap_generated(report: &mut Report, origins: &BTreeMap<String, Origin>) {
    if origins.is_empty() {
        return;
    }
    for issue in &mut report.issues {
        let Some(rest) = issue.path.strip_prefix("/nodes/") else {
            continue;
        };
        let (tok, tail) = rest.split_once('/').map_or((rest, ""), |(a, b)| (a, b));
        let id = tok.replace("~1", "/").replace("~0", "~");
        let Some(origin) = origins.get(&id) else {
            continue;
        };
        let from = format!("/nodes/{tok}");
        issue.path = if tail.is_empty() {
            origin.path.clone()
        } else {
            format!("{}/{tail}", origin.path)
        };
        for end in ['/', '"'] {
            issue.suggested_fix = issue
                .suggested_fix
                .replace(&format!("{from}{end}"), &format!("{}{end}", origin.path));
        }
        if !issue.message.contains(&id) {
            issue.message = format!("{} (in `{id}`)", issue.message);
        }
    }
}

/// Checks on the authored prefab / repeat structure (the expansion itself
/// reports template errors).
fn check_templates(cx: &mut Ctx, authored: &Scene) {
    for (name, prefab) in &authored.prefabs {
        let base = pointer(["prefabs", name]);
        check_id(cx, name, &base, "prefab");
        for tid in prefab.nodes.keys() {
            check_id(
                cx,
                tid,
                &format!("{base}/nodes/{}", escape_pointer(tid)),
                "template node",
            );
        }
        for p in prefab.params.keys() {
            let ok = p
                .chars()
                .next()
                .is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
                && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
            let reserved = crate::prefab::COPY_VARS.contains(&p.as_str());
            if !ok || reserved {
                let why = if reserved {
                    "is reserved (a copy variable: i, n, ix, iy, iz)"
                } else {
                    "must be a name like `width` or `lane_2` (letters, digits, _)"
                };
                cx.report.error(
                    "invalid_id",
                    format!("{base}/params/{}", escape_pointer(p)),
                    format!("param `{p}` {why}"),
                    format!(
                        "rename it, e.g. to `{}_value`",
                        p.replace(|c: char| !c.is_ascii_alphanumeric(), "_")
                    ),
                );
            }
        }
        if cx.mode == Mode::Final
            && !authored
                .nodes
                .values()
                .any(|n| n.use_prefab.as_deref() == Some(name.as_str()))
            && !authored.prefabs.values().any(|p| {
                p.nodes
                    .values()
                    .any(|t| t.get("use").and_then(Value::as_str) == Some(name.as_str()))
            })
        {
            cx.report.warn(
                "unused",
                base,
                format!("prefab `{name}` is not placed anywhere"),
                format!("place it with {{\"op\":\"add\",\"path\":\"/nodes/{name}_1\",\"value\":{{\"use\":\"{name}\"}}}} or remove it"),
            );
        }
    }
    for (id, node) in &authored.nodes {
        let base = pointer(["nodes", id]);
        if node.use_prefab.is_some() || node.repeat.is_some() {
            // Copies are named `<id>.<...>`, so the template's own id is plain.
            check_id(cx, id, &base, "templated node");
        }
        if let Some(r) = &node.repeat {
            if r.layouts() != 1 {
                cx.report.error(
                    "repeat_layout",
                    format!("{base}/repeat"),
                    "`repeat` needs exactly one of `count`, `grid` or `each`",
                    format!("e.g. {{\"op\":\"replace\",\"path\":\"{base}/repeat\",\"value\":{{\"count\":3,\"step\":[2,0,0]}}}}"),
                );
            } else if r.copies() == 0 {
                cx.report.warn(
                    "empty_instances",
                    format!("{base}/repeat"),
                    "`repeat` creates no copies, so nothing is drawn",
                    "use a count of at least 1",
                );
            }
            if !r.each.is_empty() && node.use_prefab.is_none() {
                cx.report.warn(
                    "unused",
                    format!("{base}/repeat/each"),
                    "`each` sets prefab params, but this node does not `use` a prefab",
                    "add \"use\": \"<prefab>\" or switch to `count`",
                );
            }
        }
        if node.use_prefab.is_none() {
            for field in ["params", "with"] {
                let empty = if field == "params" {
                    node.params.is_empty()
                } else {
                    // (SVG drawings and HTML 3D layouts take `with` per part too.)
                    node.with.is_empty() || draws_svg(node) || draws_html(node)
                };
                if !empty {
                    cx.report.warn(
                        "unused",
                        format!("{base}/{field}"),
                        format!("`{field}` only applies to prefab placements"),
                        format!("add \"use\": \"<prefab>\" or remove it: {{\"op\":\"remove\",\"path\":\"{base}/{field}\"}}"),
                    );
                }
            }
        }
    }
}

fn check_canvas(cx: &mut Ctx) {
    let c = &cx.scene.canvas;
    cx.range(
        "/canvas/width".into(),
        "canvas width",
        c.width as f64,
        16.0,
        8192.0,
    );
    cx.range(
        "/canvas/height".into(),
        "canvas height",
        c.height as f64,
        16.0,
        8192.0,
    );
    cx.range("/canvas/fps".into(), "fps", c.fps as f64, 1.0, 120.0);
}

fn check_shots(cx: &mut Ctx) {
    let scene = cx.scene;
    if scene.shots.is_empty() {
        return;
    }
    let fps = f64::from(scene.canvas.fps.max(1));
    let mut start = 0.0;
    for (k, shot) in scene.shots.iter().enumerate() {
        let base = format!("/shots/{k}");
        cx.positive(format!("{base}/duration"), "shot duration", shot.duration);
        let via = shot
            .via
            .iter()
            .enumerate()
            .map(|(i, c)| (format!("via/{i}"), Some(c)));
        for (key, c) in [
            ("camera".to_string(), Some(&shot.camera)),
            ("to".into(), shot.to.as_ref()),
        ]
        .into_iter()
        .chain(via)
        {
            let Some(c) = c else { continue };
            if let Some(f) = c.fov {
                cx.range(format!("{base}/{key}/fov"), "fov", f as f64, 1.0, 179.0);
            }
            if let Some(f) = c.focal_length {
                cx.positive(
                    format!("{base}/{key}/focal_length"),
                    "focal_length",
                    f as f64,
                );
            }
            if let Some(h) = c.ortho_height {
                cx.positive(
                    format!("{base}/{key}/ortho_height"),
                    "ortho_height",
                    h as f64,
                );
            }
        }
        let first = shot.camera.resolve(&scene.camera);
        if shot.follow.is_none() && first.position == first.target {
            cx.report.error(
                "degenerate_camera",
                format!("{base}/camera/target"),
                "shot camera position and target are the same point",
                format!("move the camera back: {{\"op\":\"add\",\"path\":\"{base}/camera/position\",\"value\":[0,0,6]}}"),
            );
        }
        if let Some(n) = &shot.follow {
            if !scene.nodes.contains_key(n) {
                let fix = cx.suggest_node(n);
                cx.dangling(
                    format!("{base}/follow"),
                    format!("shot follows node `{n}`, which does not exist (offsets are used as world positions meanwhile)"),
                    fix,
                );
            }
        }
        if let Some(m) = &shot.camera_move {
            check_easing(cx, &m.easing, format!("{base}/move/easing"));
        }
        #[cfg(feature = "authoring")]
        if let Some(crate::shot::ShotTransition::Whip {
            duration, distance, ..
        }) = &shot.transition
        {
            cx.positive(
                format!("{base}/transition/whip/duration"),
                "whip duration",
                *duration,
            );
            cx.positive(
                format!("{base}/transition/whip/distance"),
                "whip distance",
                *distance as f64,
            );
        }
        #[cfg(feature = "authoring")]
        if let Some(mb) = &shot.motion_blur {
            cx.range(
                format!("{base}/motion_blur/samples"),
                "motion blur samples",
                mb.samples as f64,
                2.0,
                64.0,
            );
            cx.range(
                format!("{base}/motion_blur/shutter"),
                "motion blur shutter",
                mb.shutter,
                0.0,
                1.0,
            );
        }
        start += shot.duration.max(0.0);
        let frames = start * fps;
        if k + 1 < scene.shots.len() && (frames - frames.round()).abs() > 1e-3 {
            let fixed = (frames.round() / fps) - (start - shot.duration);
            cx.report.warn(
                "cut_between_frames",
                format!("{base}/duration"),
                format!(
                    "the cut after shot {k} falls between frames ({frames:.3} at {fps} fps), so exports would show it a frame early or late"
                ),
                format!("{{\"op\":\"replace\",\"path\":\"{base}/duration\",\"value\":{fixed}}}"),
            );
        }
    }
    let total = start;
    let d = scene.timeline.duration;
    if d > 0.0 && (total - d).abs() > 1e-3 {
        let k = scene.shots.len() - 1;
        let last = scene.shots[k].duration + (d - total);
        cx.report.warn(
            "shots_length",
            format!("/shots/{k}/duration"),
            format!(
                "shots last {total:.3}s but the timeline is {d}s ({})",
                if total < d {
                    "the last shot holds its end frame"
                } else {
                    "later shots are never seen"
                }
            ),
            if last > 0.0 {
                format!("{{\"op\":\"replace\",\"path\":\"/shots/{k}/duration\",\"value\":{last}}}")
            } else {
                "shorten the shots to fit the timeline".to_string()
            },
        );
    }
    if scene.camera.camera_move.is_some() {
        cx.report.warn(
            "camera_move_ignored",
            "/camera/move".into(),
            "with `shots`, the camera follows the shots and `camera.move` is ignored",
            "move it into a shot: {\"op\":\"move\",\"from\":\"/camera/move\",\"path\":\"/shots/0/move\"}",
        );
    }
    if let Some((k, _)) = scene
        .timeline
        .tracks
        .iter()
        .find(|(_, t)| t.target == CAMERA_TARGET)
    {
        cx.report.warn(
            "camera_tracks_overridden",
            pointer(["timeline", "tracks", k]),
            "with `shots`, shots set the camera and camera tracks have no effect",
            format!("use a shot's `to` for moves, or remove the track: {{\"op\":\"remove\",\"path\":\"{}\"}}", pointer(["timeline", "tracks", k])),
        );
    }
}

fn check_camera(cx: &mut Ctx) {
    let c = cx.scene.camera.clone();
    cx.range("/camera/fov".into(), "fov", c.fov as f64, 1.0, 179.0);
    cx.positive("/camera/near".into(), "near plane", c.near as f64);
    cx.positive(
        "/camera/ortho_height".into(),
        "ortho_height",
        c.ortho_height as f64,
    );
    if c.far <= c.near {
        cx.report.error(
            "out_of_range",
            "/camera/far".into(),
            format!("far ({}) must be greater than near ({})", c.far, c.near),
            format!(
                "{{\"op\":\"replace\",\"path\":\"/camera/far\",\"value\":{}}}",
                (c.near * 1000.0).max(100.0)
            ),
        );
    }
    if c.position == c.target {
        cx.report.error(
            "degenerate_camera",
            "/camera/target".into(),
            "camera position and target are the same point, so the view direction is undefined",
            "move the camera back, e.g. {\"op\":\"replace\",\"path\":\"/camera/position\",\"value\":[0,0,6]}",
        );
    }
    if let Some(m) = &c.camera_move {
        cx.range(
            "/camera/move/amount".into(),
            "camera move amount",
            m.amount as f64,
            0.0,
            10.0,
        );
        if let Some(d) = m.duration {
            cx.positive("/camera/move/duration".into(), "camera move duration", d);
        }
        check_easing(cx, &m.easing, "/camera/move/easing".into());
    }
}

fn check_lighting(cx: &mut Ctx) {
    let l = cx.scene.lighting.clone();
    cx.range(
        "/lighting/rig_intensity".into(),
        "rig_intensity",
        l.rig_intensity as f64,
        0.0,
        10.0,
    );
    cx.range(
        "/lighting/shadows/softness".into(),
        "shadow softness",
        l.shadows.softness as f64,
        0.0,
        8.0,
    );
    cx.range(
        "/lighting/shadows/strength".into(),
        "shadow strength",
        l.shadows.strength as f64,
        0.0,
        1.0,
    );
    cx.range(
        "/lighting/shadows/cascades".into(),
        "shadow cascades",
        l.shadows.cascades as f64,
        0.0,
        4.0,
    );
    cx.range(
        "/lighting/shadows/distance".into(),
        "shadow distance",
        l.shadows.distance as f64,
        0.0,
        1e5,
    );
    // Splats carry their light baked in, so a scene of only splats needs none.
    #[cfg(feature = "splat")]
    let only_splats = cx.scene.nodes.values().any(|n| n.splats.is_some())
        && cx.scene.nodes.values().all(|n| n.mesh.is_none());
    #[cfg(not(feature = "splat"))]
    let only_splats = false;
    if l.rig.is_none() && l.lights.is_empty() && !only_splats {
        cx.report.warn(
            "no_lights",
            "/lighting".into(),
            "the scene has no lights; lit materials will render black",
            "{\"op\":\"replace\",\"path\":\"/lighting/rig\",\"value\":\"studio_soft\"}",
        );
    }
    for (id, light) in &l.lights {
        let base = pointer(["lighting", "lights", id]);
        if light.intensity() < 0.0 {
            cx.report.error(
                "out_of_range",
                base.clone(),
                "light intensity must be >= 0",
                "set intensity to a positive number such as 1",
            );
        }
        if let Light::Point {
            parent: Some(id), ..
        }
        | Light::Spot {
            parent: Some(id), ..
        } = light
        {
            if !cx.scene.nodes.contains_key(id) {
                let kind = if matches!(light, Light::Spot { .. }) {
                    "spot"
                } else {
                    "point"
                };
                cx.dangling(
                    format!("{base}/{kind}/parent"),
                    format!("light parent `{id}` does not exist (the light stays put meanwhile)"),
                    match did_you_mean(id, cx.scene.nodes.keys().map(String::as_str)) {
                        Some(s) => format!("did you mean `{s}`?"),
                        None => "name a node id, or remove parent".into(),
                    },
                );
            }
        }
        if let Light::Spot {
            angle, penumbra, ..
        } = light
        {
            cx.range(
                format!("{base}/spot/angle"),
                "spot angle",
                *angle as f64,
                0.1,
                89.0,
            );
            cx.range(
                format!("{base}/spot/penumbra"),
                "penumbra",
                *penumbra as f64,
                0.0,
                1.0,
            );
        }
        if let Light::Directional { direction, .. } = light {
            if direction.iter().all(|v| *v == 0.0) {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/directional/direction"),
                    "direction must not be [0,0,0]",
                    "point it down and forward, e.g. [-0.4, -1, -0.6]",
                );
            }
        }
    }
    if let Background::Sky(sky) = &cx.scene.environment.background {
        let b = "/environment/background/sky";
        cx.range(format!("{b}/haze"), "haze", sky.haze as f64, 0.0, 1.0);
        if let Some(g) = &sky.glow {
            let r = [
                (
                    "intensity",
                    "horizon glow intensity",
                    g.intensity,
                    0.0,
                    50.0,
                ),
                ("width", "horizon glow width", g.width, 1.0, 360.0),
                ("height", "horizon glow height", g.height, 0.5, 60.0),
            ];
            for (k, what, v, lo, hi) in r {
                cx.range(format!("{b}/glow/{k}"), what, v as f64, lo, hi);
            }
        }
        if let Some(sun) = &sky.sun {
            let r = [
                ("elevation", "sun elevation", sun.elevation, -90.0, 90.0),
                ("size", "sun size", sun.size, 0.0, 20.0),
                ("glow", "sun glow", sun.glow, 0.0, 2.0),
                ("intensity", "sun intensity", sun.intensity, 0.0, 50.0),
            ];
            for (k, what, v, lo, hi) in r {
                cx.range(format!("{b}/sun/{k}"), what, v as f64, lo, hi);
            }
        }
        if let Some(c) = &sky.clouds {
            let r = [
                ("coverage", "cloud coverage", c.coverage, 0.0, 1.0),
                ("scale", "cloud scale", c.scale, 0.1, 10.0),
                ("speed", "cloud speed", c.speed, 0.0, 2.0),
                ("layers", "cloud layers", c.layers as f32, 1.0, 3.0),
            ];
            for (k, what, v, lo, hi) in r {
                cx.range(format!("{b}/clouds/{k}"), what, v as f64, lo, hi);
            }
        }
    }
    if let Some(f) = &cx.scene.environment.fog {
        let d = f.density as f64;
        cx.range(
            "/environment/fog/density".into(),
            "fog density",
            d,
            0.0,
            1.0,
        );
        cx.range(
            "/environment/fog/scatter".into(),
            "fog scatter",
            f.scatter as f64,
            0.0,
            10.0,
        );
        #[cfg(feature = "authoring")]
        cx.range(
            "/environment/fog/height_falloff".into(),
            "fog height falloff",
            f.height_falloff as f64,
            0.0,
            500.0,
        );
    }
    #[cfg(feature = "authoring")]
    if let Some(w) = &cx.scene.environment.wind {
        cx.range(
            "/environment/wind/amount".into(),
            "wind amount",
            w.amount as f64,
            0.0,
            4.0,
        );
        cx.range(
            "/environment/wind/speed".into(),
            "wind speed",
            w.speed as f64,
            0.0,
            8.0,
        );
    }
}

fn check_post(cx: &mut Ctx) {
    let p = cx.scene.post.clone();
    cx.range("/post/bloom".into(), "bloom", p.bloom as f64, 0.0, 2.0);
    cx.range(
        "/post/vignette".into(),
        "vignette",
        p.vignette as f64,
        0.0,
        1.0,
    );
    cx.range("/post/grain".into(), "grain", p.grain as f64, 0.0, 1.0);
    cx.range(
        "/post/chromatic_aberration".into(),
        "chromatic_aberration",
        p.chromatic_aberration as f64,
        0.0,
        1.0,
    );
    cx.range(
        "/post/bloom_threshold".into(),
        "bloom_threshold",
        p.bloom_threshold as f64,
        0.0,
        16.0,
    );
    cx.range(
        "/post/bloom_radius".into(),
        "bloom_radius",
        p.bloom_radius as f64,
        0.0,
        1.0,
    );
    cx.range("/post/mist".into(), "mist", p.mist as f64, 0.0, 1.0);
    cx.range(
        "/post/exposure".into(),
        "exposure",
        p.exposure as f64,
        -8.0,
        8.0,
    );
    if let Some(g) = p.grade {
        let unit = |v: f32| v as f64;
        cx.range(
            "/post/grade/contrast".into(),
            "contrast",
            unit(g.contrast),
            0.5,
            2.0,
        );
        cx.range(
            "/post/grade/saturation".into(),
            "saturation",
            unit(g.saturation),
            0.0,
            2.0,
        );
        cx.range(
            "/post/grade/temperature".into(),
            "temperature",
            unit(g.temperature),
            -1.0,
            1.0,
        );
        cx.range("/post/grade/tint".into(), "tint", unit(g.tint), -1.0, 1.0);
        cx.range("/post/grade/split".into(), "split", unit(g.split), 0.0, 1.0);
    }
    if let Some(d) = &p.dof {
        cx.range(
            "/post/dof/distance".into(),
            "distance",
            d.distance as f64,
            0.01,
            1e6,
        );
        cx.range(
            "/post/dof/aperture".into(),
            "aperture",
            d.aperture as f64,
            0.5,
            32.0,
        );
        let max_blur_cap = {
            #[cfg(feature = "print")]
            {
                if d.tilt[0] != 0.0 || d.tilt[1] != 0.0 || d.plane_normal.is_some() {
                    0.08
                } else {
                    0.05
                }
            }
            #[cfg(not(feature = "print"))]
            {
                0.05
            }
        };
        cx.range(
            "/post/dof/max_blur".into(),
            "max_blur",
            d.max_blur as f64,
            0.0,
            max_blur_cap,
        );
        if let Some(id) = &d.focus {
            if !cx.scene.nodes.contains_key(id) {
                cx.dangling(
                    "/post/dof/focus".into(),
                    format!("focus node `{id}` does not exist (`distance` is used meanwhile)"),
                    match did_you_mean(id, cx.scene.nodes.keys().map(String::as_str)) {
                        Some(s) => format!("did you mean `{s}`?"),
                        None => "name a node id, or remove focus and set distance".into(),
                    },
                );
            }
        }
    }
    #[cfg(feature = "motion-blur")]
    if let Some(mb) = &p.motion_blur {
        cx.range(
            "/post/motion_blur/shutter".into(),
            "motion blur shutter",
            mb.shutter as f64,
            0.0,
            2.0,
        );
        cx.range(
            "/post/motion_blur/samples".into(),
            "motion blur samples",
            mb.samples as f64,
            5.0,
            40.0,
        );
    }
    #[cfg(feature = "stylise")]
    if let Some(px) = &p.pixel_art {
        let base = "/post/pixel_art";
        cx.range(format!("{base}/size"), "size", px.size as f64, 1.0, 32.0);
        cx.range(
            format!("{base}/supersample"),
            "supersample",
            px.supersample as f64,
            1.0,
            3.0,
        );
        cx.range(
            format!("{base}/levels"),
            "levels",
            px.levels as f64,
            0.0,
            32.0,
        );
        cx.range(
            format!("{base}/dither"),
            "dither",
            px.dither as f64,
            0.0,
            1.0,
        );
        cx.range(
            format!("{base}/outline"),
            "outline",
            px.outline as f64,
            0.0,
            1.0,
        );
        if px.levels == 1 {
            cx.report.error(
                "out_of_range",
                format!("{base}/levels"),
                "levels must be 0 (off) or at least 2",
                format!("{{\"op\":\"replace\",\"path\":\"{base}/levels\",\"value\":4}}"),
            );
        }
        if px.palette.len() == 1 || px.palette.len() > 32 {
            cx.report.error(
                "out_of_range",
                format!("{base}/palette"),
                format!(
                    "palette needs 2 to 32 colours (got {}); remove it to keep the scene's colours",
                    px.palette.len()
                ),
                format!("{{\"op\":\"remove\",\"path\":\"{base}/palette\"}}"),
            );
        }
    }
    if ![1, 2, 4, 8].contains(&p.msaa) {
        cx.report.error(
            "out_of_range",
            "/post/msaa".into(),
            format!("msaa must be 1, 2, 4 or 8 (got {})", p.msaa),
            "{\"op\":\"replace\",\"path\":\"/post/msaa\",\"value\":4}",
        );
    }
    #[cfg(feature = "shader-graph")]
    if !p.passes.is_empty() {
        // Through text, not `to_value`: avoids instantiating `serde_json::value::Serializer`
        // in the authoring wasm bundle (see `prefab.rs` and `svg.rs`).
        let raw = serde_json::to_string(&p.passes)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(serde_json::Value::Null);
        match crate::custom_shader::read_post_passes(&raw) {
            Ok(_) => {}
            Err((path, msg)) => {
                cx.report.error(
                    "custom_post_invalid",
                    format!("/post/passes{path}"),
                    msg,
                    "each pass needs a WGSL string assigning `color` (see docs/features/custom-shaders)",
                );
            }
        }
    }
}

fn check_materials(cx: &mut Ctx) {
    for (name, m) in &cx.scene.materials.clone() {
        let base = pointer(["materials", name]);
        check_id(cx, name, &base, "material");
        let unit = [
            ("metalness", m.metalness),
            ("roughness", m.roughness),
            ("transmission", m.transmission),
            ("clearcoat", m.clearcoat),
            ("clearcoat_roughness", m.clearcoat_roughness),
            ("sheen", m.sheen),
            ("sheen_roughness", m.sheen_roughness),
            ("specular", m.specular),
            ("iridescence", m.iridescence),
            ("opacity", m.opacity),
        ];
        for (field, v) in unit {
            if let Some(v) = v {
                cx.range(format!("{base}/{field}"), field, v as f64, 0.0, 1.0);
            }
        }
        if let Some(v) = m.ior {
            cx.range(format!("{base}/ior"), "ior", v as f64, 1.0, 3.0);
        }
        if let Some(sf) = &m.surface {
            let b = format!("{base}/surface");
            if let Some(sc) = sf.scale {
                cx.range(
                    format!("{b}/scale"),
                    "surface scale",
                    sc as f64,
                    0.001,
                    1000.0,
                );
            }
            cx.range(
                format!("{b}/contrast"),
                "contrast",
                sf.contrast as f64,
                0.0,
                1.0,
            );
            cx.range(format!("{b}/bump"), "bump", sf.bump as f64, 0.0, 2.0);
            cx.range(
                format!("{b}/roughness_variation"),
                "roughness_variation",
                sf.roughness_variation as f64,
                0.0,
                1.0,
            );
        }
        if let Some(b) = m.bands {
            cx.range(format!("{base}/bands"), "bands", b as f64, 2.0, 8.0);
            if m.resolve().shading != crate::Shading::Toon {
                cx.report.warn(
                    "bands_ignored",
                    format!("{base}/bands"),
                    "`bands` only affects `toon` shading",
                    format!("{{\"op\":\"add\",\"path\":\"{base}/shading\",\"value\":\"toon\"}}"),
                );
            }
        }
        if let Some(o) = m.outline {
            cx.range(
                format!("{base}/outline/width"),
                "stroke width",
                o.width as f64,
                0.0,
                1.0,
            );
        }
        if let Some(w) = &m.water {
            let r = [
                ("waves", "water waves", w.waves, 0.0, 2.0),
                ("scale", "water scale", w.scale, 0.01, 1e6),
                ("speed", "water speed", w.speed, 0.0, 20.0),
                ("reflect", "water reflect", w.reflect, 0.0, 1.0),
            ];
            for (k, what, v, lo, hi) in r {
                cx.range(format!("{base}/water/{k}"), what, v as f64, lo, hi);
            }
        }
        if let Some(c) = m.alpha_cutoff {
            cx.range(
                format!("{base}/alpha_cutoff"),
                "alpha cutoff",
                c as f64,
                0.0,
                1.0,
            );
        }
        for (field, map) in [
            ("map", &m.map),
            ("emissive_map", &m.emissive_map),
            ("occlusion_map", &m.occlusion_map),
            ("alpha_map", &m.alpha_map),
            ("normal_map", &m.normal_map),
            ("metallic_roughness_map", &m.metallic_roughness_map),
        ] {
            if let Some(map) = map {
                check_texture_map(cx, map, format!("{base}/{field}"));
            }
        }
        if let Some(s) = m.normal_scale {
            cx.range(
                format!("{base}/normal_scale"),
                "normal_scale",
                s as f64,
                0.0,
                10.0,
            );
        }
        if m.water.is_some() {
            for (field, set) in [
                ("normal_map", m.normal_map.is_some()),
                ("metallic_roughness_map", m.metallic_roughness_map.is_some()),
            ] {
                if set {
                    cx.report.warn(
                        "map_on_water",
                        format!("{base}/{field}"),
                        format!("`{field}` is not used on `water` materials"),
                        format!("{{\"op\":\"remove\",\"path\":\"{base}/{field}\"}}"),
                    );
                }
            }
        }
        if m.emissive_map.is_some() && m.emissive.is_none() && m.emissive_intensity.is_none() {
            cx.report.warn(
                "emissive_map_dark",
                format!("{base}/emissive_map"),
                "`emissive_map` is multiplied by `emissive`, which is black here",
                format!("{{\"op\":\"add\",\"path\":\"{base}/emissive\",\"value\":\"#ffffff\"}}"),
            );
        }
        if let Some(v) = m.emissive_intensity {
            cx.range(
                format!("{base}/emissive_intensity"),
                "emissive_intensity",
                v as f64,
                0.0,
                100.0,
            );
        }
        #[cfg(feature = "face")]
        if let Some(skin) = &m.skin {
            check_skin_material(cx, m, skin, &format!("{base}/skin"));
        }
        #[cfg(feature = "face")]
        check_face_layers(cx, m, &base);
        #[cfg(feature = "shader-graph-validate")]
        if let Some(graph) = &m.shader_graph {
            crate::shader_graph_compiler::validate_shader_graph_json(
                graph,
                &format!("{base}/shader_graph"),
                &mut cx.report,
            );
        }
        #[cfg(feature = "shader-graph-validate")]
        if let Some(raw) = &m.custom_shader {
            match crate::custom_shader::read_custom_shader(raw) {
                Ok(cs) => {
                    if let Err(msg) = crate::custom_shader::validate_custom_shader(&cs) {
                        cx.report.error(
                            "custom_shader_invalid",
                            format!("{base}/custom_shader"),
                            msg,
                            "assign the slot target (base, n, emissive, sg_t, opacity, disp)",
                        );
                    }
                }
                Err((path, msg)) => {
                    cx.report.error(
                        "custom_shader_invalid",
                        format!("{base}/custom_shader{path}"),
                        msg,
                        "use WGSL strings on displace, color, normal, emissive, transmission, alpha",
                    );
                }
            }
        }
        if cx.mode == Mode::Final
            && !cx
                .scene
                .nodes
                .values()
                .filter_map(|n| n.material())
                .any(|m| m == name || used_wet(m, name))
            && !asset_uses_material(cx.scene, name)
        {
            cx.report.warn(
                "unused",
                base,
                format!("material `{name}` is not used by any node"),
                "remove it or reference it from a mesh/text node via \"material\"",
            );
        }
    }
}

/// Whether `used` is a rain-darkened copy of material `name`.
fn used_wet(used: &str, name: &str) -> bool {
    #[cfg(feature = "film")]
    return crate::film::wet_source(used) == Some(name);
    #[cfg(not(feature = "film"))]
    return {
        let _ = (used, name);
        false
    };
}

/// A plain id: 1-64 chars of `[A-Za-z0-9_-]`, not starting with `$`.
fn plain_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        && !id.starts_with('$')
}

/// Node and track ids may also be generated ones, as written by
/// `motion-sdk expand`: plain ids joined by `.` (prefab copies, repeats,
/// chunks) or `#` (SVG parts), e.g. `city.lamp_2` or `pip#arm.rest`.
fn generated_id(id: &str) -> bool {
    id.len() <= 255 && id.split(['.', '#']).all(plain_id)
}

fn check_id(cx: &mut Ctx, id: &str, path: &str, what: &str) {
    let ok = if matches!(what, "node" | "track") {
        generated_id(id)
    } else {
        plain_id(id)
    };
    if !ok {
        let fixed: String = id
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                    c
                } else {
                    '_'
                }
            })
            .take(64)
            .collect();
        let fixed = if fixed.is_empty() {
            format!("{what}_1")
        } else {
            fixed
        };
        cx.report.error(
            "invalid_id",
            path.to_string(),
            format!("{what} id `{id}` must be 1-64 chars of [A-Za-z0-9_-] (ids are used in JSON Pointer paths){}", if matches!(what, "node" | "track") { "; expanded scenes may join such ids with `.` or `#`" } else { "" }),
            format!("rename it to `{fixed}`"),
        );
    }
}

fn check_textures(cx: &mut Ctx) {
    for (name, t) in &cx.scene.textures.clone() {
        let base = pointer(["textures", name]);
        check_id(cx, name, &base, "texture");
        let src = t.src.trim();
        #[cfg(feature = "authoring")]
        if let Some(g) = crate::Gradient::parse(src) {
            if let Err(why) = g {
                cx.report.error(
                    "invalid_gradient",
                    format!("{base}/src"),
                    format!("texture `{name}`: {why}"),
                    "write it like CSS: linear-gradient(90deg, #0a84ff, #ffffff00 80%) or radial-gradient(at 50% 50%, #fff, #0a84ff)",
                );
            }
            continue;
        }
        #[cfg(feature = "authoring")]
        if let Some(p) = crate::Pattern::parse(src) {
            if let Err(why) = p {
                cx.report.error(
                    "invalid_pattern",
                    format!("{base}/src"),
                    format!("texture `{name}`: {why}"),
                    "write it as paper(0.2), watercolor(0.35) or bristle(0.5), with an optional seed: paper(0.2, 7)",
                );
            }
            continue;
        }
        let problem = if let Some(rest) = src.strip_prefix("data:") {
            let (head, data) = rest.split_once(',').unwrap_or((rest, ""));
            if !head.starts_with("image/") || !head.ends_with(";base64") {
                Some("a data URI must be `data:image/png;base64,...` (or image/jpeg)")
            } else if data.is_empty() {
                Some("the data URI has no image data after the comma")
            } else {
                None
            }
        } else if src.is_empty() {
            Some("`src` is empty")
        } else if src.contains("://") && !src.starts_with("https://") && !src.starts_with("http://")
        {
            Some("only https:// URLs, data URIs and relative file paths load")
        } else {
            None
        };
        if let Some(why) = problem {
            cx.report.error(
                "invalid_texture",
                format!("{base}/src"),
                format!("texture `{name}`: {why}"),
                "embed a PNG or JPEG as data:image/png;base64,<data>, or give a path next to the scene",
            );
        }
    }
}

fn check_texture_map(cx: &mut Ctx, map: &crate::TextureMap, base: String) {
    for (i, r) in map.repeat.iter().enumerate() {
        if !r.is_finite() || *r == 0.0 {
            cx.report.error(
                "invalid_value",
                format!("{base}/repeat/{i}"),
                "repeat must be a finite, non-zero tile count",
                "use 1 for one copy of the image across the surface",
            );
        }
    }
    if let Some(fb) = &map.flipbook {
        let b = format!("{base}/flipbook");
        cx.range(
            format!("{b}/columns"),
            "flipbook columns",
            fb.columns as f64,
            1.0,
            64.0,
        );
        cx.range(
            format!("{b}/rows"),
            "flipbook rows",
            fb.rows as f64,
            1.0,
            64.0,
        );
        let cells = fb.columns.clamp(1, 64) * fb.rows.clamp(1, 64);
        if let Some(n) = fb.frames {
            cx.range(
                format!("{b}/frames"),
                "flipbook frames",
                n as f64,
                1.0,
                cells as f64,
            );
        }
        cx.range(
            format!("{b}/fps"),
            "flipbook fps",
            fb.fps as f64,
            0.0,
            240.0,
        );
        if !(fb.frame.is_finite() && fb.frame >= 0.0) {
            cx.report.error(
                "out_of_range",
                format!("{b}/frame"),
                format!("flipbook frame must be 0 or more (got {})", fb.frame),
                format!("{{\"op\":\"replace\",\"path\":\"{b}/frame\",\"value\":0}}"),
            );
        }
    }
    if cx.scene.textures.contains_key(&map.texture) {
        return;
    }
    let fix = match did_you_mean(&map.texture, cx.scene.textures.keys().map(String::as_str)) {
        Some(s) => format!("did you mean texture `{s}`?"),
        None => format!(
            "define it: {{\"op\":\"add\",\"path\":\"/textures/{}\",\"value\":{{\"src\":\"data:image/png;base64,...\"}}}}",
            escape_pointer(&map.texture)
        ),
    };
    cx.dangling(
        format!("{base}/texture"),
        format!(
            "texture `{}` is not defined (the plain colour is used meanwhile)",
            map.texture
        ),
        fix,
    );
}

fn check_skin(cx: &mut Ctx, id: &str, skin: &crate::Skin, base: String) {
    cx.range(
        format!("{base}/bones"),
        "bone count",
        skin.bones.len() as f64,
        1.0,
        64.0,
    );
    for (i, b) in skin.bones.iter().enumerate() {
        if b == id {
            cx.report.error(
                "out_of_range",
                format!("{base}/bones/{i}"),
                "a mesh can't be its own bone",
                "add bone nodes (e.g. a chain of empty nodes) and list those",
            );
        } else if !cx.scene.nodes.contains_key(b) {
            let fix = match did_you_mean(b, cx.scene.nodes.keys().map(String::as_str)) {
                Some(s) => format!("did you mean node `{s}`?"),
                None => "add a node with that id to act as the bone".into(),
            };
            cx.dangling(
                format!("{base}/bones/{i}"),
                format!("bone `{b}` is not a node (the mesh draws unbent)"),
                fix,
            );
        }
    }
}

/// `ik`, `constrain` and `plant` on a node.
#[cfg(feature = "authoring")]
fn check_rig(cx: &mut Ctx, id: &str, node: &Node, base: &str) {
    let scene = cx.scene;
    let ups = scene.ancestors(id);
    // A node that must exist and must not move with `root` (or be `id`).
    let goal = |cx: &mut Ctx, r: &str, path: String, what: &str, root: Option<&str>| {
        if !scene.nodes.contains_key(r) {
            let fix = cx.suggest_node(r);
            cx.dangling(path, format!("{what} `{r}` is not a node"), fix);
            return;
        }
        let moves = root.is_some_and(|root| r == root || scene.ancestors(r).contains(&root));
        if r == id || moves {
            cx.report.error(
                "rig_bad_target",
                path,
                format!("{what} `{r}` moves with `{id}`, so it could never be reached"),
                "use a separate goal node that is not a child of the chain (a root-level empty node keyed on the timeline)",
            );
        }
    };
    if let Some(ik) = &node.ik {
        let b = format!("{base}/ik");
        let chain = ik.chain.max(1) as usize;
        if chain > ups.len() {
            cx.report.error(
                "ik_chain_too_long",
                format!("{b}/chain"),
                match ups.len() {
                    0 => format!("`ik.chain` is {chain}, but `{id}` has no parent bones to turn"),
                    1 => {
                        format!("`ik.chain` is {chain}, but `{id}` has only 1 parent bone above it")
                    }
                    n => format!(
                        "`ik.chain` is {chain}, but `{id}` has only {n} parent bones above it"
                    ),
                },
                match ups.len() {
                    0 => format!("{{\"op\":\"remove\",\"path\":\"{b}\"}}"),
                    n => format!("{{\"op\":\"replace\",\"path\":\"{b}/chain\",\"value\":{n}}}"),
                },
            );
        }
        let root = ups.get(chain.min(ups.len()).saturating_sub(1)).copied();
        goal(cx, &ik.target, format!("{b}/target"), "IK target", root);
        if let Some(p) = &ik.pole {
            goal(cx, p, format!("{b}/pole"), "IK pole", root);
        }
        cx.range(format!("{b}/mix"), "ik mix", ik.mix as f64, 0.0, 1.0);
        cx.range(format!("{b}/soft"), "ik soft", ik.soft as f64, 0.0, 0.5);
        cx.range(format!("{b}/chain"), "ik chain", ik.chain as f64, 1.0, 16.0);
        cx.range(
            format!("{b}/iterations"),
            "ik iterations",
            ik.iterations as f64,
            1.0,
            64.0,
        );
    }
    for (k, c) in node.constrain.iter().enumerate() {
        let b = format!("{base}/constrain/{k}");
        let influence = match c {
            crate::Constraint::Attach(a) => {
                goal(
                    cx,
                    &a.to,
                    format!("{b}/attach/to"),
                    "attach target",
                    Some(id),
                );
                (format!("{b}/attach/influence"), a.influence)
            }
            crate::Constraint::Aim(a) => {
                goal(cx, &a.at, format!("{b}/aim/at"), "aim target", Some(id));
                (format!("{b}/aim/influence"), a.influence)
            }
            crate::Constraint::LookAt(a) => {
                goal(
                    cx,
                    &a.at,
                    format!("{b}/look_at/at"),
                    "look_at target",
                    Some(id),
                );
                let u = a.up;
                if !(u.iter().all(|c| c.is_finite()) && u.iter().any(|c| *c != 0.0)) {
                    cx.report.error(
                        "out_of_range",
                        format!("{b}/look_at/up"),
                        "look_at up must be a non-zero direction",
                        format!("{{\"op\":\"replace\",\"path\":\"{b}/look_at/up\",\"value\":[0, 1, 0]}}"),
                    );
                }
                (format!("{b}/look_at/influence"), a.influence)
            }
            crate::Constraint::Limit(l) => {
                let [lo, hi] = l.rotation;
                if !(lo.is_finite() && hi.is_finite() && lo <= hi) {
                    cx.report.error(
                        "out_of_range",
                        format!("{b}/limit/rotation"),
                        format!("limit rotation [{lo}, {hi}] must be [min, max] degrees with min <= max"),
                        format!("{{\"op\":\"replace\",\"path\":\"{b}/limit/rotation\",\"value\":[{}, {}]}}", lo.min(hi), lo.max(hi)),
                    );
                }
                (format!("{b}/limit/influence"), l.influence)
            }
        };
        cx.range(
            influence.0,
            "constraint influence",
            influence.1 as f64,
            0.0,
            1.0,
        );
    }
    if !node.plant.is_empty() {
        if node.parent.is_some() {
            cx.report.error(
                "plant_not_root",
                format!("{base}/plant"),
                format!("`{id}` has a parent, so holding its keyed position would not hold it still in the world"),
                format!("{{\"op\":\"remove\",\"path\":\"{base}/parent\"}}"),
            );
        }
        for (k, w) in node.plant.iter().enumerate() {
            if !(w[0].is_finite() && w[1].is_finite() && 0.0 <= w[0] && w[0] <= w[1]) {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/plant/{k}"),
                    format!(
                        "plant window [{}, {}] must be [start, end] seconds with 0 <= start <= end",
                        w[0], w[1]
                    ),
                    "write each window as [start, end], e.g. [0, 0.4]",
                );
            }
        }
    }
}

#[cfg(feature = "svg")]
fn draws_svg(node: &crate::Node) -> bool {
    node.svg.is_some()
}
#[cfg(not(feature = "svg"))]
fn draws_svg(_: &crate::Node) -> bool {
    false
}

#[cfg(feature = "html")]
fn draws_html(node: &crate::Node) -> bool {
    node.html.is_some()
}
#[cfg(not(feature = "html"))]
fn draws_html(_: &crate::Node) -> bool {
    false
}

fn check_body(cx: &mut Ctx, node: &crate::Node, b: &crate::Body, base: String) {
    cx.positive(format!("{base}/mass"), "mass", b.mass as f64);
    cx.range(
        format!("{base}/bounce"),
        "bounce",
        b.bounce as f64,
        0.0,
        1.0,
    );
    cx.range(
        format!("{base}/friction"),
        "friction",
        b.friction as f64,
        0.0,
        10.0,
    );
    cx.range(format!("{base}/start"), "start", b.start, 0.0, 1e6);
    cx.range(
        format!("{base}/buoyancy"),
        "buoyancy",
        b.buoyancy as f64,
        0.0,
        10.0,
    );
    if let Some(shape) = &b.shape {
        check_body_shape(cx, shape, format!("{base}/shape"));
    }
    if let Some(collider) = b.collider {
        if collider == crate::Collider::Mesh && b.body_type != crate::BodyType::Static {
            cx.report.error(
                "mesh_collider_not_static",
                format!("{base}/collider"),
                "`collider: \"mesh\"` is only supported on `static` bodies",
                format!(
                    "make it static: {{\"op\":\"add\",\"path\":\"{base}/type\",\"value\":\"static\"}} or use {{\"op\":\"replace\",\"path\":\"{base}/collider\",\"value\":\"convex\"}}"
                ),
            );
        }
        if node.mesh.is_none() {
            cx.report.error(
                "body_collider_without_mesh",
                format!("{base}/collider"),
                "`body.collider` requires a `mesh` on the same node",
                format!("{{\"op\":\"remove\",\"path\":\"{base}/collider\"}}"),
            );
        }
        if b.shape.is_some() {
            cx.report.error(
                "body_shape_and_collider",
                format!("{base}/collider"),
                "set either `body.shape` or `body.collider`, not both",
                format!("{{\"op\":\"remove\",\"path\":\"{base}/shape\"}}"),
            );
        }
    }
}

/// A `body.shape` or path `collider`: positive extents.
fn check_body_shape(cx: &mut Ctx, shape: &crate::BodyShape, base: String) {
    match *shape {
        crate::BodyShape::Sphere { radius } => {
            cx.positive(format!("{base}/sphere/radius"), "radius", radius as f64)
        }
        crate::BodyShape::Box { size } => cx.positive(
            format!("{base}/box/size"),
            "box size",
            size.iter().copied().fold(f32::INFINITY, f32::min) as f64,
        ),
        crate::BodyShape::Capsule { radius, length } => {
            cx.positive(
                format!("{base}/capsule/radius"),
                "capsule radius",
                radius as f64,
            );
            cx.range(
                format!("{base}/capsule/length"),
                "capsule length",
                length as f64,
                0.0,
                1e4,
            );
        }
    }
}

fn check_flood(cx: &mut Ctx, f: &crate::Flood, base: String) {
    for (k, v) in f.size.iter().enumerate() {
        cx.range(
            format!("{base}/size/{k}"),
            "flood size",
            *v as f64,
            0.1,
            1e4,
        );
    }
    cx.range(
        format!("{base}/cells"),
        "flood cells",
        f.cells as f64,
        8.0,
        160.0,
    );
    if let Some(l) = f.level {
        cx.range(format!("{base}/level"), "flood level", l as f64, 0.0, 1e3);
    }
    for (i, b) in f.fill.iter().enumerate() {
        let p = format!("{base}/fill/{i}");
        cx.range(
            format!("{p}/height"),
            "fill height",
            b.height as f64,
            0.0,
            1e3,
        );
        for k in 0..2 {
            if b.from[k] >= b.to[k] {
                cx.report.error(
                    "fill_empty",
                    format!("{p}/to/{k}"),
                    "a fill block needs `to` past `from` on both axes",
                    "swap the corners or widen the block",
                );
            }
        }
    }
    for (i, src) in f.sources.iter().enumerate() {
        let p = format!("{base}/sources/{i}");
        cx.positive(format!("{p}/radius"), "source radius", src.radius as f64);
        cx.range(
            format!("{p}/rate"),
            "source rate",
            src.rate as f64,
            0.0,
            1e4,
        );
        cx.range(format!("{p}/start"), "source start", src.start, 0.0, 1e6);
        if let Some(d) = src.duration {
            cx.range(format!("{p}/duration"), "source duration", d, 0.0, 1e6);
        }
    }
    if let Some(m) = &f.material {
        check_material_ref(cx, m, format!("{base}/material"));
    }
}

fn check_cloth(cx: &mut Ctx, c: &crate::Cloth, base: String) {
    for (k, v) in c.size.iter().enumerate() {
        cx.range(
            format!("{base}/size/{k}"),
            "cloth size",
            *v as f64,
            0.05,
            1e3,
        );
    }
    for (k, v) in c.segments.iter().enumerate() {
        cx.range(
            format!("{base}/segments/{k}"),
            "cloth segments",
            *v as f64,
            2.0,
            64.0,
        );
    }
    if let Some(m) = c.mass {
        cx.positive(format!("{base}/mass"), "cloth mass", m as f64);
    }
    if let Some(s) = c.stretch {
        cx.range(
            format!("{base}/stretch"),
            "cloth stretch",
            s as f64,
            0.0,
            10.0,
        );
    }
    if let Some(s) = c.weft_stretch {
        cx.range(
            format!("{base}/weft_stretch"),
            "cloth weft_stretch",
            s as f64,
            0.0,
            10.0,
        );
    }
    if let Some(b) = c.bend {
        cx.range(format!("{base}/bend"), "cloth bend", b as f64, 0.0, 10.0);
    }
    if let Some(d) = c.damping {
        cx.range(
            format!("{base}/damping"),
            "cloth damping",
            d as f64,
            0.0,
            1.0,
        );
    }
    if let Some(d) = c.drag {
        cx.range(format!("{base}/drag"), "cloth drag", d as f64, 0.0, 10.0);
    }
    cx.range(
        format!("{base}/thickness"),
        "cloth thickness",
        c.thickness as f64,
        0.001,
        1.0,
    );
    cx.range(
        format!("{base}/substeps"),
        "cloth substeps",
        c.substeps as f64,
        1.0,
        20.0,
    );
    cx.range(format!("{base}/start"), "cloth start", c.start, 0.0, 1e6);
    if let Some(w) = &c.wind {
        cx.range(
            format!("{base}/wind/strength"),
            "wind strength",
            w.strength as f64,
            0.0,
            200.0,
        );
        cx.range(
            format!("{base}/wind/turbulence"),
            "wind turbulence",
            w.turbulence as f64,
            0.0,
            10.0,
        );
        let len2 = w.direction[0] * w.direction[0]
            + w.direction[1] * w.direction[1]
            + w.direction[2] * w.direction[2];
        if w.strength > 0.0 && len2 < 1e-8 {
            cx.report.error(
                "wind_direction_zero",
                format!("{base}/wind/direction"),
                "wind direction must be non-zero when wind strength > 0",
                format!(
                    "{{\"op\":\"replace\",\"path\":\"{base}/wind/direction\",\"value\":[1,0,0]}}"
                ),
            );
        }
    }
    for (i, pin) in c.pins.iter().enumerate() {
        let p = format!("{base}/pins/{i}");
        if pin.edge.is_none() && pin.uv.is_none() {
            cx.report.error(
                "cloth_pin_empty",
                p.clone(),
                "a cloth pin needs either `edge` or `uv`",
                format!("{{\"op\":\"add\",\"path\":\"{p}/edge\",\"value\":\"top_edge\"}}"),
            );
        }
        if let Some(uv) = pin.uv {
            for (k, v) in uv.iter().enumerate() {
                cx.range(format!("{p}/uv/{k}"), "pin uv", *v as f64, 0.0, 1.0);
            }
        }
        if let Some(target) = &pin.node {
            if !cx.scene.nodes.contains_key(target) {
                let fix = match did_you_mean(target, cx.scene.nodes.keys().map(String::as_str)) {
                    Some(s) => format!("did you mean node `{s}`?"),
                    None => format!(
                        "define node `{target}` under `/nodes/{}` or remove `node`",
                        escape_pointer(target)
                    ),
                };
                cx.dangling(
                    format!("{p}/node"),
                    format!("cloth pin references unknown node `{target}`"),
                    fix,
                );
            }
        }
    }
    if let Some(m) = &c.material {
        check_material_ref(cx, m, format!("{base}/material"));
    }
}

#[cfg(feature = "authoring")]
fn check_joint(cx: &mut Ctx, id: &str, node: &crate::Node, j: &crate::Joint, base: String) {
    let node_path = format!("/nodes/{}", escape_pointer(id));
    if node.body.is_none() {
        cx.report.error(
            "joint_needs_body",
            base.clone(),
            format!("node `{id}` has a `joint` but no `body`"),
            format!("{{\"op\":\"add\",\"path\":\"{node_path}/body\",\"value\":{{\"type\":\"dynamic\"}}}}"),
        );
    }
    if j.parent == id {
        cx.report.error(
            "joint_self_parent",
            format!("{base}/parent"),
            format!("joint on `{id}` cannot attach to itself"),
            format!("{{\"op\":\"remove\",\"path\":\"{base}\"}}"),
        );
    } else if let Some(parent_node) = cx.scene.nodes.get(&j.parent) {
        if parent_node.body.is_none() {
            let parent_path = format!("/nodes/{}", escape_pointer(&j.parent));
            cx.report.error(
                "joint_parent_needs_body",
                format!("{base}/parent"),
                format!("joint parent `{}` must also have a `body`", j.parent),
                format!(
                    "{{\"op\":\"add\",\"path\":\"{parent_path}/body\",\"value\":{{\"type\":\"kinematic\"}}}}"
                ),
            );
        }
        // Detect joint parent cycles.
        let mut cur = parent_node.joint.as_ref().map(|pj| pj.parent.as_str());
        let mut hops = 0usize;
        while let Some(next) = cur {
            if next == id {
                cx.report.error(
                    "joint_cycle",
                    format!("{base}/parent"),
                    format!("joint chain through `{id}` forms a cycle"),
                    format!("{{\"op\":\"remove\",\"path\":\"{base}\"}}"),
                );
                break;
            }
            hops += 1;
            if hops > cx.scene.nodes.len() {
                break;
            }
            cur = cx
                .scene
                .nodes
                .get(next)
                .and_then(|n| n.joint.as_ref())
                .map(|pj| pj.parent.as_str());
        }
    } else {
        let fix = match did_you_mean(&j.parent, cx.scene.nodes.keys().map(String::as_str)) {
            Some(s) => format!("did you mean node `{s}`?"),
            None => format!(
                "define parent node `{}` with a `body` under `/nodes/{}`",
                j.parent,
                escape_pointer(&j.parent)
            ),
        };
        cx.dangling(
            format!("{base}/parent"),
            format!("joint references unknown parent node `{}`", j.parent),
            fix,
        );
    }

    let axis_len2 = j.axis[0] * j.axis[0] + j.axis[1] * j.axis[1] + j.axis[2] * j.axis[2];
    if axis_len2 < 1e-8 {
        cx.report.error(
            "joint_axis_zero",
            format!("{base}/axis"),
            "joint `axis` must be a non-zero vector",
            format!("{{\"op\":\"replace\",\"path\":\"{base}/axis\",\"value\":[1,0,0]}}"),
        );
    }
    if j.kind == crate::JointKind::Universal {
        let a2_len2 = j.axis2[0] * j.axis2[0] + j.axis2[1] * j.axis2[1] + j.axis2[2] * j.axis2[2];
        if a2_len2 < 1e-8 {
            cx.report.error(
                "joint_axis_zero",
                format!("{base}/axis2"),
                "universal joint `axis2` must be a non-zero vector",
                format!("{{\"op\":\"replace\",\"path\":\"{base}/axis2\",\"value\":[0,0,1]}}"),
            );
        }
    }
    if let Some([lo, hi]) = j.limits {
        cx.range(
            format!("{base}/limits/0"),
            "joint limit min",
            lo as f64,
            -360.0,
            360.0,
        );
        cx.range(
            format!("{base}/limits/1"),
            "joint limit max",
            hi as f64,
            -360.0,
            360.0,
        );
        if lo > hi {
            cx.report.error(
                "joint_limits_inverted",
                format!("{base}/limits"),
                format!("joint `limits` min ({lo}) must be <= max ({hi})"),
                format!("{{\"op\":\"replace\",\"path\":\"{base}/limits\",\"value\":[{hi},{lo}]}}"),
            );
        }
    }
    if let Some([lo, hi]) = j.limits2 {
        cx.range(
            format!("{base}/limits2/0"),
            "joint limit2 min",
            lo as f64,
            -360.0,
            360.0,
        );
        cx.range(
            format!("{base}/limits2/1"),
            "joint limit2 max",
            hi as f64,
            -360.0,
            360.0,
        );
        if lo > hi {
            cx.report.error(
                "joint_limits_inverted",
                format!("{base}/limits2"),
                format!("joint `limits2` min ({lo}) must be <= max ({hi})"),
                format!("{{\"op\":\"replace\",\"path\":\"{base}/limits2\",\"value\":[{hi},{lo}]}}"),
            );
        }
    }
    cx.range(
        format!("{base}/stiffness"),
        "joint stiffness",
        j.stiffness as f64,
        0.0,
        1e5,
    );
    cx.range(
        format!("{base}/damping"),
        "joint damping",
        j.damping as f64,
        0.0,
        100.0,
    );
    if let Some(target) = j.target {
        cx.range(
            format!("{base}/target"),
            "joint target",
            target as f64,
            -360.0,
            360.0,
        );
    }
    if let Some(couple) = &j.couple {
        cx.range(
            format!("{base}/couple/ratio"),
            "joint couple ratio",
            couple.ratio as f64,
            -4.0,
            4.0,
        );
        if couple.from == id {
            cx.report.error(
                "joint_couple_self",
                format!("{base}/couple/from"),
                format!("joint on `{id}` cannot couple to itself"),
                format!("{{\"op\":\"remove\",\"path\":\"{base}/couple\"}}"),
            );
        } else if let Some(src) = cx.scene.nodes.get(&couple.from) {
            if src.joint.is_none() {
                cx.report.error(
                    "joint_couple_no_joint",
                    format!("{base}/couple/from"),
                    format!(
                        "coupled source node `{}` does not have a `joint`",
                        couple.from
                    ),
                    format!("add a `joint` to `{}` or remove `couple`", couple.from),
                );
            }
        } else {
            let fix = match did_you_mean(&couple.from, cx.scene.nodes.keys().map(String::as_str)) {
                Some(s) => format!("did you mean node `{s}`?"),
                None => format!(
                    "reference an existing joint node in `couple.from` or remove `{base}/couple`"
                ),
            };
            cx.dangling(
                format!("{base}/couple/from"),
                format!("joint couple references unknown node `{}`", couple.from),
                fix,
            );
        }
    }
}

#[cfg(feature = "authoring")]
fn check_soft(cx: &mut Ctx, s: &crate::SoftTissue, base: String) {
    if let Some(c) = s.compliance {
        cx.range(
            format!("{base}/compliance"),
            "soft compliance",
            c as f64,
            0.0,
            10.0,
        );
    }
    if let Some(d) = s.damping {
        cx.range(
            format!("{base}/damping"),
            "soft damping",
            d as f64,
            0.0,
            1.0,
        );
    }
    if let Some(t) = s.thickness {
        cx.range(
            format!("{base}/thickness"),
            "soft thickness",
            t as f64,
            0.001,
            2.0,
        );
    }
    if let Some(b) = s.bulge {
        cx.range(format!("{base}/bulge"), "soft bulge", b as f64, 0.0, 1.0);
    }
    cx.range(
        format!("{base}/segments"),
        "soft segments",
        s.segments as f64,
        8.0,
        32.0,
    );
    cx.range(
        format!("{base}/substeps"),
        "soft substeps",
        s.substeps as f64,
        1.0,
        16.0,
    );
    if let Some(m) = &s.material {
        check_material_ref(cx, m, format!("{base}/material"));
    }
}

#[cfg(feature = "humanoid")]
fn check_library_clip(cx: &mut Ctx, clip: &str, path: String) {
    use crate::humanoid::{LIBRARY_CLIPS, LIBRARY_PREFIX};
    let Some(name) = clip.strip_prefix(LIBRARY_PREFIX) else {
        return;
    };
    if LIBRARY_CLIPS.contains(&name) {
        return;
    }
    let fix = match did_you_mean(name, LIBRARY_CLIPS.iter().copied()) {
        Some(s) => format!("did you mean \"{LIBRARY_PREFIX}{s}\"? {{\"op\":\"replace\",\"path\":\"{path}\",\"value\":\"{LIBRARY_PREFIX}{s}\"}}"),
        None => format!("use one of: {LIBRARY_PREFIX}{}", LIBRARY_CLIPS.join(", library:")),
    };
    cx.report.error(
        "unknown_library_clip",
        path,
        format!("the animation library has no clip `{name}`"),
        fix,
    );
}

fn check_material_ref(cx: &mut Ctx, r: &str, path: String) {
    if let Some(preset) = r.strip_prefix(PRESET_REF_PREFIX) {
        if MaterialPreset::from_name(preset).is_none() {
            let names = MaterialPreset::ALL.map(MaterialPreset::name);
            let fix = match did_you_mean(preset, names) {
                Some(s) => format!("did you mean \"preset:{s}\"?"),
                None => format!(
                    "use one of: {}",
                    names.map(|n| format!("preset:{n}")).join(", ")
                ),
            };
            cx.report.error(
                "unknown_preset",
                path,
                format!("unknown material preset `{preset}`"),
                fix,
            );
        }
        return;
    }
    if cx.scene.materials.contains_key(r) {
        return;
    }
    #[cfg(feature = "assets")]
    if library_material(cx, r, &path) {
        return;
    }
    let fix = if MaterialPreset::from_name(r).is_some() {
        format!("to use the built-in preset write \"preset:{r}\", or define it: {{\"op\":\"add\",\"path\":\"/materials/{r}\",\"value\":{{\"preset\":\"{r}\"}}}}")
    } else if let Some(s) = did_you_mean(r, cx.scene.materials.keys().map(String::as_str)) {
        format!("did you mean material `{s}`?")
    } else {
        format!("define it: {{\"op\":\"add\",\"path\":\"/materials/{}\",\"value\":{{\"preset\":\"glossy_plastic\"}}}}", escape_pointer(r))
    };
    cx.dangling(
        path,
        format!("material `{r}` is not defined (the default material is used meanwhile)"),
        fix,
    );
}

#[cfg(feature = "splat")]
fn check_splats(cx: &mut Ctx, sp: &crate::Splats, base: &str) {
    use crate::SplatSdf;
    cx.range(
        format!("{base}/spacing"),
        "spacing",
        sp.spacing as f64,
        0.01,
        2.0,
    );
    cx.range(
        format!("{base}/falloff"),
        "falloff",
        sp.falloff as f64,
        0.0,
        1.0,
    );
    cx.range(
        format!("{base}/scale"),
        "scale",
        sp.scale as f64,
        0.05,
        20.0,
    );
    cx.range(
        format!("{base}/opacity"),
        "opacity",
        sp.opacity as f64,
        0.0,
        1.0,
    );
    cx.range(
        format!("{base}/exposure"),
        "exposure",
        sp.exposure as f64,
        -4.0,
        4.0,
    );
    cx.range(
        format!("{base}/saturation"),
        "saturation",
        sp.saturation as f64,
        0.0,
        2.0,
    );
    if sp.shapes.is_empty() && sp.meshes.is_empty() && sp.src.is_none() {
        cx.report.error(
            "out_of_range",
            base.to_string(),
            "splats need `shapes` (signed-distance shapes), `meshes` (glTF) or a `src` (.ply or .splat)",
            format!(
                "{{\"op\":\"add\",\"path\":\"{base}/shapes\",\"value\":[{{\"shape\":{{\"sphere\":{{\"radius\":1}}}}}}]}}"
            ),
        );
    }
    if sp.shapes.len() > 512 {
        cx.report.error(
            "out_of_range",
            format!("{base}/shapes"),
            format!(
                "{} shapes; at most 512 (merge repeated ones)",
                sp.shapes.len()
            ),
            format!("{{\"op\":\"remove\",\"path\":\"{base}/shapes/512\"}}"),
        );
    }
    if sp.meshes.len() > 64 {
        cx.report.error(
            "out_of_range",
            format!("{base}/meshes"),
            format!(
                "{} meshes; at most 64 (merge parts into one model)",
                sp.meshes.len()
            ),
            format!("{{\"op\":\"remove\",\"path\":\"{base}/meshes/64\"}}"),
        );
    }
    for (i, m) in sp.meshes.iter().enumerate() {
        let mb = format!("{base}/meshes/{i}");
        cx.range(
            format!("{mb}/scale"),
            "scale",
            m.scale as f64,
            0.001,
            1000.0,
        );
        if let Some(h) = m.spacing {
            cx.range(format!("{mb}/spacing"), "spacing", h as f64, 0.01, 2.0);
        }
        if let Some(f) = m.fit {
            cx.range(format!("{mb}/fit"), "fit", f as f64, 0.001, 1000.0);
        }
        if let Some(a) = &m.animation {
            cx.range(
                format!("{mb}/animation/speed"),
                "animation speed",
                a.speed as f64,
                -100.0,
                100.0,
            );
        }
        for (name, part) in &m.parts {
            let pb = format!("{mb}/parts/{name}");
            cx.range(format!("{pb}/noise"), "noise", part.noise as f64, 0.0, 1.0);
            cx.range(
                format!("{pb}/noise_scale"),
                "noise_scale",
                part.noise_scale as f64,
                0.01,
                100.0,
            );
        }
    }
    for (i, s) in sp.shapes.iter().enumerate() {
        let sb = format!("{base}/shapes/{i}");
        cx.range(format!("{sb}/blend"), "blend", s.blend as f64, 0.0, 4.0);
        cx.range(format!("{sb}/noise"), "noise", s.noise as f64, 0.0, 1.0);
        cx.range(
            format!("{sb}/noise_scale"),
            "noise_scale",
            s.noise_scale as f64,
            0.01,
            100.0,
        );
        let (path, dims): (&str, Vec<f32>) = match &s.shape {
            SplatSdf::Sphere { radius } => ("sphere/radius", vec![*radius]),
            SplatSdf::Box { size, .. } => ("box/size", size.to_vec()),
            SplatSdf::Cylinder { radius, height, .. } => {
                ("cylinder/radius", vec![*radius, *height])
            }
            SplatSdf::Capsule { radius, length } => ("capsule/radius", vec![*radius, *length]),
            SplatSdf::Ellipsoid { radii } => ("ellipsoid/radii", radii.to_vec()),
        };
        if dims.iter().any(|d| d.is_nan() || *d <= 0.0) {
            cx.report.error(
                "out_of_range",
                format!("{sb}/shape/{path}"),
                "shape sizes must be greater than 0",
                format!(
                    "{{\"op\":\"replace\",\"path\":\"{sb}/shape/{path}\",\"value\":{}}}",
                    if dims.len() == 3 { "[1,1,1]" } else { "1" }
                ),
            );
        }
    }
    if let Some(l) = &sp.light {
        cx.range(
            format!("{base}/light/sun_intensity"),
            "sun_intensity",
            l.sun_intensity as f64,
            0.0,
            16.0,
        );
        for (i, lamp) in l.lamps.iter().enumerate() {
            cx.range(
                format!("{base}/light/lamps/{i}/radius"),
                "radius",
                lamp.radius as f64,
                0.05,
                100.0,
            );
            cx.range(
                format!("{base}/light/lamps/{i}/intensity"),
                "intensity",
                lamp.intensity as f64,
                0.0,
                64.0,
            );
        }
    }
}

/// `materials/<name>` names a textured material in the asset library,
/// added when the scene's assets are resolved; true when `r` is one
/// (malformed names are reported).
#[cfg(feature = "assets")]
fn library_material(cx: &mut Ctx, r: &str, path: &str) -> bool {
    if !r.starts_with("materials/") {
        return false;
    }
    if let Some(fixed) = crate::asset_id_fix(r) {
        cx.report.error(
            "invalid_asset_id",
            path.to_string(),
            format!("library material `{r}` must be `materials/<name>` in lowercase letters, digits and dashes"),
            format!("{{\"op\":\"replace\",\"path\":\"{path}\",\"value\":\"{fixed}\"}} (or find the name with `motion-sdk assets search --category materials`)"),
        );
    }
    true
}

/// An `asset` reference: a well-formed id, on a node with no content of
/// its own (the asset's parts become its children), and mapped materials
/// that exist.
#[cfg(feature = "assets")]
fn asset_uses_material(scene: &Scene, name: &str) -> bool {
    scene.nodes.values().any(|n| {
        matches!(&n.asset, Some(crate::AssetRef::Use(u)) if u.materials.values().any(|m| m == name))
    })
}

#[cfg(not(feature = "assets"))]
fn asset_uses_material(_: &Scene, _: &str) -> bool {
    false
}

#[cfg(feature = "assets")]
fn check_asset(cx: &mut Ctx, node: &Node, a: &crate::AssetRef, base: &str) {
    let id_path = match a {
        crate::AssetRef::Id(_) => format!("{base}/asset"),
        crate::AssetRef::Use(_) => format!("{base}/asset/id"),
    };
    if let Some(fixed) = crate::asset_id_fix(a.id()) {
        cx.report.error(
            "invalid_asset_id",
            id_path.clone(),
            format!(
                "asset id `{}` must be `<category>/<name>` in lowercase letters, digits and dashes",
                a.id()
            ),
            format!("{{\"op\":\"replace\",\"path\":\"{id_path}\",\"value\":\"{fixed}\"}} (or find the id with `motion-sdk assets search`)"),
        );
    }
    if node.content_count() > 0 || node.use_prefab.is_some() {
        cx.report.error(
            "asset_with_content",
            format!("{base}/asset"),
            "a node with an `asset` gets the asset's parts as children, so it cannot also have `mesh`, `text`, `particles`, `splats` or `use`",
            "move the asset to a child node with \"parent\": \"<this id>\", or remove the other content",
        );
    }
    if let crate::AssetRef::Use(u) = a {
        for (slot, m) in &u.materials {
            check_material_ref(
                cx,
                m,
                format!("{base}/asset/materials/{}", escape_pointer(slot)),
            );
        }
    }
}

fn check_nodes(cx: &mut Ctx) {
    let scene = cx.scene;
    for (id, node) in &scene.nodes {
        let base = pointer(["nodes", id]);
        if !cx.origins.contains_key(id) {
            check_id(cx, id, &base, "node");
        }
        if node.content_count() > 1 {
            cx.report.error(
                "multiple_content",
                base.clone(),
                "a node can carry only one of `mesh`, `text`, `particles`",
                "keep one and move the others into child nodes with \"parent\": \"<this id>\"",
            );
        }
        if let Some(p) = &node.parent {
            if p == id {
                cx.report.error(
                    "cycle",
                    format!("{base}/parent"),
                    "a node cannot be its own parent",
                    format!("{{\"op\":\"remove\",\"path\":\"{base}/parent\"}}"),
                );
            } else if !scene.nodes.contains_key(p) {
                let fix = cx.suggest_node(p);
                cx.dangling(
                    format!("{base}/parent"),
                    format!("parent node `{p}` does not exist (rendered as a root node meanwhile)"),
                    fix,
                );
            } else if scene.ancestors(id).contains(&id.as_str()) || has_cycle(scene, id) {
                cx.report.error(
                    "cycle",
                    format!("{base}/parent"),
                    format!("parent chain of `{id}` loops back on itself"),
                    format!("{{\"op\":\"remove\",\"path\":\"{base}/parent\"}}"),
                );
            }
        }
        cx.range(
            format!("{base}/opacity"),
            "opacity",
            node.opacity as f64,
            0.0,
            1.0,
        );
        if node.transform.scale.contains(&0.0) {
            cx.report.warn(
                "zero_scale",
                format!("{base}/transform/scale"),
                "a zero scale component makes the node invisible",
                "use a small positive value such as 0.001 if you want to animate it in",
            );
        }
        if let Some(m) = &node.mesh {
            check_geometry(cx, &m.geometry, format!("{base}/mesh/geometry"));
            if let Some(r) = &m.material {
                check_material_ref(cx, r, format!("{base}/mesh/material"));
            }
            if let Some(inst) = &m.instances {
                check_instances(cx, inst, format!("{base}/mesh/instances"));
            }
            if let Some(skin) = &m.skin {
                check_skin(cx, id, skin, format!("{base}/mesh/skin"));
            }
        }
        #[cfg(feature = "authoring")]
        if let Some(b) = &node.body {
            check_body(cx, node, b, format!("{base}/body"));
        }
        #[cfg(feature = "authoring")]
        if let Some(f) = &node.flood {
            check_flood(cx, f, format!("{base}/flood"));
        }
        #[cfg(feature = "authoring")]
        check_rig(cx, id, node, &base);
        #[cfg(feature = "face")]
        if let Some(f) = &node.face {
            check_face(cx, f, &format!("{base}/face"));
        }
        #[cfg(feature = "assets")]
        if let Some(a) = &node.asset {
            check_asset(cx, node, a, &base);
        }
        #[cfg(feature = "authoring")]
        if let Some(c) = &node.cloth {
            check_cloth(cx, c, format!("{base}/cloth"));
        }
        #[cfg(feature = "authoring")]
        if let Some(j) = &node.joint {
            check_joint(cx, id, node, j, format!("{base}/joint"));
        }
        #[cfg(feature = "authoring")]
        if let Some(s) = &node.soft {
            check_soft(cx, s, format!("{base}/soft"));
        }
        if let Some(f) = &node.follow {
            let fb = format!("{base}/follow");
            let len = check_path_ref(cx, &f.path, format!("{fb}/path"));
            match f.duration {
                Some(d) => {
                    cx.positive(format!("{fb}/duration"), "follow duration", d);
                    if !f.stops.is_empty() {
                        cx.report.warn(
                            "stops_ignored",
                            format!("{fb}/stops"),
                            "stops only apply when following at a `speed`, not over a `duration`",
                            format!("{{\"op\":\"remove\",\"path\":\"{fb}/duration\"}}"),
                        );
                    }
                }
                None => cx.positive(format!("{fb}/speed"), "follow speed", f.speed as f64),
            }
            check_motion(cx, &fb, f.brake, f.gap, &f.stops, len);
            check_easing(cx, &f.easing, format!("{fb}/easing"));
        }
        if let Some(sw) = &node.show_when {
            check_signal_ref(cx, &sw.signal, format!("{base}/show_when/signal"));
            if sw.states.is_empty() {
                cx.report.warn(
                    "never_visible",
                    format!("{base}/show_when/states"),
                    "with no states the node is never shown",
                    format!("{{\"op\":\"replace\",\"path\":\"{base}/show_when/states\",\"value\":[\"go\"]}}"),
                );
            }
        }
        if let Some(t) = &node.text {
            if t.content.trim().is_empty() {
                cx.report.warn(
                    "empty_text",
                    format!("{base}/text/content"),
                    "text content is empty",
                    "set \"content\" to the words to display",
                );
            }
            cx.positive(format!("{base}/text/size"), "text size", t.size as f64);
            if t.depth < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/text/depth"),
                    "depth must be >= 0",
                    format!("{{\"op\":\"replace\",\"path\":\"{base}/text/depth\",\"value\":0}}"),
                );
            }
            if let Some(r) = &t.material {
                check_material_ref(cx, r, format!("{base}/text/material"));
            }
            #[cfg(feature = "authoring")]
            if let Some(o) = &t.stroke {
                cx.positive(
                    format!("{base}/text/stroke/width"),
                    "stroke width",
                    o.width as f64,
                );
            }
        }
        #[cfg(feature = "splat")]
        if let Some(sp) = &node.splats {
            check_splats(cx, sp, &format!("{base}/splats"));
        }
        if let Some(p) = &node.particles {
            cx.range(
                format!("{base}/particles/count"),
                "particle count",
                p.count as f64,
                1.0,
                100_000.0,
            );
            cx.positive(
                format!("{base}/particles/lifetime"),
                "particle lifetime",
                p.lifetime,
            );
            cx.positive(
                format!("{base}/particles/size"),
                "particle size",
                p.size as f64,
            );
            if let Some(v) = p.spread {
                cx.range(
                    format!("{base}/particles/spread"),
                    "particle spread",
                    v as f64,
                    0.0,
                    180.0,
                );
            }
            for (k, v) in [("drag", p.drag), ("grow", p.grow), ("glow", p.glow)] {
                if let Some(v) = v {
                    cx.range(format!("{base}/particles/{k}"), k, v as f64, 0.0, 1000.0);
                }
            }
            if let Some(s) = p.stretch {
                let path = format!("{base}/particles/stretch");
                cx.range(path, "particle stretch (seconds)", s as f64, 0.0, 1.0);
            }
            if p.direction.is_some_and(|d| d.iter().all(|c| *c == 0.0)) {
                let path = format!("{base}/particles/direction");
                cx.report.error(
                    "out_of_range",
                    path.clone(),
                    "particle direction is [0, 0, 0]; give it a length or leave it out",
                    format!("{{\"op\":\"remove\",\"path\":\"{path}\"}}"),
                );
            }
            if let Emitter::Surface { node: src } = &p.emitter {
                if scene.nodes.get(src).is_none_or(|n| n.mesh.is_none()) {
                    let fix = cx.suggest_node(src);
                    cx.dangling(
                        format!("{base}/particles/emitter/surface/node"),
                        format!("surface emitter node `{src}` does not exist or has no mesh"),
                        fix,
                    );
                }
            }
        }
    }
}

#[cfg(feature = "authoring")]
/// Whether `id` or one of its descendants can collide in an `overlap` /
/// `contact` trigger: an explicit `body.shape`, a mesh, or path copies with a
/// `collider` (path copies without one are skipped).
fn has_collider(scene: &Scene, id: &str) -> bool {
    scene.nodes.iter().any(|(nid, n)| {
        (nid == id || scene.ancestors(nid).contains(&id))
            && (n.body.as_ref().is_some_and(|b| b.shape.is_some())
                || n.mesh.as_ref().is_some_and(|m| match &m.instances {
                    None => true,
                    Some(Instances::Path(p)) => p.collider.is_some(),
                    Some(_) => false,
                }))
    })
}

fn check_instances(cx: &mut Ctx, inst: &Instances, base: String) {
    let n = inst.count();
    if n == 0 {
        cx.report.warn(
            "empty_instances",
            base.clone(),
            "instances expand to zero copies, so nothing is drawn",
            "use a count of at least 1 or remove `instances`",
        );
    }
    if n > MAX_INSTANCES as u64 {
        cx.report.error(
            "over_budget",
            base.clone(),
            format!("{n} instances exceeds the limit of {MAX_INSTANCES}"),
            "reduce the count, or use particles for very large point clouds",
        );
    }
    match inst {
        Instances::Ring { radius, .. } => {
            cx.positive(format!("{base}/ring/radius"), "ring radius", *radius as f64)
        }
        Instances::Scatter {
            radius,
            scale_jitter,
            ..
        } => {
            cx.positive(
                format!("{base}/scatter/radius"),
                "scatter radius",
                *radius as f64,
            );
            cx.range(
                format!("{base}/scatter/scale_jitter"),
                "scale_jitter",
                *scale_jitter as f64,
                0.0,
                1.0,
            );
        }
        Instances::Path(p) => {
            let len = check_path_ref(cx, &p.path, format!("{base}/path/path"));
            cx.positive(
                format!("{base}/path/speed"),
                "path instance speed",
                p.speed as f64,
            );
            if let Some(sp) = p.spacing {
                cx.positive(format!("{base}/path/spacing"), "spacing", sp as f64);
            }
            cx.range(
                format!("{base}/path/speed_jitter"),
                "speed_jitter",
                p.speed_jitter as f64,
                0.0,
                0.9,
            );
            check_motion(cx, &format!("{base}/path"), p.brake, p.gap, &p.stops, len);
            #[cfg(feature = "authoring")]
            if let Some(c) = &p.collider {
                check_body_shape(cx, c, format!("{base}/path/collider"));
            }
        }
        Instances::OnTerrain(t) => {
            let b = format!("{base}/on_terrain");
            let is_terrain = cx
                .scene
                .nodes
                .get(&t.terrain)
                .and_then(|n| n.mesh.as_ref())
                .map(|m| matches!(m.geometry, Geometry::Terrain(_)));
            match is_terrain {
                None => cx.dangling(
                    format!("{b}/terrain"),
                    format!("no terrain node `{}`", t.terrain),
                    "add a node with a `terrain` mesh, or point at an existing one".into(),
                ),
                Some(false) => cx.report.error(
                    "invalid_ref",
                    format!("{b}/terrain"),
                    format!("node `{}` is not a terrain mesh", t.terrain),
                    "point at a node whose geometry is `{\"terrain\": {...}}`",
                ),
                Some(true) => {}
            }
            if !(t.scale[0] > 0.0 && t.scale[1] >= t.scale[0]) {
                cx.report.error(
                    "out_of_range",
                    format!("{b}/scale"),
                    "scale must be [min, max] with 0 < min <= max",
                    "use e.g. [0.6, 1.4]",
                );
            }
            cx.range(format!("{b}/squash"), "squash", t.squash as f64, 0.0, 1.0);
            cx.range(format!("{b}/clump"), "clump", t.clump as f64, 0.0, 1.0);
            cx.range(
                format!("{b}/max_slope"),
                "max_slope",
                t.max_slope as f64,
                0.0,
                90.0,
            );
        }
        _ => {}
    }
}

/// A `paths` reference; returns the path length when it resolves.
fn check_path_ref(cx: &mut Ctx, id: &str, path: String) -> Option<f32> {
    if let Some(p) = cx.scene.paths.get(id) {
        return p.problem().is_none().then(|| p.flatten().length());
    }
    let fix = match did_you_mean(id, cx.scene.paths.keys().map(String::as_str)) {
        Some(s) => format!("did you mean path `{s}`?"),
        None => format!(
            "define it: {{\"op\":\"add\",\"path\":\"/paths/{}\",\"value\":{{\"polyline\":{{\"points\":[[0,0,0],[10,0,0]]}}}}}}",
            escape_pointer(id)
        ),
    };
    cx.dangling(
        path,
        format!("path `{id}` is not defined (the follower stays put meanwhile)"),
        fix,
    );
    None
}

fn check_signal_ref(cx: &mut Ctx, id: &str, path: String) {
    if cx.scene.signals.contains_key(id) {
        return;
    }
    let fix = match did_you_mean(id, cx.scene.signals.keys().map(String::as_str)) {
        Some(s) => format!("did you mean signal `{s}`?"),
        None => format!(
            "define it: {{\"op\":\"add\",\"path\":\"/signals/{}\",\"value\":{{\"phases\":[{{\"state\":\"go\",\"duration\":5}},{{\"state\":\"caution\",\"duration\":1}},{{\"state\":\"stop\",\"duration\":5}}]}}}}",
            escape_pointer(id)
        ),
    };
    cx.dangling(
        path,
        format!("signal `{id}` is not defined (ignored meanwhile)"),
        fix,
    );
}

/// Shared checks for speed-mode followers.
fn check_motion(
    cx: &mut Ctx,
    base: &str,
    brake: f32,
    gap: f32,
    stops: &[crate::Stop],
    len: Option<f32>,
) {
    if brake < 0.0 {
        cx.report.error(
            "out_of_range",
            format!("{base}/brake"),
            "brake must be >= 0 seconds",
            format!("{{\"op\":\"replace\",\"path\":\"{base}/brake\",\"value\":1}}"),
        );
    }
    if gap < 0.0 {
        cx.report.error(
            "out_of_range",
            format!("{base}/gap"),
            "gap must be >= 0",
            format!("{{\"op\":\"replace\",\"path\":\"{base}/gap\",\"value\":6}}"),
        );
    }
    for (k, st) in stops.iter().enumerate() {
        check_signal_ref(cx, &st.signal, format!("{base}/stops/{k}/signal"));
        if let Some(len) = len {
            cx.range(
                format!("{base}/stops/{k}/at"),
                "stop distance",
                st.at as f64,
                0.0,
                len as f64,
            );
        }
    }
}

fn check_paths(cx: &mut Ctx) {
    let scene = cx.scene;
    let mut used_paths = std::collections::BTreeSet::new();
    let mut used_signals = std::collections::BTreeSet::new();
    for n in scene.nodes.values() {
        let mut stops: &[crate::Stop] = &[];
        if let Some(f) = &n.follow {
            used_paths.insert(f.path.as_str());
            stops = &f.stops;
        }
        for st in stops {
            used_signals.insert(st.signal.as_str());
        }
        if let Some(Instances::Path(p)) = n.mesh.as_ref().and_then(|m| m.instances.as_ref()) {
            used_paths.insert(p.path.as_str());
            for st in &p.stops {
                used_signals.insert(st.signal.as_str());
            }
        }
        if let Some(sw) = &n.show_when {
            used_signals.insert(sw.signal.as_str());
        }
    }
    for (id, p) in &scene.paths {
        let base = pointer(["paths", id]);
        check_id(cx, id, &base, "path");
        if let Some(msg) = p.problem() {
            cx.report.error(
                "invalid_path",
                base.clone(),
                format!("path `{id}`: {msg}"),
                "fix the point count, e.g. {\"polyline\":{\"points\":[[0,0,0],[10,0,0]]}}",
            );
        }
        if let crate::Path::Polyline { corner_radius, .. } = p {
            if *corner_radius < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/polyline/corner_radius"),
                    "corner_radius must be >= 0",
                    format!("{{\"op\":\"replace\",\"path\":\"{base}/polyline/corner_radius\",\"value\":0}}"),
                );
            }
        }
        if !used_paths.contains(id.as_str()) {
            cx.report.warn(
                "unused_path",
                base.clone(),
                format!("path `{id}` is not used by any `follow` or path instances"),
                format!("use it with \"follow\": {{\"path\": \"{id}\"}} or remove it: {{\"op\":\"remove\",\"path\":\"{base}\"}}"),
            );
        }
    }
    for (id, sg) in &scene.signals {
        let base = pointer(["signals", id]);
        check_id(cx, id, &base, "signal");
        if sg.phases.is_empty() || sg.cycle() <= 0.0 {
            cx.report.error(
                "invalid_signal",
                format!("{base}/phases"),
                format!("signal `{id}` needs at least one phase with a positive duration"),
                format!("{{\"op\":\"replace\",\"path\":\"{base}/phases\",\"value\":[{{\"state\":\"go\",\"duration\":5}},{{\"state\":\"stop\",\"duration\":5}}]}}"),
            );
        }
        for (k, ph) in sg.phases.iter().enumerate() {
            if ph.duration < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/phases/{k}/duration"),
                    "phase duration must be >= 0",
                    format!("{{\"op\":\"replace\",\"path\":\"{base}/phases/{k}/duration\",\"value\":1}}"),
                );
            }
        }
        if !sg.phases.is_empty() && !sg.phases.iter().any(|p| p.state == crate::SignalState::Go) {
            cx.report.warn(
                "never_go",
                format!("{base}/phases"),
                format!("signal `{id}` never shows `go`, so followers would wait forever (they pass instead)"),
                "add a {\"state\":\"go\",\"duration\":5} phase",
            );
        }
        if !used_signals.contains(id.as_str()) {
            cx.report.warn(
                "unused_signal",
                base.clone(),
                format!("signal `{id}` is not used by any stop or `show_when`"),
                format!("remove it: {{\"op\":\"remove\",\"path\":\"{base}\"}}"),
            );
        }
    }
}

fn has_cycle(scene: &Scene, start: &str) -> bool {
    let mut cur = scene.nodes.get(start).and_then(|n| n.parent.as_deref());
    let mut steps = 0;
    while let Some(p) = cur {
        if p == start {
            return true;
        }
        steps += 1;
        if steps > scene.nodes.len() {
            return true;
        }
        cur = scene.nodes.get(p).and_then(|n| n.parent.as_deref());
    }
    false
}

#[cfg(feature = "authoring")]
fn check_audio(cx: &mut Ctx) {
    let scene = cx.scene;
    let grid = scene
        .timeline
        .beats
        .as_ref()
        .is_some_and(crate::Beats::is_valid);
    for (i, clip) in scene.audio.iter().enumerate() {
        let b = format!("/audio/{i}");
        match crate::AudioSource::parse(&clip.src) {
            Err(why) => cx.report.error(
                "invalid_audio",
                format!("{b}/src"),
                why,
                "use a .wav file path, or silence, tone(440) or clicks",
            ),
            Ok(crate::AudioSource::Clicks) if !grid => cx.report.error(
                "missing_beats",
                format!("{b}/src"),
                "clicks play on timeline.beats, but it has no tempo (bpm) or at least two ascending times",
                "{\"op\":\"add\",\"path\":\"/timeline/beats\",\"value\":{\"bpm\":120}}",
            ),
            Ok(_) => {}
        }
        if clip.in_beats && !grid {
            cx.report.error(
                "missing_beats",
                format!("{b}/in_beats"),
                "this clip is timed in beats, but timeline.beats has no tempo (bpm) or at least two ascending times",
                "{\"op\":\"add\",\"path\":\"/timeline/beats\",\"value\":{\"bpm\":120}}",
            );
        }
        cx.range(
            format!("{b}/volume"),
            "volume",
            clip.volume as f64,
            0.0,
            4.0,
        );
        let times = [
            ("start", clip.start),
            ("offset", clip.offset),
            ("fade_in", clip.fade_in),
            ("fade_out", clip.fade_out),
            ("duration", clip.duration.unwrap_or(0.0)),
        ];
        for (what, v) in times {
            if !(v >= 0.0 && v.is_finite()) {
                cx.report.error(
                    "invalid_audio",
                    format!("{b}/{what}"),
                    format!("{what} must be zero or more (got {v})"),
                    format!("set {what} to 0 or a positive number"),
                );
            }
        }
    }
}

#[cfg(feature = "authoring")]
fn check_shape(cx: &mut Ctx, sh: &crate::Shape, b: String) {
    if sh.kinds() != 1 {
        cx.report.error(
            "invalid_shape",
            b.clone(),
            format!(
                "a shape needs exactly one of rect, circle, ellipse, polygon, bezier, line (has {})",
                sh.kinds()
            ),
            "e.g. {\"shape\": {\"rect\": [4, 2], \"radius\": 0.3}}",
        );
    }
    for (k, v) in [("rect", sh.rect), ("ellipse", sh.ellipse)] {
        if let Some(v) = v {
            cx.positive(format!("{b}/{k}/0"), "width", v[0] as f64);
            cx.positive(format!("{b}/{k}/1"), "height", v[1] as f64);
        }
    }
    if let Some(r) = sh.circle {
        cx.positive(format!("{b}/circle"), "circle radius", r as f64);
    }
    if let Some(p) = &sh.polygon {
        if p.len() < 3 {
            cx.report.error(
                "invalid_shape",
                format!("{b}/polygon"),
                format!("a polygon needs at least 3 points (has {})", p.len()),
                "list the corners in order, e.g. [[0,1],[1,-1],[-1,-1]]",
            );
        }
    }
    if let Some(p) = &sh.bezier {
        if p.len() < 4 || (p.len() - 1) % 3 != 0 {
            cx.report.error(
                "invalid_shape",
                format!("{b}/bezier"),
                format!(
                    "a bezier chain has 3k+1 points [p0, c0, c1, p1, ...] (has {})",
                    p.len()
                ),
                "one curve is 4 points: start, two controls, end",
            );
        }
    }
    if sh.radius < 0.0 {
        cx.positive(format!("{b}/radius"), "corner radius", sh.radius as f64);
    }
    if let Some(w) = sh.stroke {
        cx.positive(format!("{b}/stroke"), "stroke width", w as f64);
    }
    if let Some([a, e]) = sh.trim {
        cx.range(format!("{b}/trim/0"), "trim start", a as f64, 0.0, 1.0);
        cx.range(format!("{b}/trim/1"), "trim end", e as f64, 0.0, 1.0);
    }
    if let Some(p) = &sh.line {
        if p.len() < 2 || sh.stroke.is_none() {
            cx.report.error(
                "invalid_shape",
                format!("{b}/line"),
                "a line needs at least 2 points and a `stroke` width".to_string(),
                "e.g. {\"line\": [[0,0],[1,0.5],[2,0]], \"stroke\": 0.1, \"smooth\": true}",
            );
        }
    }
    if let Some([a, e]) = sh.taper {
        cx.range(format!("{b}/taper/0"), "taper start", a as f64, 0.0, 1.0);
        cx.range(format!("{b}/taper/1"), "taper end", e as f64, 0.0, 1.0);
    }
    for (k, p) in sh.pressure.iter().enumerate() {
        if *p < 0.0 {
            cx.positive(format!("{b}/pressure/{k}"), "pressure", *p as f64);
        }
    }
    cx.range(format!("{b}/wobble"), "wobble", sh.wobble as f64, 0.0, 1.0);
    if !sh.morph.is_empty() && !sh.is_mesh() {
        let n = sh.points().map(Vec::len);
        for (k, m) in sh.morph.iter().enumerate() {
            if n != Some(m.len()) {
                cx.report.error(
                    "invalid_shape",
                    format!("{b}/morph/{k}"),
                    match n {
                        Some(n) => format!("morph {k} has {} points but the shape has {n}", m.len()),
                        None => "only a polygon, line or bezier can morph".to_string(),
                    },
                    "give every morph outline the same number of points, in the same order, as the shape's own",
                );
            }
        }
    }
}

fn check_geometry(cx: &mut Ctx, g: &Geometry, base: String) {
    let pos = |cx: &mut Ctx, variant: &str, field: &str, v: f32| {
        cx.positive(format!("{base}/{variant}/{field}"), field, v as f64)
    };
    match g {
        Geometry::Box { size } | Geometry::RoundedBox { size, .. } => {
            let variant = if matches!(g, Geometry::Box { .. }) {
                "box"
            } else {
                "rounded_box"
            };
            if size.iter().any(|v| *v <= 0.0) {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/{variant}/size"),
                    "box size components must be > 0",
                    "use e.g. [1, 1, 1]",
                );
            }
            if let Geometry::RoundedBox { radius, size } = g {
                let max = size.iter().cloned().fold(f32::MAX, f32::min) / 2.0;
                cx.range(
                    format!("{base}/rounded_box/radius"),
                    "corner radius",
                    *radius as f64,
                    0.0,
                    max as f64,
                );
            }
        }
        Geometry::Sphere { radius, segments } => {
            pos(cx, "sphere", "radius", *radius);
            cx.range(
                format!("{base}/sphere/segments"),
                "segments",
                *segments as f64,
                3.0,
                256.0,
            );
        }
        Geometry::Plane { size } => {
            if size.iter().any(|v| *v <= 0.0) {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/plane/size"),
                    "plane size must be > 0",
                    "use e.g. [4, 4]",
                );
            }
        }
        Geometry::Cylinder {
            radius,
            height,
            segments,
        } => {
            pos(cx, "cylinder", "radius", *radius);
            pos(cx, "cylinder", "height", *height);
            cx.range(
                format!("{base}/cylinder/segments"),
                "segments",
                *segments as f64,
                3.0,
                64.0,
            );
        }
        Geometry::Cone {
            radius,
            height,
            segments,
        } => {
            pos(cx, "cone", "radius", *radius);
            pos(cx, "cone", "height", *height);
            cx.range(
                format!("{base}/cone/segments"),
                "segments",
                *segments as f64,
                3.0,
                64.0,
            );
        }
        #[cfg(feature = "authoring")]
        Geometry::Blade {
            width,
            height,
            segments,
        } => {
            pos(cx, "blade", "width", *width);
            pos(cx, "blade", "height", *height);
            cx.range(
                format!("{base}/blade/segments"),
                "segments",
                *segments as f64,
                1.0,
                16.0,
            );
        }
        Geometry::Capsule { radius, length } => {
            pos(cx, "capsule", "radius", *radius);
            if *length < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/capsule/length"),
                    "capsule length must be >= 0",
                    "use e.g. 1",
                );
            }
        }
        Geometry::Torus { radius, tube } => {
            pos(cx, "torus", "radius", *radius);
            pos(cx, "torus", "tube", *tube);
        }
        Geometry::TorusKnot { radius, tube, p, q } => {
            pos(cx, "torus_knot", "radius", *radius);
            pos(cx, "torus_knot", "tube", *tube);
            if *p == 0 || *q == 0 {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/torus_knot"),
                    "p and q must be >= 1",
                    "use the classic trefoil: p = 2, q = 3",
                );
            }
        }
        Geometry::Icosahedron { radius, detail } => {
            pos(cx, "icosahedron", "radius", *radius);
            cx.range(
                format!("{base}/icosahedron/detail"),
                "detail",
                *detail as f64,
                0.0,
                6.0,
            );
        }
        #[cfg(feature = "authoring")]
        Geometry::Shape(sh) => check_shape(cx, sh, format!("{base}/shape")),
        #[cfg(feature = "face")]
        Geometry::Hair(h) => check_groom(cx, h, &format!("{base}/hair")),
        Geometry::Model(m) => {
            if m.src.trim().is_empty() {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/model/src"),
                    "model src is empty",
                    "use a .glb path next to the scene, a URL, or a data:model/gltf-binary;base64 URI",
                );
            }
            if let Some(f) = m.fit {
                pos(cx, "model", "fit", f);
            }
            if let Some(a) = &m.animation {
                cx.range(
                    format!("{base}/model/animation/speed"),
                    "animation speed",
                    a.speed as f64,
                    -100.0,
                    100.0,
                );
                #[cfg(feature = "authoring")]
                {
                    let b = format!("{base}/model/animation");
                    #[cfg(feature = "humanoid")]
                    if let Some(c) = &a.clip {
                        check_library_clip(cx, c, format!("{b}/clip"));
                    }
                    cx.range(
                        format!("{b}/fade"),
                        "animation fade",
                        a.fade as f64,
                        0.0,
                        10.0,
                    );
                    for (i, l) in a.layers.iter().enumerate() {
                        let lb = format!("{b}/layers/{i}");
                        cx.range(
                            format!("{lb}/weight"),
                            "layer weight",
                            l.weight as f64,
                            0.0,
                            1.0,
                        );
                        cx.range(
                            format!("{lb}/speed"),
                            "layer speed",
                            l.speed as f64,
                            -100.0,
                            100.0,
                        );
                        #[cfg(feature = "humanoid")]
                        check_library_clip(cx, &l.clip, format!("{lb}/clip"));
                        if l.clip.trim().is_empty() {
                            cx.report.error(
                                "out_of_range",
                                format!("{lb}/clip"),
                                "animation layer clip is empty",
                                "name one of the file's clips",
                            );
                        }
                    }
                }
            }
            #[cfg(feature = "humanoid")]
            for bone in m.humanoid.keys() {
                if crate::humanoid::HUMANOID_BONES.contains(&bone.as_str()) {
                    continue;
                }
                let fix = match did_you_mean(bone, crate::humanoid::HUMANOID_BONES.iter().copied()) {
                    Some(s) => format!(
                        "did you mean `{s}`? rename the key: {{\"op\":\"move\",\"from\":\"{base}/model/humanoid/{}\",\"path\":\"{base}/model/humanoid/{s}\"}}",
                        escape_pointer(bone)
                    ),
                    None => format!("use one of: {}", crate::humanoid::HUMANOID_BONES.join(", ")),
                };
                cx.report.error(
                    "unknown_bone",
                    format!("{base}/model/humanoid/{}", escape_pointer(bone)),
                    format!("`{bone}` is not a humanoid bone name"),
                    fix,
                );
            }
            for (joint, target) in &m.bones {
                if !cx.scene.nodes.contains_key(target) {
                    let fix = match did_you_mean(target, cx.scene.nodes.keys().map(String::as_str))
                    {
                        Some(s) => format!("did you mean node `{s}`?"),
                        None => "add a node with that id to drive this glTF joint".into(),
                    };
                    cx.dangling(
                        format!("{base}/model/bones/{joint}"),
                        format!("model bone `{joint}` references unknown node `{target}`"),
                        fix,
                    );
                }
            }
        }
        Geometry::Terrain(t) => {
            pos(cx, "terrain", "size", t.size[0].min(t.size[1]));
            pos(cx, "terrain", "scale", t.scale);
            let b = format!("{base}/terrain");
            cx.range(
                format!("{b}/resolution"),
                "terrain resolution",
                t.resolution as f64,
                2.0,
                512.0,
            );
            cx.range(
                format!("{b}/octaves"),
                "terrain octaves",
                t.octaves as f64,
                1.0,
                8.0,
            );
            if let Some(f) = &t.flat {
                if f.radius < 0.0 {
                    cx.report.error(
                        "out_of_range",
                        format!("{b}/flat/radius"),
                        "flat radius must be >= 0",
                        "use e.g. 20",
                    );
                }
            }
            #[cfg(feature = "authoring")]
            if let Some(v) = &t.valley {
                pos(cx, "terrain/valley", "width", v.width);
                pos(cx, "terrain/valley", "rise", v.rise);
            }
            #[cfg(feature = "authoring")]
            if let Some(bowl) = &t.bowl {
                pos(cx, "terrain/bowl", "radius", bowl.radius);
                pos(cx, "terrain/bowl", "depth", bowl.depth);
            }
        }
    }
}

fn check_easing(cx: &mut Ctx, e: &Easing, path: String) {
    match e {
        Easing::Spring(s) => {
            cx.positive(
                format!("{path}/spring/stiffness"),
                "spring stiffness",
                s.stiffness as f64,
            );
            cx.positive(format!("{path}/spring/mass"), "spring mass", s.mass as f64);
            if s.damping < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{path}/spring/damping"),
                    "spring damping must be >= 0",
                    "use e.g. 12 for bouncy, 26 for smooth",
                );
            }
        }
        Easing::CubicBezier([x1, _, x2, _]) => {
            cx.range(
                format!("{path}/cubic_bezier/0"),
                "bezier x1",
                *x1 as f64,
                0.0,
                1.0,
            );
            cx.range(
                format!("{path}/cubic_bezier/2"),
                "bezier x2",
                *x2 as f64,
                0.0,
                1.0,
            );
        }
        Easing::Steps(n) if *n == 0 => {
            cx.report.error(
                "out_of_range",
                format!("{path}/steps"),
                "steps must be >= 1",
                "use e.g. {\"steps\": 4}",
            );
        }
        _ => {}
    }
}

/// Check that `target`/`property`/`value` agree. Returns false if the target
/// is unknown.
fn check_target(cx: &mut Ctx, target: &str, property: Property, base: &str) -> bool {
    if target == CAMERA_TARGET {
        if !property.applies_to_camera() {
            cx.report.error(
                "invalid_property",
                format!("{base}/property"),
                format!("`{}` cannot be animated on the camera", property.name()),
                "camera supports position, look_at and fov",
            );
        }
        return true;
    }
    if !cx.scene.nodes.contains_key(target) {
        let fix = if target.eq_ignore_ascii_case("camera") {
            "use the reserved target \"$camera\"".to_string()
        } else {
            cx.suggest_node(target)
        };
        cx.dangling(
            format!("{base}/target"),
            format!("target `{target}` is not a node (ignored meanwhile)"),
            fix,
        );
        return false;
    }
    if !property.applies_to_node() {
        cx.report.error("invalid_property", format!("{base}/property"), format!("`{}` only applies to the camera", property.name()), "set \"target\": \"$camera\" or use position/rotation/scale/opacity/color/emissive_intensity");
    }
    true
}

fn check_value(cx: &mut Ctx, property: Property, value: &AnimValue, path: String) {
    let want = property.value_kind();
    if value.kind() != want {
        cx.report.error(
            "type_mismatch",
            path,
            format!(
                "`{}` needs {} but got {}",
                property.name(),
                want.describe(),
                value.kind().describe()
            ),
            format!("write the value as {}", want.describe()),
        );
        return;
    }
    if let AnimValue::Scalar(v) = value {
        match property {
            Property::Opacity => cx.range(path, "opacity", *v as f64, 0.0, 1.0),
            Property::Fov => cx.range(path, "fov", *v as f64, 1.0, 179.0),
            Property::EmissiveIntensity => {
                cx.range(path, "emissive_intensity", *v as f64, 0.0, 100.0)
            }
            _ => {}
        }
    }
}

fn check_timeline(cx: &mut Ctx, tl: &Timeline, base: String) {
    #[cfg(feature = "face")]
    check_lipsync(cx, tl, &base);
    if tl.duration <= 0.0 && !tl.tracks.is_empty() {
        cx.report.error(
            "out_of_range",
            format!("{base}/duration"),
            "timeline duration must be > 0",
            format!("{{\"op\":\"replace\",\"path\":\"{base}/duration\",\"value\":5}}"),
        );
    }
    for (tid, track) in &tl.tracks {
        let tb = format!("{base}/tracks/{}", escape_pointer(tid));
        check_id(cx, tid, &tb, "track");
        check_target(cx, &track.target, track.property, &tb);
        #[cfg(all(feature = "authoring", feature = "stylise"))]
        let wiggles = track.wiggle.is_some();
        #[cfg(not(all(feature = "authoring", feature = "stylise")))]
        let wiggles = false;
        #[cfg(all(feature = "authoring", feature = "stylise"))]
        if let Some(w) = &track.wiggle {
            if w.frequency.is_nan() || w.frequency <= 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{tb}/wiggle/frequency"),
                    "wiggle frequency must be > 0",
                    format!(
                        "{{\"op\":\"replace\",\"path\":\"{tb}/wiggle/frequency\",\"value\":2}}"
                    ),
                );
            }
            if w.fps.is_nan() || w.fps <= 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{tb}/wiggle/fps"),
                    "wiggle fps must be > 0",
                    format!("{{\"op\":\"replace\",\"path\":\"{tb}/wiggle/fps\",\"value\":24}}"),
                );
            }
            if let (Some(a), Some(b)) = (w.from, w.to) {
                if b <= a {
                    cx.report.error(
                        "out_of_range",
                        format!("{tb}/wiggle/to"),
                        "wiggle `to` must be after `from`",
                        format!("{{\"op\":\"remove\",\"path\":\"{tb}/wiggle/to\"}}"),
                    );
                }
            }
        }
        if track.keyframes.is_empty() && !wiggles {
            cx.report.warn("empty_track", format!("{tb}/keyframes"), "track has no keyframes and is ignored", format!("add keyframes: {{\"op\":\"add\",\"path\":\"{tb}/keyframes/-\",\"value\":{{\"t\":0,\"value\":...}}}}"));
        }
        let mut prev_t = f64::NEG_INFINITY;
        for (i, kf) in track.keyframes.iter().enumerate() {
            let kb = format!("{tb}/keyframes/{i}");
            if kf.t < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{kb}/t"),
                    "keyframe time must be >= 0",
                    format!("{{\"op\":\"replace\",\"path\":\"{kb}/t\",\"value\":0}}"),
                );
            }
            if kf.t < prev_t {
                cx.report.error(
                    "unsorted_keyframes",
                    format!("{kb}/t"),
                    format!(
                        "keyframe at t={} comes after t={prev_t}; keyframes must be sorted by time",
                        kf.t
                    ),
                    "reorder keyframes so `t` increases",
                );
            }
            if kf.t > tl.duration && tl.duration > 0.0 {
                cx.report.warn(
                    "beyond_duration",
                    format!("{kb}/t"),
                    format!(
                        "keyframe at t={} is after the timeline end ({}s) and never plays",
                        kf.t, tl.duration
                    ),
                    format!(
                        "{{\"op\":\"replace\",\"path\":\"{base}/duration\",\"value\":{}}}",
                        kf.t
                    ),
                );
            }
            prev_t = kf.t;
            check_value(cx, track.property, &kf.value, format!("{kb}/value"));
            check_easing(cx, &kf.easing, format!("{kb}/easing"));
        }
    }
}

fn check_state_machines(cx: &mut Ctx) {
    let scene = cx.scene;
    for (name, sm) in &scene.state_machines {
        let base = pointer(["state_machines", name]);
        if !sm.states.contains_key(&sm.initial) {
            let fix = match did_you_mean(&sm.initial, sm.states.keys().map(String::as_str)) {
                Some(s) => format!("did you mean state `{s}`?"),
                None => format!(
                    "add it: {{\"op\":\"add\",\"path\":\"{base}/states/{}\",\"value\":{{}}}}",
                    escape_pointer(&sm.initial)
                ),
            };
            cx.dangling(
                format!("{base}/initial"),
                format!("initial state `{}` is not declared", sm.initial),
                fix,
            );
        }
        for (sname, state) in &sm.states {
            let sb = format!("{base}/states/{}", escape_pointer(sname));
            if let Some(clip) = &state.clip {
                if !scene.clips.contains_key(clip) {
                    let fix = match did_you_mean(clip, scene.clips.keys().map(String::as_str)) {
                        Some(s) => format!("did you mean clip `{s}`?"),
                        None => format!("add it: {{\"op\":\"add\",\"path\":\"/clips/{}\",\"value\":{{\"duration\":1,\"tracks\":{{}}}}}}", escape_pointer(clip)),
                    };
                    cx.dangling(
                        format!("{sb}/clip"),
                        format!("clip `{clip}` is not defined"),
                        fix,
                    );
                }
            } else if state.scrub.is_some() {
                cx.report.error(
                    "missing_clip",
                    format!("{sb}/scrub"),
                    "`scrub` needs a `clip` to scrub",
                    format!("add \"clip\" to state `{sname}`"),
                );
            }
            for (i, set) in state.set.iter().enumerate() {
                let pb = format!("{sb}/set/{i}");
                if check_target(cx, &set.target, set.property, &pb) {
                    check_value(cx, set.property, &set.value, format!("{pb}/value"));
                }
            }
        }
        for (i, tr) in sm.transitions.iter().enumerate() {
            let tb = format!("{base}/transitions/{i}");
            for (field, state) in [("from", &tr.from), ("to", &tr.to)] {
                if (field == "to" || state != ANY_STATE) && !sm.states.contains_key(state) {
                    let fix = match did_you_mean(state, sm.states.keys().map(String::as_str)) {
                        Some(s) => format!("did you mean state `{s}`?"),
                        None => format!("declare it: {{\"op\":\"add\",\"path\":\"{base}/states/{}\",\"value\":{{}}}}", escape_pointer(state)),
                    };
                    cx.dangling(
                        format!("{tb}/{field}"),
                        format!("state `{state}` is not declared"),
                        fix,
                    );
                }
            }
            if tr.duration < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{tb}/duration"),
                    "transition duration must be >= 0",
                    format!("{{\"op\":\"replace\",\"path\":\"{tb}/duration\",\"value\":0.35}}"),
                );
            }
            check_easing(cx, &tr.easing, format!("{tb}/easing"));
            if let Some(node) = tr.trigger.node() {
                if !scene.nodes.contains_key(node) {
                    let fix = cx.suggest_node(node);
                    cx.dangling(
                        format!("{tb}/trigger"),
                        format!("trigger node `{node}` does not exist"),
                        fix,
                    );
                }
            }
            #[cfg(feature = "authoring")]
            if let Some((a, b, _)) = tr.trigger.collision() {
                let kind = if matches!(tr.trigger, Trigger::Overlap { .. }) {
                    "overlap"
                } else {
                    "contact"
                };
                for (field, id) in [("a", a), ("b", b)] {
                    let path = format!("{tb}/trigger/{kind}/{field}");
                    if !scene.nodes.contains_key(id) {
                        let fix = cx.suggest_node(id);
                        cx.dangling(path, format!("trigger node `{id}` does not exist"), fix);
                    } else if !has_collider(scene, id) {
                        cx.report.warn(
                            "no_collider",
                            path,
                            format!("`{id}` and its children have nothing to collide with, so this trigger never fires"),
                            "give it a mesh or a body.shape; path copies need instances.path.collider (other instance layouts do not collide)",
                        );
                    }
                }
                if a == b {
                    cx.report.warn(
                        "self_collision",
                        format!("{tb}/trigger/{kind}"),
                        format!(
                            "`{a}` is tested against itself, so this trigger fires on every frame"
                        ),
                        "name two different nodes",
                    );
                }
            }
            match &tr.trigger {
                Trigger::Scroll { min, max } => {
                    cx.range(
                        format!("{tb}/trigger/scroll/min"),
                        "scroll min",
                        *min as f64,
                        0.0,
                        1.0,
                    );
                    cx.range(
                        format!("{tb}/trigger/scroll/max"),
                        "scroll max",
                        *max as f64,
                        0.0,
                        1.0,
                    );
                    if min > max {
                        cx.report.error(
                            "out_of_range",
                            format!("{tb}/trigger/scroll"),
                            "scroll min must be <= max",
                            "swap min and max",
                        );
                    }
                }
                Trigger::After { seconds } if *seconds < 0.0 => {
                    cx.report.error(
                        "out_of_range",
                        format!("{tb}/trigger/after/seconds"),
                        "seconds must be >= 0",
                        "use e.g. 2",
                    );
                }
                _ => {}
            }
        }
        if sm.states.contains_key(&sm.initial) {
            let reachable = sm.reachable_states();
            for sname in sm.states.keys() {
                if !reachable.contains(&sname.as_str()) {
                    cx.report.warn(
                        "unreachable_state",
                        format!("{base}/states/{}", escape_pointer(sname)),
                        format!("state `{sname}` can never be entered"),
                        format!("add a transition with \"to\": \"{sname}\""),
                    );
                }
            }
        }
    }
}

/// Angles that differ by whole turns are the same pose.
fn same_pose(property: Property, a: &AnimValue, b: &AnimValue) -> bool {
    let close = |x: f32, y: f32| {
        if property == Property::Rotation {
            ((x - y).rem_euclid(360.0)).min((y - x).rem_euclid(360.0)) < 1e-3
        } else {
            (x - y).abs() < 1e-4
        }
    };
    match (a, b) {
        (AnimValue::Scalar(x), AnimValue::Scalar(y)) => close(*x, *y),
        (AnimValue::Vec3(x), AnimValue::Vec3(y)) => (0..3).all(|i| close(x[i], y[i])),
        (AnimValue::Color(x), AnimValue::Color(y)) => x.to_hex() == y.to_hex(),
        _ => false,
    }
}

fn check_exports(cx: &mut Ctx) {
    let scene = cx.scene;
    let tl = &scene.timeline;
    let mut text_seams_checked = false;
    for (name, target) in &scene.exports {
        let base = pointer(["exports", name]);
        let r = target.resolve(&scene.canvas, tl.duration);
        if r.format.is_video() {
            cx.positive(format!("{base}/duration"), "export duration", r.duration);
        }
        if let Some(max) = r.max_duration {
            if r.duration > max {
                cx.report.warn(
                    "platform_limit",
                    format!("{base}/duration"),
                    format!("{}s exceeds the {max}s limit for this preset", r.duration),
                    format!("{{\"op\":\"replace\",\"path\":\"{base}/duration\",\"value\":{max}}}"),
                );
            }
        }
        if matches!(r.format, ExportFormat::Mp4 | ExportFormat::Webm)
            && (r.width % 2 == 1 || r.height % 2 == 1)
        {
            cx.report.error(
                "odd_dimensions",
                base.clone(),
                format!(
                    "video size {}x{} must have even width and height",
                    r.width, r.height
                ),
                format!("use {}x{}", r.width + r.width % 2, r.height + r.height % 2),
            );
        }
        if r.seamless_loop && r.format.is_video() {
            if tl.loop_mode != LoopMode::Loop {
                cx.report.warn(
                    "loop_seam",
                    format!("{base}/seamless_loop"),
                    "seamless_loop is set but the main timeline does not loop",
                    "{\"op\":\"replace\",\"path\":\"/timeline/loop\",\"value\":\"loop\"}",
                );
            } else if (r.duration - tl.duration).abs() > 1e-6
                && tl.duration > 0.0
                && (r.duration / tl.duration).fract().abs() > 1e-6
            {
                cx.report.warn("loop_seam", format!("{base}/duration"), format!("export duration {}s is not a whole multiple of the {}s timeline, so the loop will jump", r.duration, tl.duration), format!("{{\"op\":\"remove\",\"path\":\"{base}/duration\"}}"));
            }
            if tl.loop_mode == LoopMode::Loop && !std::mem::replace(&mut text_seams_checked, true) {
                for (id, node) in &scene.nodes {
                    let animated = node.text.as_ref().is_some_and(|t| t.animate_in.is_some());
                    if animated {
                        let p = format!("/nodes/{}/text/animate_in", escape_pointer(id));
                        cx.report.warn(
                            "loop_seam",
                            p.clone(),
                            format!("text `{id}` animates in once, so it is missing on the first frame but shown on the last and the loop visibly jumps"),
                            format!("{{\"op\":\"remove\",\"path\":\"{p}\"}}"),
                        );
                    }
                }
                for (tid, track) in &tl.tracks {
                    let (Some(a), Some(b)) = (track.sample(0.0), track.sample(tl.duration)) else {
                        continue;
                    };
                    if !same_pose(track.property, &a, &b) {
                        let tb = format!("/timeline/tracks/{}", escape_pointer(tid));
                        cx.report.warn("loop_seam", tb.clone(), format!("track `{tid}` ends at a different value than it starts, so the loop visibly jumps"), format!("add a final keyframe equal to the first: {{\"op\":\"add\",\"path\":\"{tb}/keyframes/-\",\"value\":{{\"t\":{},\"value\":{}}}}}", tl.duration, serde_json::to_string(&a).unwrap_or_default()));
                    }
                }
            }
        }
        for (i, c) in target.captions.iter().enumerate() {
            let cb = format!("{base}/captions/{i}");
            if c.end <= c.start {
                cx.report.error(
                    "out_of_range",
                    format!("{cb}/end"),
                    "caption end must be after start",
                    format!(
                        "{{\"op\":\"replace\",\"path\":\"{cb}/end\",\"value\":{}}}",
                        c.start + 1.5
                    ),
                );
            }
            if c.text.trim().is_empty() {
                cx.report.warn(
                    "empty_text",
                    format!("{cb}/text"),
                    "caption text is empty",
                    "write the caption or remove it",
                );
            }
            if c.start >= r.start + r.duration {
                cx.report.warn(
                    "beyond_duration",
                    format!("{cb}/start"),
                    "caption starts after the export ends",
                    "move it earlier or extend the export duration",
                );
            }
        }
        if let Some(t) = target.frame_time {
            if t < 0.0 {
                cx.report.error(
                    "out_of_range",
                    format!("{base}/frame_time"),
                    "frame_time must be >= 0",
                    "use e.g. 1.5",
                );
            }
        }
    }
}

/// `timeline.lipsync` tracks: target, audio clip, cue order and ranges.
#[cfg(feature = "face")]
fn check_lipsync(cx: &mut Ctx, tl: &Timeline, base: &str) {
    let scene = cx.scene;
    for (id, l) in &tl.lipsync {
        let b = format!("{base}/lipsync/{}", escape_pointer(id));
        check_id(cx, id, &b, "lipsync track");
        if base != "/timeline" {
            cx.report.error(
                "lipsync_in_clip",
                b.clone(),
                "lipsync tracks play on the main timeline only (they follow its audio clips)",
                format!(
                    "{{\"op\":\"move\",\"from\":\"{b}\",\"path\":\"/timeline/lipsync/{}\"}}",
                    escape_pointer(id)
                ),
            );
        }
        face_node(
            cx,
            &l.target,
            format!("{b}/target"),
            "lipsync target",
            false,
        );
        match l.audio.resolve(&scene.audio) {
            Some(_) => {}
            None => {
                let (what, fix) = match (&l.audio, scene.audio.len()) {
                    (_, 0) => (
                        "the scene has no audio clips".to_string(),
                        "add the clip it speaks first: {\"op\":\"add\",\"path\":\"/audio/-\",\"value\":{\"src\":\"line.wav\"}}".to_string(),
                    ),
                    (crate::AudioRef::Index(i), n) => (
                        format!("audio {i} is not a clip (the scene has {n})"),
                        format!("{{\"op\":\"replace\",\"path\":\"{b}/audio\",\"value\":{}}}", n - 1),
                    ),
                    (crate::AudioRef::Src(s), _) => {
                        let srcs = scene.audio.iter().map(|c| c.src.as_str());
                        let near = did_you_mean(s, srcs).unwrap_or(&scene.audio[0].src);
                        (
                            format!("no audio clip has src `{s}`"),
                            format!("{{\"op\":\"replace\",\"path\":\"{b}/audio\",\"value\":{}}}", serde_json::Value::from(near)),
                        )
                    }
                };
                // A clip still to come while streaming, like any dangling reference.
                let sev = match cx.mode {
                    Mode::Streaming => Severity::Warning,
                    Mode::Final => Severity::Error,
                };
                cx.report
                    .push(sev, "lipsync_bad_audio", format!("{b}/audio"), what, fix);
            }
        }
        if l.visemes.is_empty() {
            let src = l
                .audio
                .resolve(&scene.audio)
                .map_or("line.wav", |(_, c)| c.src.as_str());
            cx.report.warn(
                "lipsync_no_visemes",
                format!("{b}/visemes"),
                "this lipsync track has no mouth cues, so the mouth stays at rest",
                format!("write them from the sound: motion-sdk lipsync {src} --scene scene.json --track {id} -o scene.json"),
            );
        }
        let sorted = l.visemes.windows(2).all(|w| w[0].t <= w[1].t);
        if !sorted {
            let mut cues = l.visemes.clone();
            cues.sort_by(|a, b| a.t.total_cmp(&b.t));
            cx.report.error(
                "visemes_unsorted",
                format!("{b}/visemes"),
                "mouth cues must be in time order",
                format!(
                    "{{\"op\":\"replace\",\"path\":\"{b}/visemes\",\"value\":{}}}",
                    serde_json::to_string(&cues).unwrap_or_default()
                ),
            );
        }
        for (k, c) in l.visemes.iter().enumerate() {
            if !(c.t >= 0.0 && c.t.is_finite()) {
                cx.report.error(
                    "out_of_range",
                    format!("{b}/visemes/{k}/t"),
                    format!("cue time must be zero or more seconds (got {})", c.t),
                    format!("{{\"op\":\"replace\",\"path\":\"{b}/visemes/{k}/t\",\"value\":0}}"),
                );
            }
            cx.range(
                format!("{b}/visemes/{k}/w"),
                "cue weight",
                c.w as f64,
                0.0,
                1.0,
            );
        }
        for (key, shapes) in &l.shapes {
            let kb = format!("{b}/shapes/{}", escape_pointer(key));
            if crate::Viseme::from_letter(key).is_none() {
                let letters = crate::Viseme::ALL.map(|v| v.letter());
                let fix = match crate::Viseme::from_letter(&key.to_ascii_uppercase())
                    .map(|v| v.letter())
                    .or_else(|| did_you_mean(key, letters))
                {
                    Some(v) => {
                        format!("{{\"op\":\"move\",\"from\":\"{kb}\",\"path\":\"{b}/shapes/{v}\"}}")
                    }
                    None => format!("{{\"op\":\"remove\",\"path\":\"{kb}\"}}"),
                };
                cx.report.error(
                    "unknown_viseme",
                    kb.clone(),
                    format!("`{key}` is not a viseme (A, B, C, D, E, F, G, H or X)"),
                    fix,
                );
            }
            for (shape, w) in shapes {
                cx.range(
                    format!("{kb}/{}", escape_pointer(shape)),
                    "shape weight",
                    *w as f64,
                    -1.0,
                    2.0,
                );
            }
        }
        if let Some(j) = &l.jaw {
            face_node(cx, &j.node, format!("{b}/jaw/node"), "jaw", false);
            cx.range(
                format!("{b}/jaw/angle"),
                "jaw angle",
                j.angle as f64,
                -90.0,
                90.0,
            );
            nonzero_axis(cx, j.axis, format!("{b}/jaw/axis"));
        }
        cx.range(
            format!("{b}/strength"),
            "lipsync strength",
            l.strength as f64,
            0.0,
            2.0,
        );
        cx.range(
            format!("{b}/blend"),
            "lipsync blend",
            l.blend as f64,
            0.0,
            0.5,
        );
        cx.range(format!("{b}/lead"), "lipsync lead", l.lead as f64, 0.0, 0.3);
        cx.range(
            format!("{b}/attack"),
            "lipsync attack",
            l.attack as f64,
            0.0,
            1.0,
        );
        cx.range(
            format!("{b}/release"),
            "lipsync release",
            l.release as f64,
            0.0,
            1.0,
        );
    }
}

/// A node a face option names (`"$camera"` allowed where `camera`).
#[cfg(feature = "face")]
fn face_node(cx: &mut Ctx, r: &str, path: String, what: &str, camera: bool) -> bool {
    if camera && r == CAMERA_TARGET {
        return true;
    }
    if cx.scene.nodes.contains_key(r) {
        return true;
    }
    let fix = if camera && r.eq_ignore_ascii_case("camera") {
        format!("{{\"op\":\"replace\",\"path\":\"{path}\",\"value\":\"$camera\"}}")
    } else {
        cx.suggest_node(r)
    };
    cx.dangling(path, format!("{what} `{r}` is not a node"), fix);
    false
}

#[cfg(feature = "face")]
fn nonzero_axis(cx: &mut Ctx, a: crate::Vec3, path: String) {
    if !(a.iter().all(|c| c.is_finite()) && a.iter().any(|c| *c != 0.0)) {
        cx.report.error(
            "out_of_range",
            path.clone(),
            "axis must be a non-zero direction",
            format!("{{\"op\":\"replace\",\"path\":\"{path}\",\"value\":[1, 0, 0]}}"),
        );
    }
}

/// `skin` on a material: ranges, maps, and where it has no effect.
#[cfg(feature = "face")]
fn check_skin_material(cx: &mut Ctx, m: &crate::Material, s: &crate::SkinMaterial, base: &str) {
    let (oil_rough, thin) = (s.gloss_roughness.unwrap_or(0.15), s.thin_transmission);
    let ranges = [
        ("scatter", "skin scatter", s.scatter, 0.0, 1.0),
        ("radius", "skin radius", s.radius, 0.1, 20.0),
        (
            "translucency",
            "skin translucency",
            s.translucency,
            0.0,
            1.0,
        ),
        ("thickness", "skin thickness", s.thickness, 0.5, 200.0),
        ("gloss", "skin gloss", s.gloss, 0.0, 1.0),
        ("gloss_roughness", "oil roughness", oil_rough, 0.05, 0.6),
        ("gloss_mask", "skin gloss mask", s.gloss_mask, 0.0, 1.0),
        ("thin_transmission", "transmission", thin, 0.0, 1.0),
        ("oil", "skin oil", s.oil, 0.1, 2.0),
        ("matte", "skin matte", s.matte, 0.1, 2.0),
        (
            "pores/strength",
            "pore strength",
            s.pores.strength,
            0.0,
            2.0,
        ),
        ("pores/scale", "pore scale", s.pores.scale, 1.0, 1000.0),
        (
            "lips/roughness",
            "lip roughness",
            s.lips.roughness,
            0.03,
            1.0,
        ),
        ("lips/wet", "lip wetness", s.lips.wet, 0.0, 1.0),
        ("lips/creases", "lip creases", s.lips.creases, 0.0, 1.0),
        (
            "lips/crease_scale",
            "lip crease scale",
            s.lips.crease_scale,
            10.0,
            10000.0,
        ),
        ("lips/angle", "lip angle", s.lips.angle, -180.0, 180.0),
        ("lips/edge", "lip edge", s.lips.edge, 0.0, 1.0),
        ("mouth/depth", "mouth depth", s.mouth.depth, 0.0, 2.0),
        ("mouth/enamel", "enamel", s.mouth.enamel, 0.0, 1.0),
        (
            "mouth/teeth_scatter",
            "teeth scatter",
            s.mouth.teeth_scatter,
            0.0,
            1.0,
        ),
        (
            "mouth/mucosa_roughness",
            "mucosa roughness",
            s.mouth.mucosa_roughness.unwrap_or(0.12),
            0.05,
            0.6,
        ),
        (
            "mouth/aperture",
            "mouth aperture",
            s.mouth.aperture,
            0.0,
            1.0,
        ),
        ("back_scatter", "back scatter", s.back_scatter, 0.0, 1.0),
    ];
    for (k, what, v, lo, hi) in ranges {
        cx.range(format!("{base}/{k}"), what, v as f64, lo, hi);
    }
    for (k, map) in [("regions", &s.regions), ("shape", &s.shape)] {
        if let Some(map) = map {
            check_texture_map(cx, map, format!("{base}/{k}"));
        }
    }
    if let Some(c) = &s.cavity {
        let b = format!("{base}/cavity");
        for (k, what, v) in [
            ("from_occlusion", "cavity occlusion level", c.from_occlusion),
            ("specular", "cavity specular", c.specular),
            ("ambient", "cavity ambient", c.ambient),
            ("rim", "cavity rim", c.rim),
            ("shadow_offset", "cavity shadow offset", c.shadow_offset),
        ] {
            cx.range(format!("{b}/{k}"), what, v as f64, 0.0, 1.0);
        }
        if let Some(map) = &c.map {
            check_texture_map(cx, map, format!("{b}/map"));
        } else if c.from_occlusion <= 0.0 {
            cx.report.warn(
                "cavity_without_source",
                b.clone(),
                "skin `cavity` needs a `map` or a `from_occlusion` level to know where the cavities are",
                format!("{{\"op\":\"add\",\"path\":\"{b}/from_occlusion\",\"value\":0.35}}"),
            );
        }
    }
    if let Some(z) = &s.zones {
        let b = format!("{base}/zones");
        for (k, what, v) in [
            ("t_zone", "T-zone oil weight", z.t_zone),
            ("nose_tip", "nose tip oil weight", z.nose_tip),
            ("lower_lids", "lower lid oil weight", z.lower_lids),
        ] {
            cx.range(format!("{b}/{k}"), what, v as f64, 0.0, 4.0);
        }
        if let Some(map) = &z.map {
            check_texture_map(cx, map, format!("{b}/map"));
        } else {
            cx.report.warn(
                "zones_without_map",
                b.clone(),
                "skin `zones` need a `map` of the T-zone, nose tip and lower lids (or remove them)",
                format!("{{\"op\":\"remove\",\"path\":\"{b}\"}}"),
            );
        }
    }
    let weights = |cx: &mut Ctx, shapes: &std::collections::BTreeMap<String, f32>, b: String| {
        for (name, w) in shapes {
            cx.range(
                format!("{b}/{}", escape_pointer(name)),
                "blend shape weight",
                *w as f64,
                -2.0,
                2.0,
            );
        }
    };
    weights(cx, &s.mouth.open, format!("{base}/mouth/open"));
    if let Some(w) = &s.wrinkles {
        let b = format!("{base}/wrinkles");
        cx.range(
            format!("{b}/strength"),
            "wrinkle strength",
            w.strength as f64,
            0.0,
            2.0,
        );
        for (k, map) in [("map", &w.map), ("mask", &w.mask)] {
            if let Some(map) = map {
                check_texture_map(cx, map, format!("{b}/{k}"));
            }
        }
        weights(cx, &w.brow, format!("{b}/brow"));
        weights(cx, &w.squint, format!("{b}/squint"));
        weights(cx, &w.smile, format!("{b}/smile"));
        if w.map.is_none() {
            cx.report.warn(
                "wrinkles_without_map",
                b.clone(),
                "skin `wrinkles` need a normal map of the creases in `map` (or remove them)",
                format!("{{\"op\":\"remove\",\"path\":\"{b}\"}}"),
            );
        }
    }
    if let Some(why) = unshaded(m) {
        cx.report.warn(
            "skin_ignored",
            base.to_string(),
            format!("`skin` only shades lit, physically based materials; this one is {why}"),
            format!("{{\"op\":\"remove\",\"path\":\"{base}\"}}"),
        );
    }
}

/// Why a lit-only shading layer has no effect on `m` (`None`: it shades).
#[cfg(feature = "face")]
fn unshaded(m: &crate::Material) -> Option<&'static str> {
    let r = m.resolve();
    if m.water.is_some() {
        Some("water")
    } else if r.unlit {
        Some("unlit")
    } else if r.shading != crate::Shading::Pbr {
        Some("flat or toon shaded")
    } else {
        None
    }
}

/// `eye`, `tear` and `hair` on a material: ranges, one layer per material,
/// and where they have no effect.
#[cfg(feature = "face")]
fn check_face_layers(cx: &mut Ctx, m: &crate::Material, base: &str) {
    let mut ranges: Vec<(String, &str, f32, f64, f64)> = Vec::new();
    if let Some(e) = &m.eye {
        let b = format!("{base}/eye");
        ranges.extend([
            (
                format!("{b}/iris/radius"),
                "iris radius",
                e.iris.radius,
                0.01,
                0.5,
            ),
            (
                format!("{b}/iris/depth"),
                "iris depth",
                e.iris.depth,
                0.0,
                0.5,
            ),
            (
                format!("{b}/iris/concavity"),
                "iris concavity",
                e.iris.concavity,
                0.0,
                1.0,
            ),
            (
                format!("{b}/iris/limbus"),
                "limbus width",
                e.iris.limbus,
                0.0,
                0.5,
            ),
            (
                format!("{b}/iris/limbus_darkness"),
                "limbus darkness",
                e.iris.limbus_darkness,
                0.0,
                1.0,
            ),
            (
                format!("{b}/cornea/ior"),
                "cornea ior",
                e.cornea.ior,
                1.0,
                2.0,
            ),
            (
                format!("{b}/cornea/roughness"),
                "cornea roughness",
                e.cornea.roughness,
                0.01,
                0.5,
            ),
            (
                format!("{b}/cornea/bulge"),
                "cornea bulge",
                e.cornea.bulge,
                0.0,
                1.0,
            ),
            (
                format!("{b}/cornea/light_size"),
                "catchlight size",
                e.cornea.light_size,
                0.0,
                1.0,
            ),
            (
                format!("{b}/lid/occlusion"),
                "lid occlusion",
                e.lid.occlusion,
                0.0,
                0.8,
            ),
            (
                format!("{b}/lid/from"),
                "lid shade start",
                e.lid.from,
                -1.0,
                1.0,
            ),
            (format!("{b}/lid/to"), "lid shade end", e.lid.to, -1.0, 1.0),
            (
                format!("{b}/lid/lower"),
                "lower lid shade",
                e.lid.lower,
                0.0,
                0.8,
            ),
            (format!("{b}/lid/lash"), "lash shade", e.lid.lash, 0.0, 0.8),
            (
                format!("{b}/lid/lash_distance"),
                "lash distance",
                e.lid.lash_distance,
                0.1,
                10.0,
            ),
            (
                format!("{b}/cornea/coat_roughness"),
                "cornea coat roughness",
                e.cornea.coat_roughness.unwrap_or(0.015),
                0.005,
                0.1,
            ),
        ]);
        if let Some([w, h]) = e.cornea.light_extent {
            ranges.extend([
                (
                    format!("{b}/cornea/light_extent/0"),
                    "light width",
                    w,
                    0.01,
                    10.0,
                ),
                (
                    format!("{b}/cornea/light_extent/1"),
                    "light height",
                    h,
                    0.01,
                    10.0,
                ),
            ]);
        }
        if let Some(s) = &e.sclera {
            ranges.extend([
                (
                    format!("{b}/sclera/scatter"),
                    "sclera scatter",
                    s.scatter,
                    0.0,
                    1.0,
                ),
                (
                    format!("{b}/sclera/radius"),
                    "sclera radius",
                    s.radius,
                    0.05,
                    5.0,
                ),
            ]);
        }
    }
    if let Some(t) = &m.tear {
        let b = format!("{base}/tear");
        ranges.extend([
            (
                format!("{b}/roughness"),
                "tear roughness",
                t.roughness,
                0.01,
                0.5,
            ),
            (format!("{b}/f0"), "tear f0", t.f0, 0.0, 0.2),
            (format!("{b}/fade"), "tear fade", t.fade, 0.0, 0.5),
        ]);
    }
    if let Some(h) = &m.hair {
        let b = format!("{base}/hair");
        ranges.extend([
            (format!("{b}/melanin"), "hair melanin", h.melanin, 0.0, 1.0),
            (format!("{b}/redness"), "hair redness", h.redness, 0.0, 1.0),
            (
                format!("{b}/roughness"),
                "hair roughness",
                h.roughness,
                0.05,
                1.0,
            ),
            (
                format!("{b}/secondary_roughness"),
                "hair secondary roughness",
                h.secondary_roughness.unwrap_or(0.5),
                0.05,
                1.0,
            ),
            (
                format!("{b}/radial_roughness"),
                "hair radial roughness",
                h.radial_roughness,
                0.1,
                1.0,
            ),
            (format!("{b}/shift"), "cuticle shift", h.shift, -15.0, 15.0),
            (format!("{b}/ior"), "hair ior", h.ior, 1.2, 2.0),
            (
                format!("{b}/tip_melanin"),
                "tip melanin",
                h.tip_melanin.unwrap_or(0.5),
                0.0,
                1.0,
            ),
            (
                format!("{b}/tip_roughness"),
                "tip roughness",
                h.tip_roughness.unwrap_or(0.5),
                0.05,
                1.0,
            ),
            (format!("{b}/jitter"), "melanin jitter", h.jitter, 0.0, 0.5),
            (format!("{b}/scatter"), "hair scatter", h.scatter, 0.0, 2.0),
            (
                format!("{b}/self_shadow"),
                "hair self shadow",
                h.self_shadow,
                0.0,
                2.0,
            ),
            (
                format!("{b}/min_width"),
                "strand min width",
                h.min_width,
                0.25,
                4.0,
            ),
            (
                format!("{b}/roughness_jitter"),
                "roughness jitter",
                h.roughness_jitter,
                0.0,
                0.5,
            ),
            (
                format!("{b}/multiple_scatter"),
                "hair multiple scatter",
                h.multiple_scatter,
                0.0,
                2.0,
            ),
            (
                format!("{b}/root_occlusion"),
                "root occlusion",
                h.root_occlusion,
                0.0,
                1.0,
            ),
            (
                format!("{b}/root_fade"),
                "root fade",
                h.root_fade,
                0.01,
                1.0,
            ),
        ]);
    }
    for (path, what, v, lo, hi) in ranges {
        cx.range32(path, what, v, lo, hi);
    }
    // One shading layer per material: hair wins, then eye, tear and skin.
    let layers = [
        ("hair", m.hair.is_some()),
        ("eye", m.eye.is_some()),
        ("tear", m.tear.is_some()),
        ("skin", m.skin.is_some()),
    ];
    let mut on = layers.iter().filter(|(_, on)| *on).map(|(k, _)| *k);
    if let Some(first) = on.next() {
        for k in on {
            cx.report.warn(
                "face_layers_conflict",
                format!("{base}/{k}"),
                format!("`{k}` has no effect beside `{first}`: a material shades as one of hair, eye, tear or skin"),
                format!("{{\"op\":\"remove\",\"path\":\"{base}/{k}\"}}"),
            );
        }
    }
    if let Some(why) = unshaded(m) {
        for (k, set) in &layers[..3] {
            if *set {
                cx.report.warn(
                    "face_layer_ignored",
                    format!("{base}/{k}"),
                    format!("`{k}` only shades lit, physically based materials; this one is {why}"),
                    format!("{{\"op\":\"remove\",\"path\":\"{base}/{k}\"}}"),
                );
            }
        }
    }
}

/// A `hair` groom: sizes, strands with too few points, and binary data.
#[cfg(feature = "face")]
fn check_groom(cx: &mut Ctx, h: &crate::HairGeometry, base: &str) {
    cx.range32(
        format!("{base}/radius"),
        "strand radius",
        h.radius,
        0.000001,
        0.01,
    );
    cx.range32(format!("{base}/tip"), "tip radius", h.tip, 0.0, 1.0);
    cx.range(
        format!("{base}/smooth"),
        "smoothing",
        h.smooth as f64,
        0.0,
        8.0,
    );
    for (i, s) in h.strands.iter().enumerate() {
        let b = format!("{base}/strands/{i}");
        if s.points.len() < 2 {
            cx.report.warn(
                "groom_short_strand",
                format!("{b}/points"),
                format!(
                    "strand {i} has {} point(s); a strand needs at least 2",
                    s.points.len()
                ),
                format!("{{\"op\":\"remove\",\"path\":\"{b}\"}}"),
            );
        }
        if let Some(r) = s.radius {
            cx.range32(format!("{b}/radius"), "strand radius", r, 0.000001, 0.01);
        }
        if let Some(m) = s.melanin {
            cx.range32(format!("{b}/melanin"), "strand melanin", m, 0.0, 1.0);
        }
    }
    if let Err(e) = h.resolve() {
        cx.report.error(
            "groom_bad_data",
            format!("{base}/data"),
            e,
            format!("{{\"op\":\"remove\",\"path\":\"{base}/data\"}}"),
        );
    }
}

/// `face` on a node: references and ranges.
#[cfg(feature = "face")]
fn check_face(cx: &mut Ctx, f: &crate::Face, base: &str) {
    let scene = cx.scene;
    // A look target that moves with the node turning toward it.
    let chases = |cx: &mut Ctx, at: &str, owner: &str, path: String| {
        if at != CAMERA_TARGET && (at == owner || scene.ancestors(at).contains(&owner)) {
            cx.report.error(
                "rig_bad_target",
                path,
                format!("look target `{at}` moves with `{owner}`, so it could never be reached"),
                "look at a node outside the head (a root-level empty, another character) or \"$camera\"",
            );
        }
    };
    let pair = |cx: &mut Ctx, v: [f32; 2], path: String, what: &str, max: f64| {
        cx.range(format!("{path}/0"), what, v[0] as f64, 0.0, max);
        cx.range(format!("{path}/1"), what, v[1] as f64, 0.0, max);
    };
    if let Some(b) = &f.blink {
        let bb = format!("{base}/blink");
        cx.range(
            format!("{bb}/every"),
            "blink every",
            b.every as f64,
            0.0,
            60.0,
        );
        cx.range(
            format!("{bb}/jitter"),
            "blink jitter",
            b.jitter as f64,
            0.0,
            1.0,
        );
        cx.range(
            format!("{bb}/duration"),
            "blink duration",
            b.duration as f64,
            0.05,
            1.0,
        );
        cx.range(
            format!("{bb}/lid_angle"),
            "lid angle",
            b.lid_angle as f64,
            -180.0,
            180.0,
        );
        for (k, t) in b.at.iter().enumerate() {
            if !(*t >= 0.0 && t.is_finite()) {
                cx.report.error(
                    "out_of_range",
                    format!("{bb}/at/{k}"),
                    format!("blink cue must be zero or more seconds (got {t})"),
                    format!("{{\"op\":\"remove\",\"path\":\"{bb}/at/{k}\"}}"),
                );
            }
        }
        for (k, lid) in b.lids.iter().enumerate() {
            face_node(cx, lid, format!("{bb}/lids/{k}"), "eyelid", false);
        }
    }
    if let Some(e) = &f.eyes {
        let eb = format!("{base}/eyes");
        for (k, eye) in e.nodes.iter().enumerate() {
            if face_node(cx, eye, format!("{eb}/nodes/{k}"), "eye", false) {
                if let Some(at) = &e.look_at {
                    chases(cx, at, eye, format!("{eb}/look_at"));
                }
            }
        }
        if let Some(at) = &e.look_at {
            face_node(cx, at, format!("{eb}/look_at"), "look target", true);
        }
        pair(cx, e.range, format!("{eb}/range"), "eye range", 90.0);
        cx.range(
            format!("{eb}/saccade/every"),
            "saccade every",
            e.saccade.every as f64,
            0.05,
            30.0,
        );
        cx.range(
            format!("{eb}/saccade/size"),
            "saccade size",
            e.saccade.size as f64,
            0.0,
            30.0,
        );
    }
    if let Some(h) = &f.head {
        let hb = format!("{base}/head");
        if face_node(cx, &h.node, format!("{hb}/node"), "head", false) {
            chases(cx, &h.look_at, &h.node, format!("{hb}/look_at"));
            if let Some(n) = &h.neck {
                if face_node(cx, n, format!("{hb}/neck"), "neck", false)
                    && !scene.ancestors(&h.node).contains(&n.as_str())
                {
                    cx.report.error(
                        "face_bad_neck",
                        format!("{hb}/neck"),
                        format!("neck `{n}` is not above head `{}`, so turning it would not carry the head", h.node),
                        format!(
                            "{{\"op\":\"add\",\"path\":\"/nodes/{}/parent\",\"value\":{}}}",
                            escape_pointer(&h.node),
                            serde_json::Value::from(n.as_str())
                        ),
                    );
                }
            }
        }
        face_node(cx, &h.look_at, format!("{hb}/look_at"), "look target", true);
        pair(cx, h.range, format!("{hb}/range"), "head range", 180.0);
        cx.range(
            format!("{hb}/share"),
            "neck share",
            h.share as f64,
            0.0,
            1.0,
        );
        cx.range(
            format!("{hb}/influence"),
            "head influence",
            h.influence as f64,
            0.0,
            1.0,
        );
    }
    if let Some(b) = &f.breathe {
        let bb = format!("{base}/breathe");
        if let Some(n) = &b.node {
            face_node(cx, n, format!("{bb}/node"), "chest", false);
        }
        cx.range(
            format!("{bb}/rate"),
            "breaths per minute",
            b.rate as f64,
            1.0,
            60.0,
        );
        cx.range(
            format!("{bb}/angle"),
            "breath angle",
            b.angle as f64,
            0.0,
            20.0,
        );
        cx.range(
            format!("{bb}/lift"),
            "breath lift",
            b.lift as f64,
            0.0,
            10.0,
        );
    }
    for (k, c) in f.correctives.iter().enumerate() {
        let cb = format!("{base}/correctives/{k}");
        cx.range(
            format!("{cb}/weight"),
            "corrective weight",
            c.weight as f64,
            -2.0,
            2.0,
        );
        if c.from.is_empty() {
            cx.report.warn(
                "corrective_without_sources",
                format!("{cb}/from"),
                format!(
                    "corrective `{}` multiplies no shapes, so it never moves (name one or more in `from`, or remove it)",
                    c.target
                ),
                format!("{{\"op\":\"remove\",\"path\":\"{cb}\"}}"),
            );
        }
    }
}

/// The lean player build: plain parsing, no semantic checks, no templates.
#[cfg(all(test, not(feature = "authoring")))]
mod player_tests {
    use super::*;

    const PLAIN: &str = r#"{"nodes":{"a":{"mesh":{"geometry":{"box":{}}}}}}"#;

    #[test]
    fn plain_scene_is_renderable() {
        let v = validate_str(PLAIN, Mode::Final);
        assert!(v.report.is_ok(), "{:?}", v.report.issues);
        assert!(v.renderable().is_some());
    }

    #[cfg(feature = "stylise")]
    #[test]
    fn wiggle_tracks_need_no_keys_but_a_positive_rate() {
        let scene = |w: &str| {
            format!(
                r#"{{"nodes":{{"a":{{"mesh":{{"geometry":{{"box":{{}}}}}}}}}},
                "timeline":{{"duration":2,"tracks":{{"w":{{"target":"a","property":"rotation","wiggle":{w}}}}}}}}}"#
            )
        };
        let ok = validate_str(&scene(r#"{"amount":[0,0,5]}"#), Mode::Final);
        assert!(ok.report.issues.is_empty(), "{:?}", ok.report.issues);
        let bad = validate_str(
            &scene(r#"{"amount":1,"fps":0,"from":1,"to":0.5}"#),
            Mode::Final,
        );
        let paths: Vec<_> = bad.report.errors().map(|i| i.path.as_str()).collect();
        assert_eq!(
            paths,
            [
                "/timeline/tracks/w/wiggle/fps",
                "/timeline/tracks/w/wiggle/to"
            ]
        );
    }

    #[test]
    fn structural_errors_still_fail_without_a_path() {
        let v = validate_str(
            r#"{"nodes":{"a":{"mesh":{"geometry":{"boxx":{}}}}}}"#,
            Mode::Final,
        );
        assert!(v.renderable().is_none());
        assert_eq!(v.report.issues[0].code, "invalid_scene");
        assert_eq!(v.report.issues[0].path, "");
    }

    #[test]
    fn templates_ask_for_the_authoring_bundle() {
        let json = r#"{
            "prefabs":{"p":{"nodes":{"m":{"mesh":{"geometry":{"box":{}}}}}}},
            "nodes":{"a":{"use":"p"}}}"#;
        let v = validate_str(json, Mode::Final);
        assert!(v.renderable().is_none());
        let issue = &v.report.issues[0];
        assert_eq!(issue.code, "needs_authoring");
        assert_eq!(issue.path, "/nodes/a");
    }
}

#[cfg(all(test, feature = "authoring"))]
mod tests {
    use super::*;
    use serde_json::json;

    fn issues(v: Value, mode: Mode) -> Vec<Issue> {
        validate_value(&v, mode).report.issues
    }

    fn trigger_scene(trigger: Value, crates: Value) -> Value {
        json!({
            "paths": {"lane": {"polyline": {"points": [[0, 0, -10], [0, 0, 10]]}}},
            "nodes": {
                "player": {"mesh": {"geometry": {"box": {}}}},
                "crates": crates,
                "empty": {}
            },
            "state_machines": {"game": {"initial": "run", "states": {"run": {}, "hit": {}},
                "transitions": [{"from": "run", "to": "hit", "trigger": trigger}]}}
        })
    }

    #[test]
    fn collision_triggers_validate() {
        let crates = json!({"mesh": {"geometry": {"box": {}}, "instances": {"path": {"path": "lane", "count": 3, "collider": {"box": {"size": [1, 1, 1]}}}}}});
        let clean = trigger_scene(
            json!({"overlap": {"a": "player", "b": "crates"}}),
            crates.clone(),
        );
        assert!(issues(clean, Mode::Final).is_empty());
        let contact = trigger_scene(
            json!({"contact": {"a": "player", "b": "crates", "distance": 0.1}}),
            crates.clone(),
        );
        assert!(issues(contact, Mode::Final).is_empty());

        let missing = issues(
            trigger_scene(
                json!({"overlap": {"a": "player", "b": "crate"}}),
                crates.clone(),
            ),
            Mode::Final,
        );
        assert!(
            missing.iter().any(|i| i.code == "dangling_ref"
                && i.path == "/state_machines/game/transitions/0/trigger/overlap/b"),
            "{missing:?}"
        );

        let nothing = issues(
            trigger_scene(
                json!({"overlap": {"a": "empty", "b": "crates"}}),
                crates.clone(),
            ),
            Mode::Final,
        );
        assert!(
            nothing
                .iter()
                .any(|i| i.code == "no_collider" && i.path.ends_with("/overlap/a")),
            "{nothing:?}"
        );

        // Path copies without a collider are never tested.
        let bare = json!({"mesh": {"geometry": {"box": {}}, "instances": {"path": {"path": "lane", "count": 3}}}});
        let no_collider = issues(
            trigger_scene(json!({"overlap": {"a": "player", "b": "crates"}}), bare),
            Mode::Final,
        );
        assert!(
            no_collider
                .iter()
                .any(|i| i.code == "no_collider" && i.path.ends_with("/overlap/b")),
            "{no_collider:?}"
        );

        let selfie = issues(
            trigger_scene(
                json!({"overlap": {"a": "player", "b": "player"}}),
                crates.clone(),
            ),
            Mode::Final,
        );
        assert!(
            selfie.iter().any(|i| i.code == "self_collision"),
            "{selfie:?}"
        );

        let bad = json!({"mesh": {"geometry": {"box": {}}, "instances": {"path": {"path": "lane", "count": 3, "collider": {"sphere": {"radius": 0}}}}}});
        let bad = issues(
            trigger_scene(json!({"overlap": {"a": "player", "b": "crates"}}), bad),
            Mode::Final,
        );
        assert!(
            bad.iter()
                .any(|i| i.path.ends_with("/instances/path/collider/sphere/radius")),
            "{bad:?}"
        );
    }

    #[test]
    fn empty_scene_is_clean() {
        let v = validate_str("{}", Mode::Final);
        assert!(v.report.is_clean(), "{}", v.report);
        assert!(v.renderable().is_some());
    }

    #[test]
    fn water_ranges() {
        let v = json!({"materials": {"w": {"water": {"waves": 3, "scale": 0, "speed": -1, "reflect": 2}}}});
        let found = issues(v, Mode::Final);
        for k in ["waves", "scale", "speed", "reflect"] {
            let p = format!("/materials/w/water/{k}");
            assert!(
                found
                    .iter()
                    .any(|i| i.path == p && i.code == "out_of_range"),
                "{p}: {found:?}"
            );
        }
        let ok = issues(
            json!({"materials": {"w": {"water": {}}},
                   "nodes": {"sea": {"mesh": {"geometry": {"plane": {}}, "material": "w"}}}}),
            Mode::Final,
        );
        assert!(ok.is_empty(), "{ok:?}");
    }

    #[cfg(feature = "splat")]
    #[test]
    fn splat_meshes_are_checked_and_count_as_content() {
        let ok = issues(
            json!({"nodes": {"s": {"splats": {"meshes": [{"src": "a.glb",
                "parts": {"body": {"color": "#fff", "noise": 0.2}},
                "animation": {"clip": "walk", "speed": 1.5}}]}}}}),
            Mode::Final,
        );
        assert!(ok.is_empty(), "{ok:?}");
        let bad = issues(
            json!({"nodes": {"s": {"splats": {"meshes": [{"src": "a.glb", "scale": 0,
                "spacing": 9, "parts": {"p": {"noise": 3}},
                "animation": {"clip": "walk", "speed": 500}}]}}}}),
            Mode::Final,
        );
        for p in [
            "/nodes/s/splats/meshes/0/scale",
            "/nodes/s/splats/meshes/0/spacing",
            "/nodes/s/splats/meshes/0/parts/p/noise",
            "/nodes/s/splats/meshes/0/animation/speed",
        ] {
            assert!(
                bad.iter().any(|i| i.path == p && i.code == "out_of_range"),
                "{p}: {bad:?}"
            );
        }
    }

    #[cfg(feature = "splat")]
    #[test]
    fn splat_ranges_and_content() {
        let bad = json!({"nodes": {"s": {"splats": {
            "spacing": 0, "falloff": 2, "scale": 0, "opacity": 3, "exposure": 9, "saturation": -1,
            "shapes": [{"shape": {"sphere": {"radius": 0}}, "noise": 2, "blend": -1}],
            "light": {"sun_intensity": 99, "lamps": [{"position": [0, 1, 0], "radius": 0}]}}}}});
        let found = issues(bad, Mode::Final);
        for p in [
            "/nodes/s/splats/spacing",
            "/nodes/s/splats/falloff",
            "/nodes/s/splats/scale",
            "/nodes/s/splats/opacity",
            "/nodes/s/splats/exposure",
            "/nodes/s/splats/saturation",
            "/nodes/s/splats/shapes/0/noise",
            "/nodes/s/splats/shapes/0/blend",
            "/nodes/s/splats/shapes/0/shape/sphere/radius",
            "/nodes/s/splats/light/sun_intensity",
            "/nodes/s/splats/light/lamps/0/radius",
        ] {
            assert!(
                found.iter().any(|i| i.path == p
                    && i.code == "out_of_range"
                    && !i.suggested_fix.is_empty()),
                "{p}: {found:?}"
            );
        }
        let empty = issues(json!({"nodes": {"s": {"splats": {}}}}), Mode::Final);
        assert!(
            empty.iter().any(|i| i.path == "/nodes/s/splats"),
            "{empty:?}"
        );
        let ok = json!({"nodes": {"s": {"splats": {"spacing": 0.1, "falloff": 0,
            "shapes": [{"shape": {"box": {"size": [1, 2, 1], "round": 0.05}}, "color": "#aa8855"}]}}}});
        assert!(issues(ok, Mode::Final).is_empty());
        let both = json!({"nodes": {"s": {"splats": {"src": "a.ply"},
            "mesh": {"geometry": {"box": {}}}}}});
        assert!(issues(both, Mode::Final)
            .iter()
            .any(|i| i.code == "multiple_content"));
    }

    #[cfg(feature = "stylise")]
    #[test]
    fn pixel_art_ranges_and_palette() {
        let bad = json!({"post": {"pixel_art": {
            "size": 0, "supersample": 4, "levels": 1, "dither": 2, "outline": -1,
            "palette": ["#000000"]}}});
        let found = issues(bad, Mode::Final);
        for k in [
            "size",
            "supersample",
            "levels",
            "dither",
            "outline",
            "palette",
        ] {
            let p = format!("/post/pixel_art/{k}");
            assert!(
                found.iter().any(|i| i.path == p
                    && i.code == "out_of_range"
                    && !i.suggested_fix.is_empty()),
                "{p}: {found:?}"
            );
        }
        let ok = json!({"post": {"pixel_art": {
            "size": 4, "levels": 6, "dither": 0.5, "palette": ["#000000", "#ffffff"]}}});
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn clip_layer_ranges_are_checked() {
        let anim = |a: serde_json::Value| json!({"nodes": {"m": {"mesh": {"geometry": {"model": {"src": "a.glb", "animation": a}}}}}});
        let found = issues(
            anim(json!({"clip": "walk", "fade": -1,
                "layers": [{"clip": " ", "weight": 2, "speed": 500}]})),
            Mode::Final,
        );
        let b = "/nodes/m/mesh/geometry/model/animation";
        for k in ["fade", "layers/0/weight", "layers/0/speed", "layers/0/clip"] {
            let p = format!("{b}/{k}");
            assert!(
                found
                    .iter()
                    .any(|i| i.path == p && i.code == "out_of_range"),
                "{p}: {found:?}"
            );
        }
        let ok = anim(json!({"clip": "walk", "fade": 0.3,
            "layers": [{"clip": "wave", "weight": 0.5, "additive": true}]}));
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[cfg(feature = "humanoid")]
    #[test]
    fn library_clips_and_humanoid_bones_are_checked() {
        let model =
            |m: serde_json::Value| json!({"nodes": {"m": {"mesh": {"geometry": {"model": m}}}}});
        let found = issues(
            model(json!({"src": "a.glb", "humanoid": {"hip": "pelvis"},
                "animation": {"clip": "library:wlak", "layers": [{"clip": "library:backflip_triple"}]}})),
            Mode::Final,
        );
        let b = "/nodes/m/mesh/geometry/model";
        let at = |p: &str, code: &str| {
            found
                .iter()
                .find(|i| i.path == format!("{b}/{p}") && i.code == code)
        };
        let walk = at("animation/clip", "unknown_library_clip").expect("unknown clip");
        assert!(walk.suggested_fix.contains("library:walk"), "{walk:?}");
        let layer =
            at("animation/layers/0/clip", "unknown_library_clip").expect("unknown layer clip");
        assert!(layer.suggested_fix.contains("library:idle"), "{layer:?}");
        let hip = at("humanoid/hip", "unknown_bone").expect("unknown bone");
        assert!(hip.suggested_fix.contains("/humanoid/hips"), "{hip:?}");
        let ok = model(json!({"src": "a.glb", "humanoid": {"hips": "pelvis"},
            "animation": {"clip": "library:walk", "root_motion": "in_place", "plant_feet": true,
                "layers": [{"clip": "library:wave", "weight": 0.5}, {"clip": "Run"}]}}));
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[test]
    fn horizon_glow_ranges() {
        let v = json!({"environment": {"background": {"sky": {"glow": {"intensity": -1, "width": 0, "height": 90}}}}});
        let found = issues(v, Mode::Final);
        for k in ["intensity", "width", "height"] {
            let p = format!("/environment/background/sky/glow/{k}");
            assert!(
                found
                    .iter()
                    .any(|i| i.path == p && i.code == "out_of_range"),
                "{p}: {found:?}"
            );
        }
        let ok = json!({"environment": {"background": {"sky": {"glow": {"azimuth": 200}}}}});
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[test]
    fn particle_cone_drag_and_glow_ranges() {
        let v = json!({"nodes": {"p": {"particles": {
            "direction": [0, 0, 0], "spread": 200, "drag": -1, "grow": -2, "glow": -3, "stretch": 2}}}});
        let found = issues(v, Mode::Final);
        for k in ["direction", "spread", "drag", "grow", "glow", "stretch"] {
            let p = format!("/nodes/p/particles/{k}");
            let i = found.iter().find(|i| i.path == p);
            assert_eq!(
                i.map(|i| i.code.as_str()),
                Some("out_of_range"),
                "{p}: {found:?}"
            );
        }
        let ok = json!({"nodes": {"p": {"particles": {"preset": "sparks", "direction": [0, 1, 0],
            "spread": 40, "drag": 0.8, "glow": 5, "trail": true}}}});
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[test]
    fn skin_bones_must_be_other_nodes() {
        let leg = |bones: Value| {
            json!({"nodes": {"hip": {}, "knee": {"parent": "hip"},
                "leg": {"mesh": {"geometry": {"capsule": {}}, "skin": {"bones": bones}}}}})
        };
        assert!(issues(leg(json!(["hip", "knee"])), Mode::Final).is_empty());
        let found = issues(leg(json!(["hip", "kne", "leg"])), Mode::Final);
        let bad = found
            .iter()
            .find(|i| i.path == "/nodes/leg/mesh/skin/bones/1")
            .expect("dangling bone");
        assert_eq!(bad.code, "dangling_ref");
        assert!(
            bad.suggested_fix.contains("`knee`"),
            "{}",
            bad.suggested_fix
        );
        assert!(found
            .iter()
            .any(|i| i.path == "/nodes/leg/mesh/skin/bones/2" && i.code == "out_of_range"));
        let found = issues(leg(json!([])), Mode::Final);
        assert!(found.iter().any(|i| i.path == "/nodes/leg/mesh/skin/bones"));
    }

    #[test]
    fn body_values_are_checked() {
        let v = json!({"nodes": {"ball": {"mesh": {"geometry": {"sphere": {}}},
            "body": {"mass": 0, "bounce": 2, "shape": {"box": {"size": [1, 0, 1]}}}}}});
        let found = issues(v, Mode::Final);
        for path in [
            "/nodes/ball/body/mass",
            "/nodes/ball/body/bounce",
            "/nodes/ball/body/shape/box/size",
        ] {
            assert!(found.iter().any(|i| i.path == path), "{path}: {found:?}");
        }
        let ok = json!({"physics": {"ground": null}, "nodes": {"ball": {"body": {"type": "kinematic"}}}});
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[test]
    fn body_collider_rules_are_checked() {
        // Valid: convex on dynamic, mesh on static.
        let valid = json!({
            "nodes": {
                "rock": {
                    "mesh": {"geometry": {"icosahedron": {"radius": 0.5}}},
                    "body": {"collider": "convex"}
                },
                "ground": {
                    "mesh": {"geometry": {"terrain": {"size": [20, 20]}}},
                    "body": {"type": "static", "collider": "mesh"}
                }
            }
        });
        assert!(issues(valid, Mode::Final).is_empty());

        // Mesh collider on dynamic body fails with suggested_fix.
        let bad_mesh = json!({
            "nodes": {
                "rock": {
                    "mesh": {"geometry": {"icosahedron": {"radius": 0.5}}},
                    "body": {"collider": "mesh"}
                }
            }
        });
        let found = issues(bad_mesh, Mode::Final);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].code, "mesh_collider_not_static");
        assert_eq!(found[0].path, "/nodes/rock/body/collider");
        assert!(found[0].suggested_fix.contains("/nodes/rock/body/type"));

        // Mesh collider on kinematic body also fails.
        let bad_kin = json!({
            "nodes": {
                "pusher": {
                    "mesh": {"geometry": {"box": {}}},
                    "body": {"type": "kinematic", "collider": "mesh"}
                }
            }
        });
        let found = issues(bad_kin, Mode::Final);
        assert_eq!(found[0].code, "mesh_collider_not_static");

        // Collider without mesh fails and suggested_fix removes collider.
        let no_mesh = json!({"nodes": {"ghost": {"body": {"collider": "convex"}}}});
        let found = issues(no_mesh.clone(), Mode::Final);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].code, "body_collider_without_mesh");
        let mut patched = no_mesh;
        let op: crate::PatchOp = serde_json::from_str(&found[0].suggested_fix).unwrap();
        crate::apply_patch(&mut patched, &[op]).unwrap();
        assert!(issues(patched, Mode::Final).is_empty());

        // Both shape and collider set fails and suggested_fix removes shape.
        let both = json!({
            "nodes": {
                "rock": {
                    "mesh": {"geometry": {"icosahedron": {"radius": 0.5}}},
                    "body": {"shape": {"sphere": {"radius": 0.5}}, "collider": "convex"}
                }
            }
        });
        let found = issues(both.clone(), Mode::Final);
        assert_eq!(found.len(), 1, "{found:?}");
        assert_eq!(found[0].code, "body_shape_and_collider");
        let mut patched = both;
        let op: crate::PatchOp = serde_json::from_str(&found[0].suggested_fix).unwrap();
        crate::apply_patch(&mut patched, &[op]).unwrap();
        assert!(issues(patched, Mode::Final).is_empty());
    }

    #[test]
    fn light_parent_must_exist() {
        let v = json!({
            "nodes": {"truck": {}},
            "lighting": {"lights": {
                "head": {"spot": {"position": [0, 1, -2], "target": [0, 0, -20], "parent": "truk"}},
                "beacon": {"point": {"position": [0, 3, 0], "parent": "truck"}}
            }}
        });
        let found = issues(v, Mode::Final);
        let bad = found
            .iter()
            .find(|i| i.path == "/lighting/lights/head/spot/parent")
            .expect("dangling light parent");
        assert_eq!(bad.code, "dangling_ref");
        assert!(
            bad.suggested_fix.contains("`truck`"),
            "{}",
            bad.suggested_fix
        );
        assert!(
            !found.iter().any(|i| i.path.contains("beacon")),
            "{found:?}"
        );
    }

    #[test]
    fn post_fx_ranges_and_dof_focus() {
        let v = json!({
            "nodes": {"hero": {}},
            "post": {"bloom_radius": 2, "mist": -1, "exposure": 9,
                     "grade": {"saturation": 5},
                     "dof": {"focus": "heor", "aperture": 0.1}}
        });
        let found = issues(v, Mode::Final);
        let at = |p: &str| found.iter().find(|i| i.path == p);
        for p in [
            "/post/bloom_radius",
            "/post/mist",
            "/post/exposure",
            "/post/grade/saturation",
            "/post/dof/aperture",
        ] {
            assert_eq!(
                at(p).map(|i| i.code.as_str()),
                Some("out_of_range"),
                "{p}: {found:?}"
            );
        }
        let focus = at("/post/dof/focus").expect("dangling focus");
        assert_eq!(focus.code, "dangling_ref");
        assert!(
            focus.suggested_fix.contains("`hero`"),
            "{}",
            focus.suggested_fix
        );

        let ok = json!({"nodes": {"hero": {}}, "post": {"mist": 0.3, "exposure": -1,
            "grade": {"contrast": 1.1, "shadows": "#203040"}, "dof": {"focus": "hero"}}});
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[cfg(feature = "motion-blur")]
    #[test]
    fn motion_blur_ranges() {
        let v = json!({"post": {"motion_blur": {"shutter": 2.5, "samples": 50}}});
        let found = issues(v, Mode::Final);
        let at = |p: &str| found.iter().find(|i| i.path == p);
        for p in ["/post/motion_blur/shutter", "/post/motion_blur/samples"] {
            assert_eq!(
                at(p).map(|i| i.code.as_str()),
                Some("out_of_range"),
                "{p}: {found:?}"
            );
        }
        let ok = json!({"post": {"motion_blur": {"shutter": 0.5, "samples": 16}}});
        assert!(issues(ok, Mode::Final).is_empty());
    }

    #[test]
    fn model_geometry_checks_src_and_fit() {
        let model = |m: Value| json!({"nodes": {"car": {"mesh": {"geometry": {"model": m}}}}});
        assert!(issues(
            model(json!({"src": "car.glb", "mesh": "Body", "fit": 4})),
            Mode::Final
        )
        .is_empty());
        let found = issues(model(json!({"src": " ", "fit": 0})), Mode::Final);
        let paths: Vec<&str> = found.iter().map(|i| i.path.as_str()).collect();
        assert!(
            paths.contains(&"/nodes/car/mesh/geometry/model/src"),
            "{paths:?}"
        );
        assert!(
            paths.contains(&"/nodes/car/mesh/geometry/model/fit"),
            "{paths:?}"
        );
        let typo = &issues(model(json!({"src": "car.glb", "fitt": 2})), Mode::Final)[0];
        assert!(
            typo.suggested_fix.contains("`fit`"),
            "{}",
            typo.suggested_fix
        );
        let bone_scene = json!({
            "nodes": {
                "wrist": {},
                "hand": {"mesh": {"geometry": {"model": {
                    "src": "hand.glb",
                    "bones": {"wrist": "wrist", "thumb-tip": "wrst"}
                }}}}
            }
        });
        let bone_issues = issues(bone_scene, Mode::Final);
        assert_eq!(bone_issues.len(), 1, "{bone_issues:?}");
        assert_eq!(
            bone_issues[0].path,
            "/nodes/hand/mesh/geometry/model/bones/thumb-tip"
        );
        assert!(
            bone_issues[0].suggested_fix.contains("`wrist`"),
            "{}",
            bone_issues[0].suggested_fix
        );
    }

    #[test]
    fn invalid_json_is_reported() {
        let v = validate_str("{\"nodes\": {", Mode::Streaming);
        assert_eq!(v.report.issues[0].code, "invalid_json");
    }

    #[test]
    fn typo_gets_did_you_mean_and_move_patch() {
        let i = &issues(
            json!({"nodes": {"orb": {"transform": {"postion": [0, 1, 0]}}}}),
            Mode::Streaming,
        )[0];
        assert_eq!(i.code, "unknown_field");
        assert_eq!(i.path, "/nodes/orb/transform/postion");
        assert!(
            i.suggested_fix.contains("did you mean `position`"),
            "{}",
            i.suggested_fix
        );
        assert!(i
            .suggested_fix
            .contains("\"path\":\"/nodes/orb/transform/position\""));
    }

    #[test]
    fn unknown_variant_and_tagged_form_hint() {
        let i = &issues(
            json!({"nodes": {"a": {"mesh": {"geometry": {"spere": {}}}}}}),
            Mode::Streaming,
        )[0];
        assert_eq!(i.code, "unknown_variant");
        assert!(i.suggested_fix.contains("`sphere`"));
        let i = &issues(
            json!({"nodes": {"a": {"mesh": {"geometry": {"type": "sphere"}}}}}),
            Mode::Streaming,
        )[0];
        assert!(
            i.suggested_fix.contains("single key"),
            "{}",
            i.suggested_fix
        );
        let i = &issues(
            json!({"timeline": {"tracks": {"t": {"target": "a", "property": "position", "keyframes": [{"t": 0, "value": [0,0,0], "easing": "ease_out_cubc"}]}}}}),
            Mode::Streaming,
        )[0];
        assert_eq!(i.path, "/timeline/tracks/t/keyframes/0/easing");
        assert!(i.suggested_fix.contains("ease_out_cubic"));
    }

    #[test]
    fn wrong_type_missing_field_and_bad_color() {
        let i = &issues(json!({"camera": {"fov": "wide"}}), Mode::Streaming)[0];
        assert_eq!(
            (i.code.as_str(), i.path.as_str()),
            ("invalid_type", "/camera/fov")
        );
        assert!(i.suggested_fix.contains("a number"));
        let i = &issues(json!({"nodes": {"a": {"mesh": {}}}}), Mode::Streaming)[0];
        assert_eq!(i.code, "missing_field");
        assert!(i.suggested_fix.contains("geometry"));
        let i = &issues(
            json!({"materials": {"m": {"color": "red"}}}),
            Mode::Streaming,
        )[0];
        assert_eq!(
            (i.code.as_str(), i.path.as_str()),
            ("invalid_color", "/materials/m/color")
        );
    }

    #[test]
    fn dangling_refs_depend_on_mode() {
        let doc =
            json!({"nodes": {"orb": {"mesh": {"geometry": {"sphere": {}}, "material": "glow"}}}});
        let s = issues(doc.clone(), Mode::Streaming);
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].severity, Severity::Warning);
        assert_eq!(s[0].path, "/nodes/orb/mesh/material");
        let f = validate_value(&doc, Mode::Final);
        assert!(!f.report.is_ok());
        assert!(f.renderable().is_none());
    }

    #[cfg(feature = "assets")]
    #[test]
    fn library_material_refs() {
        let ok = issues(
            json!({"nodes": {"road": {"mesh": {"geometry": {"plane": {}}, "material": "materials/asphalt-road"}}}}),
            Mode::Final,
        );
        assert!(ok.is_empty(), "{ok:?}");
        let bad = issues(
            json!({"nodes": {"road": {"mesh": {"geometry": {"plane": {}}, "material": "materials/Asphalt Road"}}}}),
            Mode::Final,
        );
        assert_eq!(bad.len(), 1, "{bad:?}");
        assert_eq!(bad[0].code, "invalid_asset_id");
        assert_eq!(bad[0].path, "/nodes/road/mesh/material");
        assert!(
            bad[0].suggested_fix.contains("\"materials/asphalt-road\""),
            "{}",
            bad[0].suggested_fix
        );
    }

    #[test]
    fn preset_refs() {
        let ok = issues(
            json!({"nodes": {"orb": {"mesh": {"geometry": {"sphere": {}}, "material": "preset:chrome"}}}}),
            Mode::Final,
        );
        assert!(ok.is_empty(), "{ok:?}");
        let bad = issues(
            json!({"nodes": {"orb": {"mesh": {"geometry": {"sphere": {}}, "material": "preset:crome"}}}}),
            Mode::Final,
        );
        assert!(bad[0].suggested_fix.contains("preset:chrome"));
        let bare = issues(
            json!({"nodes": {"orb": {"mesh": {"geometry": {"sphere": {}}, "material": "chrome"}}}}),
            Mode::Streaming,
        );
        assert!(bare[0].suggested_fix.contains("\"preset:chrome\""));
    }

    #[test]
    fn flipbook_ranges_are_checked() {
        let i = issues(
            json!({
                "textures": {"sheet": {"src": "sheet.png"}},
                "materials": {"fx": {"map": {"texture": "sheet", "flipbook": {"columns": 4, "rows": 2, "frames": 9}}}}
            }),
            Mode::Final,
        );
        let bad: Vec<_> = i.iter().filter(|i| i.code == "out_of_range").collect();
        assert_eq!(bad.len(), 1, "{i:?}");
        assert_eq!(
            bad[0].suggested_fix,
            "{\"op\":\"replace\",\"path\":\"/materials/fx/map/flipbook/frames\",\"value\":8}"
        );
        let ok = issues(
            json!({
                "textures": {"mask": {"src": "mask.png"}},
                "materials": {"fx": {"alpha_map": {"texture": "mask", "flipbook": {"columns": 8, "rows": 1, "by": "angle"}}, "alpha_cutoff": 0.5}}
            }),
            Mode::Final,
        );
        assert!(ok.iter().all(|i| i.code != "out_of_range"), "{ok:?}");
        let missing = issues(
            json!({"materials": {"fx": {"alpha_map": {"texture": "nope"}}}}),
            Mode::Final,
        );
        assert!(
            missing
                .iter()
                .any(|i| i.path == "/materials/fx/alpha_map/texture"),
            "{missing:?}"
        );
    }

    #[test]
    fn material_layer_ranges_are_checked() {
        let i = issues(
            json!({"materials": {"felt": {"sheen": 1.5, "specular": -0.2, "clearcoat_roughness": 0.3}}}),
            Mode::Final,
        );
        let fixes: Vec<_> = i
            .iter()
            .filter(|i| i.code == "out_of_range")
            .map(|i| i.suggested_fix.as_str())
            .collect();
        assert!(
            fixes.contains(&"{\"op\":\"replace\",\"path\":\"/materials/felt/sheen\",\"value\":1}")
        );
        assert!(fixes
            .contains(&"{\"op\":\"replace\",\"path\":\"/materials/felt/specular\",\"value\":0}"));
        assert_eq!(fixes.len(), 2, "{fixes:?}");
    }

    #[test]
    fn ranges_carry_replace_patches() {
        let i = issues(json!({"camera": {"fov": 400}}), Mode::Final);
        assert_eq!(i[0].code, "out_of_range");
        assert_eq!(
            i[0].suggested_fix,
            "{\"op\":\"replace\",\"path\":\"/camera/fov\",\"value\":179}"
        );
    }

    #[test]
    fn hierarchy_cycles_and_multiple_content() {
        let i = issues(
            json!({"nodes": {"a": {"parent": "b"}, "b": {"parent": "a"}}}),
            Mode::Final,
        );
        assert!(i.iter().filter(|i| i.code == "cycle").count() >= 1);
        let i = issues(
            json!({"nodes": {"a": {"mesh": {"geometry": {"box": {}}}, "text": {"content": "hi"}}}}),
            Mode::Final,
        );
        assert_eq!(i[0].code, "multiple_content");
    }

    #[cfg(feature = "assets")]
    #[test]
    fn asset_references() {
        let ok = json!({
            "materials": {"oak": {"color": "#6b4a2b"}},
            "nodes": {
                "lamp": {"asset": "street/lamp-post-iron"},
                "tree": {"asset": {"id": "nature/tree-oak", "seed": 3, "materials": {"bark": "oak"}}}
            }
        });
        let v = validate_value(&ok, Mode::Final);
        assert!(v.report.is_clean(), "{}", v.report);

        let bad = json!({
            "nodes": {
                "a": {"asset": "Street/Lamp Post"},
                "b": {"asset": {"id": "nature/tree-oak", "materials": {"bark": "nope"}}},
                "c": {"asset": "street/bench-park", "mesh": {"geometry": {"box": {}}}}
            }
        });
        let i = issues(bad, Mode::Final);
        let get = |code: &str, path: &str| i.iter().find(|x| x.code == code && x.path == path);
        let id = get("invalid_asset_id", "/nodes/a/asset").expect("invalid id");
        assert!(id.suggested_fix.contains("street/lamp-post"), "{id:?}");
        assert!(
            get("dangling_ref", "/nodes/b/asset/materials/bark").is_some(),
            "{i:?}"
        );
        assert!(
            get("asset_with_content", "/nodes/c/asset").is_some(),
            "{i:?}"
        );
    }

    #[test]
    fn texture_checks() {
        let ok = json!({
            "textures": {"logo": {"src": "data:image/png;base64,iVBORw0KGgo="}, "wall": {"src": "img/wall.jpg"}},
            "materials": {"m": {"map": {"texture": "logo", "repeat": [2, 1]}, "emissive": "#fff", "emissive_map": {"texture": "wall"}}},
            "nodes": {"a": {"mesh": {"geometry": {"box": {}}, "material": "m"}}}
        });
        let v = validate_value(&ok, Mode::Final);
        assert!(v.report.is_clean(), "{}", v.report);

        let bad = json!({
            "textures": {"a": {"src": "data:text/plain,hi"}, "b": {"src": "ftp://x/y.png"}, "c": {"src": ""}},
            "materials": {"m": {"map": {"texture": "logo", "repeat": [0, 1]}, "emissive_map": {"texture": "a"}}},
            "nodes": {"n": {"mesh": {"geometry": {"box": {}}, "material": "m"}}}
        });
        let i = issues(bad.clone(), Mode::Final);
        let has = |code: &str, path: &str| i.iter().any(|x| x.code == code && x.path == path);
        assert!(has("invalid_texture", "/textures/a/src"), "{i:?}");
        assert!(has("invalid_texture", "/textures/b/src"));
        assert!(has("invalid_texture", "/textures/c/src"));
        assert!(has("invalid_value", "/materials/m/map/repeat/0"));
        assert!(has("emissive_map_dark", "/materials/m/emissive_map"));
        assert!(i
            .iter()
            .any(|x| x.path == "/materials/m/map/texture" && x.severity == Severity::Error));
        // Streaming: an undefined texture is a warning (it may arrive next).
        let s = issues(bad, Mode::Streaming);
        assert!(s
            .iter()
            .any(|x| x.path == "/materials/m/map/texture" && x.severity == Severity::Warning));
    }

    #[test]
    fn invalid_ids() {
        let i = issues(json!({"nodes": {"my node": {}}}), Mode::Final);
        assert_eq!(i[0].code, "invalid_id");
        assert!(i[0].suggested_fix.contains("my_node"));
        // Expanded scenes keep their generated ids (`.` and `#` joins)...
        let ok = json!({"nodes": {"pip": {}, "pip#arm": {"parent": "pip"}, "pip#arm.rest": {}, "city.lamp_2": {}},
            "timeline": {"duration": 1, "tracks": {"m.1": {"target": "pip#arm", "property": "opacity", "keyframes": [{"t": 0, "value": 1}]}}}});
        let codes: Vec<_> = issues(ok, Mode::Final)
            .into_iter()
            .map(|i| i.code)
            .collect();
        assert!(!codes.contains(&"invalid_id".to_string()), "{codes:?}");
        // ...but empty segments, other ids and template ids stay plain.
        for doc in [
            json!({"nodes": {"a..b": {}}}),
            json!({"nodes": {"a#": {}}}),
            json!({"materials": {"m.1": {}}}),
            json!({"prefabs": {"p": {"nodes": {"x": {}}}}, "nodes": {"a.b": {"use": "p"}}}),
        ] {
            let i = issues(doc.clone(), Mode::Final);
            assert!(i.iter().any(|i| i.code == "invalid_id"), "{doc}");
        }
    }

    #[test]
    fn track_checks() {
        let doc = json!({
            "nodes": {"orb": {}},
            "timeline": {"duration": 2, "tracks": {
                "fade": {"target": "orb", "property": "opacity", "keyframes": [{"t": 1, "value": [1, 1, 1]}, {"t": 0.5, "value": 0.5}]},
                "cam": {"target": "camera", "property": "fov", "keyframes": [{"t": 0, "value": 40}]},
                "late": {"target": "orb", "property": "scale", "keyframes": [{"t": 3, "value": [1, 1, 1]}]}
            }}
        });
        let i = issues(doc, Mode::Final);
        let codes: Vec<&str> = i.iter().map(|i| i.code.as_str()).collect();
        assert!(codes.contains(&"type_mismatch"), "{codes:?}");
        assert!(codes.contains(&"unsorted_keyframes"), "{codes:?}");
        assert!(codes.contains(&"beyond_duration"), "{codes:?}");
        let cam = i
            .iter()
            .find(|i| i.path == "/timeline/tracks/cam/target")
            .unwrap();
        assert!(cam.suggested_fix.contains("$camera"));
    }

    #[test]
    fn state_machine_checks() {
        let doc = json!({
            "nodes": {"btn": {}},
            "state_machines": {"ui": {
                "initial": "idel",
                "states": {"idle": {}, "hover": {"clip": "pulse"}, "orphan": {}},
                "transitions": [
                    {"from": "idle", "to": "hover", "trigger": {"hover_enter": {"node": "buton"}}},
                    {"from": "hover", "to": "gone", "trigger": "clip_end"}
                ]
            }}
        });
        let i = issues(doc, Mode::Final);
        let find = |p: &str| {
            i.iter()
                .find(|i| i.path == p)
                .unwrap_or_else(|| panic!("no issue at {p}: {i:#?}"))
        };
        assert!(find("/state_machines/ui/initial")
            .suggested_fix
            .contains("`idle`"));
        assert!(find("/state_machines/ui/transitions/0/trigger")
            .suggested_fix
            .contains("`btn`"));
        assert_eq!(
            find("/state_machines/ui/transitions/1/to").code,
            "dangling_ref"
        );
        assert_eq!(
            find("/state_machines/ui/states/hover/clip").code,
            "dangling_ref"
        );
    }

    #[test]
    fn unreachable_states_warn() {
        let doc = json!({"state_machines": {"m": {"initial": "a", "states": {"a": {}, "b": {}}}}});
        let i = issues(doc, Mode::Final);
        assert_eq!(i[0].code, "unreachable_state");
        assert_eq!(i[0].severity, Severity::Warning);
    }

    #[test]
    fn loop_seam_detection_understands_full_turns() {
        let doc = |end: f32| {
            json!({
                "nodes": {"orb": {}},
                "timeline": {"duration": 4, "tracks": {"spin": {"target": "orb", "property": "rotation",
                    "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 4, "value": [0, end, 0]}]}}},
                "exports": {"x": {"preset": "x_square"}}
            })
        };
        assert!(issues(doc(360.0), Mode::Final).is_empty());
        let i = issues(doc(90.0), Mode::Final);
        assert_eq!(i[0].code, "loop_seam");
        assert!(i[0].suggested_fix.contains("keyframes/-"));
    }

    #[test]
    fn loop_seam_from_text_entrances() {
        let doc = json!({
            "nodes": {"hook": {"text": {"content": "Hi", "animate_in": {"preset": "pop_in"}}}},
            "timeline": {"duration": 4},
            "exports": {"a": {"preset": "x_1x1"}, "b": {"preset": "x_9x16"}}
        });
        let i = issues(doc, Mode::Final);
        assert_eq!(i.len(), 1, "reported once, not per export: {i:?}");
        assert_eq!(i[0].code, "loop_seam");
        assert_eq!(i[0].path, "/nodes/hook/text/animate_in");
    }

    #[test]
    fn export_checks() {
        let doc = json!({"exports": {
            "odd": {"format": "mp4", "width": 1081, "height": 1080},
            "long": {"preset": "x_gif", "duration": 30},
            "cap": {"preset": "x_landscape", "captions": [{"start": 2, "end": 1, "text": "hi"}]}
        }});
        let codes: Vec<String> = issues(doc, Mode::Final)
            .into_iter()
            .map(|i| i.code)
            .collect();
        assert!(codes.contains(&"odd_dimensions".to_string()), "{codes:?}");
        assert!(codes.contains(&"platform_limit".to_string()), "{codes:?}");
        assert!(codes.contains(&"out_of_range".to_string()), "{codes:?}");
    }

    #[test]
    fn path_and_signal_checks() {
        let ok = json!({
            "paths": {"road": {"polyline": {"points": [[0,0,0],[0,0,-50]], "corner_radius": 2}}},
            "signals": {"light": {"phases": [{"state": "go", "duration": 4}, {"state": "stop", "duration": 4}]}},
            "nodes": {
                "car": {"follow": {"path": "road", "speed": 8, "stops": [{"at": 20, "signal": "light"}]}},
                "lamp": {"show_when": {"signal": "light", "states": ["stop"]}},
                "crowd": {"mesh": {"geometry": {"box": {}}, "instances": {"path": {"path": "road", "count": 5}}}}
            }
        });
        assert!(issues(ok, Mode::Final).is_empty());
        let i = issues(
            json!({
                "paths": {"road": {"bezier": {"points": [[0,0,0],[1,0,0]]}}, "spare": {"polyline": {"points": [[0,0,0],[1,0,0]]}}},
                "signals": {"red": {"phases": [{"state": "stop", "duration": 2}]}},
                "nodes": {
                    "car": {"follow": {"path": "raod", "speed": 0, "stops": [{"at": 5, "signal": "rde"}]}}
                }
            }),
            Mode::Final,
        );
        let find = |code: &str, path: &str| {
            i.iter()
                .find(|x| x.code == code && x.path == path)
                .unwrap_or_else(|| panic!("no {code} at {path}: {i:#?}"))
        };
        assert!(find("dangling_ref", "/nodes/car/follow/path")
            .suggested_fix
            .contains("`road`"));
        assert!(find("dangling_ref", "/nodes/car/follow/stops/0/signal")
            .suggested_fix
            .contains("`red`"));
        find("out_of_range", "/nodes/car/follow/speed");
        assert!(find("invalid_path", "/paths/road").message.contains("3k+1"));
        find("unused_path", "/paths/spare");
        find("never_go", "/signals/red/phases");
        // A stop beyond the end of the path.
        let i = issues(
            json!({
                "paths": {"p": {"polyline": {"points": [[0,0,0],[10,0,0]]}}},
                "signals": {"s": {"phases": [{"state": "go", "duration": 1}]}},
                "nodes": {"n": {"follow": {"path": "p", "stops": [{"at": 30, "signal": "s"}]}}}
            }),
            Mode::Final,
        );
        assert_eq!(i[0].code, "out_of_range");
        assert_eq!(i[0].path, "/nodes/n/follow/stops/0/at");
    }

    #[test]
    fn shot_checks() {
        let ok = json!({
            "canvas": {"fps": 24},
            "timeline": {"duration": 5},
            "nodes": {"bus": {}},
            "shots": [
                {"duration": 2.5, "camera": {"position": [0, 5, 10], "target": [0, 0, 0], "focal_length": 35}},
                {"duration": 2.5, "follow": "bus", "camera": {"position": [0, 2, 6]}, "to": {"fov": 30}}
            ]
        });
        assert!(issues(ok, Mode::Final).is_empty());
        let i = issues(
            json!({
                "canvas": {"fps": 24},
                "timeline": {"duration": 5},
                "camera": {"move": {"preset": "orbit"}},
                "shots": [
                    {"duration": 1.01, "camera": {"fov": 500}},
                    {"duration": 1, "follow": "bsu"}
                ]
            }),
            Mode::Final,
        );
        let find = |code: &str, path: &str| {
            i.iter()
                .find(|x| x.code == code && x.path == path)
                .unwrap_or_else(|| panic!("no {code} at {path}: {i:#?}"))
        };
        assert!(find("cut_between_frames", "/shots/0/duration")
            .suggested_fix
            .contains("\"value\":1"));
        find("out_of_range", "/shots/0/camera/fov");
        find("dangling_ref", "/shots/1/follow");
        assert!(find("shots_length", "/shots/1/duration")
            .suggested_fix
            .contains("\"value\":3.9"));
        find("camera_move_ignored", "/camera/move");
    }

    #[test]
    fn stylised_shading_checks() {
        let ok = json!({
            "post": {"color_management": "legacy", "tone_mapping": "none"},
            "lighting": {"shadows": {"softness": 3, "strength": 0.5}},
            "materials": {"m": {"shading": "toon", "bands": 4, "outline": {"width": 0.05}}},
            "nodes": {"n": {"mesh": {"geometry": {"box": {}}, "material": "m"}}}
        });
        assert!(issues(ok, Mode::Final).is_empty());
        let i = issues(
            json!({
                "lighting": {"shadows": {"softness": 20}},
                "materials": {"m": {"bands": 12, "outline": {"width": 3}}},
                "nodes": {"n": {"mesh": {"geometry": {"box": {}}, "material": "m"}}}
            }),
            Mode::Final,
        );
        let codes: Vec<(&str, &str)> = i
            .iter()
            .map(|x| (x.code.as_str(), x.path.as_str()))
            .collect();
        for want in [
            ("out_of_range", "/lighting/shadows/softness"),
            ("out_of_range", "/materials/m/bands"),
            ("bands_ignored", "/materials/m/bands"),
            ("out_of_range", "/materials/m/outline/width"),
        ] {
            assert!(codes.contains(&want), "{want:?} not in {codes:?}");
        }
    }

    #[test]
    fn instance_checks() {
        let i = issues(
            json!({"nodes": {"f": {"mesh": {"geometry": {"box": {}}, "instances": {"grid": {"count": [2000, 1000, 1]}}}}}}),
            Mode::Final,
        );
        assert_eq!(i[0].code, "over_budget");
        let i = issues(
            json!({"nodes": {"f": {"mesh": {"geometry": {"box": {}}, "instances": {"ring": {"count": 0}}}}}}),
            Mode::Final,
        );
        assert_eq!(i[0].code, "empty_instances");
    }

    #[test]
    fn did_you_mean_basics() {
        assert_eq!(
            did_you_mean("postion", ["position", "rotation"]),
            Some("position")
        );
        assert_eq!(did_you_mean("xyz", ["position", "rotation"]), None);
        assert_eq!(did_you_mean("Sphere", ["sphere"]), Some("sphere"));
    }

    #[test]
    fn issues_serialize_with_required_keys() {
        let i = &issues(json!({"camera": {"fov": 0}}), Mode::Final)[0];
        let v = serde_json::to_value(i).unwrap();
        for k in ["path", "message", "suggested_fix", "severity", "code"] {
            assert!(v.get(k).is_some(), "missing {k}");
        }
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn cloth_values_and_pins_are_checked() {
        let bad = issues(
            json!({
                "nodes": {
                    "c": {
                        "cloth": {
                            "size": [0.0, 2.0],
                            "segments": [1, 100],
                            "damping": 2.0,
                            "substeps": 0,
                            "wind": {"direction": [0, 0, 0], "strength": 5.0},
                            "pins": [
                                {},
                                {"uv": [1.5, 0.0], "node": "missing_pole"}
                            ],
                            "material": "missing_mat"
                        }
                    }
                }
            }),
            Mode::Final,
        );
        let codes: Vec<(&str, &str)> = bad
            .iter()
            .map(|x| (x.code.as_str(), x.path.as_str()))
            .collect();
        for want in [
            ("out_of_range", "/nodes/c/cloth/size/0"),
            ("out_of_range", "/nodes/c/cloth/segments/0"),
            ("out_of_range", "/nodes/c/cloth/segments/1"),
            ("out_of_range", "/nodes/c/cloth/damping"),
            ("out_of_range", "/nodes/c/cloth/substeps"),
            ("wind_direction_zero", "/nodes/c/cloth/wind/direction"),
            ("cloth_pin_empty", "/nodes/c/cloth/pins/0"),
            ("out_of_range", "/nodes/c/cloth/pins/1/uv/0"),
            ("dangling_ref", "/nodes/c/cloth/pins/1/node"),
            ("dangling_ref", "/nodes/c/cloth/material"),
        ] {
            assert!(codes.contains(&want), "{want:?} not in {codes:?}");
        }
        assert!(bad.iter().all(|x| !x.suggested_fix.is_empty()));
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn outdoor_world_fields_validate() {
        let v = json!({
            "lighting": {"rig": null, "lights": {"fill": {"hemisphere": {}}}},
            "environment": {
                "fog": {"density": 0.01, "height": -4, "height_falloff": 12},
                "wind": {"amount": 0.3, "speed": 0.9}
            },
            "nodes": {
                "ground": {"mesh": {"geometry": {"terrain": {
                    "valley": {"width": 10, "walls": 8, "rise": 12},
                    "bowl": {"radius": 5, "depth": 3}
                }}}},
                "grass": {"parent": "ground", "mesh": {
                    "geometry": {"blade": {}},
                    "wind": true,
                    "instances": {"on_terrain": {"terrain": "ground", "count": 10, "min_y": -1}}
                }}
            }
        });
        let i = issues(v, Mode::Final);
        assert!(i.is_empty(), "{i:?}");
    }
}

#[cfg(all(test, feature = "face"))]
mod face_tests {
    use super::*;
    use serde_json::json;

    fn singer(lipsync: Value, face: Value) -> Value {
        json!({
            "audio": [{"src": "line.wav"}],
            "nodes": {
                "rig": {},
                "neck": {"parent": "rig"},
                "head": {"parent": "neck", "face": face},
                "jaw": {"parent": "head"},
                "eye_l": {"parent": "head"},
                "eye_r": {"parent": "head"},
                "mic": {"transform": {"position": [0, 1, 2]}}
            },
            "timeline": {"duration": 4, "lipsync": {"sing": lipsync}}
        })
    }

    fn issues(v: &Value) -> Vec<Issue> {
        validate_value(v, Mode::Final).report.issues
    }

    /// Applies an issue's fix (a JSON patch op) and returns the new issues.
    fn fixed(mut v: Value, issue: &Issue) -> Vec<Issue> {
        let op: PatchOp = serde_json::from_str(&issue.suggested_fix)
            .unwrap_or_else(|e| panic!("fix is not a patch: {} ({e})", issue.suggested_fix));
        apply_patch(&mut v, &[op]).unwrap();
        issues(&v)
    }

    fn good() -> Value {
        singer(
            json!({"target": "head", "audio": 0, "jaw": {"node": "jaw"},
                "visemes": [{"t": 0, "v": "X"}, {"t": 0.2, "v": "D"}, {"t": 0.5, "v": "B"}]}),
            json!({"blink": {}, "eyes": {"nodes": ["eye_l", "eye_r"], "look_at": "$camera"},
                "head": {"node": "head", "look_at": "mic", "neck": "neck"}, "breathe": {"node": "rig"}}),
        )
    }

    fn skinned(skin: Value) -> Value {
        json!({
            "textures": {"regions": {"src": "regions.png"}, "creases": {"src": "creases.png"}},
            "materials": {"face": {"skin": skin}},
            "nodes": {"head": {"mesh": {"geometry": {"sphere": {}}, "material": "face"}}}
        })
    }

    #[test]
    fn skin_validates() {
        assert!(issues(&skinned(json!({}))).is_empty());
        let full = skinned(json!({
            "regions": {"texture": "regions"},
            "lips": {"wet": 0.8, "angle": 5},
            "mouth": {"open": {"jawOpen": 1, "mouthFunnel": 0.3}},
            "wrinkles": {"map": {"texture": "creases"}, "smile": {"mouthSmileLeft": 1}}
        }));
        assert!(issues(&full).is_empty(), "{:?}", issues(&full));
        let bad = skinned(
            json!({"scatter": 3, "pores": {"scale": 0}, "regions": {"texture": "regoins"}}),
        );
        let i = issues(&bad);
        let at = |path: &str| i.iter().find(|x| x.path == path).unwrap();
        assert_eq!(at("/materials/face/skin/scatter").code, "out_of_range");
        assert!(fixed(bad.clone(), at("/materials/face/skin/scatter"))
            .iter()
            .all(|x| x.path != "/materials/face/skin/scatter"));
        assert_eq!(at("/materials/face/skin/pores/scale").code, "out_of_range");
        assert!(at("/materials/face/skin/regions/texture")
            .suggested_fix
            .contains("regions"));
    }

    #[test]
    fn wrinkles_need_a_map() {
        let v = skinned(json!({"wrinkles": {"strength": 1}}));
        let i = issues(&v);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "wrinkles_without_map");
        assert_eq!(i[0].path, "/materials/face/skin/wrinkles");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn skin_on_toon_shading_is_ignored() {
        let mut v = skinned(json!({}));
        v["materials"]["face"]["shading"] = json!("toon");
        let i = issues(&v);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "skin_ignored");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn skin_lobes_and_transmission_validate() {
        let v =
            skinned(json!({"gloss_roughness": 0.15, "gloss_mask": 0.6, "thin_transmission": 0.4}));
        assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        let bad = skinned(json!({"gloss_roughness": 0.01, "thin_transmission": 2}));
        let i = issues(&bad);
        assert_eq!(i.len(), 2, "{i:?}");
        assert!(i.iter().all(|x| x.code == "out_of_range"));
        assert!(fixed(bad, &i[0]).len() == 1);
    }

    fn human(materials: Value, geometry: Value) -> Value {
        json!({
            "materials": materials,
            "nodes": {"part": {"mesh": {"geometry": geometry, "material": "m"}}}
        })
    }

    #[test]
    fn eyes_tears_and_hair_validate() {
        for m in [
            json!({"eye": {"iris": {"depth": 0.1}, "cornea": {"ior": 1.376}, "lid": {"occlusion": 0.3}}}),
            json!({"tear": {}}),
            json!({"hair": {"melanin": 0.7, "shift": -6}, "alpha_to_coverage": true}),
        ] {
            let v = human(json!({ "m": m }), json!({"sphere": {}}));
            assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        }
        let bad = human(
            json!({"m": {"eye": {"cornea": {"ior": 3}}, "hair": {"jitter": 0.9}}}),
            json!({"sphere": {}}),
        );
        let i = issues(&bad);
        let at = |path: &str| i.iter().find(|x| x.path == path).unwrap();
        assert_eq!(at("/materials/m/eye/cornea/ior").code, "out_of_range");
        assert_eq!(at("/materials/m/hair/jitter").code, "out_of_range");
        let both = at("/materials/m/eye");
        assert_eq!(both.code, "face_layers_conflict");
        assert!(fixed(bad.clone(), both)
            .iter()
            .all(|x| x.code != "face_layers_conflict"));
    }

    #[test]
    fn face_layer_bounds_are_inclusive() {
        for m in [
            json!({"eye": {"iris": {"radius": 0.01, "limbus": 0.5}, "cornea": {"roughness": 0.01}, "lid": {"occlusion": 0.8}}}),
            json!({"tear": {"f0": 0.2, "fade": 0.5, "roughness": 0.01}}),
        ] {
            let v = human(json!({ "m": m }), json!({"sphere": {}}));
            assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        }
        let over = human(json!({"m": {"tear": {"f0": 0.21}}}), json!({"sphere": {}}));
        let i = issues(&over);
        assert_eq!(i.len(), 1, "{i:?}");
        assert!(fixed(over, &i[0]).is_empty());
    }

    #[test]
    fn cavities_zones_and_mouth_validate() {
        let full = skinned(json!({
            "cavity": {"map": {"texture": "regions"}, "from_occlusion": 0.35, "shadow_offset": 0.2},
            "zones": {"map": {"texture": "regions"}, "t_zone": 1.5, "nose_tip": 2, "lower_lids": 1.3},
            "back_scatter": 0.4,
            "mouth": {"teeth_scatter": 0.4, "mucosa_roughness": 0.12, "aperture": 0.7}
        }));
        assert!(issues(&full).is_empty(), "{:?}", issues(&full));
        let occluded = skinned(json!({"cavity": {"from_occlusion": 0.3}}));
        assert!(issues(&occluded).is_empty(), "{:?}", issues(&occluded));
        let bad = skinned(json!({
            "cavity": {"map": {"texture": "regions"}, "rim": 2},
            "zones": {"map": {"texture": "regions"}, "nose_tip": 5},
            "back_scatter": 1.5,
            "mouth": {"teeth_scatter": -0.1, "mucosa_roughness": 0.01, "aperture": 2}
        }));
        let i = issues(&bad);
        assert_eq!(i.len(), 6, "{i:?}");
        assert!(i.iter().all(|x| x.code == "out_of_range"), "{i:?}");
        for p in [
            "/materials/face/skin/cavity/rim",
            "/materials/face/skin/zones/nose_tip",
            "/materials/face/skin/back_scatter",
            "/materials/face/skin/mouth/teeth_scatter",
            "/materials/face/skin/mouth/mucosa_roughness",
            "/materials/face/skin/mouth/aperture",
        ] {
            let issue = i.iter().find(|x| x.path == p).unwrap();
            assert!(fixed(bad.clone(), issue).iter().all(|x| x.path != p), "{p}");
        }
    }

    #[test]
    fn correctives_validate() {
        let mut v = good();
        assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        v["nodes"]["head"]["face"]["correctives"] = json!([
            {"target": "cheekSquintLeft", "from": ["jawOpen", "mouthStretchLeft"], "weight": 0.5},
            {"target": "noseSneerLeft", "from": ["jawOpen"]}
        ]);
        assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        v["nodes"]["head"]["face"]["correctives"] =
            json!([{"target": "cheekSquintLeft", "from": [], "weight": 3}]);
        let i = issues(&v);
        assert_eq!(i.len(), 2, "{i:?}");
        let weight = i
            .iter()
            .find(|x| x.path == "/nodes/head/face/correctives/0/weight")
            .unwrap();
        assert_eq!(weight.code, "out_of_range");
        let empty = i
            .iter()
            .find(|x| x.code == "corrective_without_sources")
            .unwrap();
        assert_eq!(empty.path, "/nodes/head/face/correctives/0/from");
        assert!(fixed(v, empty).is_empty());
    }

    #[test]
    fn cavities_need_a_source_and_zones_a_map() {
        let v = skinned(json!({"cavity": {}}));
        let i = issues(&v);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "cavity_without_source");
        assert_eq!(i[0].path, "/materials/face/skin/cavity");
        assert!(fixed(v, &i[0]).is_empty());
        let v = skinned(json!({"zones": {"nose_tip": 2}}));
        let i = issues(&v);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "zones_without_map");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn cornea_sclera_lash_and_hair_variation_validate() {
        for m in [
            json!({"eye": {
                "cornea": {"coat_roughness": 0.015, "catchlight_shape": "rect", "light_extent": [0.6, 0.9]},
                "lid": {"lash": 0.25, "lash_distance": 2.5},
                "sclera": {"scatter": 0.5, "radius": 0.5, "color": "#ffb4a4"}
            }}),
            json!({"eye": {"cornea": {"catchlight_shape": "round"}, "sclera": {}}}),
            json!({"hair": {"roughness_jitter": 0.2, "multiple_scatter": 0.8, "root_occlusion": 0.4, "root_fade": 0.12}}),
        ] {
            let v = human(json!({ "m": m }), json!({"sphere": {}}));
            assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        }
        let bad = human(
            json!({"m": {"eye": {
                "cornea": {"coat_roughness": 0.5, "light_extent": [0, 20]},
                "lid": {"lash": 0.9, "lash_distance": 0},
                "sclera": {"scatter": 2, "radius": 9}
            }}}),
            json!({"sphere": {}}),
        );
        let i = issues(&bad);
        assert_eq!(i.len(), 7, "{i:?}");
        assert!(i.iter().all(|x| x.code == "out_of_range"), "{i:?}");
        for issue in &i {
            assert!(fixed(bad.clone(), issue)
                .iter()
                .all(|x| x.path != issue.path));
        }
        let hair = human(
            json!({"m": {"hair": {"roughness_jitter": 0.6, "multiple_scatter": 3, "root_occlusion": 1.2, "root_fade": 0}}}),
            json!({"sphere": {}}),
        );
        let i = issues(&hair);
        assert_eq!(i.len(), 4, "{i:?}");
        assert!(i.iter().all(|x| x.code == "out_of_range"));
    }

    #[test]
    fn eyes_on_unlit_materials_are_ignored() {
        let v = human(
            json!({"m": {"unlit": true, "eye": {}}}),
            json!({"sphere": {}}),
        );
        let i = issues(&v);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "face_layer_ignored");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn grooms_validate() {
        let groom = json!({"hair": {"strands": [
            {"points": [[0, 0, 0], [0, 0.01, 0.002], [0, 0.02, 0.006]]},
            {"points": [[0.001, 0, 0], [0.001, 0.012, 0.003]], "melanin": 0.3}
        ]}});
        let v = human(json!({"m": {"hair": {}}}), groom);
        assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        let short = human(
            json!({"m": {"hair": {}}}),
            json!({"hair": {"strands": [{"points": [[0, 0, 0]]}]}}),
        );
        let i = issues(&short);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "groom_short_strand");
        assert!(fixed(short, &i[0]).is_empty());
        let data = human(
            json!({"m": {"hair": {}}}),
            json!({"hair": {"data": "data:application/octet-stream;base64,AAAA"}}),
        );
        let i = issues(&data);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "groom_bad_data");
        assert!(fixed(data, &i[0]).is_empty());
    }

    #[test]
    fn a_complete_face_is_clean() {
        let v = good();
        assert!(issues(&v).is_empty(), "{:?}", issues(&v));
        let s: Scene = serde_json::from_value(v).unwrap();
        assert_eq!(s.timeline.lipsync["sing"].visemes[1].v, crate::Viseme::D);
    }

    #[test]
    fn missing_audio_names_the_last_clip() {
        let mut v = good();
        v["timeline"]["lipsync"]["sing"]["audio"] = json!(3);
        let i = issues(&v);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "lipsync_bad_audio");
        assert!(fixed(v.clone(), &i[0]).is_empty());
        v["timeline"]["lipsync"]["sing"]["audio"] = json!("lnie.wav");
        let i = issues(&v);
        assert_eq!(i[0].code, "lipsync_bad_audio");
        assert!(i[0].suggested_fix.contains("line.wav"));
        assert!(fixed(v.clone(), &i[0]).is_empty());
        // While streaming the clip may still be on its way.
        v.as_object_mut().unwrap().remove("audio");
        let s = validate_value(&v, Mode::Streaming).report.issues;
        assert_eq!(s[0].code, "lipsync_bad_audio");
        assert_eq!(s[0].severity, Severity::Warning);
    }

    #[test]
    fn src_refs_resolve() {
        let mut v = good();
        v["timeline"]["lipsync"]["sing"]["audio"] = json!("line.wav");
        assert!(issues(&v).is_empty());
    }

    #[test]
    fn unsorted_cues_get_a_sorted_replacement() {
        let mut v = good();
        v["timeline"]["lipsync"]["sing"]["visemes"] =
            json!([{"t": 0.5, "v": "B"}, {"t": 0.1, "v": "E"}]);
        let i = issues(&v);
        assert_eq!(i[0].code, "visemes_unsorted");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn unknown_viseme_keys_move_to_the_letter() {
        let mut v = good();
        v["timeline"]["lipsync"]["sing"]["shapes"] = json!({"d": {"jawOpen": 0.9}});
        let i = issues(&v);
        assert_eq!(i[0].code, "unknown_viseme");
        assert!(i[0].suggested_fix.contains("/shapes/D"));
        assert!(fixed(v.clone(), &i[0]).is_empty());
        v["timeline"]["lipsync"]["sing"]["shapes"] = json!({"open": {"jawOpen": 0.9}});
        let i = issues(&v);
        assert_eq!(i[0].code, "unknown_viseme");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn lipsync_in_a_clip_moves_to_the_main_timeline() {
        let mut v = good();
        let track = v["timeline"]["lipsync"]["sing"].take();
        v["timeline"]["lipsync"] = json!({});
        v["clips"] = json!({"talk": {"duration": 2, "lipsync": {"sing": track}}});
        let i = issues(&v);
        assert_eq!(i.len(), 1, "{i:?}");
        assert_eq!(i[0].code, "lipsync_in_clip");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn no_cues_warns_with_the_cli_command() {
        let mut v = good();
        v["timeline"]["lipsync"]["sing"]["visemes"] = json!([]);
        let i = issues(&v);
        assert_eq!(i[0].code, "lipsync_no_visemes");
        assert_eq!(i[0].severity, Severity::Warning);
        assert!(i[0].suggested_fix.contains("motion-sdk lipsync line.wav"));
    }

    #[test]
    fn dangling_face_refs() {
        let v = singer(
            json!({"target": "hed", "audio": 0, "visemes": [{"t": 0, "v": "A"}]}),
            json!({"eyes": {"nodes": ["eye_l", "eye_x"], "look_at": "camera"},
                "head": {"node": "head", "look_at": "mike"}}),
        );
        let i = issues(&v);
        let paths: Vec<&str> = i.iter().map(|i| i.path.as_str()).collect();
        assert_eq!(
            paths,
            [
                "/nodes/head/face/eyes/nodes/1",
                "/nodes/head/face/eyes/look_at",
                "/nodes/head/face/head/look_at",
                "/timeline/lipsync/sing/target"
            ]
        );
        assert!(i.iter().all(|i| i.code == "dangling_ref"));
        assert!(i[1].suggested_fix.contains("$camera"));
        assert!(fixed(v.clone(), &i[1]).len() == 3);
        assert!(i[3].suggested_fix.contains("`head`"));
    }

    #[test]
    fn a_neck_below_the_head_is_reparented() {
        let mut v = good();
        v["nodes"]["head"]["face"]["head"]["neck"] = json!("mic");
        let i = issues(&v);
        assert_eq!(i[0].code, "face_bad_neck");
        assert!(fixed(v, &i[0]).is_empty());
    }

    #[test]
    fn looking_at_your_own_child_is_flagged() {
        let mut v = good();
        v["nodes"]["head"]["face"]["head"]["look_at"] = json!("jaw");
        let i = issues(&v);
        assert_eq!(i[0].code, "rig_bad_target");
    }

    #[test]
    fn ranges_clamp() {
        let mut v = good();
        v["timeline"]["lipsync"]["sing"]["blend"] = json!(2);
        v["timeline"]["lipsync"]["sing"]["jaw"]["axis"] = json!([0, 0, 0]);
        v["nodes"]["head"]["face"]["blink"]["duration"] = json!(0);
        v["nodes"]["head"]["face"]["eyes"]["range"] = json!([120, 20]);
        let i = issues(&v);
        assert_eq!(i.len(), 4, "{i:?}");
        assert!(i.iter().all(|i| i.code == "out_of_range"));
        let mut v2 = v.clone();
        for issue in &i {
            let op: PatchOp = serde_json::from_str(&issue.suggested_fix).unwrap();
            apply_patch(&mut v2, &[op]).unwrap();
        }
        assert!(issues(&v2).is_empty(), "{:?}", issues(&v2));
    }
}
