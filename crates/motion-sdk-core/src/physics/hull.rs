//! 3D convex hull builder with deterministic vertex-cap simplification,
//! coplanar polygon merging, and polyhedral inertia integration.

use glam::{Mat3, Quat, Vec3};

/// Default upper bound on vertices kept per auto-generated convex hull.
pub(crate) const DEFAULT_MAX_HULL_VERTICES: usize = 64;

/// One outward-facing convex polygon of a [`ConvexHull`].
#[derive(Debug, Clone)]
pub(crate) struct HullFace {
    /// Unit outward normal in local space.
    pub normal: Vec3,
    /// Vertex indices in counter-clockwise order viewed from outside.
    pub verts: Vec<u16>,
}

/// Precomputed 3D convex polytope in a body's scaled local space.
#[derive(Debug, Clone)]
pub(crate) struct ConvexHull {
    pub vertices: Vec<Vec3>,
    pub faces: Vec<HullFace>,
    pub local_min: Vec3,
    pub local_max: Vec3,
    pub center: Vec3,
    /// Tight bounding sphere radius around `center` (in unscaled local space).
    pub bounding_radius: f32,
    /// Diagonal inertia tensor per unit mass about the local origin.
    pub inertia_unit_mass: Vec3,
}

impl ConvexHull {
    /// Build a convex hull from `points`, simplified to at most `max_vertices`
    /// vertices (clamped to `>= 4`). Returns `None` only when `points` has no
    /// finite coordinates.
    pub(crate) fn from_points(points: &[Vec3], max_vertices: usize) -> Option<Self> {
        let cap = max_vertices.max(4);
        let finite: Vec<Vec3> = points.iter().copied().filter(|p| p.is_finite()).collect();
        if finite.is_empty() {
            return None;
        }
        let (mut lo, mut hi) = (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY));
        for &p in &finite {
            lo = lo.min(p);
            hi = hi.max(p);
        }
        let extent = hi - lo;
        let max_ext = extent.max_element().max(1e-3);
        let eps = max_ext * 1e-4;

        // Deterministic deduplication via quantized sorting.
        let mut unique = dedup_points(&finite, eps);

        // Pre-filter very large clouds with deterministic geodesic directions
        // so Quickhull never sees tens of thousands of interior points.
        if unique.len() > 512 {
            unique = extremal_prefilter(&unique);
        }

        // Build exact incremental 3D hull; if degenerate (flat/collinear), pad
        // into a thin enclosing box so 2D meshes still produce a solid collider.
        let (hull_pts, mut tris) = match build_incremental_hull(&unique, eps) {
            Some(built) => built,
            None => return Some(Self::from_box_bounds(lo, hi, max_ext)),
        };

        // Simplify if the hull exceeds the vertex budget by greedily adding the
        // farthest remaining hull vertex from the growing simplified polytope.
        let (final_pts, final_tris) = if hull_pts.len() > cap {
            simplify_hull(&hull_pts, cap, eps).unwrap_or((hull_pts, tris))
        } else {
            tris.retain(|f| f.alive);
            (hull_pts, tris)
        };

        // Re-index to keep only vertices referenced by surviving faces.
        let mut remap = vec![u16::MAX; final_pts.len()];
        let mut vertices = Vec::with_capacity(final_pts.len());
        let mut remapped_tris = Vec::with_capacity(final_tris.len());
        for f in &final_tris {
            if !f.alive {
                continue;
            }
            let mut idx = [0u16; 3];
            for k in 0..3 {
                let old = f.v[k];
                if remap[old] == u16::MAX {
                    remap[old] = vertices.len() as u16;
                    vertices.push(final_pts[old]);
                }
                idx[k] = remap[old];
            }
            if idx[0] != idx[1] && idx[1] != idx[2] && idx[2] != idx[0] {
                remapped_tris.push(TriFace {
                    v: [idx[0] as usize, idx[1] as usize, idx[2] as usize],
                    n: f.n,
                    d: f.d,
                    alive: true,
                });
            }
        }
        if vertices.len() < 4 || remapped_tris.len() < 4 {
            return Some(Self::from_box_bounds(lo, hi, max_ext));
        }

