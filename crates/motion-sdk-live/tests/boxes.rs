use motion_sdk_live::{Body, BodyId, Config, Kind, Material, Quat, Shape, Surface, World, V3};

const DT: f64 = 1.0 / 60.0;

fn wood() -> Material {
    Material {
        restitution: 0.1,
        friction: 0.6,
        ..Material::default()
    }
}

fn floor() -> World {
    let mut w = World::new(Config::default());
    w.add(Body {
        shape: Shape::Plane {
            normal: V3::Y,
            offset: 0.0,
        },
        ..Body::default()
    });
    w
}

fn block(w: &mut World, half: V3, position: V3, mass: f64) -> BodyId {
    turned(w, half, position, mass, Quat::IDENTITY)
}

fn turned(w: &mut World, half: V3, position: V3, mass: f64, rotation: Quat) -> BodyId {
    w.add(Body {
        shape: Shape::Box { half },
        kind: Kind::Dynamic,
        position,
        rotation,
        mass,
        material: wood(),
        ..Body::default()
    })
}

const BLOCK: V3 = V3::new(0.6, 0.2, 0.2);

/// A quarter turn about +Y.
fn quarter() -> Quat {
    Quat {
        x: 0.0,
        y: 1.0,
        z: 0.0,
        w: 1.0,
    }
    .unit()
}

/// Eight levels of three blocks, each level across the one below.
fn tower(w: &mut World) -> Vec<BodyId> {
    let mut ids = Vec::new();
    for level in 0..8 {
        let y = 0.2 + 0.4 * f64::from(level);
        for k in -1..=1 {
            let offset = 0.4 * f64::from(k);
            let (position, rotation) = if level % 2 == 1 {
                (V3::new(offset, y, 0.0), quarter())
            } else {
                (V3::new(0.0, y, offset), Quat::IDENTITY)
            };
            ids.push(turned(w, BLOCK, position, 2.0, rotation));
        }
    }
    ids
}

fn stone(w: &mut World, position: V3, velocity: V3) -> BodyId {
    w.add(Body {
        shape: Shape::Sphere { radius: 0.25 },
        kind: Kind::Dynamic,
        position,
        velocity,
        mass: 8.0,
        ..Body::default()
    })
}

fn run(w: &mut World, seconds: f64) {
    for _ in 0..(seconds / DT).round() as u32 {
        w.step(DT);
    }
}

fn poses(w: &World, ids: &[BodyId]) -> Vec<(V3, Quat)> {
    ids.iter()
        .map(|&i| {
            let b = w.body(i).unwrap();
            (b.position, b.rotation)
        })
        .collect()
}

/// Height of the lowest corner above the floor.
fn lowest(b: &Body) -> f64 {
    let Shape::Box { half } = b.shape else {
        return 0.0;
    };
    let up = b.rotation.unrotate(V3::Y);
    b.position.y - (up.x.abs() * half.x + up.y.abs() * half.y + up.z.abs() * half.z)
}

/// How far a box's local up axis leans, as the cosine to vertical.
fn upright(w: &World, id: BodyId) -> f64 {
    w.body(id).unwrap().rotation.rotate(V3::Y).y
}

#[test]
fn a_tower_of_24_blocks_stands_still_and_sleeps() {
    let mut w = floor();
    let ids = tower(&mut w);
    let start = poses(&w, &ids);
    run(&mut w, 3.0);
    let settled = poses(&w, &ids);
    for (&id, (a, b)) in ids.iter().zip(start.iter().zip(&settled)) {
        let drift = (b.0 - a.0).length();
        assert!(drift < 0.03, "block {id} drifted {drift}");
        assert!(w.asleep(id), "block {id} is awake");
    }
    run(&mut w, 7.0);
    assert_eq!(poses(&w, &ids), settled, "asleep means perfectly still");
    for &id in &ids {
        assert_eq!(w.interpolated(id), w.body(id).unwrap().position);
        assert_eq!(w.body(id).unwrap().velocity, V3::ZERO);
    }
}

