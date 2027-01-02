use motion_sdk_live::{Body, Config, Drag, Kind, Lift, Material, Shape, Surface, World, V3};

const MASS: f64 = 0.0577;
const RADIUS: f64 = 0.0335;

fn ball(position: V3, velocity: V3, spin: V3) -> Body {
    Body {
        shape: Shape::Sphere { radius: RADIUS },
        kind: Kind::Dynamic,
        position,
        velocity,
        spin,
        mass: MASS,
        inertia_factor: 0.55,
        drag: Drag::Tennis,
        lift: Lift::Tennis,
        spin_decay: 0.05,
        ..Body::default()
    }
}

fn asphalt() -> Body {
    Body {
        shape: Shape::Plane {
            normal: V3::Y,
            offset: 0.0,
        },
        material: Material {
            restitution: 0.765,
            restitution_falloff: 0.003,
            friction: 0.65,
            tangential_restitution: 0.1,
        },
        ..Body::default()
    }
}

fn net() -> Body {
    Body {
        shape: Shape::Net {
            half_width: 6.4,
            center_height: 0.914,
            post_height: 1.07,
        },
        ..Body::default()
    }
}

fn court() -> World {
    let mut w = World::new(Config::default());
    w.add(asphalt());
    w.add(net());
    w
}

/// Distance travelled before the first bounce.
fn carry(velocity: V3, spin: V3) -> f64 {
    let mut w = World::new(Config::default());
    w.add(asphalt());
    let b = w.add(ball(V3::new(0.0, 1.0, 0.0), velocity, spin));
    let path = w.predict(b, None, 5.0, 1, 1);
    -path.contacts[0].point.z
}

#[test]
fn drag_slows_the_ball_like_a_real_tennis_ball() {
    // A 50 m/s serve loses roughly a fifth to a quarter of its speed over the
    // first 12 m.
    let mut w = World::new(Config::default());
    let b = w.add(ball(
        V3::new(0.0, 10.0, 0.0),
        V3::new(0.0, 0.0, -50.0),
        V3::ZERO,
    ));
    while w.body(b).unwrap().position.z > -12.0 {
        w.tick();
    }
    let speed = w.body(b).unwrap().velocity.length();
    assert!((36.0..44.0).contains(&speed), "{speed}");
}

#[test]
fn topspin_dips_and_backspin_floats() {
    let v = V3::new(0.0, 4.0, -25.0);
    let flat = carry(v, V3::ZERO);
    // Moving toward -z, topspin turns about -x.
    let top = carry(v, V3::new(-250.0, 0.0, 0.0));
    let slice = carry(v, V3::new(150.0, 0.0, 0.0));
    assert!(top < flat - 2.0, "topspin {top} flat {flat}");
    assert!(slice > flat + 1.0, "slice {slice} flat {flat}");
}

#[test]
fn sidespin_curves_the_ball() {
    let mut w = World::new(Config::default());
    let b = w.add(ball(
        V3::new(0.0, 2.0, 0.0),
        V3::new(0.0, 2.0, -30.0),
        V3::new(0.0, 200.0, 0.0),
    ));
    for _ in 0..120 {
        w.tick();
    }
    assert!(w.body(b).unwrap().position.x < -0.3);
}

#[test]
fn drop_test_matches_the_itf_rebound_range() {
    // ITF: a ball dropped 254 cm onto a hard surface rebounds 135 to 147 cm.
    let mut w = World::new(Config::default());
    w.add(asphalt());
    let b = w.add(ball(V3::new(0.0, 2.54 + RADIUS, 0.0), V3::ZERO, V3::ZERO));
    let mut bounced = false;
    let mut apex: f64 = 0.0;
    for _ in 0..1000 {
        w.tick();
        if w.take_contacts().iter().any(|c| c.other == 0) {
            bounced = true;
        }
        let s = w.body(b).unwrap();
        if bounced {
            apex = apex.max(s.position.y - RADIUS);
            if s.velocity.y < 0.0 {
                break;
            }
        }
    }
    assert!((1.35..1.47).contains(&apex), "{apex}");
}

#[test]
fn spin_changes_the_bounce() {
    let bounce = |spin: V3| {
        let mut w = World::new(Config::default());
        w.add(asphalt());
        let b = w.add(ball(
            V3::new(0.0, 0.5, 0.0),
            V3::new(0.0, -6.0, -18.0),
            spin,
        ));
        for _ in 0..60 {
            w.tick();
            if !w.take_contacts().is_empty() {
                break;
            }
        }
        *w.body(b).unwrap()
    };
    let flat = bounce(V3::ZERO);
    let top = bounce(V3::new(-350.0, 0.0, 0.0));
    let slice = bounce(V3::new(250.0, 0.0, 0.0));
    // Topspin kicks forward, backspin checks and stays low.
    assert!(-top.velocity.z > -flat.velocity.z + 1.0, "{top:?} {flat:?}");
    // Flat and slice both slide through at this angle, so friction takes
    // almost the same speed from each; the slice still comes off slower.
    assert!(-slice.velocity.z < -flat.velocity.z - 0.3, "{slice:?}");
    assert!(flat.spin.x < 0.0, "friction turns a flat ball into topspin");
}

