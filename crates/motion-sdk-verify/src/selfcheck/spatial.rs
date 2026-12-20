//! Tier 2: placement (floating, sunk, clipping, near gaps) and camera
//! (framing, centre ray, focus subjects) checks over world-space parts.

use std::sync::Arc;

use glam::{Mat4, Vec2, Vec3, Vec4};
use motion_sdk_core::{CameraState, FrameState, SceneGraph};
use motion_sdk_spec::{Scene, Severity};
use serde_json::{json, Value};

use super::bvh::{Aabb, Bvh};
use super::topology::Topology;
use super::{
    diag, escape, map_ordered, r, r3v, CameraCheck, Diagnostic, FrameEdge, FramingCheck,
    SelfCheckCode,
};

/// One mesh node at the checked time.
pub(super) struct Part {
    pub index: usize,
    pub id: String,
    pub path: String,
    pub kind: &'static str,
    pub surface: bool,
    pub instanced: bool,
    pub instances: Option<u32>,
    pub visible: bool,
    pub moving: bool,
    pub finite: bool,
    pub degenerate: bool,
    pub world: Mat4,
    pub inv: Mat4,
    pub det: f32,
    pub topo: Option<Arc<Topology>>,
    pub aabb: Aabb,
    pub area: f64,
    /// Graph index of the node that stands for this part's object: parts
    /// of one object may touch and overlap freely.
    pub object: usize,
}

impl Part {
    /// Takes part in placement and camera checks. Instanced meshes are
    /// left out: their one analysed copy does not say where the copies are.
    fn spatial(&self) -> bool {
        self.visible
            && self.finite
            && !self.degenerate
            && !self.instanced
            && !self.aabb.is_empty()
            && self.topo.as_ref().is_some_and(|t| !t.triangles.is_empty())
    }

    /// A closed mesh facing inward in world space (a sky dome or a room
    /// seen from inside, usually by a negative scale): it surrounds things
    /// by design.
    pub fn enclosure(&self) -> bool {
        self.topo
            .as_ref()
            .is_some_and(|t| t.watertight() && t.volume * (self.det as f64) < 0.0)
    }

    fn topo(&self) -> &Topology {
        self.topo.as_ref().expect("spatial part has a topology")
    }

    /// Closest hit along `o + t d` (world), `t <= tmax`, in units of `d`.
    fn ray(&self, o: Vec3, d: Vec3, tmax: f32) -> Option<f32> {
        let lo = self.inv.transform_point3(o);
        let ld = self.inv.transform_vector3(d);
        self.topo().ray(lo, ld, tmax)
    }

    fn contains(&self, p: Vec3) -> bool {
        let t = self.topo();
        self.aabb.contains(p) && t.watertight() && t.contains(self.inv.transform_point3(p))
    }

    fn diag_len(&self) -> f32 {
        self.aabb.size().length()
    }
}

pub(super) struct Context<'a> {
    pub scene: &'a Scene,
    pub graph: &'a SceneGraph,
    pub frame: &'a FrameState,
    pub parts: &'a [Part],
    pub camera: CameraState,
    pub camera_moving: bool,
    pub t: f64,
}

/// Group parts into objects: parts under the same top-level node belong
/// together, except that a single wrapper holding the whole scene (a
/// `world` or `stage` root) is looked through.
pub(super) fn objects(graph: &SceneGraph, parts: &[Part]) -> Vec<usize> {
    let chain = |i: usize| {
        let mut c = vec![i];
        let mut k = i;
        while let Some(p) = graph.parents[k] {
            k = p as usize;
            c.push(k);
        }
        c.reverse();
        c
    };
    let chains: Vec<Vec<usize>> = parts.iter().map(|p| chain(p.index)).collect();
    let is_part = |i: usize| parts.iter().any(|p| p.index == i);
    let mut common = chains.first().map_or(0, Vec::len);
    for c in &chains[1.min(chains.len())..] {
        common = common.min(c.iter().zip(&chains[0]).take_while(|(a, b)| a == b).count());
    }
    if chains.len() > 1 {
        // Stop at the first shared ancestor that is a mesh itself: a body
        // with its wheels parented under it is one object.
        if let Some(k) = chains[0][..common].iter().position(|&n| is_part(n)) {
            common = k;
        }
    }
    chains.iter().map(|c| c[common.min(c.len() - 1)]).collect()
}

