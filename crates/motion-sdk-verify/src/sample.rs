//! Samples the evaluated timeline: per node, per time, the numbers checks
//! need (world position, local rotation and scale, opacity, color and the
//! on-screen bounds through the scene camera).

use std::collections::BTreeMap;

use glam::{Mat4, Vec2, Vec3, Vec4};
use motion_sdk_core::{CameraState, Evaluator, FrameState, NodeIndex};
use motion_sdk_spec::{Color, Geometry, Material, MaterialPreset, Node, Scene, PRESET_REF_PREFIX};

/// On-screen bounds in frame fractions: `x` 0 at the left edge, 1 at the
/// right; `y` 0 at the top, 1 at the bottom.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub min: Vec2,
    pub max: Vec2,
}

impl Rect {
    pub fn center(&self) -> Vec2 {
        (self.min + self.max) * 0.5
    }

    pub fn touches(&self, o: &Rect) -> bool {
        self.min.x <= o.max.x
            && o.min.x <= self.max.x
            && self.min.y <= o.max.y
            && o.min.y <= self.max.y
    }

    pub fn round(&self) -> [f64; 4] {
        [
            r3(self.min.x as f64),
            r3(self.min.y as f64),
            r3(self.max.x as f64),
            r3(self.max.y as f64),
        ]
    }
}

/// One node at one time.
#[derive(Debug, Clone, Copy)]
pub struct Sample {
    /// World position of the node's origin.
    pub pos: Vec3,
    /// World matrix.
    pub world: Mat4,
    /// Local Euler rotation, degrees.
    pub rot: Vec3,
    /// Local scale.
    pub scale: Vec3,
    /// Opacity multiplied down the hierarchy, 0 when hidden.
    pub opacity: f32,
    pub color: Color,
    /// Bounds of the node and its shown descendants; `None` when nothing
    /// with a size is shown (then `anchor` stands in).
    pub rect: Option<Rect>,
    /// Some part is behind the camera.
    pub behind: bool,
    /// The origin projected to frame fractions.
    pub anchor: Vec2,
    /// Distance in front of the camera.
    pub depth: f32,
    /// Height of the frame in world units at the node's depth.
    pub frame_h: f32,
    /// Camera basis: screen right, screen up, toward the camera.
    pub right: Vec3,
    pub up: Vec3,
    pub toward: Vec3,
}

impl Sample {
    /// Canvas pixels covered by world offset `d` on screen (its part in
    /// the camera's view plane, at this node's depth).
    pub fn px(&self, d: Vec3, height_px: f32) -> f32 {
        let flat = Vec2::new(d.dot(self.right), d.dot(self.up));
        flat.length() / self.frame_h.max(1e-6) * height_px
    }

    pub fn shown(&self) -> bool {
        self.opacity > 0.01
    }

    /// Bounds, or the origin as a zero-size box.
    pub fn bounds(&self) -> Rect {
        self.rect.unwrap_or(Rect {
            min: self.anchor,
            max: self.anchor,
        })
    }
}

/// Sampled timeline for the nodes the checks mention.
pub struct Timeline {
    pub times: Vec<f64>,
    pub duration: f64,
    /// Canvas width over height.
    pub aspect: f32,
    /// Canvas height in pixels.
    pub height_px: f32,
    nodes: BTreeMap<String, Vec<Sample>>,
    /// Ids of nodes that exist in the evaluated scene.
    known: Vec<String>,
}

