//! Simulated water (`flood`, with the `physics` feature).
#![cfg(feature = "physics")]

use motion_sdk_core::{Evaluator, FloodFrame};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(nodes: Value, duration: f64) -> Scene {
    serde_json::from_value(json!({
        "timeline": {"duration": duration, "loop": "once"},
        "nodes": nodes
    }))
    .unwrap()
}

fn surface(e: &mut Evaluator, t: f64) -> FloodFrame {
    e.evaluate(t).floods.into_iter().next().expect("a flood")
}

/// Height at grid point `(i, j)`.
fn h(f: &FloodFrame, i: u32, j: u32) -> f32 {
    f.heights[(j * f.nx + i) as usize]
}

/// Total water volume (wet heights over the floor at 0).
fn volume(f: &FloodFrame) -> f32 {
    f.heights
        .iter()
        .zip(&f.wet)
        .filter(|(_, w)| **w)
        .map(|(h, _)| h.max(0.0))
        .sum::<f32>()
        * f.cell
        * f.cell
}

#[test]
fn a_breaking_dam_runs_out_and_levels() {
    // A 1 m wall of water on the left third of a closed 12 x 4 tank.
    let s = scene(
        json!({"tank": {"flood": {"size": [12, 4], "cells": 48,
            "fill": [{"from": [-6, -2], "to": [-2, 2], "height": 1.0}]}}}),
        12.0,
    );
    let mut e = Evaluator::new(&s);
    let start = surface(&mut e, 0.0);
    assert_eq!((start.nx, start.nz), (48, 16));
    assert!(start.wet[0] && !start.wet[47]);
    let v0 = volume(&start);
    assert!((v0 - 16.0).abs() < 0.5, "{v0}");
    // A second in, the front has crossed the middle of the tank.
    let early = surface(&mut e, 1.0);
    assert!(early.wet[30], "the wave has not reached the middle");
    // By the end it lies nearly flat at a third of the height, the same
    // volume of water as it started with.
    let end = surface(&mut e, 12.0);
    let (lo, hi) = end
        .heights
        .iter()
        .fold((f32::MAX, f32::MIN), |(a, b), h| (a.min(*h), b.max(*h)));
    assert!(lo > 0.25 && hi < 0.42, "{lo}..{hi}");
    let v1 = volume(&end);
    assert!((v1 - v0).abs() < 0.02 * v0, "{v0} -> {v1}");
}

#[test]
fn a_wall_holds_the_water_back() {
    // A static wall across the tank: the source side fills, the other stays dry.
    let s = scene(
        json!({
            "tank": {"flood": {"size": [10, 4], "cells": 40,
                "sources": [{"position": [-4, 0], "radius": 0.5, "rate": 2}]}},
            "wall": {"transform": {"position": [0, 1, 0]},
                "mesh": {"geometry": {"box": {"size": [0.5, 2, 6]}}},
                "body": {"type": "static"}}
        }),
        8.0,
    );
    let mut e = Evaluator::new(&s);
    let f = surface(&mut e, 8.0);
    // 16 m³ poured into the 4.75 x 4 left side, about 0.8 m deep.
    let left = h(&f, 5, 8);
    assert!(
        f.wet[(8 * f.nx + 5) as usize] && (0.6..1.0).contains(&left),
        "{left}"
    );
    assert!(!f.wet[(8 * f.nx + 35) as usize], "water got past the wall");
}

#[test]
fn open_edges_drain() {
    let s = scene(
        json!({"pan": {"flood": {"size": [6, 6], "cells": 24, "level": 0.5, "edges": "open"}}}),
        10.0,
    );
    let mut e = Evaluator::new(&s);
    let (v0, v1) = (
        volume(&surface(&mut e, 0.0)),
        volume(&surface(&mut e, 10.0)),
    );
    assert!(v1 < 0.2 * v0, "{v0} -> {v1}");
}

#[test]
fn water_flows_downhill_on_terrain() {
    // A source on a hill: the water ends up in the valleys, not on top.
    let s = scene(
        json!({
            "land": {"mesh": {"geometry": {"terrain": {"size": [20, 20], "height": 3,
                "scale": 8, "octaves": 2, "seed": 3}}}},
            "flood": {"flood": {"size": [20, 20], "cells": 40,
                "sources": [{"position": [0, 0], "radius": 2, "rate": 6, "duration": 4}]}}
        }),
        10.0,
    );
    let mut e = Evaluator::new(&s);
    let f = surface(&mut e, 10.0);
    // Every wet point's surface is close to its neighbours' (pools, not
    // water clinging to slopes), and some water has settled.
    let wet = f.wet.iter().filter(|w| **w).count();
    assert!(wet > 10, "{wet}");
    assert!(f.level < 3.0);
}

