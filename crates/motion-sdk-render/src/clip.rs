//! 2D clip regions (node `clip`): a node's rectangle masks it and its
//! descendants. Passed per instance; the shaders discard outside it.

use motion_sdk_core::FrameState;

/// The clipping node and its `[width, height, radius, offset x, offset y]`.
pub(crate) type ClipSpec = Option<(u32, [f32; 5])>;

/// Nearest clip on node `i` or its ancestors.
#[cfg(feature = "motion-graphics")]
pub(crate) fn find(
    scene: &motion_sdk_spec::Scene,
    graph: &motion_sdk_core::SceneGraph,
    i: usize,
) -> ClipSpec {
    let mut at = Some(i as u32);
    while let Some(j) = at {
        let c = graph
            .ids
            .get(j as usize)
            .and_then(|id| scene.nodes.get(id))
            .and_then(|n| n.clip.as_ref());
        if let Some(c) = c {
            let [w, h] = c.rect;
            return Some((j, [w, h, c.radius, c.offset[0], c.offset[1]]));
        }
        at = graph.parents.get(j as usize).copied().flatten();
    }
    None
}

#[cfg(not(feature = "motion-graphics"))]
pub(crate) fn find(
    _: &motion_sdk_spec::Scene,
    _: &motion_sdk_core::SceneGraph,
    _: usize,
) -> ClipSpec {
    None
}

/// Shader form this frame: centre xy + unit x axis, half size + radius +
/// enabled (all zero when unclipped).
pub(crate) fn raw(clip: &ClipSpec, frame: &FrameState) -> [[f32; 4]; 2] {
    let Some((n, [w, h, r, ox, oy])) = *clip else {
        return [[0.0; 4]; 2];
    };
    let Some(m) = frame.world.get(n as usize) else {
        return [[0.0; 4]; 2];
    };
    let (x, y) = (
        m.x_axis.truncate().truncate(),
        m.y_axis.truncate().truncate(),
    );
    let (sx, sy) = (x.length().max(1e-6), y.length().max(1e-6));
    let u = x / sx;
    let c = m.transform_point3(glam::Vec3::new(ox, oy, 0.0));
    [
        [c.x, c.y, u.x, u.y],
        [w * 0.5 * sx, h * 0.5 * sy, r * sx.min(sy), 1.0],
    ]
}