impl Timeline {
    /// Evaluate `scene` at every `fps` step of its timeline plus `extra`
    /// times, recording samples for `ids` (unknown ids are skipped).
    pub fn sample(scene: &Scene, ids: &[&str], fps: u32, extra: &[f64]) -> Self {
        let duration = scene.timeline.duration.max(0.0);
        let mut times: Vec<f64> = Vec::new();
        let n = (duration * fps.max(1) as f64).ceil() as usize;
        for k in 0..=n {
            times.push((k as f64 / fps.max(1) as f64).min(duration));
        }
        times.extend(extra.iter().copied().filter(|t| t.is_finite() && *t >= 0.0));
        times.sort_by(f64::total_cmp);
        times.dedup_by(|a, b| (*a - *b).abs() < 1e-9);

        let expanded = scene.expanded();
        let mut eval = Evaluator::new(scene);
        let graph = eval.graph().clone();
        let mut children: Vec<Vec<NodeIndex>> = vec![Vec::new(); graph.len()];
        for (i, p) in graph.parents.iter().enumerate() {
            if let Some(p) = p {
                children[*p as usize].push(i as NodeIndex);
            }
        }
        let local_boxes: Vec<Option<[Vec3; 2]>> = (0..graph.len())
            .map(|i| graph.node(&expanded, i as NodeIndex).and_then(local_bounds))
            .collect();
        let base_colors: Vec<Color> = (0..graph.len())
            .map(|i| {
                graph
                    .node(&expanded, i as NodeIndex)
                    .map(|n| base_color(&expanded, n))
                    .unwrap_or(Color::WHITE)
            })
            .collect();

        struct Target {
            id: String,
            index: NodeIndex,
            parts: Vec<NodeIndex>,
        }
        let mut targets = Vec::new();
        for id in ids {
            let Some(index) = graph.index_of(id) else {
                continue;
            };
            if targets.iter().any(|t: &Target| t.id == *id) {
                continue;
            }
            let mut parts = Vec::new();
            let mut stack = vec![index];
            while let Some(i) = stack.pop() {
                if local_boxes[i as usize].is_some() {
                    parts.push(i);
                }
                stack.extend(children[i as usize].iter().copied());
            }
            targets.push(Target {
                id: id.to_string(),
                index,
                parts,
            });
        }

        let aspect = scene.canvas.width.max(1) as f32 / scene.canvas.height.max(1) as f32;
        let mut frame = FrameState::default();
        let mut nodes: BTreeMap<String, Vec<Sample>> = targets
            .iter()
            .map(|t| (t.id.clone(), Vec::with_capacity(times.len())))
            .collect();
        for &t in &times {
            // A looping timeline is back at its first pose exactly at
            // `duration`; checks mean the last pose ("ends at").
            let te = if duration > 0.0 && (t - duration).abs() < 1e-9 {
                duration - 1e-6
            } else {
                t
            };
            eval.evaluate_into(te, &mut frame);
            let cam = frame
                .camera
                .unwrap_or_else(|| CameraState::from_spec(&expanded.camera));
            let view = cam.view();
            let vp = cam.projection(aspect) * view;
            let toward = (cam.position - cam.target).normalize_or(Vec3::Z);
            let right = view
                .inverse()
                .transform_vector3(Vec3::X)
                .normalize_or(Vec3::X);
            let up = toward.cross(right).normalize_or(Vec3::Y);
            for target in &targets {
                let i = target.index as usize;
                let world = frame.world[i];
                let pos = world.w_axis.truncate();
                let depth = (pos - cam.position).dot(-toward);
                let frame_h = match cam.projection {
                    motion_sdk_core::Projection::Orthographic => cam.ortho_height,
                    motion_sdk_core::Projection::Perspective => {
                        2.0 * depth.abs().max(1e-3) * (cam.fov.to_radians() / 2.0).tan()
                    }
                };
                let (anchor, behind_anchor) = project(&vp, pos);
                let mut behind = behind_anchor;
                let mut rect: Option<Rect> = None;
                for &p in &target.parts {
                    let pi = p as usize;
                    if !frame.world_visible[pi] || frame.world_opacity[pi] <= 0.01 {
                        continue;
                    }
                    let [lo, hi] = local_boxes[pi].unwrap_or_default();
                    for c in 0..8 {
                        let corner = Vec3::new(
                            if c & 1 == 0 { lo.x } else { hi.x },
                            if c & 2 == 0 { lo.y } else { hi.y },
                            if c & 4 == 0 { lo.z } else { hi.z },
                        );
                        let (q, b) = project(&vp, frame.world[pi].transform_point3(corner));
                        behind |= b;
                        rect = Some(match rect {
                            None => Rect { min: q, max: q },
                            Some(r) => Rect {
                                min: r.min.min(q),
                                max: r.max.max(q),
                            },
                        });
                    }
                }
                let shown = frame.world_visible[i];
                let s = Sample {
                    pos,
                    world,
                    rot: frame.local[i].rotation,
                    scale: frame.local[i].scale,
                    opacity: if shown { frame.world_opacity[i] } else { 0.0 },
                    color: frame.local[i].color.unwrap_or(base_colors[i]),
                    rect,
                    behind,
                    anchor,
                    depth,
                    frame_h,
                    right,
                    up,
                    toward,
                };
                if let Some(v) = nodes.get_mut(&target.id) {
                    v.push(s);
                }
            }
        }
        Self {
            times,
            duration,
            aspect,
            height_px: scene.canvas.height.max(1) as f32,
            nodes,
            known: graph.ids.clone(),
        }
    }