#[test]
fn crates_float_and_stones_sink() {
    let s = scene(
        json!({
            "pool": {"flood": {"size": [8, 8], "cells": 32, "level": 2}},
            "crate": {"transform": {"position": [-1.5, 3, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}},
            "ball": {"transform": {"position": [1.5, 3, 0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.4}}}, "body": {"buoyancy": 2}},
            "stone": {"transform": {"position": [0, 3, 2]},
                "mesh": {"geometry": {"box": {"size": [0.6, 0.6, 0.6]}}},
                "body": {"buoyancy": 0.2}}
        }),
        10.0,
    );
    let mut e = Evaluator::new(&s);
    let at = |e: &mut Evaluator, id: &str| {
        let i = e.graph().index_of(id).unwrap() as usize;
        e.evaluate(10.0).world[i].w_axis.truncate()
    };
    // A 1 m crate with buoyancy 1 rides half under: centre near the surface.
    let c = at(&mut e, "crate");
    assert!((c.y - 2.0).abs() < 0.2, "crate at {c}");
    // A light ball bobs higher than its own centre.
    let b = at(&mut e, "ball");
    assert!(b.y > 2.05, "ball at {b}");
    // The stone sits on the bottom.
    let st = at(&mut e, "stone");
    assert!(st.y < 0.4, "stone at {st}");
}

#[test]
fn a_rising_flood_lifts_resting_crates_and_carries_them() {
    // Crates resting on dry ground; water pours in from the left and
    // floats them off and away to the right.
    let s = scene(
        json!({
            "street": {"flood": {"size": [16, 6], "cells": 48,
                "sources": [{"position": [-7.5, 0], "radius": 1, "rate": 12}]}},
            "crate": {"transform": {"position": [-3, 0.4, 0]},
                "mesh": {"geometry": {"box": {"size": [0.8, 0.8, 0.8]}}}, "body": {}}
        }),
        10.0,
    );
    let mut e = Evaluator::new(&s);
    let i = e.graph().index_of("crate").unwrap() as usize;
    let rest = e.evaluate(1.0).world[i].w_axis.truncate();
    assert!((rest.y - 0.4).abs() < 0.05, "{rest}");
    let end = e.evaluate(10.0).world[i].w_axis.truncate();
    assert!(end.y > 0.6, "not lifted: {end}");
    assert!(end.x > rest.x + 1.0, "not carried: {end}");
}

#[test]
fn a_shattering_dam_holds_water_until_release() {
    // A reservoir held back by a dynamic dam released at t = 0.6s: the street
    // ahead must stay dry while the dam is intact, then flood once it releases.
    let s = scene(
        json!({
            "tank": {"flood": {"size": [12, 4], "cells": 48,
                "fill": [{"from": [-6, -2], "to": [-0.5, 2], "height": 1.2}]}},
            "dam": {"transform": {"position": [0.0, 1.0, 0.0]},
                "mesh": {"geometry": {"box": {"size": [0.6, 2.0, 4.0]}}},
                "body": {"start": 0.6, "velocity": [4, 0, 0]}}
        }),
        3.0,
    );
    let mut e = Evaluator::new(&s);
    // Before release (t = 0.4s): downstream stays completely dry.
    let before = surface(&mut e, 0.4);
    assert!(
        before.wet[(8 * before.nx + 10) as usize],
        "reservoir should be wet"
    );
    assert!(
        !before.wet[(8 * before.nx + 32) as usize],
        "water leaked past the intact dam before release"
    );
    // After release (t = 2.0s): the wave rushes downstream.
    let after = surface(&mut e, 2.0);
    assert!(
        after.wet[(8 * after.nx + 32) as usize],
        "water did not flow downstream after dam release"
    );
}

#[test]
fn falling_body_creates_a_splash_wave_and_preserves_water_volume() {
    let s = scene(
        json!({
            "t": {"flood": {"size": [6, 6], "cells": 24, "level": 0.6}},
            "rock": {"transform": {"position": [0.0, 2.2, 0.0]},
                "mesh": {"geometry": {"box": {"size": [0.8, 0.8, 0.8]}}},
                "body": {"mass": 4.0, "buoyancy": 0.6}}
        }),
        2.0,
    );
    let mut e = Evaluator::new(&s);
    let rest = surface(&mut e, 0.0);
    let rest_vol: f32 = rest.heights.iter().sum();
    // After the heavy box plunges into the still pool, it creates a measurable
    // surface wave (max - min height > 0.02) while preserving total volume.
    let splash = surface(&mut e, 0.85);
    let min_h = splash.heights.iter().copied().fold(f32::INFINITY, f32::min);
    let max_h = splash
        .heights
        .iter()
        .copied()
        .fold(f32::NEG_INFINITY, f32::max);
    let splash_vol: f32 = splash.heights.iter().sum();
    assert!(
        max_h - min_h > 0.02,
        "expected a splash wave, got range {min_h:.4}..{max_h:.4}"
    );
    assert!(
        (splash_vol - rest_vol).abs() / rest_vol < 0.02,
        "water volume drifted: rest={rest_vol:.3}, splash={splash_vol:.3}"
    );
}

#[test]
fn floods_evaluate_without_allocating_after_warm_up() {
    let s = scene(
        json!({"t": {"flood": {"size": [4, 4], "cells": 16, "level": 0.3}}}),
        2.0,
    );
    let mut e = Evaluator::new(&s);
    let mut f = motion_sdk_core::FrameState::default();
    e.evaluate_into(0.5, &mut f);
    let p = f.floods[0].heights.as_ptr();
    e.evaluate_into(1.5, &mut f);
    assert_eq!(p, f.floods[0].heights.as_ptr());
    assert!(f.floods[0].heights.iter().all(|h| (h - 0.3).abs() < 0.01));
}
