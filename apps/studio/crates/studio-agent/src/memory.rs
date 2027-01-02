//! What a model is told about earlier turns. Recent turns are replayed in full and
//! older ones are folded into a scene ledger, built without calling a model. The
//! stored thread is never changed; only this view of it is.

use crate::provider::Message;
use crate::routing::LedgerConfig;
use studio_cmd::{Command, Turn, TurnStatus};
use studio_db::SceneStore;

/// The model-facing view of a thread.
#[derive(Debug, Default)]
pub struct History {
    pub ledger: Option<String>,
    /// The latest turns, oldest first, as chat messages.
    pub recent: Vec<Message>,
}

/// Keeps the last `keep` turns in full and summarises the rest.
pub fn view(
    turns: &[Turn],
    scene: &SceneStore,
    keep: usize,
    prompt: &str,
    config: &LedgerConfig,
) -> History {
    let split = turns.len().saturating_sub(keep);
    let (older, recent) = turns.split_at(split);
    let carrying_on = is_continuation(prompt, config);
    let ledger = (!older.is_empty() || (carrying_on && !turns.is_empty()))
        .then(|| ledger(turns, older, scene, prompt, config));
    History {
        ledger,
        recent: recent.iter().flat_map(replay).collect(),
    }
}

fn replay(turn: &Turn) -> [Message; 2] {
    let mut prompt = turn.prompt.clone();
    if !turn.memory.steers.is_empty() {
        prompt.push_str(&format!(
            "\n(Added while working: {})",
            turn.memory.steers.join("; ")
        ));
    }
    let mut reply = turn.reply.clone();
    match turn.status {
        TurnStatus::Applied if !turn.ops.is_empty() => {
            let ops: Vec<&str> = turn.ops.iter().take(12).map(String::as_str).collect();
            reply = format!("{reply}\n(Edits: {})", ops.join("; "));
        }
        TurnStatus::Reverted | TurnStatus::Undone => {
            reply = format!("{reply}\n(These edits were later undone.)");
        }
        _ => {}
    }
    let saved = saved_paths(turn);
    if !saved.is_empty() {
        reply = format!("{reply}\n(Saved: {})", saved.join(", "));
    }
    [Message::user(prompt), Message::model(reply)]
}

fn saved_paths(turn: &Turn) -> Vec<&str> {
    turn.assets
        .iter()
        .filter_map(|a| a.path.as_deref())
        .collect()
}

/// Lower-case words, with curly apostrophes made straight.
fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .replace('\u{2019}', "'")
        .split(|c: char| !(c.is_alphanumeric() || c == '\''))
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

/// Whether a prompt only asks to carry on, such as "ok, continue".
pub fn is_continuation(prompt: &str, config: &LedgerConfig) -> bool {
    let said = words(prompt);
    let mut phrases: Vec<Vec<String>> = config.continuations.iter().map(|p| words(p)).collect();
    phrases.sort_by_key(|p| std::cmp::Reverse(p.len()));
    let mut at = 0;
    while at < said.len() {
        match phrases
            .iter()
            .find(|p| !p.is_empty() && said[at..].starts_with(p))
        {
            Some(phrase) => at += phrase.len(),
            None => return false,
        }
    }
    !said.is_empty()
}

/// A full stop inside a number or a file name does not end a sentence.
fn sentences(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut open = 0;
    for (at, c) in text.char_indices() {
        let end = at + c.len_utf8();
        let ends = c == '\n'
            || (matches!(c, '.' | '!' | '?' | ';')
                && text[end..].chars().next().is_none_or(char::is_whitespace));
        if ends {
            out.push(&text[open..end]);
            open = end;
        }
    }
    out.push(&text[open..]);
    out.into_iter()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect()
}

fn is_constraint(sentence: &str, markers: &[Vec<String>]) -> bool {
    let said = words(sentence);
    markers
        .iter()
        .any(|m| !m.is_empty() && said.windows(m.len()).any(|w| w == m.as_slice()))
}

fn shortened(text: &str, limit: usize) -> String {
    let line = text.split_whitespace().collect::<Vec<_>>().join(" ");
    match line.char_indices().nth(limit) {
        Some((at, _)) => format!("{}…", &line[..at]),
        None => line,
    }
}