    pub fn has(&self, id: &str) -> bool {
        self.nodes.contains_key(id)
    }

    /// Up to `n` existing ids closest to `id`, for "did you mean".
    pub fn similar(&self, id: &str, n: usize) -> Vec<String> {
        let mut scored: Vec<(usize, &String)> = self
            .known
            .iter()
            .map(|k| (edit_distance(id, k), k))
            .filter(|(d, k)| *d <= (id.len().max(k.len()) / 2).max(2))
            .collect();
        scored.sort();
        scored.into_iter().take(n).map(|(_, k)| k.clone()).collect()
    }

    pub fn samples(&self, id: &str) -> &[Sample] {
        self.nodes.get(id).map(Vec::as_slice).unwrap_or(&[])
    }

    /// Indices of samples within `[t0, t1]`.
    pub fn window(&self, w: [f64; 2]) -> std::ops::Range<usize> {
        let start = self.times.partition_point(|t| *t < w[0] - 1e-9);
        let end = self.times.partition_point(|t| *t <= w[1] + 1e-9);
        start..end.max(start)
    }

    /// Index of the sample at (or nearest) `t`.
    pub fn at(&self, t: f64) -> usize {
        let i = self.times.partition_point(|x| *x < t - 1e-9);
        i.min(self.times.len().saturating_sub(1))
    }
}

/// World point to frame fractions, and whether it is behind the camera.
fn project(vp: &Mat4, p: Vec3) -> (Vec2, bool) {
    let c = *vp * Vec4::new(p.x, p.y, p.z, 1.0);
    let behind = c.w <= 1e-6;
    let w = if behind { 1e-6 } else { c.w };
    let ndc = Vec2::new(c.x / w, c.y / w);
    (Vec2::new((ndc.x + 1.0) * 0.5, (1.0 - ndc.y) * 0.5), behind)
}

fn base_color(scene: &Scene, node: &Node) -> Color {
    if let Some(c) = node.color {
        return c;
    }
    match node.material() {
        Some(name) => match name.strip_prefix(PRESET_REF_PREFIX) {
            Some(p) => MaterialPreset::from_name(p)
                .map(|p| p.params().color)
                .unwrap_or(Color::WHITE),
            None => scene
                .materials
                .get(name)
                .map(|m| m.resolve().color)
                .unwrap_or(Color::WHITE),
        },
        None => Material::default().resolve().color,
    }
}