pub(super) struct Placement {
    /// Measured drop to the nearest support below, per part (set on the
    /// lowest part of each resting assembly).
    pub gaps: Vec<Option<f32>>,
}

struct Pair {
    a: usize,
    b: usize,
    touching: bool,
    clip: Option<(Vec3, f32, bool)>,
    near: Option<(Vec3, f32)>,
}

fn contact_tol(a: &Part, b: &Part) -> f32 {
    0.002 + 0.002 * a.diag_len().min(b.diag_len())
}

fn near_tol(a: &Part, b: &Part) -> f32 {
    (0.05 * a.diag_len().min(b.diag_len())).min(0.05)
}

fn flat(p: &Part) -> bool {
    let s = p.aabb.size();
    let wide = s.x.max(s.z);
    wide > 0.0 && s.y <= 0.02 * wide
}

pub(super) fn placement(ctx: &Context, out: &mut Vec<Diagnostic>) -> Placement {
    let parts = ctx.parts;
    let mut gaps = vec![None; parts.len()];
    let spatial: Vec<usize> = (0..parts.len())
        .filter(|&k| parts[k].spatial() && !parts[k].enclosure())
        .collect();
    if spatial.is_empty() {
        return Placement { gaps };
    }
    let all = spatial
        .iter()
        .fold(Aabb::EMPTY, |b, &k| b.union(parts[k].aabb));
    let footprint = |b: &Aabb| {
        let s = b.size();
        s.x * s.z
    };
    // Ground: terrain, planes lying flat, or flat slabs as wide as half
    // the scene.
    let ground: Vec<bool> = parts
        .iter()
        .map(|p| {
            p.spatial()
                && !p.enclosure()
                && (p.kind == "terrain"
                    || flat(p)
                        && (p.kind == "plane" || footprint(&p.aabb) >= 0.5 * footprint(&all)))
        })
        .collect();
    let ground_y = ctx.scene.ground.as_ref().map(|g| g.y);
    let has_ground = ground_y.is_some() || ground.iter().any(|&g| g);
    let movers: Vec<usize> = spatial.iter().copied().filter(|&k| !ground[k]).collect();

    // Broad phase: sweep along x over boxes grown by the near-gap reach.
    let mut sorted = movers.clone();
    sorted.sort_by(|&a, &b| {
        parts[a]
            .aabb
            .min
            .x
            .total_cmp(&parts[b].aabb.min.x)
            .then(a.cmp(&b))
    });
    let mut candidates = Vec::new();
    for (n, &a) in sorted.iter().enumerate() {
        let ga = parts[a].aabb.expand(0.05);
        for &b in &sorted[n + 1..] {
            if parts[b].aabb.min.x > ga.max.x {
                break;
            }
            if ga.overlaps(&parts[b].aabb.expand(0.05)) {
                candidates.push((a.min(b), a.max(b)));
            }
        }
    }
    candidates.sort_unstable();
    let pairs: Vec<Pair> = map_ordered(&candidates, 8, |&(a, b)| pair(&parts[a], &parts[b], a, b));

    // Assemblies: parts of one object, and parts touching or overlapping.
    let mut uf: Vec<usize> = (0..parts.len()).collect();
    fn find(uf: &mut [usize], mut i: usize) -> usize {
        while uf[i] != i {
            uf[i] = uf[uf[i]];
            i = uf[i];
        }
        i
    }
    let union = |uf: &mut Vec<usize>, a: usize, b: usize| {
        let (ra, rb) = (find(uf, a), find(uf, b));
        if ra != rb {
            uf[ra.max(rb)] = ra.min(rb);
        }
    };
    for w in 0..movers.len() {
        for v in w + 1..movers.len() {
            if parts[movers[w]].object == parts[movers[v]].object {
                union(&mut uf, movers[w], movers[v]);
            }
        }
    }
    for p in &pairs {
        if p.touching || p.clip.is_some() {
            union(&mut uf, p.a, p.b);
        }
    }

    for p in &pairs {
        let (a, b) = (&parts[p.a], &parts[p.b]);
        if let Some((at, depth, inside)) = p.clip {
            let mut d = diag(
                Severity::Warning,
                SelfCheckCode::Clipping,
                &a.path,
                &a.id,
                if inside {
                    format!("`{}` is buried inside `{}`", a.id, b.id)
                } else {
                    format!(
                        "`{}` and `{}` pass through each other (overlap up to {:.3})",
                        a.id,
                        b.id,
                        r(depth as f64, 3)
                    )
                },
                format!(
                    "move them apart until the surfaces just touch; if they are one object, parent them under one node (`\"parent\": \"{}\"`)",
                    ctx.graph.ids[a.object]
                ),
            );
            d.other = Some(b.id.clone());
            d.at = Some(r3v(at));
            out.push(d);
        } else if let Some((at, gap)) = p.near {
            let mut d = diag(
                Severity::Warning,
                SelfCheckCode::NearGap,
                &a.path,
                &a.id,
                format!(
                    "`{}` and `{}` almost touch: a {:.4} gap, which reads as a mistake",
                    a.id,
                    b.id,
                    r(gap as f64, 4)
                ),
                "close the gap so they touch, or open it to a clearly deliberate distance".into(),
            );
            d.other = Some(b.id.clone());
            d.at = Some(r3v(at));
            out.push(d);
        }
    }

    // Resting checks per assembly, in order of each assembly's first part.
    let mut groups: Vec<(usize, Vec<usize>)> = Vec::new();
    for &k in &movers {
        let root = find(&mut uf, k);
        match groups.iter_mut().find(|(r, _)| *r == root) {
            Some((_, g)) => g.push(k),
            None => groups.push((root, vec![k])),
        }
    }
    if !has_ground {
        return Placement { gaps };
    }
    let supports: Vec<usize> = spatial.clone();
    let boxes: Vec<Aabb> = supports.iter().map(|&k| parts[k].aabb).collect();
    let bvh = Bvh::build(&boxes);
    let results: Vec<Option<Resting>> = map_ordered(&groups, 16, |(_, g)| {
        resting(ctx, g, &ground, ground_y, &supports, &bvh)
    });
    for ((_, g), res) in groups.iter().zip(results) {
        let Some(res) = res else { continue };
        let rep = &parts[res.lowest];
        gaps[res.lowest] = res.gap.map(|(gap, _, _)| gap);
        let objects: Vec<usize> = {
            let mut o: Vec<usize> = g.iter().map(|&k| parts[k].object).collect();
            o.dedup();
            o
        };
        let single = (objects.len() == 1).then(|| objects[0]);
        if let Some(depth) = res.sunk {
            let mut d = diag(
                Severity::Warning,
                SelfCheckCode::BelowGround,
                &rep.path,
                &rep.id,
                format!(
                    "`{}` sinks {:.3} below the ground",
                    rep.id,
                    r(depth as f64, 3)
                ),
                format!("raise it by {:.3}", r(depth as f64, 3)),
            );
            d.patch = single.and_then(|o| move_patch(ctx, o, depth));
            out.push(d);
        } else if let Some((gap, support, at)) = res.gap {
            let height = res.height;
            if gap > (0.002f32).max(0.01 * height) && gap <= (0.5 * height).max(0.1) {
                let mut d = diag(
                    Severity::Warning,
                    SelfCheckCode::Floating,
                    &rep.path,
                    &rep.id,
                    format!(
                        "`{}` floats {:.3} above {}",
                        rep.id,
                        r(gap as f64, 3),
                        support
                            .map(|s| format!("`{}`", parts[s].id))
                            .unwrap_or_else(|| "the ground".into())
                    ),
                    format!(
                        "lower it by {:.3} so it rests on what is below",
                        r(gap as f64, 3)
                    ),
                );
                d.other = support.map(|s| parts[s].id.clone());
                d.at = Some(r3v(at));
                d.patch = single.and_then(|o| move_patch(ctx, o, -gap));
                out.push(d);
            }
        }
    }
    Placement { gaps }
}

