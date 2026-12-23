//! New projects start as a copy of the closest sample scene.

use studio_db::seeds::{self, Seed};

pub const TEMPLATES: [&str; 4] = ["empty", "product", "architecture", "turntable"];

fn sample_for(template: &str, prompt: &str) -> Option<&'static str> {
    let prompt = prompt.to_ascii_lowercase();
    let mentions = |words: &[&str]| words.iter().any(|w| prompt.contains(w));
    let watch = mentions(&["watch", "chrono", "timepiece"]);
    let speaker = mentions(&["speaker", "audio", "acoustic"]);
    Some(match template {
        "empty" => "empty-studio",
        "architecture" => "pavilion-courtyard",
        "turntable" if watch => "chrono-studio-v2",
        "turntable" => "rams-speaker-01",
        "product" if watch => "chrono-studio-v2",
        "product" if speaker => "rams-speaker-01",
        "product" => "architectural-desk-lamp",
        _ => return None,
    })
}

pub fn slug(name: &str) -> String {
    let mut out = String::new();
    for c in name.to_ascii_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c);
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-');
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
    seed.document.template = template.to_string();
    seed.document.updated = "now".to_string();
    seed.branch = "main".to_string();
    seed.main_branch_script = None;
    seed.turns.clear();
    seed.threads = vec![serde_json::json!({ "id": "thread_main", "title": name })];
    Some(seed)
}