#[test]
fn a_racket_strike_follows_the_apparent_restitution_law() {
    let mut w = World::new(Config::default());
    let b = w.add(ball(
        V3::new(0.0, 1.0, 5.0),
        V3::new(0.0, 0.0, 15.0),
        V3::ZERO,
    ));
    let strings = Material {
        restitution: 0.45,
        restitution_falloff: 0.0,
        friction: 0.45,
        tangential_restitution: 0.2,
    };
    // Racket face square on, moving at 20 m/s back toward -z.
    w.strike(
        b,
        V3::new(0.0, 0.0, -1.0),
        V3::new(0.0, 0.0, -20.0),
        strings,
    );
    let v = w.body(b).unwrap().velocity;
    // v_out = e_A v_in + (1 + e_A) V
    assert!((-v.z - (0.45 * 15.0 + 1.45 * 20.0)).abs() < 1e-9, "{v:?}");

    // Brushing up the back of the ball puts topspin on it.
    w.update(b, |s| {
        s.velocity = V3::new(0.0, 0.0, 15.0);
        s.spin = V3::ZERO;
    });
    w.strike(
        b,
        V3::new(0.0, 0.0, -1.0),
        V3::new(0.0, 12.0, -20.0),
        strings,
    );
    let s = w.body(b).unwrap();
    assert!(s.spin.x < -150.0, "topspin about -x, got {:?}", s.spin);
    assert!(s.velocity.y > 2.0);
}

#[test]
fn the_net_stops_a_low_ball_and_the_cord_deflects() {
    let mut w = court();
    let low = w.add(ball(
        V3::new(0.0, 0.6, 3.0),
        V3::new(0.0, 1.0, -30.0),
        V3::ZERO,
    ));
    for _ in 0..60 {
        w.tick();
    }
    let s = w.body(low).unwrap();
    assert!(s.position.z > 0.0, "stayed on the hitter's side: {s:?}");
    assert!(w.take_contacts().iter().any(|c| c.surface == Surface::Net));

    let mut w = court();
    let clip = w.add(ball(
        V3::new(0.0, 0.945, 1.0),
        V3::new(0.0, 0.2, -20.0),
        V3::ZERO,
    ));
    for _ in 0..60 {
        w.tick();
    }
    let contacts = w.take_contacts();
    assert!(
        contacts.iter().any(|c| c.surface == Surface::NetCord),
        "{contacts:?}"
    );
    assert!(w.body(clip).unwrap().position.z < 0.0, "carried over");
}

#[test]
fn fast_balls_do_not_tunnel() {
    let mut w = court();
    let b = w.add(ball(
        V3::new(1.0, 0.5, 8.0),
        V3::new(0.0, -10.0, -90.0),
        V3::ZERO,
    ));
    for _ in 0..400 {
        w.tick();
        let s = w.body(b).unwrap();
        assert!(s.position.y >= RADIUS - 1e-9, "below ground {s:?}");
        assert!(s.position.z > -1e-3, "through the net {s:?}");
    }
}

#[test]
fn step_is_independent_of_frame_rate() {
    let run = |frame: f64| {
        let mut w = court();
        let b = w.add(ball(
            V3::new(0.0, 1.0, 10.0),
            V3::new(0.5, 6.0, -22.0),
            V3::new(-150.0, 20.0, 0.0),
        ));
        let mut t = 0.0;
        while t < 2.0 - 1e-9 {
            w.step(frame);
            t += frame;
        }
        *w.body(b).unwrap()
    };
    let a = run(1.0 / 60.0);
    let b = run(1.0 / 120.0);
    assert_eq!(a, b);
}

#[test]
fn a_stalled_frame_runs_a_bounded_number_of_ticks() {
    let mut w = court();
    assert_eq!(w.step(10.0), w.config.max_substeps);
    assert_eq!(w.step(f64::NAN), 0);
    assert_eq!(w.step(-1.0), 0);
}

#[test]
fn raycast_finds_the_nearest_surface() {
    let mut w = court();
    let b = w.add(ball(V3::new(0.0, 2.0, 0.0), V3::ZERO, V3::ZERO));
    let hit = w
        .raycast(V3::new(0.0, 5.0, 0.0), V3::new(0.0, -1.0, 0.0), 10.0, None)
        .unwrap();
    assert_eq!(hit.body, b);
    assert!((hit.distance - (3.0 - RADIUS)).abs() < 1e-9);
    let floor = w
        .raycast(
            V3::new(0.0, 5.0, 0.0),
            V3::new(0.0, -1.0, 0.0),
            10.0,
            Some(b),
        )
        .unwrap();
    assert_eq!(floor.body, 0);
    let net = w
        .raycast(V3::new(0.0, 0.5, 3.0), V3::new(0.0, 0.0, -1.0), 10.0, None)
        .unwrap();
    assert_eq!(net.body, 1);
}

/// The same replay as `packages/core/test/physics.test.ts`: the native build
/// and the wasm build must agree bit for bit.
#[test]
fn replay_is_deterministic_and_matches_the_recorded_hash() {
    let replay = || {
        let mut w = court();
        let b = w.add(ball(
            V3::new(0.4, 1.1, 11.0),
            V3::new(-0.8, 5.5, -24.0),
            V3::new(-220.0, 30.0, 0.0),
        ));
        for frame in 0..600 {
            w.step(1.0 / 60.0);
            if frame == 90 {
                w.strike(
                    b,
                    V3::new(0.0, 0.2, 1.0),
                    V3::new(1.0, 8.0, 18.0),
                    Material {
                        restitution: 0.45,
                        restitution_falloff: 0.0,
                        friction: 0.45,
                        tangential_restitution: 0.2,
                    },
                );
            }
        }
        w.hash()
    };
    assert_eq!(replay(), replay());
    assert_eq!(format!("{:016x}", replay()), REPLAY_HASH);
}

const REPLAY_HASH: &str = "4c984be884a1b951";