fn pair(a: &Part, b: &Part, ia: usize, ib: usize) -> Pair {
    let mut out = Pair {
        a: ia,
        b: ib,
        touching: false,
        clip: None,
        near: None,
    };
    let gap = a.aabb.gap(&b.aabb);
    let ct = contact_tol(a, b);
    out.touching = gap.length() <= ct;
    if a.object == b.object {
        return out;
    }
    let region = a.aabb.intersection(&b.aabb);
    let s = region.size();
    let solid = |p: &Part| !p.surface && p.topo().watertight();
    if !region.is_empty() && s.min_element() > ct {
        let eps = 1e-5 + 1e-5 * a.diag_len().max(b.diag_len());
        if let Some(at) = crossing(a, b, &region, eps) {
            out.clip = Some((at, s.min_element(), false));
        } else {
            let first = |p: &Part| p.world.transform_point3(p.topo().positions[0]);
            let mid = region.center();
            if solid(b) && b.contains(first(a)) {
                out.clip = Some((first(a), s.min_element(), true));
            } else if solid(a) && a.contains(first(b)) {
                out.clip = Some((first(b), s.min_element(), true));
                std::mem::swap(&mut out.a, &mut out.b);
            } else if solid(a) && solid(b) && a.contains(mid) && b.contains(mid) {
                // Surfaces that only meet along shared planes (two equal
                // crates pushed into each other) cross nowhere strictly,
                // but the solids still share volume.
                out.clip = Some((mid, s.min_element(), false));
            }
        }
        return out;
    }
    // A horizontal gap with the other two axes overlapping, confirmed by
    // rays from the middle of the gap to both surfaces.
    let nt = near_tol(a, b);
    let axes = [0usize, 2];
    for axis in axes {
        let others: Vec<usize> = (0..3).filter(|&k| k != axis).collect();
        if gap[axis] <= ct || gap[axis] > nt || others.iter().any(|&k| gap[k] > 0.0) {
            continue;
        }
        let a_low = a.aabb.max[axis] <= b.aabb.min[axis];
        let mut m = region_center(&a.aabb, &b.aabb);
        m[axis] = if a_low {
            (a.aabb.max[axis] + b.aabb.min[axis]) * 0.5
        } else {
            (b.aabb.max[axis] + a.aabb.min[axis]) * 0.5
        };
        let mut dir = Vec3::ZERO;
        dir[axis] = if a_low { -1.0 } else { 1.0 };
        let reach = nt + gap[axis];
        if let (Some(da), Some(db)) = (a.ray(m, dir, reach), b.ray(m, -dir, reach)) {
            let real = da + db;
            if real > ct && real <= nt {
                out.near = Some((m, real));
            }
        }
    }
    out
}