        let faces = merge_coplanar_faces(&vertices, &remapped_tris, eps);
        Some(Self::finalize(vertices, faces))
    }

    fn from_box_bounds(lo: Vec3, hi: Vec3, max_ext: f32) -> Self {
        let pad = (max_ext * 1e-2).max(1e-3);
        let c = (lo + hi) * 0.5;
        let h = ((hi - lo) * 0.5).max(Vec3::splat(pad));
        let vertices = vec![
            c + Vec3::new(-h.x, -h.y, -h.z),
            c + Vec3::new(h.x, -h.y, -h.z),
            c + Vec3::new(h.x, h.y, -h.z),
            c + Vec3::new(-h.x, h.y, -h.z),
            c + Vec3::new(-h.x, -h.y, h.z),
            c + Vec3::new(h.x, -h.y, h.z),
            c + Vec3::new(h.x, h.y, h.z),
            c + Vec3::new(-h.x, h.y, h.z),
        ];
        let raw_faces: [(Vec3, [u16; 4]); 6] = [
            (Vec3::NEG_Z, [0, 3, 2, 1]),
            (Vec3::Z, [4, 5, 6, 7]),
            (Vec3::NEG_X, [0, 4, 7, 3]),
            (Vec3::X, [1, 2, 6, 5]),
            (Vec3::NEG_Y, [0, 1, 5, 4]),
            (Vec3::Y, [3, 7, 6, 2]),
        ];
        let faces = raw_faces
            .into_iter()
            .map(|(normal, vs)| HullFace {
                normal,
                verts: vs.to_vec(),
            })
            .collect::<Vec<_>>();
        Self::finalize(vertices, faces)
    }

    fn finalize(vertices: Vec<Vec3>, faces: Vec<HullFace>) -> Self {
        let (mut local_min, mut local_max) =
            (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY));
        let mut sum = Vec3::ZERO;
        let mut radius_sq = 0.0f32;
        for &v in &vertices {
            local_min = local_min.min(v);
            local_max = local_max.max(v);
            sum += v;
            radius_sq = radius_sq.max(v.length_squared());
        }
        let center = sum / vertices.len() as f32;
        let radius = radius_sq.sqrt().max(1e-3);
        let mut br_sq = 0.0f32;
        for &v in &vertices {
            br_sq = br_sq.max((v - center).length_squared());
        }
        let bounding_radius = br_sq.sqrt().max(1e-3);
        let inertia_unit_mass = compute_polyhedral_inertia(&vertices, &faces, center, radius);
        Self {
            vertices,
            faces,
            local_min,
            local_max,
            center,
            bounding_radius,
            inertia_unit_mass,
        }
    }

    /// Farthest hull vertex in local direction `dir` (not required to be unit).
    #[inline]
    pub(crate) fn support(&self, local_dir: Vec3) -> (usize, Vec3) {
        let mut best_i = 0usize;
        let mut best_dot = self.vertices[0].dot(local_dir);
        for (i, &v) in self.vertices.iter().enumerate().skip(1) {
            let d = v.dot(local_dir);
            if d > best_dot {
                best_dot = d;
                best_i = i;
            }
        }
        (best_i, self.vertices[best_i])
    }

    /// Tight conservative world AABB obtained by intersecting the projected
    /// local OBB with the hull's exact bounding sphere around `center`.
    #[inline]
    pub(crate) fn world_aabb(&self, pos: Vec3, rot: Quat, scale: f32) -> (Vec3, Vec3) {
        let local_center = (self.local_min + self.local_max) * (0.5 * scale);
        let local_half = (self.local_max - self.local_min) * (0.5 * scale);
        let m = Mat3::from_quat(rot);
        let c = pos + m * local_center;
        let e = Vec3::new(
            m.row(0).abs().dot(local_half),
            m.row(1).abs().dot(local_half),
            m.row(2).abs().dot(local_half),
        );
        let sph_c = pos + m * (self.center * scale);
        let sph_r = Vec3::splat(self.bounding_radius * scale);
        ((c - e).max(sph_c - sph_r), (c + e).min(sph_c + sph_r))
    }

    /// Index of the face whose outward normal best aligns with `local_dir`.
    #[inline]
    pub(crate) fn best_face(&self, local_dir: Vec3) -> usize {
        let mut best_i = 0usize;
        let mut best_dot = f32::NEG_INFINITY;
        for (i, f) in self.faces.iter().enumerate() {
            let d = f.normal.dot(local_dir);
            if d > best_dot {
                best_dot = d;
                best_i = i;
            }
        }
        best_i
    }
}