#[test]
fn a_stone_topples_much_of_the_tower() {
    let mut w = floor();
    let ids = tower(&mut w);
    run(&mut w, 2.0);
    let start = poses(&w, &ids);
    w.take_contacts();
    let s = stone(&mut w, V3::new(-4.0, 1.4, 0.0), V3::new(18.0, 0.0, 0.0));
    let mut hits = 0;
    for _ in 0..360 {
        w.step(DT);
        for c in w.take_contacts() {
            assert!(c.speed > 0.4);
            hits += usize::from(c.other == s && c.surface == Surface::Sphere);
        }
        for &id in &ids {
            let low = lowest(w.body(id).unwrap());
            assert!(low > -0.05, "block {id} sank to {low}");
        }
    }
    let moved = ids
        .iter()
        .zip(&start)
        .filter(|(&id, a)| (w.body(id).unwrap().position - a.0).length() > 0.3)
        .count();
    println!("stone moved {moved} of 24 blocks, {hits} block hits");
    assert!(moved >= 12, "only {moved} blocks moved");
    assert!(hits > 0);
}

fn dominoes(w: &mut World, count: u32) -> Vec<BodyId> {
    (0..count)
        .map(|i| {
            let x = 0.45 * f64::from(i);
            block(w, V3::new(0.04, 0.4, 0.2), V3::new(x, 0.4, 0.0), 0.5)
        })
        .collect()
}

#[test]
fn thirty_dominoes_topple_end_to_end() {
    let mut w = floor();
    let ids = dominoes(&mut w, 30);
    run(&mut w, 2.0);
    for &id in &ids {
        assert!(w.asleep(id), "domino {id} should rest");
    }
    w.take_contacts();
    w.apply_impulse(
        ids[0],
        V3::new(0.2, 0.0, 0.0),
        Some(V3::new(-0.04, 0.75, 0.0)),
    );
    assert!(!w.asleep(ids[0]));
    assert!(w.asleep(ids[1]));
    let mut knocks = Vec::new();
    let mut fallen_at = None;
    for frame in 0..900 {
        w.step(DT);
        knocks.extend(
            w.take_contacts()
                .into_iter()
                .filter(|c| c.surface == Surface::Box),
        );
        if fallen_at.is_none() && upright(&w, ids[29]) < 0.5 {
            fallen_at = Some(f64::from(frame) * DT);
        }
    }
    println!(
        "last domino fell after {fallen_at:?} s, {} knocks",
        knocks.len()
    );
    for &id in &ids {
        assert!(upright(&w, id) < 0.6, "domino {id} still stands");
        assert!(lowest(w.body(id).unwrap()) > -0.02);
    }
    for pair in ids.windows(2) {
        assert!(
            knocks
                .iter()
                .any(|c| c.body == pair[0] && c.other == pair[1]),
            "domino {} never knocked {}",
            pair[0],
            pair[1]
        );
    }
    assert!(knocks.len() < 200, "{} knocks", knocks.len());
    for &id in &ids {
        assert!(w.asleep(id), "domino {id} should sleep once down");
    }
}

#[test]
fn boxes_never_tunnel_through_the_floor() {
    for (half, speed, spin) in [
        (V3::new(0.3, 0.3, 0.3), 60.0, 0.0),
        (V3::new(0.04, 0.4, 0.2), 40.0, 30.0),
        (V3::new(0.5, 0.02, 0.5), 30.0, 5.0),
    ] {
        let mut w = floor();
        // A thin static slab above the plane must hold too.
        w.add(Body {
            shape: Shape::Box {
                half: V3::new(2.0, 0.05, 2.0),
            },
            position: V3::new(0.0, 1.0, 0.0),
            ..Body::default()
        });
        let id = block(&mut w, half, V3::new(0.0, 4.0, 0.0), 1.0);
        w.update(id, |b| {
            b.velocity = V3::new(0.0, -speed, 0.0);
            b.spin = V3::new(spin, 0.0, spin);
        });
        for _ in 0..960 {
            w.tick();
            let b = w.body(id).unwrap();
            let over_slab = b.position.x.abs() < 2.0 && b.position.z.abs() < 2.0;
            let least = if over_slab { 1.0 } else { 0.0 };
            assert!(b.position.y > least, "{half:?} fell through: {b:?}");
            assert!(lowest(b) > -0.15, "{half:?} sank: {b:?}");
        }
    }
}

