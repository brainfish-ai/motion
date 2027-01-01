//! Project notes that outlive a thread and a restart: style guides, brand rules and
//! preferences. The file stays inside the project folder and secrets are scrubbed
//! before anything is stored or sent.

use crate::routing::{NotesConfig, is_inside};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

pub const REDACTED: &str = "[redacted]";

#[derive(Debug, Clone)]
pub struct Notes {
    project: PathBuf,
    relative: String,
    max_lines: usize,
    max_bytes: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteMode {
    Replace,
    Append,
}

/// What a write stored.
#[derive(Debug, PartialEq, Eq)]
pub struct Saved {
    pub lines: usize,
    pub redacted: usize,
}

impl Notes {
    pub fn open(project: &Path, config: &NotesConfig) -> Result<Self, String> {
        if !is_inside(&config.path) {
            return Err(format!(
                "the notes path `{}` leaves the project folder",
                config.path
            ));
        }
        Ok(Self {
            project: project.to_path_buf(),
            relative: config.path.clone(),
            max_lines: config.max_lines as usize,
            max_bytes: config.max_bytes as usize,
        })
    }

    pub fn path(&self) -> &str {
        &self.relative
    }

    /// The notes file, refusing any link that could lead out of the project.
    fn file(&self) -> Result<PathBuf, String> {
        let mut at = self.project.clone();
        for part in Path::new(&self.relative).components() {
            at.push(part);
            if fs::symlink_metadata(&at).is_ok_and(|m| m.file_type().is_symlink()) {
                return Err(format!("`{}` must not be a link", self.relative));
            }
        }
        Ok(at)
    }

    fn stored(&self) -> Result<String, String> {
        let file = self.file()?;
        let Ok(handle) = fs::File::open(&file) else {
            return Ok(String::new());
        };
        let mut bytes = Vec::new();
        // One byte over the cap is enough to know the file is too long.
        handle
            .take(self.max_bytes as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("could not read the notes: {e}"))?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }

    /// The notes as they are sent to a model: capped and scrubbed.
    pub fn read(&self) -> String {
        let stored = self.stored().unwrap_or_default();
        let (clean, _) = scrub(&stored);
        cap(&clean, self.max_lines, self.max_bytes)
    }

    pub fn write(&self, content: &str, mode: WriteMode) -> Result<Saved, String> {
        let (clean, redacted) = scrub(content.trim_end());
        let mut next = match mode {
            WriteMode::Replace => clean,
            WriteMode::Append => {
                let before = self.stored()?;
                let before = before.trim_end();
                if before.is_empty() {
                    clean
                } else {
                    format!("{before}\n{clean}")
                }
            }
        };
        next.push('\n');
        let lines = next.lines().count();
        if lines > self.max_lines || next.len() > self.max_bytes {
            return Err(format!(
                "the notes are capped at {} lines and {} bytes; rewrite them shorter with mode \
                 `replace`",
                self.max_lines, self.max_bytes
            ));
        }
        let file = self.file()?;
        let failed = |e: std::io::Error| format!("could not save the notes: {e}");
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir).map_err(failed)?;
        }
        let draft = file.with_extension(format!("tmp-{}", std::process::id()));
        fs::write(&draft, &next).map_err(failed)?;
        fs::rename(&draft, &file).map_err(failed)?;
        Ok(Saved { lines, redacted })
    }
}

fn cap(text: &str, max_lines: usize, max_bytes: usize) -> String {
    let mut out: String = text.lines().take(max_lines).collect::<Vec<_>>().join("\n");
    if out.len() > max_bytes {
        let mut end = max_bytes;
        while !out.is_char_boundary(end) {
            end -= 1;
        }
        out.truncate(end);
    }
    out
}