/// Local axis-aligned box of a node's own content (not its children).
/// Text is estimated from its size and character count; models and
/// particles count as points.
pub fn local_bounds(node: &Node) -> Option<[Vec3; 2]> {
    if let Some(mesh) = &node.mesh {
        let b = |x: f32, y: f32, z: f32| Some([Vec3::new(-x, -y, -z), Vec3::new(x, y, z)]);
        return match &mesh.geometry {
            Geometry::Box { size } | Geometry::RoundedBox { size, .. } => {
                b(size[0] / 2.0, size[1] / 2.0, size[2] / 2.0)
            }
            Geometry::Sphere { radius, .. } | Geometry::Icosahedron { radius, .. } => {
                b(*radius, *radius, *radius)
            }
            Geometry::Plane { size } => b(size[0] / 2.0, size[1] / 2.0, 0.0),
            Geometry::Cylinder { radius, height, .. } | Geometry::Cone { radius, height, .. } => {
                b(*radius, height / 2.0, *radius)
            }
            Geometry::Blade { width, height, .. } => Some([
                Vec3::new(-width / 2.0, 0.0, 0.0),
                Vec3::new(*width / 2.0, *height, 0.0),
            ]),
            Geometry::Capsule { radius, length } => b(*radius, length / 2.0 + radius, *radius),
            Geometry::Torus { radius, tube } => b(radius + tube, *tube, radius + tube),
            Geometry::TorusKnot { radius, tube, .. } => b(
                radius * 1.5 + tube,
                radius * 1.5 + tube,
                radius * 0.5 + tube,
            ),
            Geometry::Terrain(t) => Some([
                Vec3::new(-t.size[0] / 2.0, 0.0, -t.size[1] / 2.0),
                Vec3::new(t.size[0] / 2.0, t.height, t.size[1] / 2.0),
            ]),
            Geometry::Shape(s) => shape_bounds(s),
            Geometry::Model(_) => None,
            Geometry::Hair(h) => {
                let strands = h.resolve().ok()?;
                let mut pts = strands
                    .iter()
                    .flat_map(|s| &s.points)
                    .map(|p| Vec3::from(*p));
                let first = pts.next()?;
                Some(pts.fold([first, first], |[lo, hi], p| [lo.min(p), hi.max(p)]))
            }
        };
    }
    if let Some(text) = &node.text {
        let longest = text
            .content
            .lines()
            .map(|l| l.chars().count())
            .max()
            .unwrap_or(0) as f32;
        let lines = text.content.lines().count().max(1) as f32;
        // Cap height to em is about 0.7; an average glyph is about 0.55 em.
        let em = text.size / 0.7;
        let mut w = longest * em * (0.55 + text.letter_spacing);
        if text.max_width > 0.0 {
            w = w.min(text.max_width);
        }
        let h = lines * em * 1.2;
        let (x0, x1) = match text.align {
            motion_sdk_spec::TextAlign::Left => (0.0, w),
            motion_sdk_spec::TextAlign::Center => (-w / 2.0, w / 2.0),
            motion_sdk_spec::TextAlign::Right => (-w, 0.0),
        };
        return Some([
            Vec3::new(x0, -h / 2.0, 0.0),
            Vec3::new(x1, h / 2.0, text.depth),
        ]);
    }
    None
}

fn shape_bounds(s: &motion_sdk_spec::Shape) -> Option<[Vec3; 2]> {
    let mut lo = Vec2::splat(f32::INFINITY);
    let mut hi = Vec2::splat(f32::NEG_INFINITY);
    let mut add = |p: Vec2| {
        lo = lo.min(p);
        hi = hi.max(p);
    };
    if let Some([w, h]) = s.rect {
        add(Vec2::new(-w / 2.0, -h / 2.0));
        add(Vec2::new(w / 2.0, h / 2.0));
    }
    if let Some(r) = s.circle {
        add(Vec2::splat(-r));
        add(Vec2::splat(r));
    }
    if let Some([w, h]) = s.ellipse {
        add(Vec2::new(-w / 2.0, -h / 2.0));
        add(Vec2::new(w / 2.0, h / 2.0));
    }
    let lists = [&s.polygon, &s.bezier, &s.line];
    for l in lists.into_iter().flatten() {
        l.iter().for_each(|p| add(Vec2::from(*p)));
    }
    for l in s.contours.iter().chain(std::iter::once(&s.vertices)) {
        l.iter().for_each(|p| add(Vec2::from(*p)));
    }
    if !lo.x.is_finite() {
        return None;
    }
    let pad = s.stroke.unwrap_or(0.0) / 2.0;
    Some([
        (lo - Vec2::splat(pad)).extend(0.0),
        (hi + Vec2::splat(pad)).extend(0.0),
    ])
}

fn edit_distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut cur = vec![i + 1];
        for (j, cb) in b.iter().enumerate() {
            let sub = prev[j] + usize::from(ca != *cb);
            cur.push(sub.min(prev[j + 1] + 1).min(cur[j] + 1));
        }
        prev = cur;
    }
    prev[b.len()]
}

pub fn r3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}