#[test]
fn a_fast_ball_does_not_pass_through_a_thin_box() {
    let mut w = floor();
    let wall = block(&mut w, V3::new(0.04, 0.5, 0.5), V3::new(0.0, 0.5, 0.0), 5.0);
    let ball = w.add(Body {
        shape: Shape::Sphere { radius: 0.0335 },
        kind: Kind::Dynamic,
        position: V3::new(-3.0, 0.6, 0.0),
        velocity: V3::new(90.0, 0.0, 0.0),
        mass: 0.0577,
        ..Body::default()
    });
    for _ in 0..30 {
        w.tick();
        let (b, t) = (w.body(ball).unwrap(), w.body(wall).unwrap());
        assert!(b.position.x < t.position.x, "{b:?} {t:?}");
    }
    assert!(w.body(ball).unwrap().velocity.x < 0.0);
    assert!(
        w.body(wall).unwrap().velocity.x > 0.0,
        "the wall was pushed"
    );
}

#[test]
fn a_resting_box_is_not_news_and_a_dropped_one_reports_once() {
    let mut w = floor();
    let id = block(&mut w, V3::new(0.2, 0.2, 0.2), V3::new(0.0, 0.2, 0.0), 1.0);
    run(&mut w, 2.0);
    assert_eq!(w.take_contacts(), vec![]);

    let top = block(&mut w, V3::new(0.2, 0.2, 0.2), V3::new(0.0, 1.5, 0.0), 1.0);
    run(&mut w, 3.0);
    // The first landing, and at most a weak second one after its rebound.
    let contacts = w.take_contacts();
    assert!((1..=2).contains(&contacts.len()), "{contacts:?}");
    assert!(contacts[1..].iter().all(|c| c.speed < 0.6), "{contacts:?}");
    let c = contacts[0];
    assert_eq!((c.body, c.other, c.surface), (top, id, Surface::Box));
    assert!(c.speed > 3.5 && c.speed < 5.5, "{c:?}");
    assert!(c.normal.y > 0.99);
    assert!((c.point.y - 0.4).abs() < 0.02);

    let lone = block(&mut w, V3::new(0.2, 0.2, 0.2), V3::new(3.0, 1.0, 0.0), 1.0);
    run(&mut w, 2.0);
    let contacts = w.take_contacts();
    assert!((1..=2).contains(&contacts.len()), "{contacts:?}");
    assert_eq!(
        (contacts[0].body, contacts[0].surface),
        (lone, Surface::Plane)
    );
}

#[test]
fn host_calls_wake_sleeping_boxes() {
    let mut w = floor();
    let half = V3::new(0.2, 0.2, 0.2);
    let low = block(&mut w, half, V3::new(0.0, 0.2, 0.0), 1.0);
    let high = block(&mut w, half, V3::new(0.0, 0.6, 0.0), 1.0);
    let far = block(&mut w, half, V3::new(3.0, 0.2, 0.0), 1.0);
    let asleep = |w: &World| [w.asleep(low), w.asleep(high), w.asleep(far)];
    run(&mut w, 1.0);
    assert_eq!(asleep(&w), [true; 3]);

    w.apply_impulse(high, V3::new(0.0, 0.01, 0.0), None);
    assert_eq!(asleep(&w), [false, false, true]);
    run(&mut w, 1.0);
    assert_eq!(asleep(&w), [true; 3]);

    w.update(low, |b| b.velocity = V3::ZERO);
    assert_eq!(asleep(&w), [false, false, true]);
    run(&mut w, 1.0);

    // Taking away the support drops the block above.
    w.update(low, |b| b.enabled = false);
    assert!(!w.asleep(high));
    run(&mut w, 2.0);
    assert!((w.body(high).unwrap().position.y - 0.2).abs() < 0.01);
    assert!(w.asleep(high) && w.asleep(far));

    // So does removing a static shelf.
    let shelf = w.add(Body {
        shape: Shape::Box { half },
        position: V3::new(-3.0, 1.0, 0.0),
        ..Body::default()
    });
    let on_shelf = block(&mut w, half, V3::new(-3.0, 1.4, 0.0), 1.0);
    run(&mut w, 1.0);
    assert!(w.asleep(on_shelf));
    w.remove(shelf);
    run(&mut w, 2.0);
    assert!((w.body(on_shelf).unwrap().position.y - 0.2).abs() < 0.01);
}

