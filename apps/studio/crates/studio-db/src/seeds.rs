//! Sample projects embedded at build time. The TypeScript engine imports the same files.

use crate::model::{Document, Script};
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub struct SeedFile {
    pub branch: String,
    pub script_files: Vec<String>,
    pub main_branch_script: Option<String>,
    pub document: Document,
    pub threads: Vec<serde_json::Value>,
    pub turns: Vec<serde_json::Value>,
}

/// A parsed sample project with script sources resolved.
#[derive(Debug, Clone)]
pub struct Seed {
    pub branch: String,
    pub document: Document,
    /// Script source for the `main` branch, when it differs from the working branch.
    pub main_branch_script: Option<String>,
    pub threads: Vec<serde_json::Value>,
    pub turns: Vec<serde_json::Value>,
}

pub const PROJECT_IDS: [&str; 11] = [
    "street-tennis",
    "tower-siege",
    "kart-arena",
    "domino-puzzler",
    "architectural-desk-lamp",
    "chrono-studio-v2",
    "rams-speaker-01",
    "pavilion-courtyard",
    "storybook-kingdom",
    "wayfarer-evolution",
    "empty-studio",
];

struct Raw {
    json: &'static str,
    scripts: &'static [(&'static str, &'static str)],
}

macro_rules! file {
    ($dir:literal, $name:literal) => {
        ($name, include_str!(concat!("../seeds/", $dir, "/", $name)))
    };
}

fn raw(id: &str) -> Option<Raw> {
    Some(match id {
        "street-tennis" => Raw {
            json: include_str!("../seeds/street-tennis/project.json"),
            scripts: &[
                file!("street-tennis", "game.ts"),
                file!("street-tennis", "config.ts"),
                file!("street-tennis", "physics.ts"),
                file!("street-tennis", "characters.ts"),
                file!("street-tennis", "ai.ts"),
                file!("street-tennis", "court.ts"),
                file!("street-tennis", "rules.ts"),
                file!("street-tennis", "ui.ts"),
            ],
        },
        "tower-siege" => Raw {
            json: include_str!("../seeds/tower-siege/project.json"),
            scripts: &[
                file!("tower-siege", "game.ts"),
                file!("tower-siege", "config.ts"),
                file!("tower-siege", "siege.ts"),
                file!("tower-siege", "ui.ts"),
            ],
        },
        "kart-arena" => Raw {
            json: include_str!("../seeds/kart-arena/project.json"),
            scripts: &[
                file!("kart-arena", "game.ts"),
                file!("kart-arena", "config.ts"),
                file!("kart-arena", "track.ts"),
                file!("kart-arena", "ui.ts"),
            ],
        },
        "domino-puzzler" => Raw {
            json: include_str!("../seeds/domino-puzzler/project.json"),
            scripts: &[
                file!("domino-puzzler", "game.ts"),
                file!("domino-puzzler", "config.ts"),
                file!("domino-puzzler", "puzzle.ts"),
                file!("domino-puzzler", "ui.ts"),
            ],
        },
        "architectural-desk-lamp" => Raw {
            json: include_str!("../seeds/desk-lamp/project.json"),
            scripts: &[
                file!("desk-lamp", "lamp.scene.ts"),
                file!("desk-lamp", "materials.ts"),
                file!("desk-lamp", "studio.ts"),
                file!("desk-lamp", "lamp.scene.main.ts"),
            ],
        },
        "chrono-studio-v2" => Raw {
            json: include_str!("../seeds/chrono/project.json"),
            scripts: &[file!("chrono", "chrono.scene.ts")],
        },
        "rams-speaker-01" => Raw {
            json: include_str!("../seeds/speaker/project.json"),
            scripts: &[file!("speaker", "speaker.scene.ts")],
        },
        "pavilion-courtyard" => Raw {
            json: include_str!("../seeds/pavilion/project.json"),
            scripts: &[file!("pavilion", "pavilion.scene.ts")],
        },
        "storybook-kingdom" => Raw {
            json: include_str!("../seeds/storybook/project.json"),
            scripts: &[
                file!("storybook", "storybook.scene.ts"),
                file!("storybook", "storybook.palette.ts"),
                file!("storybook", "storybook.lanterns.ts"),
            ],
        },
        "wayfarer-evolution" => Raw {
            json: include_str!("../seeds/wayfarer/project.json"),
            scripts: &[
                file!("wayfarer", "wayfarer.scene.ts"),
                file!("wayfarer", "wayfarer.palette.ts"),
            ],
        },
        "empty-studio" => Raw {
            json: include_str!("../seeds/empty/project.json"),
            scripts: &[file!("empty", "empty.scene.ts")],
        },
        _ => return None,
    })
}

pub fn load(id: &str) -> Option<Seed> {
    let raw = raw(id)?;
    let file: SeedFile = serde_json::from_str(raw.json).expect("embedded seed parses");
    let source = |name: &str| {
        raw.scripts
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, s)| s.to_string())
            .expect("seed script is embedded")
    };
    let mut document = file.document;
    document.scripts = file
        .script_files
        .iter()
        .map(|name| Script {
            name: name.clone(),
            source: source(name),
        })
        .collect();
    Some(Seed {
        branch: file.branch,
        document,
        main_branch_script: file.main_branch_script.as_deref().map(source),
        threads: file.threads,
        turns: file.turns,
    })
}