fn region_center(a: &Aabb, b: &Aabb) -> Vec3 {
    let lo = a.min.max(b.min);
    let hi = a.max.min(b.max);
    (lo + hi) * 0.5
}

/// First point where a triangle of `a` crosses a triangle of `b`, searched
/// only inside `region` through both meshes' BVHs.
fn crossing(a: &Part, b: &Part, region: &Aabb, eps: f32) -> Option<Vec3> {
    let (a, b) = if a.topo().triangles.len() <= b.topo().triangles.len() {
        (a, b)
    } else {
        (b, a)
    };
    let to_local =
        |p: &Part, bb: &Aabb| Aabb::of(corners(bb).into_iter().map(|c| p.inv.transform_point3(c)));
    let (ta, tb) = (a.topo(), b.topo());
    let mut hit = None;
    ta.bvh.query(&to_local(a, region), |i| {
        let wa = ta.triangle(i).map(|v| a.world.transform_point3(v));
        let box_a = Aabb::of(wa).intersection(region);
        if box_a.is_empty() {
            return true;
        }
        tb.bvh.query(&to_local(b, &box_a.expand(eps)), |j| {
            let wb = tb.triangle(j).map(|v| b.world.transform_point3(v));
            hit = super::bvh::triangles_cross(wa, wb, eps);
            hit.is_none()
        });
        hit.is_none()
    });
    hit
}

fn corners(b: &Aabb) -> [Vec3; 8] {
    let (l, h) = (b.min, b.max);
    [
        Vec3::new(l.x, l.y, l.z),
        Vec3::new(h.x, l.y, l.z),
        Vec3::new(l.x, h.y, l.z),
        Vec3::new(h.x, h.y, l.z),
        Vec3::new(l.x, l.y, h.z),
        Vec3::new(h.x, l.y, h.z),
        Vec3::new(l.x, h.y, h.z),
        Vec3::new(h.x, h.y, h.z),
    ]
}

struct Resting {
    lowest: usize,
    height: f32,
    /// Drop to the nearest support, the support (`None` for the scene's
    /// ground height) and the point it was measured from.
    gap: Option<(f32, Option<usize>, Vec3)>,
    sunk: Option<f32>,
}