#[derive(Debug, Clone)]
struct TriFace {
    v: [usize; 3],
    n: Vec3,
    d: f32,
    alive: bool,
}

fn dedup_points(points: &[Vec3], eps: f32) -> Vec<Vec3> {
    let inv = 1.0 / eps.max(1e-6);
    let mut keyed: Vec<([i32; 3], usize)> = points
        .iter()
        .enumerate()
        .map(|(i, p)| {
            (
                [
                    (p.x * inv).round() as i32,
                    (p.y * inv).round() as i32,
                    (p.z * inv).round() as i32,
                ],
                i,
            )
        })
        .collect();
    keyed.sort_unstable_by_key(|(k, _)| *k);
    let mut out = Vec::with_capacity(keyed.len());
    let mut prev: Option<[i32; 3]> = None;
    for (k, i) in keyed {
        if prev != Some(k) {
            out.push(points[i]);
            prev = Some(k);
        }
    }
    out
}

/// Sample extremal points along 162 uniform geodesic directions (level-2
/// subdivided icosphere) plus the 6 cardinal axes.
fn extremal_prefilter(points: &[Vec3]) -> Vec<Vec3> {
    let dirs = geodesic_directions();
    let mut picked = vec![false; points.len()];
    for dir in dirs {
        let mut best_i = 0usize;
        let mut best_d = f32::NEG_INFINITY;
        for (i, &p) in points.iter().enumerate() {
            let d = p.dot(dir);
            if d > best_d {
                best_d = d;
                best_i = i;
            }
        }
        picked[best_i] = true;
    }
    points
        .iter()
        .enumerate()
        .filter_map(|(i, &p)| picked[i].then_some(p))
        .collect()
}

fn geodesic_directions() -> Vec<Vec3> {
    let t = (1.0 + 5.0f32.sqrt()) * 0.5;
    let mut verts: Vec<Vec3> = [
        (-1.0, t, 0.0),
        (1.0, t, 0.0),
        (-1.0, -t, 0.0),
        (1.0, -t, 0.0),
        (0.0, -1.0, t),
        (0.0, 1.0, t),
        (0.0, -1.0, -t),
        (0.0, 1.0, -t),
        (t, 0.0, -1.0),
        (t, 0.0, 1.0),
        (-t, 0.0, -1.0),
        (-t, 0.0, 1.0),
    ]
    .into_iter()
    .map(|(x, y, z)| Vec3::new(x, y, z).normalize())
    .collect();
    let mut faces: Vec<[usize; 3]> = vec![
        [0, 11, 5],
        [0, 5, 1],
        [0, 1, 7],
        [0, 7, 10],
        [0, 10, 11],
        [1, 5, 9],
        [5, 11, 4],
        [11, 10, 2],
        [10, 7, 6],
        [7, 1, 8],
        [3, 9, 4],
        [3, 4, 2],
        [3, 2, 6],
        [3, 6, 8],
        [3, 8, 9],
        [4, 9, 5],
        [2, 4, 11],
        [6, 2, 10],
        [8, 6, 7],
        [9, 8, 1],
    ];
    for _ in 0..2 {
        let mut next = Vec::with_capacity(faces.len() * 4);
        let mut midpoints: Vec<((usize, usize), usize)> = Vec::new();
        let mut mid = |a: usize, b: usize, verts: &mut Vec<Vec3>| -> usize {
            let key = if a < b { (a, b) } else { (b, a) };
            if let Some(&(_, idx)) = midpoints.iter().find(|(k, _)| *k == key) {
                return idx;
            }
            let idx = verts.len();
            verts.push((verts[a] + verts[b]).normalize());
            midpoints.push((key, idx));
            idx
        };
        for [a, b, c] in faces {
            let ab = mid(a, b, &mut verts);
            let bc = mid(b, c, &mut verts);
            let ca = mid(c, a, &mut verts);
            next.push([a, ab, ca]);
            next.push([b, bc, ab]);
            next.push([c, ca, bc]);
            next.push([ab, bc, ca]);
        }
        faces = next;
    }
    verts.extend_from_slice(&[
        Vec3::X,
        Vec3::NEG_X,
        Vec3::Y,
        Vec3::NEG_Y,
        Vec3::Z,
        Vec3::NEG_Z,
    ]);
    verts
}

