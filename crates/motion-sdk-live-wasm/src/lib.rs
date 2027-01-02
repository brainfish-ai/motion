//! Flat-array bindings over [`motion_sdk_live`]. `@motion-sdk/core/physics`
//! is the typed API; the layouts here are shared with it and nothing else.

use motion_sdk_live::{Body, Config, Contact, Drag, Kind, Lift, Material, Quat, Shape, World, V3};

/// Numbers in a body description.
pub const BODY_LEN: usize = 31;
/// Numbers per contact.
pub const CONTACT_LEN: usize = 17;

fn v3(a: &[f64]) -> V3 {
    V3::new(a[0], a[1], a[2])
}

/// A body from its flat description, or `None` when the layout is wrong.
pub fn body_from(d: &[f64]) -> Option<Body> {
    if d.len() != BODY_LEN {
        return None;
    }
    let shape = match d[1] as u32 {
        0 => Shape::Sphere { radius: d[2] },
        1 => Shape::Plane {
            normal: V3::new(d[2], d[3], d[4]),
            offset: d[5],
        },
        2 => Shape::Box {
            half: V3::new(d[2], d[3], d[4]),
        },
        3 => Shape::Capsule {
            radius: d[2],
            half_height: d[3],
        },
        4 => Shape::Net {
            half_width: d[2],
            center_height: d[3],
            post_height: d[4],
        },
        _ => return None,
    };
    Some(Body {
        shape,
        kind: match d[0] as u32 {
            1 => Kind::Kinematic,
            2 => Kind::Dynamic,
            _ => Kind::Static,
        },
        position: v3(&d[6..9]),
        rotation: Quat {
            x: d[9],
            y: d[10],
            z: d[11],
            w: d[12],
        }
        .unit(),
        velocity: v3(&d[13..16]),
        spin: v3(&d[16..19]),
        mass: d[19].max(1e-6),
        inertia_factor: d[20],
        material: Material {
            restitution: d[21],
            restitution_falloff: d[22],
            friction: d[23],
            tangential_restitution: d[24],
        },
        drag: match d[25] as u32 {
            1 => Drag::Constant(d[26]),
            2 => Drag::Tennis,
            _ => Drag::None,
        },
        lift: match d[27] as u32 {
            1 => Lift::Constant(d[28]),
            2 => Lift::Tennis,
            _ => Lift::None,
        },
        spin_decay: d[29],
        enabled: d[30] != 0.0,
    })
}

fn push_v(out: &mut Vec<f64>, v: V3) {
    out.extend_from_slice(&v.array());
}

fn push_contact(out: &mut Vec<f64>, c: &Contact) {
    out.extend_from_slice(&[
        c.time,
        f64::from(c.body),
        f64::from(c.other),
        f64::from(c.surface as u8),
    ]);
    push_v(out, c.point);
    push_v(out, c.normal);
    out.push(c.speed);
    push_v(out, c.velocity);
    push_v(out, c.spin);
}

/// A world behind the flat-array API.
pub struct Live {
    pub world: World,
}

impl Live {
    /// `[gravity, air density, wind, step, max substeps]`; NaN keeps the default.
    pub fn new(config: &[f64]) -> Self {
        let mut c = Config::default();
        if config.len() == 9 {
            let keep = |i: usize, old: f64| {
                if config[i].is_finite() {
                    config[i]
                } else {
                    old
                }
            };
            c.gravity = V3::new(
                keep(0, c.gravity.x),
                keep(1, c.gravity.y),
                keep(2, c.gravity.z),
            );
            c.air_density = keep(3, c.air_density);
            c.wind = V3::new(keep(4, c.wind.x), keep(5, c.wind.y), keep(6, c.wind.z));
            c.step = keep(7, c.step).clamp(1.0 / 2000.0, 1.0 / 30.0);
            c.max_substeps = keep(8, f64::from(c.max_substeps)).clamp(1.0, 2000.0) as u32;
        }
        Live {
            world: World::new(c),
        }
    }

    pub fn state(&self, id: u32) -> Vec<f64> {
        let Some(b) = self.world.body(id) else {
            return Vec::new();
        };
        let mut out = Vec::with_capacity(17);
        push_v(&mut out, b.position);
        push_v(&mut out, b.velocity);
        push_v(&mut out, b.spin);
        out.extend_from_slice(&[b.rotation.x, b.rotation.y, b.rotation.z, b.rotation.w]);
        push_v(&mut out, self.world.interpolated(id));
        out.push(f64::from(u8::from(self.world.asleep(id))));
        out
    }

    /// `[position, velocity, spin, quaternion]`; NaN components keep their value.
    pub fn set_state(&mut self, id: u32, s: &[f64]) {
        if s.len() != 13 {
            return;
        }
        let keep = |new: f64, old: f64| if new.is_finite() { new } else { old };
        let keep3 = |new: &[f64], old: V3| {
            V3::new(
                keep(new[0], old.x),
                keep(new[1], old.y),
                keep(new[2], old.z),
            )
        };
        self.world.update(id, |b| {
            b.position = keep3(&s[0..3], b.position);
            b.velocity = keep3(&s[3..6], b.velocity);
            b.spin = keep3(&s[6..9], b.spin);
            let q = b.rotation;
            b.rotation = Quat {
                x: keep(s[9], q.x),
                y: keep(s[10], q.y),
                z: keep(s[11], q.z),
                w: keep(s[12], q.w),
            }
            .unit();
        });
    }

