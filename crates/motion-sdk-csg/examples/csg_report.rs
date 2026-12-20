//! Benchmark report: times every scene of `benches/support/scenes.rs` with this
//! crate (sequential and parallel) and the BSP baseline, checks every
//! output, and prints markdown tables.
//!
//! ```text
//! cargo run --release -p motion-sdk-csg --example csg_report
//! node crates/motion-sdk-csg/scripts/csg-ts-bench.mjs   # optional: csg.ts column
//! cargo run --release -p motion-sdk-csg --example csg_report
//! ```
//!
//! Every run writes the scenes to `target/csg-bench/cases.json` for the
//! TypeScript script, and picks up `target/csg-bench/ts.json` when it
//! exists. The baseline runs in a child process (it recurses once per BSP
//! level and grows quadratically) and is cut off after `--bsp-timeout`
//! seconds (default 60). `--no-bsp` skips it and `--only <cad|stress|fuzz>`
//! runs one group.

#[path = "../benches/support/scenes.rs"]
mod scenes;

use motion_sdk_csg::{shapes, Mesh, Options};
use scenes::{Case, Expr};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Clone, Copy)]
struct Outcome {
    ms: f64,
    triangles: usize,
    ok: bool,
}

/// Watertight, two-manifold, consistently wound and positive volume.
fn valid(m: &Mesh) -> bool {
    m.topology().is_watertight() && m.volume() > 0.0
}

/// One warm-up run, then the median of at least 15 runs and 0.5 s; a case
/// whose single run takes over a second is reported from that run alone.
fn time(mut f: impl FnMut() -> Mesh) -> Outcome {
    let t = Instant::now();
    let mut out = f();
    let first = t.elapsed();
    let mut runs = Vec::new();
    if first > Duration::from_secs(1) {
        runs.push(first.as_secs_f64() * 1e3);
    } else {
        let start = Instant::now();
        loop {
            let t = Instant::now();
            out = f();
            runs.push(t.elapsed().as_secs_f64() * 1e3);
            let spent = start.elapsed();
            if runs.len() >= 1000
                || (runs.len() >= 15 && spent >= Duration::from_millis(500))
                || (runs.len() >= 3 && spent >= Duration::from_secs(2))
            {
                break;
            }
        }
    }
    runs.sort_by(f64::total_cmp);
    Outcome {
        ms: runs[runs.len() / 2],
        triangles: out.triangles.len(),
        ok: valid(&out),
    }
}

/// Seeded pairs of rotated, overlapping solids under every operation.
fn fuzz() -> Vec<Case> {
    let mut seed = 0x9e37_79b9_7f4a_7c15u64;
    let mut rnd = move || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed >> 11) as f64 / (1u64 << 53) as f64
    };
    let solid = |rnd: &mut dyn FnMut() -> f64| -> Mesh {
        let m = match (rnd() * 4.0) as u32 {
            0 => shapes::cuboid([-0.5; 3], [0.5; 3]),
            1 => shapes::cylinder([0.0, 0.0], -0.5, 0.5, 0.5, 12 + (rnd() * 20.0) as u32),
            2 => shapes::uv_sphere(
                [0.0; 3],
                0.55,
                8 + (rnd() * 8.0) as u32,
                12 + (rnd() * 12.0) as u32,
            ),
            _ => shapes::torus([0.0; 3], 0.45, 0.18, 16, 8),
        };
        m.rotated(0, rnd() * 6.0)
            .rotated(1, rnd() * 6.0)
            .translated([rnd() * 0.6 - 0.3, rnd() * 0.6 - 0.3, rnd() * 0.6 - 0.3])
    };
    let mut out = Vec::new();
    for i in 0..20 {
        let a = solid(&mut rnd);
        let b = solid(&mut rnd);
        for op in [
            motion_sdk_csg::Op::Union,
            motion_sdk_csg::Op::Difference,
            motion_sdk_csg::Op::Intersection,
        ] {
            out.push(Case {
                name: format!("fuzz-{i}-{op:?}"),
                expr: Expr::Bin(
                    op,
                    Box::new(Expr::Leaf(a.clone())),
                    Box::new(Expr::Leaf(b.clone())),
                ),
            });
        }
    }
    out
}

fn groups() -> Vec<(&'static str, Vec<Case>)> {
    vec![
        ("cad", scenes::cad_suite()),
        ("stress", scenes::stress()),
        ("fuzz", fuzz()),
    ]
}

fn out_dir() -> PathBuf {
    let target = std::env::var_os("CARGO_TARGET_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target"));
    target.join("csg-bench")
}