fn resting(
    ctx: &Context,
    group: &[usize],
    ground: &[bool],
    ground_y: Option<f32>,
    supports: &[usize],
    bvh: &Bvh,
) -> Option<Resting> {
    let parts = ctx.parts;
    if group.iter().any(|&k| parts[k].moving) {
        return None;
    }
    let bounds = group
        .iter()
        .fold(Aabb::EMPTY, |b, &k| b.union(parts[k].aabb));
    let height = bounds.size().y;
    // Rugs, decals and other flat pieces lie on things by design.
    if height < 0.01 {
        return None;
    }
    let lowest = *group.iter().min_by(|&&a, &&b| {
        parts[a]
            .aabb
            .min
            .y
            .total_cmp(&parts[b].aabb.min.y)
            .then(a.cmp(&b))
    })?;
    let low_y = bounds.min.y;

    // How far below the ground: the scene's ground height, or the top of a
    // flat ground part under the assembly's middle.
    let c = bounds.center();
    let floor = ground_y.into_iter().chain(
        supports
            .iter()
            .filter(|&&k| ground[k] && flat(&parts[k]))
            .filter(|&&k| {
                let g = &parts[k].aabb;
                c.x >= g.min.x && c.x <= g.max.x && c.z >= g.min.z && c.z <= g.max.z
            })
            .map(|&k| parts[k].aabb.max.y),
    );
    let floor = floor.fold(None, |m: Option<f32>, y| Some(m.map_or(y, |m| m.max(y))));
    let tol = (0.002f32).max(0.01 * height);
    if let Some(f) = floor {
        if low_y < f - tol {
            return Some(Resting {
                lowest,
                height,
                gap: None,
                sunk: Some(f - low_y),
            });
        }
    }

    // Drop rays from the bottom vertices of the low parts.
    let reach = (0.5 * height).max(0.1) * 4.0;
    let band = 0.02 * height + 1e-3;
    let mut best: Option<(f32, Option<usize>, Vec3)> = None;
    for &k in group {
        let p = &parts[k];
        if p.aabb.min.y > low_y + band {
            continue;
        }
        let t = p.topo();
        let bottom: Vec<Vec3> = t
            .positions
            .iter()
            .map(|&v| p.world.transform_point3(v))
            .filter(|v| v.y <= p.aabb.min.y + 1e-3 + 1e-3 * height)
            .collect();
        let stride = bottom.len().div_ceil(16).max(1);
        for &s in bottom.iter().step_by(stride) {
            let mut hit: Option<(f32, Option<usize>)> = ground_y
                .map(|gy| s.y - gy)
                .filter(|&d| d >= -tol)
                .map(|d| (d.max(0.0), None));
            let down = Vec3::NEG_Y;
            bvh.ray_all(s, down, |n| {
                let k = supports[n as usize];
                if group.contains(&k) {
                    return;
                }
                let q = &parts[k];
                let d = if q.contains(s) {
                    Some(0.0)
                } else {
                    q.ray(s, down, reach)
                };
                if let Some(d) = d {
                    if hit.is_none_or(|(h, _)| d < h) {
                        hit = Some((d, Some(k)));
                    }
                }
            });
            if let Some((d, who)) = hit {
                if best.is_none_or(|(b, _, _)| d < b) {
                    best = Some((d, who, s));
                }
            }
        }
    }
    Some(Resting {
        lowest,
        height,
        gap: best,
        sunk: None,
    })
}

/// A patch moving object node `o` by `dy` in world space, when the node is
/// authored directly (not generated by a prefab or layout) and still.
fn move_patch(ctx: &Context, o: usize, dy: f32) -> Option<Vec<Value>> {
    let id = &ctx.graph.ids[o];
    let node = ctx.scene.nodes.get(id)?;
    if node.templated() {
        return None;
    }
    let parent = ctx.graph.parents[o]
        .map(|p| ctx.frame.world[p as usize])
        .unwrap_or(Mat4::IDENTITY);
    let local = parent.inverse().transform_vector3(Vec3::new(0.0, dy, 0.0));
    if !local.is_finite() {
        return None;
    }
    let p = Vec3::from(node.transform.position) + local;
    Some(vec![json!({
        "op": "replace",
        "path": format!("/nodes/{}/transform/position", escape(id)),
        "value": [r(p.x as f64, 4), r(p.y as f64, 4), r(p.z as f64, 4)],
    })])
}

pub(super) struct Framing {
    pub camera: CameraCheck,
    pub parts: Vec<Option<FramingCheck>>,
}

/// Screen rectangle of one part in NDC, and the frame edges it crosses.
#[derive(Clone, Copy)]
struct Rect {
    min: Vec2,
    max: Vec2,
    behind: bool,
    near: bool,
    far: bool,
    /// Part of it crosses the near plane inside the frame.
    near_in_frame: bool,
}

