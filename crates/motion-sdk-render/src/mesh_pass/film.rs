use motion_sdk_spec::Material;

use super::{pack_pair, MaterialRaw};

/// Film material extras in table slots the film-free shaders leave unused:
/// the glow rim in a non-water material's `water.w`, and finish tiling and
/// wetness in an unused outline colour.
pub(super) fn pack(raw: &mut MaterialRaw, m: &Material) {
    if let (Some(g), None) = (&m.glow, &m.water) {
        raw.water[3] = pack_pair(g.rim / 4.0, g.power / 8.0);
    }
    if raw.outline[3] <= 0.0 {
        let world = m.finish.as_ref().and_then(|f| f.world_scale());
        raw.outline[0] = world.map_or(0.0, |s| 1.0 / s.max(1e-3));
        raw.outline[1] = m.wet.unwrap_or(0.0).clamp(0.0, 1.0);
    }
}