/// Find four non-coplanar vertices to seed the initial tetrahedron.
fn seed_tetrahedron(points: &[Vec3], eps: f32) -> Option<[usize; 4]> {
    if points.len() < 4 {
        return None;
    }
    let mut mins = [0usize; 3];
    let mut maxs = [0usize; 3];
    for (i, p) in points.iter().enumerate() {
        for a in 0..3 {
            if p[a] < points[mins[a]][a] {
                mins[a] = i;
            }
            if p[a] > points[maxs[a]][a] {
                maxs[a] = i;
            }
        }
    }
    let (mut i0, mut i1) = (0usize, 0usize);
    let mut best_d2 = -1.0f32;
    for a in 0..3 {
        let d2 = points[maxs[a]].distance_squared(points[mins[a]]);
        if d2 > best_d2 {
            best_d2 = d2;
            i0 = mins[a];
            i1 = maxs[a];
        }
    }
    if best_d2 <= eps * eps {
        return None;
    }

    let line = points[i1] - points[i0];
    let line_len2 = line.length_squared();
    let mut i2 = i0;
    let mut best_line = 0.0f32;
    for (i, &p) in points.iter().enumerate() {
        let d2 = (p - points[i0]).cross(line).length_squared() / line_len2;
        if d2 > best_line {
            best_line = d2;
            i2 = i;
        }
    }
    if best_line <= eps * eps {
        return None;
    }

    let tri_n = (points[i1] - points[i0])
        .cross(points[i2] - points[i0])
        .normalize_or_zero();
    if tri_n == Vec3::ZERO {
        return None;
    }
    let tri_d = tri_n.dot(points[i0]);
    let mut i3 = i0;
    let mut best_plane = 0.0f32;
    for (i, &p) in points.iter().enumerate() {
        let dist = (tri_n.dot(p) - tri_d).abs();
        if dist > best_plane {
            best_plane = dist;
            i3 = i;
        }
    }
    if best_plane <= eps {
        return None;
    }
    Some([i0, i1, i2, i3])
}

fn make_outward_face(
    points: &[Vec3],
    mut a: usize,
    mut b: usize,
    c: usize,
    inside: Vec3,
) -> Option<TriFace> {
    let mut n = (points[b] - points[a]).cross(points[c] - points[a]);
    let len = n.length();
    if len <= 1e-10 {
        return None;
    }
    n /= len;
    if n.dot(points[a] - inside) < 0.0 {
        std::mem::swap(&mut a, &mut b);
        n = -n;
    }
    let d = n.dot(points[a]);
    Some(TriFace {
        v: [a, b, c],
        n,
        d,
        alive: true,
    })
}

