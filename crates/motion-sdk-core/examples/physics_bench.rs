//! Reproducible 10k / 50k / 100k rigid-body physics benchmark for Motion SDK.
//!
//! Scenarios:
//! - `domino`: parallel domino runs with waves tipped at t=0 (broadphase + islands + sleeping)
//! - `rocks`: falling pile of faceted convex-hull rocks (`collider: "convex"`, GJK/EPA + manifolds)
//! - `tower`: grid of multi-story box towers struck by heavy spheres (15-axis SAT + warm-started islands)
//!
//! Usage:
//!   cargo run --release -p motion-sdk-core --features physics --example physics_bench -- \
//!     --scenarios domino,rocks,tower --counts 10000,50000,100000 --duration 2.0 --threads 1,4

use std::time::Instant;

use glam::Mat4;
use motion_sdk_core::graph::{transform_matrix, SceneGraph};
use motion_sdk_core::physics::{bake_with_config, BakeConfig};
use motion_sdk_spec::{Body, BodyType, Collider, Geometry, Mesh, Node, Physics, Scene, Transform};

#[derive(Clone, Copy, Debug)]
enum Scenario {
    Domino,
    Rocks,
    Tower,
}

impl Scenario {
    fn name(self) -> &'static str {
        match self {
            Self::Domino => "domino",
            Self::Rocks => "rocks",
            Self::Tower => "tower",
        }
    }

    fn parse(s: &str) -> Option<Self> {
        match s.trim() {
            "domino" => Some(Self::Domino),
            "rocks" => Some(Self::Rocks),
            "tower" => Some(Self::Tower),
            _ => None,
        }
    }
}

fn default_body() -> Body {
    Body {
        body_type: BodyType::Dynamic,
        shape: None,
        collider: None,
        mass: 1.0,
        bounce: 0.15,
        friction: 0.6,
        velocity: [0.0; 3],
        spin: [0.0; 3],
        start: 0.0,
        buoyancy: 1.0,
    }
}

fn make_node(
    geometry: Geometry,
    pos: [f32; 3],
    rot: [f32; 3],
    scale: [f32; 3],
    body: Body,
) -> Node {
    Node {
        transform: Transform {
            position: pos,
            rotation: rot,
            scale,
        },
        mesh: Some(Mesh {
            geometry,
            material: None,
            cast_shadows: true,
            receive_shadows: true,
            instances: None,
            skin: None,
            billboard: None,
            wind: false,
        }),
        body: Some(body),
        ..Node::default()
    }
}

/// Simple deterministic hash for reproducible rock size/rotation variation.
fn hash_u32(mut x: u32) -> f32 {
    x = x.wrapping_mul(0x9E37_79B9);
    x ^= x >> 16;
    x = x.wrapping_mul(0x85EB_CA6B);
    x ^= x >> 13;
    (x & 0x00FF_FFFF) as f32 / 16_777_216.0
}

