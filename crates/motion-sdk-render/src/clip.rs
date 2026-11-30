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

/// The mesh or sprite shader with the real clip test spliced in for the
/// stub `clipped` (the lean player keeps the stub, which never clips).
#[cfg(feature = "motion-graphics")]
pub(crate) fn splice(src: &str) -> String {
    let at = src.find("fn clipped(").expect("clipped stub missing");
    let stub = "return false;";
    let ret = at + src[at..].find(stub).expect("clipped stub body missing");
    let mut out = String::with_capacity(src.len() + 512);
    out.push_str(&src[..ret]);
    out.push_str("return clip_outside(p,c0,c1);");
    out.push_str(&src[ret + stub.len()..]);
    out.push_str(crate::shader!("clip.wgsl"));
    out
}

/// Shader form this frame: centre xy + unit x axis, half size + radius +
/// enabled (all zero when unclipped).
#[cfg(not(feature = "motion-graphics"))]
pub(crate) fn raw(_: &ClipSpec, _: &FrameState) -> [[f32; 4]; 2] {
    [[0.0; 4]; 2]
}

/// Shader form this frame: centre xy + unit x axis, half size + radius +
/// enabled (all zero when unclipped).
#[cfg(feature = "motion-graphics")]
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

#[cfg(all(test, feature = "motion-graphics"))]
mod tests {
    #[test]
    fn splice_swaps_the_stub_for_the_real_test() {
        for src in [crate::shader!("mesh.wgsl"), crate::shader!("sprite.wgsl")] {
            let out = super::splice(src);
            assert!(out.contains("return clip_outside(p,c0,c1);"));
            assert!(out.contains("fn clip_outside("));
        }
    }
}