/// Insert one point `pi` into an existing incremental hull defined by `faces`
/// and an interior reference point `inside`. Returns `true` if the hull grew.
fn expand_hull_with_point(
    points: &[Vec3],
    faces: &mut Vec<TriFace>,
    pi: usize,
    inside: Vec3,
    eps: f32,
) -> bool {
    let p = points[pi];
    let mut visible = Vec::new();
    for (fi, f) in faces.iter().enumerate() {
        if f.alive && f.n.dot(p) - f.d > eps * 0.5 {
            visible.push(fi);
        }
    }
    if visible.is_empty() {
        return false;
    }

    // Collect directed edges of visible faces; internal edges appear in both
    // directions `(u, v)` and `(v, u)` and cancel out, leaving the horizon.
    let mut directed: Vec<(usize, usize)> = Vec::with_capacity(visible.len() * 3);
    for &fi in &visible {
        let [a, b, c] = faces[fi].v;
        directed.push((a, b));
        directed.push((b, c));
        directed.push((c, a));
    }
    let mut horizon: Vec<(usize, usize)> = Vec::new();
    for &(u, v) in &directed {
        if !directed.contains(&(v, u)) {
            horizon.push((u, v));
        }
    }
    if horizon.len() < 3 {
        return false;
    }

    // Verify every horizon vertex has exactly one outgoing edge (closed manifold).
    let mut valid = true;
    for &(u, v) in &horizon {
        let out_deg = horizon.iter().filter(|&&(a, _)| a == u).count();
        let in_deg = horizon.iter().filter(|&&(_, b)| b == v).count();
        if out_deg != 1 || in_deg != 1 {
            valid = false;
            break;
        }
    }
    if !valid {
        return false;
    }

    for &fi in &visible {
        faces[fi].alive = false;
    }
    for (u, v) in horizon {
        if let Some(f) = make_outward_face(points, u, v, pi, inside) {
            faces.push(f);
        }
    }
    true
}

fn build_incremental_hull(points: &[Vec3], eps: f32) -> Option<(Vec<Vec3>, Vec<TriFace>)> {
    let [i0, i1, i2, i3] = seed_tetrahedron(points, eps)?;
    let inside = (points[i0] + points[i1] + points[i2] + points[i3]) * 0.25;
    let mut faces = Vec::with_capacity(points.len() * 2);
    for (a, b, c) in [(i0, i1, i2), (i0, i3, i1), (i1, i3, i2), (i2, i3, i0)] {
        faces.push(make_outward_face(points, a, b, c, inside)?);
    }

    let mut used = vec![false; points.len()];
    for i in [i0, i1, i2, i3] {
        used[i] = true;
    }

    // Track per-point active status: once a point is inside all faces, it can
    // never become outside as the hull only grows monotonically.
    let mut candidates: Vec<usize> = (0..points.len()).filter(|&i| !used[i]).collect();

    let max_iters = points.len().min(4096);
    for _ in 0..max_iters {
        let mut best_pos: Option<usize> = None;
        let mut best_dist = eps;
        let mut write = 0usize;
        for read in 0..candidates.len() {
            let pi = candidates[read];
            let p = points[pi];
            let mut max_d = f32::NEG_INFINITY;
            for f in &faces {
                if f.alive {
                    let d = f.n.dot(p) - f.d;
                    if d > max_d {
                        max_d = d;
                    }
                }
            }
            if max_d > eps {
                candidates[write] = pi;
                if max_d > best_dist {
                    best_dist = max_d;
                    best_pos = Some(write);
                }
                write += 1;
            }
        }
        candidates.truncate(write);
        let Some(pos) = best_pos else {
            break;
        };
        let pi = candidates.swap_remove(pos);
        if !expand_hull_with_point(points, &mut faces, pi, inside, eps) {
            continue;
        }
    }

    // Compact to only vertices appearing on surviving faces.
    let mut map = vec![usize::MAX; points.len()];
    let mut out_pts = Vec::new();
    let mut out_faces = Vec::new();
    for f in faces {
        if !f.alive {
            continue;
        }
        let mut nv = [0usize; 3];
        for k in 0..3 {
            let old = f.v[k];
            if map[old] == usize::MAX {
                map[old] = out_pts.len();
                out_pts.push(points[old]);
            }
            nv[k] = map[old];
        }
        out_faces.push(TriFace {
            v: nv,
            n: f.n,
            d: f.d,
            alive: true,
        });
    }
    (out_pts.len() >= 4 && out_faces.len() >= 4).then_some((out_pts, out_faces))
}