/// Prefixes that API keys and access tokens are issued with.
const KEY_PREFIXES: [&str; 22] = [
    "sk-",
    "sk_live_",
    "sk_test_",
    "rk_live_",
    "rk_test_",
    "whsec_",
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "github_pat_",
    "glpat-",
    "xoxb-",
    "xoxp-",
    "xai-",
    "gsk_",
    "hf_",
    "vck_",
    "AIza",
    "AKIA",
    "ASIA",
    "npm_",
];

/// Names whose value is a secret when written as `name = value` or `name: value`.
const SECRET_NAMES: [&str; 11] = [
    "api_key",
    "apikey",
    "api-key",
    "secret",
    "secret_key",
    "access_key",
    "access_token",
    "auth_token",
    "token",
    "password",
    "passwd",
];

fn token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || "-_.+/~=".contains(c)
}

fn is_key(word: &str) -> bool {
    let jwt = word.starts_with("eyJ") && word.matches('.').count() == 2 && word.len() > 30;
    jwt || (word.len() >= 16
        && KEY_PREFIXES.iter().any(|p| word.starts_with(p))
        && word
            .chars()
            .any(|c| c.is_ascii_digit() || c.is_ascii_uppercase()))
}

/// Byte ranges of the secrets in one line.
fn secrets_in(line: &str) -> Vec<(usize, usize)> {
    let mut found = Vec::new();
    let mut words = Vec::new();
    let mut start = None;
    for (at, c) in line.char_indices().chain([(line.len(), ' ')]) {
        match (token_char(c), start) {
            (true, None) => start = Some(at),
            (false, Some(from)) => {
                words.push((from, at));
                start = None;
            }
            _ => {}
        }
    }
    for (index, (from, to)) in words.iter().enumerate() {
        let word = &line[*from..*to];
        // `key=sk-...` reads as one word, so each side is checked too.
        let mut offset = *from;
        for part in word.split('=') {
            if is_key(part) {
                found.push((offset, offset + part.len()));
            }
            offset += part.len() + 1;
        }
        if word.eq_ignore_ascii_case("bearer")
            && let Some((next_from, next_to)) = words.get(index + 1)
            && next_to - next_from >= 12
        {
            found.push((*next_from, *next_to));
        }
    }
    for (at, separator) in line.match_indices([':', '=']) {
        let name = line[..at]
            .trim_end_matches([' ', '"', '\'', '`', ':'])
            .rsplit(|c: char| !(c.is_ascii_alphanumeric() || c == '_' || c == '-'))
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let secret = SECRET_NAMES
            .iter()
            .any(|s| name == *s || name.ends_with(&format!("_{s}")));
        if !secret {
            continue;
        }
        let rest = &line[at + separator.len()..];
        let value = rest.trim_start_matches([' ', '"', '\'', '`', '=']);
        let from = line.len() - value.len();
        let length = value
            .find([' ', '"', '\'', '`', ',', ';'])
            .unwrap_or(value.len());
        let value = &value[..length];
        // Colours and short words are not secrets.
        if value.len() >= 6 && !value.starts_with('#') && !value.starts_with(REDACTED) {
            found.push((from, from + length));
        }
    }
    found.sort_unstable();
    found
}

