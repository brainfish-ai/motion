//! Renders `examples/characters-on-set.json` through the CLI export and checks
//! that each character is on screen in every frame and actually moves. Each
//! character's pixels are where the frame differs from the same render with
//! that character removed. The camera is held still so that only the
//! characters change from frame to frame. Slow (four exports), so CI runs it
//! in its own job:
//!
//!   cargo test --release -p motion-sdk-cli --test characters -- --ignored
//!
//! Frames land in `target/character-frames/`.

use std::path::{Path, PathBuf};
use std::process::Command;

const SCENE: &str = "characters-on-set.json";
const CHARACTERS: [&str; 3] = ["walker", "sitter", "waver"];
/// A pixel belongs to a character when removing it changes the pixel by
/// more than this (sum over RGB).
const DIFF: u32 = 30;

struct Frame {
    width: usize,
    rgb: Vec<[u8; 3]>,
}

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn read_png(path: &Path) -> Frame {
    let decoder = png::Decoder::new(std::io::BufReader::new(std::fs::File::open(path).unwrap()));
    let mut reader = decoder.read_info().unwrap();
    let mut buf = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut buf).unwrap();
    let step = info.color_type.samples();
    let rgb = buf[..info.buffer_size()]
        .chunks(step)
        .map(|p| [p[0], p[1], p[2]])
        .collect();
    Frame {
        width: info.width as usize,
        rgb,
    }
}

fn diff(a: &[u8; 3], b: &[u8; 3]) -> u32 {
    a.iter().zip(b).map(|(x, y)| x.abs_diff(*y) as u32).sum()
}

/// Exports the `frames` target of `scene` into `out` and reads it back.
fn export(scene: &Path, out: &Path) -> Vec<Frame> {
    let _ = std::fs::remove_dir_all(out);
    let o = Command::new(env!("CARGO_BIN_EXE_motion-sdk"))
        .args([
            "render",
            scene.to_str().unwrap(),
            "--export",
            "frames",
            "-o",
            out.to_str().unwrap(),
        ])
        .output()
        .expect("run motion-sdk");
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    let mut files: Vec<PathBuf> = std::fs::read_dir(out)
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    files.sort();
    files
        .iter()
        .filter(|p| p.extension().is_some_and(|e| e == "png"))
        .map(|p| read_png(p))
        .collect()
}

#[test]
#[ignore = "four CLI exports; CI runs it in the characters job"]
fn characters_are_visible_and_move() {
    let examples = root().join("examples");
    let out = root().join("target/character-frames");
    std::fs::create_dir_all(&out).unwrap();
    let text = std::fs::read_to_string(examples.join(SCENE)).unwrap();
    // The scene with `without` removed, written next to the frames.
    let variant = |without: Option<&str>| -> PathBuf {
        let mut scene: serde_json::Value = serde_json::from_str(&text).unwrap();
        scene["camera"].as_object_mut().unwrap().remove("move");
        let nodes = scene["nodes"].as_object_mut().unwrap();
        if let Some(id) = without {
            assert!(nodes.remove(id).is_some(), "no node {id}");
        }
        for n in nodes.values_mut() {
            if let Some(src) = n.pointer_mut("/mesh/geometry/model/src") {
                *src = examples
                    .join(src.as_str().unwrap())
                    .to_string_lossy()
                    .into_owned()
                    .into();
            }
        }
        let path = out.join(format!(
            "{}.json",
            without.map_or("full".into(), |id| format!("without-{id}"))
        ));
        std::fs::write(&path, serde_json::to_string(&scene).unwrap()).unwrap();
        path
    };
    let full = export(&variant(None), &out.join("frames"));
    assert!(full.len() >= 16, "{} frames", full.len());
    let pixels = full[0].rgb.len();
    let changed = |i: usize, p: usize| diff(&full[i].rgb[p], &full[i - 1].rgb[p]) > DIFF;

    let mut report = String::new();
    let mut anywhere = vec![false; pixels];
    for id in CHARACTERS {
        let without = export(&variant(Some(id)), &out.join(format!("without-{id}")));
        assert_eq!(without.len(), full.len());

        let masks: Vec<Vec<bool>> = full
            .iter()
            .zip(&without)
            .map(|(a, b)| {
                a.rgb
                    .iter()
                    .zip(&b.rgb)
                    .map(|(p, q)| diff(p, q) > DIFF)
                    .collect()
            })
            .collect();
        let coverage: Vec<f32> = masks
            .iter()
            .map(|m| m.iter().filter(|&&b| b).count() as f32 / pixels as f32)
            .collect();
        // Motion: the share of the character's pixels (in either frame) that
        // change from one frame to the next, averaged over the clip.
        let motion: Vec<f32> = (1..full.len())
            .map(|i| {
                let (mut area, mut moved) = (0u32, 0u32);
                for p in 0..pixels {
                    if masks[i][p] || masks[i - 1][p] {
                        area += 1;
                        moved += u32::from(changed(i, p));
                    }
                }
                moved as f32 / area.max(1) as f32
            })
            .collect();
        let centre = |m: &[bool]| {
            let (mut sx, mut n) = (0.0f32, 0.0f32);
            for (p, _) in m.iter().enumerate().filter(|(_, &b)| b) {
                sx += (p % full[0].width) as f32;
                n += 1.0;
            }
            sx / n.max(1.0)
        };
        for m in &masks {
            for (a, &b) in anywhere.iter_mut().zip(m) {
                *a |= b;
            }
        }
        let travel = centre(&masks[masks.len() - 1]) - centre(&masks[0]);
        let min_cover = coverage.iter().copied().fold(f32::INFINITY, f32::min);
        let mean_motion = motion.iter().sum::<f32>() / motion.len() as f32;
        let line = format!(
            "{id}: coverage min {:.2}% max {:.2}%, motion mean {:.1}% max {:.1}%, travel {travel:.0} px",
            100.0 * min_cover,
            100.0 * coverage.iter().copied().fold(0.0, f32::max),
            100.0 * mean_motion,
            100.0 * motion.iter().copied().fold(0.0, f32::max),
        );
        println!("{line}");
        report.push_str(&line);
        report.push('\n');
        assert!(
            min_cover > 0.002,
            "{id} is not visible in some frame: {line}"
        );
        assert!(mean_motion > 0.02, "{id} does not move: {line}");
        if id == "walker" {
            assert!(travel > 40.0, "the walker should cross the set: {line}");
        }
    }
    // Away from the characters (and their shadows) nothing should change, or
    // the motion above isn't the characters'.
    let still = (1..full.len())
        .map(|i| {
            (0..pixels)
                .filter(|&p| !anywhere[p] && changed(i, p))
                .count()
        })
        .max()
        .unwrap_or(0);
    let line = format!(
        "set: at most {:.3}% of the other pixels change between frames",
        100.0 * still as f32 / pixels as f32
    );
    println!("{line}");
    report.push_str(&line);
    assert!(still < pixels / 500, "{line}");
    std::fs::write(out.join("report.txt"), report).unwrap();
}