    pub fn strike(&mut self, id: u32, args: &[f64]) -> Vec<f64> {
        if args.len() != 9 {
            return Vec::new();
        }
        let material = Material {
            restitution: args[6],
            restitution_falloff: 0.0,
            friction: args[7],
            tangential_restitution: args[8],
        };
        let hit = self
            .world
            .strike(id, v3(&args[0..3]), v3(&args[3..6]), material);
        let mut out = Vec::with_capacity(5);
        push_v(&mut out, hit.linear);
        out.push(hit.speed);
        out.push(f64::from(u8::from(hit.gripped)));
        out
    }

    pub fn take_contacts(&mut self) -> Vec<f64> {
        let contacts = self.world.take_contacts();
        let mut out = Vec::with_capacity(contacts.len() * CONTACT_LEN);
        for c in &contacts {
            push_contact(&mut out, c);
        }
        out
    }

    pub fn raycast(&self, args: &[f64], ignore: i32) -> Vec<f64> {
        if args.len() != 7 {
            return Vec::new();
        }
        let ignore = u32::try_from(ignore).ok();
        match self
            .world
            .raycast(v3(&args[0..3]), v3(&args[3..6]), args[6], ignore)
        {
            Some(h) => {
                let mut out = vec![f64::from(h.body), h.distance];
                push_v(&mut out, h.point);
                push_v(&mut out, h.normal);
                out
            }
            None => Vec::new(),
        }
    }

    /// `[samples, contacts, (t, position, velocity, spin)*, contact*]`.
    pub fn predict(
        &self,
        id: u32,
        from: &[f64],
        max_time: f64,
        max_bounces: u32,
        every: u32,
    ) -> Vec<f64> {
        let from = (from.len() == 9).then(|| (v3(&from[0..3]), v3(&from[3..6]), v3(&from[6..9])));
        let p = self.world.predict(id, from, max_time, max_bounces, every);
        let mut out = Vec::with_capacity(2 + p.samples.len() * 10 + p.contacts.len() * CONTACT_LEN);
        out.push(p.samples.len() as f64);
        out.push(p.contacts.len() as f64);
        for (t, x, v, w) in &p.samples {
            out.push(*t);
            push_v(&mut out, *x);
            push_v(&mut out, *v);
            push_v(&mut out, *w);
        }
        for c in &p.contacts {
            push_contact(&mut out, c);
        }
        out
    }
}

#[cfg(target_arch = "wasm32")]
mod bindings {
    use wasm_bindgen::prelude::*;

    use super::{body_from, Live, V3};

    #[wasm_bindgen]
    pub struct LiveWorld(Live);

    #[wasm_bindgen]
    impl LiveWorld {
        #[wasm_bindgen(constructor)]
        pub fn new(config: &[f64]) -> LiveWorld {
            LiveWorld(Live::new(config))
        }

        /// Returns the body id, or -1 for a malformed description.
        pub fn add(&mut self, description: &[f64]) -> i32 {
            body_from(description).map_or(-1, |b| self.0.world.add(b) as i32)
        }

        pub fn remove(&mut self, id: u32) {
            self.0.world.remove(id);
        }

        pub fn enable(&mut self, id: u32, enabled: bool) {
            self.0.world.update(id, |b| b.enabled = enabled);
        }

        pub fn state(&self, id: u32) -> Vec<f64> {
            self.0.state(id)
        }

        pub fn set_state(&mut self, id: u32, state: &[f64]) {
            self.0.set_state(id, state);
        }

        pub fn apply_impulse(&mut self, id: u32, args: &[f64]) {
            if args.len() >= 3 {
                let at = (args.len() >= 6).then(|| V3::new(args[3], args[4], args[5]));
                self.0
                    .world
                    .apply_impulse(id, V3::new(args[0], args[1], args[2]), at);
            }
        }

        pub fn strike(&mut self, id: u32, args: &[f64]) -> Vec<f64> {
            self.0.strike(id, args)
        }

        pub fn step(&mut self, dt: f64) -> u32 {
            self.0.world.step(dt)
        }

        pub fn take_contacts(&mut self) -> Vec<f64> {
            self.0.take_contacts()
        }

        pub fn raycast(&self, args: &[f64], ignore: i32) -> Vec<f64> {
            self.0.raycast(args, ignore)
        }

        pub fn predict(
            &self,
            id: u32,
            from: &[f64],
            max_time: f64,
            max_bounces: u32,
            every: u32,
        ) -> Vec<f64> {
            self.0.predict(id, from, max_time, max_bounces, every)
        }

        pub fn time(&self) -> f64 {
            self.0.world.time()
        }

        pub fn alpha(&self) -> f64 {
            self.0.world.alpha()
        }

        pub fn hash(&self) -> String {
            format!("{:016x}", self.0.world.hash())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_descriptions_are_rejected() {
        assert!(body_from(&[0.0; 3]).is_none());
        let mut d = [0.0; BODY_LEN];
        d[1] = 9.0;
        assert!(body_from(&d).is_none());
    }

    #[test]
    fn flat_state_round_trips_and_nan_keeps() {
        let mut live = Live::new(&[]);
        let mut d = [0.0; BODY_LEN];
        d[0] = 2.0;
        d[2] = 0.1;
        d[12] = 1.0;
        d[19] = 1.0;
        d[30] = 1.0;
        let id = live.world.add(body_from(&d).unwrap());
        let mut s = [f64::NAN; 13];
        s[1] = 3.0;
        live.set_state(id, &s);
        assert_eq!(&live.state(id)[0..3], &[0.0, 3.0, 0.0]);
        assert_eq!(live.state(id).len(), 17);
    }
}
