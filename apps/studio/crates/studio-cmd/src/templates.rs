//! New projects start as a copy of the closest sample scene.

use studio_db::seeds::{self, Seed};

/// Templates that are whole games, named after their seed.
pub const GAME_TEMPLATES: [&str; 4] = [
    "street-tennis",
    "tower-siege",
    "kart-arena",
    "domino-puzzler",
];

pub const TEMPLATES: [&str; 9] = [
    "empty",
    "product",
    "architecture",
    "turntable",
    "storybook",
    "street-tennis",
    "tower-siege",
    "kart-arena",
    "domino-puzzler",
];

fn sample_for(template: &str, prompt: &str) -> Option<&'static str> {
    let prompt = prompt.to_ascii_lowercase();
    let mentions = |words: &[&str]| words.iter().any(|w| prompt.contains(w));
    let watch = mentions(&["watch", "chrono", "timepiece"]);
    let speaker = mentions(&["speaker", "audio", "acoustic"]);
    if let Some(game) = GAME_TEMPLATES.iter().find(|g| **g == template) {
        return Some(game);
    }
    Some(match template {
        "empty" => "empty-studio",
        "architecture" => "pavilion-courtyard",
        "storybook" => "storybook-kingdom",
        "turntable" if watch => "chrono-studio-v2",
        "turntable" => "rams-speaker-01",
        "product" if watch => "chrono-studio-v2",
        "product" if speaker => "rams-speaker-01",
        "product" => "architectural-desk-lamp",
        _ => return None,
    })
}

const SLUG_LIMIT: usize = 48;

/// A safe folder name. A dot survives only between digits, so versions read `v2.1` and `..` cannot occur.
pub fn slug(name: &str) -> String {
    let mut out = String::new();
    let lower = name.to_lowercase();
    let mut chars = lower.chars().peekable();
    while let Some(c) = chars.next() {
        let version_dot = c == '.'
            && out.ends_with(|p: char| p.is_ascii_digit())
            && chars.peek().is_some_and(char::is_ascii_digit);
        if c.is_ascii_alphanumeric() || version_dot {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    out.truncate(SLUG_LIMIT);
    let out = out.trim_end_matches(['-', '.']);
    if out.is_empty() {
        "untitled-studio".to_string()
    } else {
        out.to_string()
    }
}

pub fn from_template(template: &str, prompt: &str, name: &str) -> Option<Seed> {
    let mut seed = seeds::load(sample_for(template, prompt)?)?;
    seed.document.id = slug(name);
    seed.document.name = name.to_string();
    seed.document.template = if GAME_TEMPLATES.contains(&template) {
        "game".to_string()
    } else {
        template.to_string()
    };
    seed.document.updated = "now".to_string();
    seed.branch = "main".to_string();
    seed.main_branch_script = None;
    seed.turns.clear();
    seed.threads = vec![serde_json::json!({ "id": "thread_main", "title": name })];
    Some(seed)
}