fn push_unique(list: &mut Vec<String>, item: String) {
    if !list.iter().any(|i| i.eq_ignore_ascii_case(&item)) {
        list.push(item);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Change {
    Added,
    Changed,
    Removed,
}

/// Ids touched by earlier edits, grouped by what they are.
#[derive(Default)]
struct Touched {
    entries: Vec<(&'static str, String, Change)>,
}

impl Touched {
    fn mark(&mut self, group: &'static str, id: &str, change: Change) {
        match self
            .entries
            .iter_mut()
            .find(|(g, i, _)| *g == group && i == id)
        {
            // Something added and then adjusted is still something added.
            Some(entry) if change == Change::Changed => {
                if entry.2 == Change::Removed {
                    entry.2 = change;
                }
            }
            Some(entry) => entry.2 = change,
            None => self.entries.push((group, id.to_string(), change)),
        }
    }

    fn line(&self, group: &str) -> Option<String> {
        let parts: Vec<String> = [
            (Change::Added, "added"),
            (Change::Changed, "changed"),
            (Change::Removed, "removed"),
        ]
        .iter()
        .filter_map(|(change, verb)| {
            let ids: Vec<&str> = self
                .entries
                .iter()
                .filter(|(g, _, c)| *g == group && c == change)
                .map(|(_, id, _)| id.as_str())
                .collect();
            (!ids.is_empty()).then(|| format!("{verb} {}", ids.join(", ")))
        })
        .collect();
        (!parts.is_empty()).then(|| format!("- {group}: {}", parts.join("; ")))
    }
}

fn group_of(scene: &SceneStore, id: &str) -> &'static str {
    match scene.object(id) {
        Some(o) if o.light.is_some() => "lights",
        Some(o) if o.camera.is_some() => "cameras",
        _ => "objects",
    }
}

/// Reads what a turn did from the commands that would undo it.
fn touched(scene: &SceneStore, inverse: &[Command], out: &mut Touched) {
    use Change::{Added, Changed, Removed};
    // Inverses run newest first, so they are read back into the order of the edits.
    for command in inverse.iter().rev() {
        match command {
            Command::UndoAdd { id } => out.mark(group_of(scene, id), id, Added),
            Command::UndoAddMaterial { id } => out.mark("materials", id, Added),
            Command::RestoreObjects { objects, .. } => {
                for removed in objects {
                    let object = &removed.object;
                    let group = if object.light.is_some() {
                        "lights"
                    } else if object.camera.is_some() {
                        "cameras"
                    } else {
                        "objects"
                    };
                    out.mark(group, &object.id, Removed);
                }
            }
            Command::RestoreMaterial { material, .. } => {
                out.mark("materials", &material.id, Removed);
            }
            Command::RestoreObject { object, .. } => {
                out.mark(group_of(scene, &object.id), &object.id, Changed);
            }
            Command::SetMaterialParam { material, .. } => {
                out.mark("materials", material, Changed);
            }
            Command::UpdateMaterial { id, .. } => out.mark("materials", id, Changed),
            Command::SetTransform { object, .. }
            | Command::AddModifier { object, .. }
            | Command::RemoveModifier { object, .. }
            | Command::RestoreModifier { object, .. }
            | Command::SetModifierParam { object, .. }
            | Command::SetModifierEnabled { object, .. }
            | Command::SetVisibility { object, .. }
            | Command::SetLocked { object, .. } => {
                out.mark(group_of(scene, object), object, Changed);
            }
            Command::AssignMaterial { object_id, .. } => {
                out.mark(group_of(scene, object_id), object_id, Changed);
            }
            Command::SetGeometry { id, .. }
            | Command::SetSvg { id, .. }
            | Command::SetText { id, .. }
            | Command::SetNode2d { id, .. }
            | Command::SetComponents { id, .. } => out.mark("objects", id, Changed),
            Command::SetShots { .. } => out.mark("scene settings", "shots", Changed),
            Command::MoveLight { light, .. } | Command::SetLightParam { light, .. } => {
                out.mark("lights", light, Changed);
            }
            Command::SetLight { id, .. } => out.mark("lights", id, Changed),
            Command::SetCameraParam { camera, .. } => out.mark("cameras", camera, Changed),
            Command::SetActiveCamera { id, .. } => out.mark("cameras", id, Changed),
            Command::SetKeyframe {
                object_id,
                property,
                ..
            } => {
                out.mark(
                    "keyframe tracks",
                    &format!("{object_id}.{property}"),
                    Changed,
                );
            }
            Command::DeleteKeyframe { track_id, .. } | Command::RestoreTrack { track_id, .. } => {
                let name = scene
                    .settings
                    .timeline
                    .tracks
                    .iter()
                    .find(|t| t.id == *track_id)
                    .map_or_else(
                        || track_id.clone(),
                        |t| format!("{}.{}", t.object, t.property),
                    );
                out.mark("keyframe tracks", &name, Changed);
            }
            Command::SetEnvironment { .. } | Command::RestoreEnvironment { .. } => {
                out.mark("scene settings", "environment", Changed);
            }
            Command::SetTimeline { .. } | Command::RestoreTimeline { .. } => {
                out.mark("scene settings", "timeline", Changed);
            }
            Command::SetPostParam { .. } => out.mark("scene settings", "post", Changed),
            Command::SetRenderParam { .. } => out.mark("scene settings", "render", Changed),
            Command::UpdateSceneScript { file, .. } => out.mark("scripts", file, Changed),
            // Adds never appear as inverses, and the rest do not edit the scene.
            _ => {}
        }
    }
}

const GROUPS: [&str; 7] = [
    "objects",
    "materials",
    "lights",
    "cameras",
    "keyframe tracks",
    "scene settings",
    "scripts",
];

fn ledger(
    turns: &[Turn],
    older: &[Turn],
    scene: &SceneStore,
    prompt: &str,
    config: &LedgerConfig,
) -> String {
    let limit = config.max_line_chars as usize;
    let real = |p: &str| !is_continuation(p, config);
    let objective = std::iter::once(prompt)
        .chain(turns.iter().rev().map(|t| t.prompt.as_str()))
        .find(|p| real(p));
    let markers: Vec<Vec<String>> = config.constraint_markers.iter().map(|m| words(m)).collect();

    // Constraints and steers are never shortened or dropped.
    let mut constraints = Vec::new();
    for turn in older {
        for sentence in sentences(&turn.prompt)
            .into_iter()
            .filter(|s| is_constraint(s, &markers))
        {
            push_unique(&mut constraints, sentence.to_string());
        }
        for steer in &turn.memory.steers {
            push_unique(&mut constraints, steer.clone());
        }
    }

    let mut asks: Vec<String> = older
        .iter()
        .enumerate()
        .filter(|(_, t)| real(&t.prompt))
        .map(|(i, t)| format!("- #{} {}", i + 1, shortened(&t.prompt, limit)))
        .collect();
    let unlisted = asks.len().saturating_sub(config.max_asks as usize);
    asks.drain(..unlisted);

    let mut done = Touched::default();
    let mut assets = Vec::new();
    let mut undone = Vec::new();
    for (i, turn) in older.iter().enumerate() {
        match turn.status {
            TurnStatus::Applied => touched(scene, &turn.inverse, &mut done),
            TurnStatus::Reverted | TurnStatus::Undone => {
                undone.push(format!("#{}", i + 1));
            }
            TurnStatus::Rejected => {}
        }
        for path in saved_paths(turn) {
            push_unique(&mut assets, path.to_string());
        }
    }

    let mut findings = Vec::new();
    for turn in turns {
        if turn.status == TurnStatus::Rejected {
            findings.push(format!("- {}", shortened(&turn.reply, limit)));
        }
        findings.extend(
            turn.memory
                .findings
                .iter()
                .map(|f| format!("- {}", shortened(f, limit))),
        );
    }
    let skipped = findings.len().saturating_sub(config.max_findings as usize);
    findings.drain(..skipped);

    let unfinished = turns
        .last()
        .is_some_and(|t| t.status == TurnStatus::Rejected || !t.memory.findings.is_empty());

    let mut out = vec![
        "Scene ledger: a summary of earlier turns in this thread. The latest turns follow in full."
            .to_string(),
    ];
    if let Some(objective) = objective {
        out.push(format!("Active objective: {}", objective.trim()));
    }
    if !constraints.is_empty() {
        out.push("Constraints and steers that still apply (later ones win):".into());
        out.extend(constraints.iter().map(|c| format!("- {c}")));
    }
    if !asks.is_empty() {
        out.push("Earlier asks, oldest first:".into());
        if unlisted > 0 {
            out.push(format!("- ({unlisted} older asks not listed)"));
        }
        out.extend(asks);
    }
    let made: Vec<String> = GROUPS.iter().filter_map(|g| done.line(g)).collect();
    if !made.is_empty() || !assets.is_empty() {
        out.push("Created or changed earlier:".into());
        out.extend(made);
        if !assets.is_empty() {
            out.push(format!("- assets: {}", assets.join(", ")));
        }
    }
    if !undone.is_empty() {
        out.push(format!("Edits later undone: {}", undone.join(", ")));
    }
    if !findings.is_empty() {
        out.push("Recent review findings and failed edits:".into());
        out.extend(findings);
    }
    out.push(if !real(prompt) {
        "Next step: carry on with the active objective, within the constraints.".into()
    } else if unfinished {
        "Next step: act on the latest message, keeping the open findings in mind.".into()
    } else {
        "Next step: act on the latest message.".to_string()
    });
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> LedgerConfig {
        crate::routing::Harness::default().ledger
    }

    #[test]
    fn short_continuations_are_told_apart_from_asks() {
        for yes in [
            "continue",
            "Try again!",
            "ok, continue please",
            "yes",
            "keep going…",
        ] {
            assert!(is_continuation(yes, &config()), "{yes}");
        }
        for no in [
            "continue the camera move to frame 90",
            "try a warmer key",
            "make it gold",
            "",
        ] {
            assert!(!is_continuation(no, &config()), "{no}");
        }
    }

    #[test]
    fn constraints_are_whole_sentences_with_a_marker() {
        let markers: Vec<Vec<String>> = config()
            .constraint_markers
            .iter()
            .map(|m| words(m))
            .collect();
        let text = "Build a 2.5 m stand. Never change the brass colour! Don’t move the camera; \
                    use assets/logo.v2.png. Make sure the logo faces front";
        let found: Vec<&str> = sentences(text)
            .into_iter()
            .filter(|s| is_constraint(s, &markers))
            .collect();
        assert_eq!(
            found,
            [
                "Never change the brass colour!",
                "Don’t move the camera;",
                "Make sure the logo faces front"
            ]
        );
        assert_eq!(sentences(text)[0], "Build a 2.5 m stand.");
        assert!(sentences(text).contains(&"use assets/logo.v2.png."));
    }
}