/// Replaces secrets with [`REDACTED`] and counts them.
pub fn scrub(text: &str) -> (String, usize) {
    let mut out = Vec::new();
    let mut count = 0;
    let mut in_private_key = false;
    for line in text.lines() {
        if line.contains("-----BEGIN") && line.contains("PRIVATE KEY") {
            in_private_key = true;
            count += 1;
            out.push(REDACTED.to_string());
        }
        if in_private_key {
            if line.contains("-----END") {
                in_private_key = false;
            }
            continue;
        }
        let mut clean = String::with_capacity(line.len());
        let mut done = 0;
        for (from, to) in secrets_in(line) {
            if from < done {
                continue;
            }
            clean.push_str(&line[done..from]);
            clean.push_str(REDACTED);
            done = to;
            count += 1;
        }
        clean.push_str(&line[done..]);
        out.push(clean);
    }
    (out.join("\n"), count)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config() -> NotesConfig {
        crate::routing::Harness::default().notes
    }

    fn project(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("motion-notes-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    // Assembled so no key-shaped literal sits in the repository.
    fn fake(prefix: &str) -> String {
        format!("{prefix}{}", "a1B2c3D4e5F6g7H8i9J0")
    }

    #[test]
    fn notes_round_trip_and_survive_reopening() {
        let dir = project("round-trip");
        let notes = Notes::open(&dir, &config()).unwrap();
        assert_eq!(notes.read(), "");
        notes.write("Warm light only.", WriteMode::Replace).unwrap();
        let saved = notes.write("Brass is #c9a86a.", WriteMode::Append).unwrap();
        assert_eq!(
            saved,
            Saved {
                lines: 2,
                redacted: 0
            }
        );
        let reopened = Notes::open(&dir, &config()).unwrap();
        assert_eq!(reopened.read(), "Warm light only.\nBrass is #c9a86a.");
        assert!(dir.join(".motion/notes.md").is_file());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_path_that_leaves_the_project_is_refused() {
        let dir = project("escape");
        for path in ["../notes.md", "a/../../notes.md", "/etc/notes.md", "..", ""] {
            let bad = NotesConfig {
                path: path.into(),
                ..config()
            };
            assert!(Notes::open(&dir, &bad).is_err(), "{path}");
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_notes_folder_is_refused() {
        let dir = project("link");
        let outside = project("link-target");
        std::os::unix::fs::symlink(&outside, dir.join(".motion")).unwrap();
        let notes = Notes::open(&dir, &config()).unwrap();
        assert!(notes.write("x", WriteMode::Replace).is_err());
        assert!(!outside.join("notes.md").exists());
        fs::remove_dir_all(dir).unwrap();
        fs::remove_dir_all(outside).unwrap();
    }

    #[test]
    fn the_caps_hold_on_write_and_on_read() {
        let dir = project("caps");
        let notes = Notes::open(&dir, &config()).unwrap();
        let long = "line\n".repeat(201);
        assert!(notes.write(&long, WriteMode::Replace).is_err());
        let wide = "x".repeat(26 * 1024);
        assert!(notes.write(&wide, WriteMode::Replace).is_err());
        notes
            .write(&"line\n".repeat(200), WriteMode::Replace)
            .unwrap();
        assert!(notes.write("one more", WriteMode::Append).is_err());
        // A file edited by hand is still cut to the caps before it is sent.
        fs::write(dir.join(".motion/notes.md"), "é\n".repeat(300)).unwrap();
        assert_eq!(notes.read().lines().count(), 200);
        fs::write(dir.join(".motion/notes.md"), "é".repeat(20_000)).unwrap();
        assert!(notes.read().len() <= 25 * 1024);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn secrets_are_scrubbed_and_ordinary_text_is_kept() {
        let lines = [
            format!("OpenAI {}", fake("sk-")),
            format!("key={}", fake("ghp_")),
            format!("Authorization: Bearer {}", fake("tok")),
            "api_key: \"hunter2hunter2\"".to_string(),
            "DB_PASSWORD=s3cr3t-pass!".to_string(),
            format!("-----BEGIN {} KEY-----", "RSA PRIVATE"),
            "MIIEowIBAAKCAQEA".to_string(),
            format!("-----END {} KEY-----", "RSA PRIVATE"),
        ];
        let (clean, count) = scrub(&lines.join("\n"));
        assert_eq!(count, 6, "{clean}");
        for secret in ["a1B2c3", "hunter2", "s3cr3t", "MIIEow"] {
            assert!(!clean.contains(secret), "{clean}");
        }

        let kept = "Design tokens: brass, walnut.\nAccent token: #c9a86a\nSee https://example.com/a:b\n\
                    Keep the sk- prefix out of labels.";
        assert_eq!(scrub(kept), (kept.to_string(), 0));
    }
}
