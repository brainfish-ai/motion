//! Transform override records written by JavaScript into a shared
//! `Float32Array` (see [`motion_sdk_core::runtime`]).
//!
//! Each record is [`OVERRIDE_LEN`] floats:
//! `[node_index, px, py, pz, rx, ry, rz, sx, sy, sz]` with rotation in
//! degrees. A NaN `px` clears that node's override. Node indices come from
//! `Engine::node_index`.

use glam::Vec3;
use motion_sdk_core::{NodeOverride, Overrides};

/// Floats per override record.
pub const OVERRIDE_LEN: usize = 10;
/// Records the shared override buffer holds.
pub const MAX_OVERRIDES: usize = 4096;

/// Apply override records; returns how many were applied.
pub fn apply_records(records: &[f32], overrides: &mut Overrides) -> u32 {
    let mut n = 0;
    for r in records.chunks_exact(OVERRIDE_LEN) {
        if r[0].is_nan() || r[0] < 0.0 {
            continue;
        }
        let node = r[0] as u32;
        let o = (!r[1].is_nan()).then(|| NodeOverride {
            position: Vec3::new(r[1], r[2], r[3]),
            rotation: Vec3::new(r[4], r[5], r[6]),
            scale: Vec3::new(r[7], r[8], r[9]),
        });
        overrides.set(node, o);
        n += 1;
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_core::Evaluator;
    use motion_sdk_spec::Scene;

    #[test]
    fn records_set_and_clear_overrides() {
        let scene: Scene =
            serde_json::from_str(r#"{"nodes": {"a": {}, "b": {"parent": "a"}}}"#).unwrap();
        let mut e = Evaluator::new(&scene);
        let a = e.graph().index_of("a").unwrap();
        let b = e.graph().index_of("b").unwrap() as usize;
        let recs = [
            a as f32, 1.0, 2.0, 3.0, 0.0, 90.0, 0.0, 1.0, 1.0, 1.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0,
            0.0, 0.0, 0.0, 0.0,
        ];
        assert_eq!(apply_records(&recs, e.overrides_mut()), 1);
        assert_eq!(
            e.evaluate(0.0).world[b].w_axis.truncate(),
            Vec3::new(1.0, 2.0, 3.0)
        );
        let clear = [a as f32, f32::NAN, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0];
        apply_records(&clear, e.overrides_mut());
        assert_eq!(e.evaluate(0.0).world[b].w_axis.truncate(), Vec3::ZERO);
    }
}