#[test]
fn moving_things_wake_sleeping_boxes_and_resting_ones_do_not() {
    let mut w = floor();
    let half = V3::new(0.3, 0.2, 0.3);
    let id = block(&mut w, half, V3::new(0.0, 0.2, 0.0), 2.0);
    run(&mut w, 1.0);

    // A stone set down on a box rests on it, and the box sleeps under it.
    let s = stone(&mut w, V3::new(0.0, 0.65, 0.0), V3::ZERO);
    run(&mut w, 2.0);
    assert!(w.asleep(id));
    assert!((w.body(s).unwrap().position.y - 0.65).abs() < 0.005);
    w.remove(s);

    // A kinematic paddle pushes it.
    let paddle = w.add(Body {
        shape: Shape::Box {
            half: V3::new(0.1, 0.2, 0.2),
        },
        kind: Kind::Kinematic,
        position: V3::new(-1.0, 0.2, 0.0),
        velocity: V3::new(0.5, 0.0, 0.0),
        ..Body::default()
    });
    run(&mut w, 2.0);
    let b = w.body(id).unwrap();
    assert!(b.position.x > 0.2, "{b:?}");
    let face = w.body(paddle).unwrap().position.x + 0.1;
    assert!((b.position.x - 0.3 - face).abs() < 0.02, "{b:?}");
}

#[test]
fn a_heavy_plank_rests_on_two_stones() {
    let mut w = floor();
    let stones = [-0.7, 0.7].map(|x| {
        w.add(Body {
            shape: Shape::Sphere { radius: 0.25 },
            kind: Kind::Dynamic,
            position: V3::new(x, 0.25, 0.0),
            mass: 2.0,
            ..Body::default()
        })
    });
    let plank = block(&mut w, V3::new(1.0, 0.1, 0.3), V3::new(0.0, 0.6, 0.0), 20.0);
    run(&mut w, 3.0);
    let y = w.body(plank).unwrap().position.y;
    assert!((y - 0.6).abs() < 0.006, "plank at {y}");
    assert!(w.asleep(plank));
    for s in stones {
        let y = w.body(s).unwrap().position.y;
        assert!((y - 0.25).abs() < 0.003, "stone at {y}");
    }
    assert!(w.take_contacts().iter().all(|c| c.speed < 0.5));
}

#[test]
fn a_box_slides_to_a_stop_and_a_tilted_one_falls_flat() {
    let mut w = floor();
    let slider = block(&mut w, V3::new(0.2, 0.2, 0.2), V3::new(0.0, 0.2, 0.0), 1.0);
    w.update(slider, |b| b.velocity = V3::new(3.0, 0.0, 0.0));
    let tilted = block(&mut w, V3::new(0.2, 0.2, 0.2), V3::new(0.0, 1.0, 3.0), 1.0);
    w.update(tilted, |b| {
        b.rotation = Quat {
            x: 0.2,
            y: 0.1,
            z: 0.3,
            w: 1.0,
        }
        .unit()
    });
    run(&mut w, 4.0);
    // Friction 0.6 against the floor's 0.6: v^2 / (2 mu g) is 0.76 m.
    let x = w.body(slider).unwrap().position.x;
    assert!((0.6..0.95).contains(&x), "slid {x}");
    let b = w.body(tilted).unwrap();
    assert!((b.position.y - 0.2).abs() < 0.005, "{b:?}");
    assert!(w.asleep(slider) && w.asleep(tilted));
}