/// Deterministically reduce a convex hull's vertices to at most `cap` vertices
/// by seeding a maximal tetrahedron + cardinal extremes and greedily inserting
/// the vertex farthest outside the current simplified hull.
fn simplify_hull(hull_pts: &[Vec3], cap: usize, eps: f32) -> Option<(Vec<Vec3>, Vec<TriFace>)> {
    let [i0, i1, i2, i3] = seed_tetrahedron(hull_pts, eps)?;
    let inside = (hull_pts[i0] + hull_pts[i1] + hull_pts[i2] + hull_pts[i3]) * 0.25;
    let mut faces = Vec::with_capacity(cap * 2);
    for (a, b, c) in [(i0, i1, i2), (i0, i3, i1), (i1, i3, i2), (i2, i3, i0)] {
        faces.push(make_outward_face(hull_pts, a, b, c, inside)?);
    }

    let mut chosen = vec![false; hull_pts.len()];
    let mut count = 0usize;
    for i in [i0, i1, i2, i3] {
        chosen[i] = true;
        count += 1;
    }

    // Add cardinal extremes first while under budget.
    for axis in 0..3 {
        let (mut lo_i, mut hi_i) = (0usize, 0usize);
        for (i, p) in hull_pts.iter().enumerate() {
            if p[axis] < hull_pts[lo_i][axis] {
                lo_i = i;
            }
            if p[axis] > hull_pts[hi_i][axis] {
                hi_i = i;
            }
        }
        for idx in [lo_i, hi_i] {
            if count < cap && !chosen[idx] {
                chosen[idx] = true;
                if expand_hull_with_point(hull_pts, &mut faces, idx, inside, eps) {
                    count += 1;
                }
            }
        }
    }

    // Greedily pick the farthest remaining hull vertex outside the current hull.
    while count < cap {
        let mut best_i: Option<usize> = None;
        let mut best_d = eps;
        for (i, &p) in hull_pts.iter().enumerate() {
            if chosen[i] {
                continue;
            }
            let mut max_d = f32::NEG_INFINITY;
            for f in &faces {
                if f.alive {
                    max_d = max_d.max(f.n.dot(p) - f.d);
                }
            }
            if max_d > best_d {
                best_d = max_d;
                best_i = Some(i);
            }
        }
        let Some(pi) = best_i else {
            break;
        };
        chosen[pi] = true;
        if expand_hull_with_point(hull_pts, &mut faces, pi, inside, eps) {
            count += 1;
        }
    }

    faces.retain(|f| f.alive);
    Some((hull_pts.to_vec(), faces))
}