/// Child process: run one baseline case and print `ms triangles ok`.
fn bsp_child(group: &str, index: usize) {
    let all = groups();
    let case = &all.iter().find(|g| g.0 == group).expect("group").1[index];
    let o = time(|| case.expr.eval_bsp());
    println!("{} {} {}", o.ms, o.triangles, o.ok);
}

fn bsp_parent(group: &str, index: usize, timeout: Duration) -> Option<Outcome> {
    let mut child = Command::new(std::env::current_exe().ok()?)
        .args(["--bsp-case", group, &index.to_string()])
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let start = Instant::now();
    loop {
        if let Some(status) = child.try_wait().ok()? {
            if !status.success() {
                return None;
            }
            let out = child.wait_with_output().ok()?;
            let text = String::from_utf8_lossy(&out.stdout);
            let mut it = text.split_whitespace();
            return Some(Outcome {
                ms: it.next()?.parse().ok()?,
                triangles: it.next()?.parse().ok()?,
                ok: it.next()? == "true",
            });
        }
        if start.elapsed() > timeout {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// `{"name": {"ms": .., "triangles": .., "ok": ..} | {"failed": "why"}}`,
/// flat and written by our script, so a tiny reader is enough.
fn read_ts(path: &std::path::Path) -> HashMap<String, Result<Outcome, String>> {
    let mut out = HashMap::new();
    let Ok(text) = std::fs::read_to_string(path) else {
        return out;
    };
    for entry in text.split("\n") {
        let entry = entry.trim().trim_end_matches(',');
        let Some((name, rest)) = entry.split_once("\":") else {
            continue;
        };
        let name = name.trim_start_matches('"').to_string();
        let field = |key: &str| -> Option<&str> {
            let at = rest.find(&format!("\"{key}\":"))? + key.len() + 3;
            rest[at..].split([',', '}']).next().map(str::trim)
        };
        let outcome = (|| {
            Some(Outcome {
                ms: field("ms")?.parse().ok()?,
                triangles: field("triangles")?.parse().ok()?,
                ok: field("ok")? == "true",
            })
        })();
        let failed = || field("failed").map_or("failed", |f| f.trim_matches('"'));
        out.insert(name, outcome.ok_or_else(|| failed().to_string()));
    }
    out
}

fn fmt_ms(o: &Option<Outcome>, limit: &str) -> String {
    match o {
        Some(o) => format!("{:.2}", o.ms),
        None => limit.to_string(),
    }
}

fn fmt_ok(o: &Option<Outcome>) -> &'static str {
    match o {
        Some(o) if o.ok => "yes",
        Some(_) => "**no**",
        None => "-",
    }
}

fn geomean(v: &[f64]) -> f64 {
    (v.iter().map(|x| x.ln()).sum::<f64>() / v.len() as f64).exp()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(i) = args.iter().position(|a| a == "--bsp-case") {
        let child = std::thread::Builder::new()
            .stack_size(1 << 30)
            .spawn({
                let (g, n) = (args[i + 1].clone(), args[i + 2].parse().expect("index"));
                move || bsp_child(&g, n)
            })
            .expect("thread");
        child.join().expect("baseline");
        return;
    }
    let timeout = args
        .iter()
        .position(|a| a == "--bsp-timeout")
        .and_then(|i| args.get(i + 1)?.parse().ok())
        .map(Duration::from_secs_f64)
        .unwrap_or(Duration::from_secs(60));
    let skip_bsp = args.iter().any(|a| a == "--no-bsp");
    let only = args
        .iter()
        .position(|a| a == "--only")
        .and_then(|i| args.get(i + 1).cloned());

    let dir = out_dir();
    let _ = std::fs::create_dir_all(&dir);
    let all = groups();
    {
        let mut json = String::from("{\n");
        let mut first = true;
        for (g, cases) in &all {
            for c in cases {
                if !first {
                    json.push_str(",\n");
                }
                first = false;
                json.push_str(&format!("\"{g}/{}\":", c.name));
                c.expr.to_json(&mut json);
            }
        }
        json.push_str("\n}\n");
        let _ = std::fs::write(dir.join("cases.json"), json);
    }
    let ts = read_ts(&dir.join("ts.json"));
    let have_ts = !ts.is_empty();
    let limit = format!("> {:.0} s", timeout.as_secs_f64());

    println!("## motion-sdk-csg benchmark report\n");
    println!(
        "- CPU: {} logical cores available, {} rayon worker threads",
        std::thread::available_parallelism().map_or(1, |n| n.get()),
        motion_sdk_csg::worker_threads()
    );
    println!("- Times are medians of repeated runs (wall clock, ms). `bsp` is the Rust port of `csg.ts`; `csg.ts` is the TypeScript engine on Node {}.", if have_ts { "(from ts.json)" } else { "(not run)" });
    println!("- `ok`: closed two-manifold, consistently wound, positive volume.\n");

    let mut pass = [(0usize, 0usize); 4];
    let mut count = |slot: usize, o: &Option<Outcome>| {
        pass[slot].1 += 1;
        if o.as_ref().is_some_and(|o| o.ok) {
            pass[slot].0 += 1;
        }
    };
    let mut cad_ms: [Vec<f64>; 4] = Default::default();
    let mut cad_complete = [true; 4];

    for (g, cases) in &all {
        if only.as_deref().is_some_and(|o| o != *g) {
            continue;
        }
        let title = match *g {
            "cad" => "32-part CAD-style suite",
            "stress" => "Dense, coplanar and N-ary stress",
            _ => "Seeded fuzz pairs (all three operations)",
        };
        println!("### {title}\n");
        println!("| case | input tris | booleans | output tris | sequential | parallel | speedup | ok | bsp | bsp ok | csg.ts | csg.ts ok | vs bsp | vs csg.ts |");
        println!("|---|---:|---:|---:|---:|---:|---:|:-:|---:|:-:|---:|:-:|---:|---:|");
        for (i, c) in cases.iter().enumerate() {
            let seq = time(|| c.expr.eval(&Options::sequential()));
            let par = time(|| c.expr.eval(&Options::default()));
            let bsp = if skip_bsp {
                None
            } else {
                bsp_parent(g, i, timeout)
            };
            let ts_entry = ts.get(&format!("{g}/{}", c.name));
            let tsr = ts_entry.and_then(|r| r.as_ref().ok().copied());
            let ts_failed = ts_entry
                .and_then(|r| r.as_ref().err())
                .map_or("-", String::as_str);
            let best = seq.ms.min(par.ms);
            let ratio = |o: &Option<Outcome>| match o {
                Some(o) => format!("{:.1}x", o.ms / best),
                None => "-".into(),
            };
            println!(
                "| {} | {} | {} | {} | {:.2} | {:.2} | {:.2}x | {} | {} | {} | {} | {} | {} | {} |",
                c.name,
                c.expr.input_triangles(),
                c.expr.booleans(),
                par.triangles,
                seq.ms,
                par.ms,
                seq.ms / par.ms,
                if seq.ok && par.ok { "yes" } else { "**no**" },
                if skip_bsp {
                    "-".into()
                } else {
                    fmt_ms(&bsp, &limit)
                },
                fmt_ok(&bsp),
                if have_ts {
                    fmt_ms(&tsr, ts_failed)
                } else {
                    "-".into()
                },
                fmt_ok(&tsr),
                ratio(&bsp),
                ratio(&tsr),
            );
            let seq_o = Some(seq);
            let par_o = Some(par);
            count(0, &seq_o);
            count(1, &par_o);
            if !skip_bsp {
                count(2, &bsp);
            }
            if have_ts {
                count(3, &tsr);
            }
            if *g == "cad" {
                for (slot, o) in [&seq_o, &par_o, &bsp, &tsr].into_iter().enumerate() {
                    match o {
                        Some(o) => cad_ms[slot].push(o.ms),
                        None => cad_complete[slot] = false,
                    }
                }
            }
        }
        println!();
    }

    println!("### Summary\n");
    println!("| engine | CAD suite total (ms) | CAD suite geomean (ms) | watertight pass rate |");
    println!("|---|---:|---:|---:|");
    for (slot, name) in [
        "motion-sdk-csg sequential",
        "motion-sdk-csg parallel",
        "bsp (Rust port of csg.ts)",
        "csg.ts (Node)",
    ]
    .iter()
    .enumerate()
    {
        if pass[slot].1 == 0 {
            continue;
        }
        let (total, gm) = if cad_ms[slot].is_empty() {
            ("-".into(), "-".into())
        } else if cad_complete[slot] {
            (
                format!("{:.1}", cad_ms[slot].iter().sum::<f64>()),
                format!("{:.3}", geomean(&cad_ms[slot])),
            )
        } else {
            ("incomplete".into(), "incomplete".into())
        };
        println!(
            "| {name} | {total} | {gm} | {}/{} ({:.1}%) |",
            pass[slot].0,
            pass[slot].1,
            100.0 * pass[slot].0 as f64 / pass[slot].1 as f64
        );
    }
}