#[test]
fn raycast_hits_a_rotated_dynamic_box() {
    let mut w = floor();
    let id = block(&mut w, BLOCK, V3::new(0.0, 0.2, 0.0), 1.0);
    let down = V3::new(0.0, -1.0, 0.0);
    let from = V3::new(0.0, 2.0, 0.5);
    assert_eq!(w.raycast(from, down, 5.0, None).unwrap().body, 0);
    w.update(id, |b| b.rotation = quarter());
    let hit = w.raycast(from, down, 5.0, None).unwrap();
    assert_eq!(hit.body, id);
    assert!((hit.distance - 1.6).abs() < 1e-9);
}

/// `packages/core/test/physics.test.ts` replays the same calls through wasm.
fn box_replay() -> World {
    let mut w = floor();
    tower(&mut w);
    let mut s = None;
    for frame in 0..300 {
        if frame == 60 {
            s = Some(stone(
                &mut w,
                V3::new(-4.0, 1.4, 0.1),
                V3::new(18.0, 0.5, 0.0),
            ));
        }
        if frame == 200 {
            w.apply_impulse(
                s.unwrap(),
                V3::new(-10.0, 30.0, 5.0),
                Some(V3::new(0.0, 0.0, 0.0)),
            );
        }
        w.step(DT);
    }
    w
}

#[test]
fn a_box_replay_is_deterministic_and_matches_the_recorded_hash() {
    let hash = box_replay().hash();
    assert_eq!(hash, box_replay().hash());
    assert_eq!(format!("{hash:016x}"), BOX_HASH);
}

const BOX_HASH: &str = "ee4dabdcbafe8c85";

/// `cargo test -p motion-sdk-live --release -- --ignored --nocapture`
#[test]
#[ignore = "timing; run in release"]
fn perf_150_awake_boxes() {
    let mut w = floor();
    let mut ids = Vec::new();
    // A 5 by 6 footprint, five deep, dropped so it stays busy.
    for i in 0..150 {
        let (x, y, z) = (i % 5, i / 30, i / 5 % 6);
        let jitter = 0.03 * f64::from(i % 7);
        ids.push(block(
            &mut w,
            V3::new(0.2, 0.2, 0.2),
            V3::new(
                0.42 * f64::from(x) + jitter,
                0.25 + 0.5 * f64::from(y),
                0.42 * f64::from(z),
            ),
            1.0,
        ));
    }
    let (mut worst, mut total, mut frames) = (0.0f64, 0.0, 0);
    for _ in 0..180 {
        let awake = ids.iter().filter(|&&i| !w.asleep(i)).count();
        let t = std::time::Instant::now();
        w.step(DT);
        let ms = t.elapsed().as_secs_f64() * 1e3;
        if awake == 150 {
            worst = worst.max(ms);
            total += ms;
            frames += 1;
        }
    }
    let mean = total / f64::from(frames);
    println!("150 awake boxes: {frames} frames, mean {mean:.2} ms, worst {worst:.2} ms");
    assert!(mean < 4.0);
}

#[test]
fn a_box_elsewhere_does_not_change_how_a_ball_bounces() {
    let court = |with_box: bool| {
        let mut w = floor();
        w.add(Body {
            shape: Shape::Box {
                half: V3::new(0.1, 2.0, 3.0),
            },
            position: V3::new(4.0, 2.0, 0.0),
            ..Body::default()
        });
        if with_box {
            block(&mut w, BLOCK, V3::new(0.0, 0.2, 20.0), 2.0);
        }
        let ball = w.add(Body {
            shape: Shape::Sphere { radius: 0.033 },
            kind: Kind::Dynamic,
            position: V3::new(0.0, 1.5, 0.0),
            velocity: V3::new(9.0, -1.0, 0.5),
            spin: V3::new(0.0, 0.0, -40.0),
            mass: 0.058,
            ..Body::default()
        });
        (w, ball)
    };
    let ((mut alone, a), (mut beside, b)) = (court(false), court(true));
    for frame in 0..600 {
        alone.step(DT);
        beside.step(DT);
        let (p, q) = (alone.body(a).unwrap(), beside.body(b).unwrap());
        assert_eq!(
            (p.position, p.velocity),
            (q.position, q.velocity),
            "frame {frame}"
        );
    }
}