/// Merge adjacent coplanar triangle faces into clean convex polygon faces so
/// face-face clipping produces full support manifolds instead of triangle slivers.
fn merge_coplanar_faces(verts: &[Vec3], tris: &[TriFace], eps: f32) -> Vec<HullFace> {
    let n = tris.len();
    // Map each directed edge `(u, v)` to the triangle that owns it.
    let mut edge_owner: Vec<((usize, usize), usize)> = Vec::with_capacity(n * 3);
    for (ti, t) in tris.iter().enumerate() {
        edge_owner.push(((t.v[0], t.v[1]), ti));
        edge_owner.push(((t.v[1], t.v[2]), ti));
        edge_owner.push(((t.v[2], t.v[0]), ti));
    }
    edge_owner.sort_unstable_by_key(|&(e, _)| e);
    let find_owner = |e: (usize, usize)| -> Option<usize> {
        edge_owner
            .binary_search_by_key(&e, |&(k, _)| k)
            .ok()
            .map(|idx| edge_owner[idx].1)
    };

    let mut visited = vec![false; n];
    let mut queue = Vec::new();
    let mut out = Vec::new();
    for start in 0..n {
        if visited[start] {
            continue;
        }
        visited[start] = true;
        queue.clear();
        queue.push(start);
        let mut head = 0usize;
        let ref_n = tris[start].n;
        let ref_d = tris[start].d;
        while head < queue.len() {
            let cur = queue[head];
            head += 1;
            let [a, b, c] = tris[cur].v;
            for (u, v) in [(a, b), (b, c), (c, a)] {
                if let Some(nb) = find_owner((v, u)) {
                    if !visited[nb]
                        && tris[nb].n.dot(ref_n) > 0.999
                        && (tris[nb].d - ref_d).abs() < eps * 16.0
                    {
                        visited[nb] = true;
                        queue.push(nb);
                    }
                }
            }
        }

        if queue.len() == 1 {
            let t = &tris[start];
            out.push(HullFace {
                normal: t.n,
                verts: vec![t.v[0] as u16, t.v[1] as u16, t.v[2] as u16],
            });
            continue;
        }

        // Collect boundary edges of this coplanar patch.
        let mut patch_edges: Vec<(usize, usize)> = Vec::with_capacity(queue.len() * 3);
        let mut avg_n = Vec3::ZERO;
        for &ti in &queue {
            let [a, b, c] = tris[ti].v;
            patch_edges.push((a, b));
            patch_edges.push((b, c));
            patch_edges.push((c, a));
            avg_n += tris[ti].n;
        }
        let normal = avg_n.normalize_or(ref_n);
        let mut boundary: Vec<(usize, usize)> = Vec::new();
        for &(u, v) in &patch_edges {
            if !patch_edges.contains(&(v, u)) {
                boundary.push((u, v));
            }
        }
        if let Some(loop_verts) = chain_boundary_loop(verts, &boundary, normal, eps) {
            out.push(HullFace {
                normal,
                verts: loop_verts,
            });
        } else {
            // Fallback: keep original triangles if boundary wasn't a single simple loop.
            for &ti in &queue {
                let t = &tris[ti];
                out.push(HullFace {
                    normal: t.n,
                    verts: vec![t.v[0] as u16, t.v[1] as u16, t.v[2] as u16],
                });
            }
        }
    }
    out
}

fn chain_boundary_loop(
    verts: &[Vec3],
    boundary: &[(usize, usize)],
    normal: Vec3,
    eps: f32,
) -> Option<Vec<u16>> {
    if boundary.len() < 3 {
        return None;
    }
    let mut ring = Vec::with_capacity(boundary.len());
    let first = boundary[0].0;
    let mut cur = first;
    for _ in 0..boundary.len() {
        ring.push(cur);
        let mut next = None;
        for &(u, v) in boundary {
            if u == cur {
                if next.is_some() {
                    return None;
                }
                next = Some(v);
            }
        }
        cur = next?;
    }
    if cur != first {
        return None;
    }

    // Remove nearly-collinear intermediate vertices along polygon sides.
    let mut clean = Vec::with_capacity(ring.len());
    let m = ring.len();
    for i in 0..m {
        let prev = verts[ring[(i + m - 1) % m]];
        let curr = verts[ring[i]];
        let next = verts[ring[(i + 1) % m]];
        let e1 = (curr - prev).normalize_or_zero();
        let e2 = (next - curr).normalize_or_zero();
        if e1.cross(e2).dot(normal).abs() > 1e-4 && curr.distance(prev) > eps * 0.1 {
            clean.push(ring[i] as u16);
        }
    }
    if clean.len() >= 3 {
        Some(clean)
    } else {
        Some(ring.into_iter().map(|i| i as u16).collect())
    }
}