impl Rect {
    fn union(a: Rect, b: Rect) -> Rect {
        match (a.behind, b.behind) {
            (true, _) => b,
            (_, true) => a,
            _ => Rect {
                min: a.min.min(b.min),
                max: a.max.max(b.max),
                behind: false,
                near: a.near || b.near,
                far: a.far || b.far,
                near_in_frame: a.near_in_frame || b.near_in_frame,
            },
        }
    }

    /// Share of the rectangle inside the frame, and of the frame it covers.
    fn in_frame(&self) -> (f32, f32) {
        if self.behind {
            return (0.0, 0.0);
        }
        let lo = self.min.max(Vec2::splat(-1.0));
        let hi = self.max.min(Vec2::splat(1.0));
        let inside = (hi - lo).max(Vec2::ZERO);
        let area_in = inside.x * inside.y;
        let size = self.max - self.min;
        let area = size.x * size.y;
        if area <= 1e-12 {
            let c = (self.min + self.max) * 0.5;
            let ok = c.abs().max_element() <= 1.0;
            return (if ok { 1.0 } else { 0.0 }, 0.0);
        }
        ((area_in / area).clamp(0.0, 1.0), area_in / 4.0)
    }

    fn edges(&self) -> Vec<FrameEdge> {
        let mut e = Vec::new();
        if self.behind {
            return e;
        }
        if self.min.x < -1.0 {
            e.push(FrameEdge::Left);
        }
        if self.max.x > 1.0 {
            e.push(FrameEdge::Right);
        }
        if self.max.y > 1.0 {
            e.push(FrameEdge::Top);
        }
        if self.min.y < -1.0 {
            e.push(FrameEdge::Bottom);
        }
        if self.near {
            e.push(FrameEdge::Near);
        }
        if self.far {
            e.push(FrameEdge::Far);
        }
        e
    }
}

/// Clip-space rectangle of `points` (world), cutting segments between
/// `edges` at the near plane (clip z = 0 for the 0..1 depth projection).
fn rect(vp: &Mat4, points: &[Vec3], edges: &[(usize, usize)]) -> Rect {
    let clip: Vec<Vec4> = points.iter().map(|p| *vp * p.extend(1.0)).collect();
    let mut min = Vec2::splat(f32::INFINITY);
    let mut max = Vec2::splat(f32::NEG_INFINITY);
    let mut any = false;
    let mut near = false;
    let mut far = false;
    let mut near_in_frame = false;
    fn add(c: Vec4, min: &mut Vec2, max: &mut Vec2) -> Vec2 {
        let n = c.truncate().truncate() / c.w.max(1e-9);
        *min = min.min(n);
        *max = max.max(n);
        n
    }
    for c in &clip {
        if c.z >= 0.0 && c.w > 0.0 {
            add(*c, &mut min, &mut max);
            any = true;
            far |= c.z > c.w;
        } else {
            near = true;
        }
    }
    if near {
        for &(i, j) in edges {
            let (a, b) = (clip[i], clip[j]);
            if (a.z >= 0.0) != (b.z >= 0.0) {
                let s = a.z / (a.z - b.z);
                let c = a + (b - a) * s;
                if c.w > 0.0 {
                    let n = add(c, &mut min, &mut max);
                    any = true;
                    near_in_frame |= n.abs().max_element() <= 1.0;
                }
            }
        }
    }
    Rect {
        min,
        max,
        behind: !any,
        near: near && any,
        far,
        near_in_frame,
    }
}

const BOX_EDGES: [(usize, usize); 12] = [
    (0, 1),
    (2, 3),
    (4, 5),
    (6, 7),
    (0, 2),
    (1, 3),
    (4, 6),
    (5, 7),
    (0, 4),
    (1, 5),
    (2, 6),
    (3, 7),
];

fn part_rect(p: &Part, vp: &Mat4) -> Rect {
    let t = p.topo();
    let box_world: Vec<Vec3> = corners(&t.bounds)
        .into_iter()
        .map(|c| p.world.transform_point3(c))
        .collect();
    let r = rect(vp, &box_world, &BOX_EDGES);
    if r.near || r.behind {
        return r;
    }
    // Wholly in front of the near plane: the vertices give the exact
    // rectangle (a sphere's box corners would stick out past the frame).
    let verts: Vec<Vec3> = t
        .positions
        .iter()
        .map(|&v| p.world.transform_point3(v))
        .collect();
    let mut exact = rect(vp, &verts, &[]);
    exact.far = r.far;
    exact
}