fn build_scene(scenario: Scenario, count: usize, duration: f64) -> Scene {
    let mut scene = Scene::default();
    scene.timeline.duration = duration;
    scene.physics = Physics {
        gravity: [0.0, -9.81, 0.0],
        ground: Some(0.0),
        ground_bounce: 0.15,
        ground_friction: 0.65,
    };

    match scenario {
        Scenario::Domino => {
            // Rows of 100 standing dominoes (0.14 x 0.90 x 0.45 m), spaced 0.58 m apart.
            // Row leaders tip forward at t = 0 while downstream tiles rest asleep until struck.
            let per_row = 100usize;
            let geom = Geometry::Box {
                size: [0.14, 0.90, 0.45],
            };
            for i in 0..count {
                let row = i / per_row;
                let col = i % per_row;
                let x = col as f32 * 0.58;
                let z = row as f32 * 1.4;
                let mut body = default_body();
                body.mass = 0.6;
                body.bounce = 0.05;
                body.friction = 0.55;
                let mut rot = [0.0, 0.0, 0.0];
                if col == 0 {
                    // Tipped leader starts the chain reaction down every row.
                    rot = [0.0, 0.0, -18.0];
                    body.velocity = [2.6, 0.0, 0.0];
                }
                scene.nodes.insert(
                    format!("d{i}"),
                    make_node(geom.clone(), [x, 0.45, z], rot, [1.0; 3], body),
                );
            }
        }
        Scenario::Rocks => {
            // Faceted convex-hull rocks (`collider: "convex"`, icosahedron detail=1 -> 42 verts)
            // dropped in dense columns onto the ground plane with varied uniform scales.
            let geom = Geometry::Icosahedron {
                radius: 0.42,
                detail: 1,
            };
            let side = ((count as f32 / 6.0).sqrt().ceil() as usize).max(1);
            let spacing = 1.02f32;
            let half = side as f32 * spacing * 0.5;
            for i in 0..count {
                let layer = i / (side * side);
                let rem = i % (side * side);
                let gx = rem % side;
                let gz = rem / side;
                let jx = (hash_u32(i as u32 * 3 + 1) - 0.5) * 0.18;
                let jz = (hash_u32(i as u32 * 3 + 2) - 0.5) * 0.18;
                let sc = 0.78 + hash_u32(i as u32 * 3 + 3) * 0.36;
                let rx = hash_u32(i as u32 * 7 + 1) * 360.0;
                let ry = hash_u32(i as u32 * 7 + 2) * 360.0;
                let rz = hash_u32(i as u32 * 7 + 3) * 360.0;
                let x = gx as f32 * spacing - half + jx;
                let z = gz as f32 * spacing - half + jz;
                let y = 0.55 + layer as f32 * 1.05;
                let mut body = default_body();
                body.collider = Some(Collider::Convex);
                body.mass = 1.5 * sc * sc * sc;
                body.bounce = 0.1;
                body.friction = 0.75;
                scene.nodes.insert(
                    format!("r{i}"),
                    make_node(geom.clone(), [x, y, z], [rx, ry, rz], [sc; 3], body),
                );
            }
        }
        Scenario::Tower => {
            // Grid of 5-story 2x2 box towers (20 boxes per tower) plus one striker sphere
            // per 4 towers that slams into the lower stories to trigger collapse.
            let boxes_per_tower = 20usize;
            let num_towers = (count / boxes_per_tower).max(1);
            let grid = (num_towers as f32).sqrt().ceil() as usize;
            let box_geom = Geometry::Box {
                size: [0.95, 0.95, 0.95],
            };
            let sphere_geom = Geometry::Sphere {
                radius: 0.75,
                segments: 12,
            };
            let mut placed = 0usize;
            for t in 0..num_towers {
                let tx = (t % grid) as f32 * 6.0;
                let tz = (t / grid) as f32 * 6.0;
                let is_struck = (t % 4) == 0;
                for story in 0..5 {
                    for bx in 0..2 {
                        for bz in 0..2 {
                            if placed >= count {
                                break;
                            }
                            let x = tx + bx as f32 * 1.02;
                            let z = tz + bz as f32 * 1.02;
                            let y = 0.475 + story as f32 * 0.955;
                            let mut body = default_body();
                            body.mass = 1.0;
                            body.bounce = 0.08;
                            body.friction = 0.65;
                            scene.nodes.insert(
                                format!("b{placed}"),
                                make_node(box_geom.clone(), [x, y, z], [0.0; 3], [1.0; 3], body),
                            );
                            placed += 1;
                        }
                    }
                }
                if is_struck && placed < count {
                    let mut striker = default_body();
                    striker.mass = 14.0;
                    striker.bounce = 0.2;
                    striker.friction = 0.4;
                    striker.velocity = [13.0, 0.0, 0.8];
                    scene.nodes.insert(
                        format!("s{t}"),
                        make_node(
                            sphere_geom.clone(),
                            [tx - 2.2, 1.4, tz + 0.5],
                            [0.0; 3],
                            [1.0; 3],
                            striker,
                        ),
                    );
                    placed += 1;
                }
            }
            while placed < count {
                let mut body = default_body();
                body.mass = 1.0;
                scene.nodes.insert(
                    format!("b{placed}"),
                    make_node(
                        box_geom.clone(),
                        [placed as f32 * 1.2, 0.475, -8.0],
                        [0.0; 3],
                        [1.0; 3],
                        body,
                    ),
                );
                placed += 1;
            }
        }
    }

    scene
}