/// Signed tetrahedron integration of unit-mass diagonal inertia about the local origin.
fn compute_polyhedral_inertia(
    verts: &[Vec3],
    faces: &[HullFace],
    center: Vec3,
    radius: f32,
) -> Vec3 {
    let mut vol = 0.0f32;
    let mut cov_diag = Vec3::ZERO;
    let mut com_num = Vec3::ZERO;
    for f in faces {
        if f.verts.len() < 3 {
            continue;
        }
        let a = verts[f.verts[0] as usize] - center;
        for k in 1..(f.verts.len() - 1) {
            let b = verts[f.verts[k] as usize] - center;
            let c = verts[f.verts[k + 1] as usize] - center;
            let det = a.dot(b.cross(c));
            let v = det / 6.0;
            vol += v;
            com_num += (a + b + c) * (v * 0.25);
            cov_diag += Vec3::new(
                a.x * a.x + b.x * b.x + c.x * c.x + a.x * b.x + b.x * c.x + c.x * a.x,
                a.y * a.y + b.y * b.y + c.y * c.y + a.y * b.y + b.y * c.y + c.y * a.y,
                a.z * a.z + b.z * b.z + c.z * c.z + a.z * b.z + b.z * c.z + c.z * a.z,
            ) * (det / 60.0);
        }
    }
    let min_i = (0.08 * radius * radius).max(1e-4);
    if vol.abs() < 1e-7 {
        return Vec3::splat((0.4 * radius * radius).max(min_i));
    }
    let c_norm = cov_diag / vol;
    let com = center + com_num / vol;
    // Inertia about `center`, shifted to local origin via parallel-axis theorem.
    let i_center = Vec3::new(
        c_norm.y + c_norm.z,
        c_norm.x + c_norm.z,
        c_norm.x + c_norm.y,
    );
    let shift = Vec3::new(
        com.y * com.y + com.z * com.z,
        com.x * com.x + com.z * com.z,
        com.x * com.x + com.y * com.y,
    );
    (i_center + shift).max(Vec3::splat(min_i))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unit_cube_hull_merges_coplanar_faces_and_matches_analytical_inertia() {
        let mut pts = Vec::new();
        for x in [-0.5f32, 0.0, 0.5] {
            for y in [-0.5f32, 0.0, 0.5] {
                for z in [-0.5f32, 0.0, 0.5] {
                    pts.push(Vec3::new(x, y, z));
                }
            }
        }
        let hull = ConvexHull::from_points(&pts, DEFAULT_MAX_HULL_VERTICES).unwrap();
        assert_eq!(hull.vertices.len(), 8);
        assert_eq!(hull.faces.len(), 6, "coplanar triangles merge into 6 quads");
        for f in &hull.faces {
            assert_eq!(f.verts.len(), 4);
        }
        // Analytical unit cube inertia for unit mass: (1^2 + 1^2) / 12 = 1/6.
        let expected = 1.0 / 6.0;
        assert!(
            (hull.inertia_unit_mass - Vec3::splat(expected)).length() < 1e-3,
            "inertia={:?}, expected={expected}",
            hull.inertia_unit_mass
        );
    }

    #[test]
    fn high_vertex_cloud_simplifies_within_vertex_cap() {
        // Dense Fibonacci sphere of 800 points.
        let n = 800usize;
        let golden = std::f32::consts::PI * (3.0 - 5.0f32.sqrt());
        let pts: Vec<Vec3> = (0..n)
            .map(|i| {
                let y = 1.0 - (i as f32 / (n - 1) as f32) * 2.0;
                let r = (1.0 - y * y).max(0.0).sqrt();
                let theta = golden * i as f32;
                Vec3::new(theta.cos() * r, y, theta.sin() * r)
            })
            .collect();
        let hull64 = ConvexHull::from_points(&pts, 64).unwrap();
        assert!(hull64.vertices.len() <= 64, "got {}", hull64.vertices.len());
        assert!(hull64.vertices.len() >= 16);

        let hull16 = ConvexHull::from_points(&pts, 16).unwrap();
        assert!(hull16.vertices.len() <= 16, "got {}", hull16.vertices.len());
        assert!(hull16.faces.len() >= 4);
    }

    #[test]
    fn degenerate_flat_mesh_falls_back_to_padded_box_hull() {
        let flat = vec![
            Vec3::new(-1.0, 0.0, -1.0),
            Vec3::new(1.0, 0.0, -1.0),
            Vec3::new(1.0, 0.0, 1.0),
            Vec3::new(-1.0, 0.0, 1.0),
        ];
        let hull = ConvexHull::from_points(&flat, DEFAULT_MAX_HULL_VERTICES).unwrap();
        assert_eq!(hull.vertices.len(), 8);
        assert_eq!(hull.faces.len(), 6);
        assert!(hull.local_max.y > hull.local_min.y);
    }
}