pub(super) fn camera(ctx: &Context, focus: &[String], out: &mut Vec<Diagnostic>) -> Framing {
    let parts = ctx.parts;
    let cam = &ctx.camera;
    let canvas = &ctx.scene.canvas;
    let aspect = canvas.width.max(1) as f32 / canvas.height.max(1) as f32;
    let vp = cam.projection(aspect) * cam.view();
    let rects: Vec<Option<Rect>> =
        map_ordered(parts, 16, |p| p.spatial().then(|| part_rect(p, &vp)));
    let checks: Vec<Option<FramingCheck>> = rects
        .iter()
        .map(|rect| {
            rect.map(|rc| {
                let (in_frame, coverage) = rc.in_frame();
                FramingCheck {
                    in_frame_pct: r(in_frame as f64 * 100.0, 2),
                    coverage: r(coverage as f64, 4),
                    clipped_edges: rc.edges(),
                    behind_camera: rc.behind,
                }
            })
        })
        .collect();

    let spatial: Vec<usize> = (0..parts.len()).filter(|&k| parts[k].spatial()).collect();
    let boxes: Vec<Aabb> = spatial.iter().map(|&k| parts[k].aabb).collect();
    let bvh = Bvh::build(&boxes);
    let closest = |o: Vec3, d: Vec3, tmax: f32, skip: &dyn Fn(usize) -> bool| {
        let mut best: Option<(f32, usize)> = None;
        bvh.ray_all(o, d, |n| {
            let k = spatial[n as usize];
            if skip(k) {
                return;
            }
            if let Some(t) = parts[k].ray(o, d, tmax) {
                if best.is_none_or(|(b, _)| t < b) {
                    best = Some((t, k));
                }
            }
        });
        best
    };

    let forward = (cam.target - cam.position).normalize_or_zero();
    let center = if forward == Vec3::ZERO {
        None
    } else {
        closest(cam.position, forward, cam.far, &|_| false)
    };
    let inside = spatial
        .iter()
        .copied()
        .find(|&k| !parts[k].enclosure() && parts[k].contains(cam.position));
    if let Some(k) = inside {
        let p = &parts[k];
        out.push(Diagnostic {
            severity: Severity::Warning,
            code: SelfCheckCode::CameraInsideMesh,
            path: "/camera/position".into(),
            node: Some(p.id.clone()),
            other: None,
            message: format!(
                "the camera is inside `{}`, so it sees its back faces or nothing",
                p.id
            ),
            suggested_fix: format!("move the camera outside `{}`", p.id),
            at: Some(r3v(cam.position)),
            patch: None,
        });
    }
    let can_patch_camera =
        !ctx.camera_moving && ctx.scene.shots.is_empty() && ctx.scene.camera.camera_move.is_none();
    let aim = |c: Vec3| {
        can_patch_camera.then(|| {
            vec![json!({
                "op": "replace",
                "path": "/camera/target",
                "value": [r(c.x as f64, 4), r(c.y as f64, 4), r(c.z as f64, 4)],
            })]
        })
    };

    // Subjects are the visible parts that are not ground.
    let ground_like = |p: &Part| p.kind == "terrain" || flat(p) && p.kind == "plane";
    let mut subjects: Vec<usize> = spatial
        .iter()
        .copied()
        .filter(|&k| !ground_like(&parts[k]) && !parts[k].enclosure())
        .collect();
    if subjects.is_empty() {
        subjects = spatial.clone();
    }
    let in_frame = |k: usize| checks[k].as_ref().is_some_and(|f| f.in_frame_pct > 0.0);
    if !subjects.is_empty() && !subjects.iter().any(|&k| in_frame(k)) {
        let all = subjects
            .iter()
            .fold(Aabb::EMPTY, |b, &k| b.union(parts[k].aabb));
        out.push(Diagnostic {
            severity: Severity::Error,
            code: SelfCheckCode::NothingInFrame,
            path: "/camera".into(),
            node: None,
            other: None,
            message: format!(
                "no part is in frame at t = {:.2}: the camera at [{:.2}, {:.2}, {:.2}] looks away from everything",
                ctx.t,
                cam.position.x,
                cam.position.y,
                cam.position.z
            ),
            suggested_fix: "aim the camera at the scene: set `camera.target` to the middle of the parts and pull `camera.position` back until they fit".into(),
            at: Some(r3v(all.center())),
            patch: aim(all.center()),
        });
    }
    for &k in &subjects {
        let p = &parts[k];
        if rects[k].is_some_and(|r| r.near_in_frame) {
            out.push(diag(
                Severity::Warning,
                SelfCheckCode::NearClipped,
                &p.path,
                &p.id,
                format!("the camera's near plane cuts through `{}` in frame", p.id),
                format!(
                    "move the camera back from `{}`, or lower `camera.near` (now {})",
                    p.id, cam.near
                ),
            ));
        }
    }

    for f in focus {
        let Some(root) = ctx.graph.index_of(f) else {
            out.push(Diagnostic {
                severity: Severity::Error,
                code: SelfCheckCode::UnknownFocus,
                path: String::new(),
                node: Some(f.clone()),
                other: None,
                message: format!("focus node `{f}` is not in the scene"),
                suggested_fix: "pass ids from `nodes` (or generated ids such as `lamps.0`)".into(),
                at: None,
                patch: None,
            });
            continue;
        };
        let root = root as usize;
        let under = |mut i: usize| loop {
            if i == root {
                return true;
            }
            match ctx.graph.parents[i] {
                Some(p) => i = p as usize,
                None => return false,
            }
        };
        let members: Vec<usize> = spatial
            .iter()
            .copied()
            .filter(|&k| under(parts[k].index))
            .collect();
        let Some(r0) = members.iter().filter_map(|&k| rects[k]).reduce(Rect::union) else {
            continue;
        };
        let path = format!("/nodes/{}", escape(f));
        let bounds = members
            .iter()
            .fold(Aabb::EMPTY, |b, &k| b.union(parts[k].aabb));
        let c = bounds.center();
        let (share, coverage) = r0.in_frame();
        let mut push = |code, message: String, fix: String, patch| {
            let mut d = diag(Severity::Warning, code, &path, f, message, fix);
            d.at = Some(r3v(c));
            d.patch = patch;
            out.push(d);
        };
        if share <= 0.0 {
            push(
                SelfCheckCode::OutOfFrame,
                format!("focus `{f}` is out of frame"),
                format!("aim the camera at `{f}`"),
                aim(c),
            );
            continue;
        }
        if share < 0.98 {
            let edges: Vec<String> = r0
                .edges()
                .iter()
                .map(|e| {
                    serde_json::to_value(e)
                        .ok()
                        .and_then(|v| v.as_str().map(str::to_owned))
                        .unwrap_or_default()
                })
                .collect();
            push(
                SelfCheckCode::Cropped,
                format!(
                    "focus `{f}` is cropped: {:.0}% in frame, cut at {}",
                    share * 100.0,
                    edges.join(", ")
                ),
                "pull the camera back, widen `camera.fov`, or re-aim `camera.target` at its middle"
                    .into(),
                None,
            );
        }
        if coverage < 0.002 {
            push(
                SelfCheckCode::SubjectTooSmall,
                format!(
                    "focus `{f}` covers {:.2}% of the frame and will read as a speck",
                    coverage * 100.0
                ),
                "move the camera closer or narrow `camera.fov`".into(),
                None,
            );
        }
        let to = c - cam.position;
        let own = closest(cam.position, to, 1.0, &|k| !members.contains(&k));
        let other = closest(cam.position, to, 1.0, &|k| members.contains(&k));
        let limit = own.map_or(1.0, |(t, _)| t) - 1e-4;
        if let Some((t, k)) = other {
            if t < limit {
                let mut d = diag(
                    Severity::Warning,
                    SelfCheckCode::SubjectOccluded,
                    &path,
                    f,
                    format!("`{}` blocks the camera's view of focus `{f}`", parts[k].id),
                    format!(
                        "move `{}` out of the line of sight, or move the camera",
                        parts[k].id
                    ),
                );
                d.other = Some(parts[k].id.clone());
                d.at = Some(r3v(cam.position + to * t));
                out.push(d);
            }
        }
    }

    Framing {
        camera: CameraCheck {
            position: r3v(cam.position),
            target: r3v(cam.target),
            fov: r(cam.fov as f64, 3),
            near: r(cam.near as f64, 4),
            far: r(cam.far as f64, 3),
            parts_in_frame: (0..parts.len()).filter(|&k| in_frame(k)).count() as u32,
            center_hit: center.map(|(_, k)| parts[k].id.clone()),
            center_distance: center.map(|(t, _)| r(t as f64, 4)),
            inside: inside.map(|k| parts[k].id.clone()),
        },
        parts: checks,
    }
}