/// Read current Linux peak RSS (`VmHWM`) and current RSS (`VmRSS`) in MiB.
fn proc_rss_mib() -> (f64, f64) {
    let Ok(text) = std::fs::read_to_string("/proc/self/status") else {
        return (0.0, 0.0);
    };
    let mut hwm = 0.0;
    let mut rss = 0.0;
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("VmHWM:") {
            if let Some(kb) = rest
                .split_whitespace()
                .next()
                .and_then(|v| v.parse::<f64>().ok())
            {
                hwm = kb / 1024.0;
            }
        } else if let Some(rest) = line.strip_prefix("VmRSS:") {
            if let Some(kb) = rest
                .split_whitespace()
                .next()
                .and_then(|v| v.parse::<f64>().ok())
            {
                rss = kb / 1024.0;
            }
        }
    }
    (rss, hwm)
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut scenarios = vec![Scenario::Domino, Scenario::Rocks, Scenario::Tower];
    let mut counts = vec![10_000usize, 50_000, 100_000];
    let mut duration = 2.0f64;
    let mut thread_counts = vec![1usize, 0];

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--scenarios" if i + 1 < args.len() => {
                scenarios = args[i + 1].split(',').filter_map(Scenario::parse).collect();
                i += 2;
            }
            "--counts" if i + 1 < args.len() => {
                counts = args[i + 1]
                    .split(',')
                    .filter_map(|s| s.trim().parse().ok())
                    .collect();
                i += 2;
            }
            "--duration" if i + 1 < args.len() => {
                duration = args[i + 1].parse().unwrap_or(2.0);
                i += 2;
            }
            "--threads" if i + 1 < args.len() => {
                thread_counts = args[i + 1]
                    .split(',')
                    .filter_map(|s| s.trim().parse().ok())
                    .collect();
                i += 2;
            }
            _ => i += 1,
        }
    }

    let avail = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    println!(
        "# Motion SDK rigid-body physics benchmark (duration={duration:.2}s @ 120 Hz, available_threads={avail})"
    );
    println!(
        "| scenario | bodies | threads | bake_ms | ms/step | setup_ms | bp_ms | np_ms | solver_ms | int_ms | rec_ms | pose_MiB | rss_MiB | hwm_MiB | peak_awake | contacts/step |"
    );
    println!(
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
    );

    for &scenario in &scenarios {
        for &count in &counts {
            let t_build = Instant::now();
            let scene = build_scene(scenario, count, duration);
            let graph = SceneGraph::build(&scene);
            let world0: Vec<Mat4> = graph
                .ids
                .iter()
                .map(|id| transform_matrix(&scene.nodes[id].transform))
                .collect();
            let _build_ms = t_build.elapsed().as_secs_f64() * 1000.0;

            for &threads in &thread_counts {
                let cfg = BakeConfig {
                    threads: (threads > 0).then_some(threads),
                    ..BakeConfig::default()
                };
                let (baked, prof) =
                    bake_with_config(&scene, &graph, duration, &cfg, &mut |_t| world0.clone());
                let pose_mib = baked.pose_memory_bytes() as f64 / (1024.0 * 1024.0);
                let (rss_mib, hwm_mib) = proc_rss_mib();
                let ms_per_step = if prof.steps > 0 {
                    (prof.total_ms - prof.setup_ms) / prof.steps as f64
                } else {
                    0.0
                };
                let avg_contacts = if prof.steps > 0 {
                    prof.total_contacts / prof.steps as u64
                } else {
                    0
                };
                println!(
                    "| {} | {} | {} | {:.1} | {:.3} | {:.1} | {:.1} | {:.1} | {:.1} | {:.1} | {:.1} | {:.1} | {:.1} | {:.1} | {} | {} |",
                    scenario.name(),
                    count,
                    prof.threads,
                    prof.total_ms,
                    ms_per_step,
                    prof.setup_ms,
                    prof.broadphase_ms,
                    prof.narrowphase_ms,
                    prof.solver_ms,
                    prof.integrate_ms,
                    prof.record_ms,
                    pose_mib,
                    rss_mib,
                    hwm_mib,
                    prof.peak_awake,
                    avg_contacts,
                );
                drop(baked);
            }
        }
    }
}
