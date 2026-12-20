//! Opportunistic cleanup after a boolean, near the cut only.
//!
//! Coplanar and grazing contact resolved by the perturbation leaves faces
//! of infinitesimal size. Rounded to `f64` they become vertices at (almost)
//! the same position and slivers a few ulps thick, some of them inverted.
//! A later boolean would read those as tiny self-overlaps, so they are
//! removed: vertices closer than the tolerance are merged and the collapsed
//! and doubled faces dropped, unless that makes the mesh non-manifold
//! (solids sharing only an edge), then every remaining sliver has its long
//! edge flipped.

use crate::{Mesh, P3};

/// Merge and sliver distance, relative to the largest coordinate.
const TOLERANCE: f64 = 1e-12;

fn scale(mesh: &Mesh, vertices: &[u32]) -> f64 {
    vertices
        .iter()
        .flat_map(|&v| mesh.positions[v as usize])
        .fold(f64::MIN_POSITIVE, |m, x| m.max(x.abs()))
}

/// Returns the mesh and the number of merged vertices.
pub(crate) fn weld(mut mesh: Mesh, mut candidates: Vec<u32>) -> (Mesh, usize) {
    candidates.sort_unstable();
    candidates.dedup();
    let tol = TOLERANCE * scale(&mesh, &candidates);
    let groups = clusters(&mesh.positions, &candidates, tol);
    if groups.is_empty() {
        flip_slivers(&mut mesh, &candidates, tol);
        return (mesh, 0);
    }
    let mut group_of = vec![NONE; mesh.positions.len()];
    for (g, vs) in groups.iter().enumerate() {
        for &v in vs {
            group_of[v as usize] = g as u32;
        }
    }
    let mut incident: Vec<Vec<u32>> = vec![Vec::new(); groups.len()];
    for (t, tri) in mesh.triangles.iter().enumerate() {
        let mut last = NONE;
        for &v in tri {
            let g = group_of[v as usize];
            if g != NONE && g != last {
                incident[g as usize].push(t as u32);
                last = g;
            }
        }
    }
    for list in &mut incident {
        list.dedup();
    }
    let mut dead = vec![false; mesh.triangles.len()];
    let welds = Welds {
        groups: &groups,
        group_of: &group_of,
        incident: &incident,
    };
    let mut welded = 0;
    if let Some(n) = welds.apply(&mut mesh, &mut dead, None) {
        welded = n;
    } else {
        for g in 0..groups.len() {
            welded += welds.apply(&mut mesh, &mut dead, Some(g)).unwrap_or(0);
        }
    }
    if dead.iter().any(|&d| d) {
        let mut k = 0;
        mesh.triangles.retain(|_| {
            k += 1;
            !dead[k - 1]
        });
    }
    flip_slivers(&mut mesh, &candidates, tol);
    (mesh, welded)
}

const NONE: u32 = u32::MAX;

/// Groups of candidate vertices chained by distance `<= tol` (per axis),
/// each starting with its lowest index so input vertices win over
/// constructed ones.
fn clusters(positions: &[P3], candidates: &[u32], tol: f64) -> Vec<Vec<u32>> {
    let mut order: Vec<u32> = candidates.to_vec();
    order.sort_by(|&a, &b| {
        positions[a as usize][0]
            .total_cmp(&positions[b as usize][0])
            .then(a.cmp(&b))
    });
    let mut parent: Vec<usize> = (0..order.len()).collect();
    fn find(p: &mut [usize], mut x: usize) -> usize {
        while p[x] != x {
            p[x] = p[p[x]];
            x = p[x];
        }
        x
    }
    let mut any = false;
    for i in 0..order.len() {
        let p = positions[order[i] as usize];
        for j in i + 1..order.len() {
            let q = positions[order[j] as usize];
            if q[0] - p[0] > tol {
                break;
            }
            if (q[1] - p[1]).abs() <= tol && (q[2] - p[2]).abs() <= tol {
                let (ri, rj) = (find(&mut parent, i), find(&mut parent, j));
                parent[ri.max(rj)] = ri.min(rj);
                any = true;
            }
        }
    }
    if !any {
        return Vec::new();
    }
    let mut by_root: Vec<(usize, u32)> = (0..order.len())
        .map(|i| (find(&mut parent, i), order[i]))
        .collect();
    by_root.sort_unstable();
    let mut groups: Vec<Vec<u32>> = by_root
        .chunk_by(|x, y| x.0 == y.0)
        .filter(|run| run.len() > 1)
        .map(|run| {
            let mut g: Vec<u32> = run.iter().map(|x| x.1).collect();
            g.sort_unstable();
            g
        })
        .collect();
    groups.sort_unstable();
    groups
}

fn sub(a: P3, b: P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn cross(a: P3, b: P3) -> P3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}
fn dot(a: P3, b: P3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn len(a: P3) -> f64 {
    dot(a, a).sqrt()
}

/// For a sliver (height under `tol`), its vertices rotated so that the
/// first edge is the longest.
fn sliver(p: &[P3], t: [u32; 3], tol: f64) -> Option<[u32; 3]> {
    let e = [0, 1, 2].map(|k| len(sub(p[t[(k + 1) % 3] as usize], p[t[k] as usize])));
    let k = (0..3).max_by(|&i, &j| e[i].total_cmp(&e[j]))?;
    let r = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
    let (a, b, c) = (p[r[0] as usize], p[r[1] as usize], p[r[2] as usize]);
    let long = e[k];
    if long <= tol || e[(k + 1) % 3] <= tol || e[(k + 2) % 3] <= tol {
        return None;
    }
    (len(cross(sub(b, a), sub(c, a))) <= tol * long).then_some(r)
}

/// Flip the long edge of every sliver touching `candidates` into its
/// neighbour, when the new edge is new and both new faces face the way the
/// neighbour did. Returns the number of flips.
fn flip_slivers(mesh: &mut Mesh, candidates: &[u32], tol: f64) -> usize {
    let mut near = vec![false; mesh.positions.len()];
    for &v in candidates {
        near[v as usize] = true;
    }
    let mut todo: Vec<usize> = (0..mesh.triangles.len())
        .filter(|&t| mesh.triangles[t].iter().any(|&v| near[v as usize]))
        .filter(|&t| sliver(&mesh.positions, mesh.triangles[t], tol).is_some())
        .collect();
    if todo.is_empty() {
        return 0;
    }
    let mut around = Around::new(mesh);
    let mut flips = 0;
    let mut scratch = Vec::new();
    for _pass in 0..4 {
        let mut again = Vec::new();
        for &t in &todo {
            let Some([a, b, c]) = sliver(&mesh.positions, mesh.triangles[t], tol) else {
                continue;
            };
            around.of(mesh, b, &mut scratch);
            scratch.retain(|&s| {
                let q = mesh.triangles[s];
                (0..3).any(|k| q[k] == b && q[(k + 1) % 3] == a)
            });
            let [n] = scratch[..] else {
                continue;
            };
            let q = mesh.triangles[n];
            let Some(&d) = q.iter().find(|&&v| v != a && v != b) else {
                continue;
            };
            if d == c {
                continue;
            }
            around.of(mesh, c, &mut scratch);
            if scratch.iter().any(|&s| mesh.triangles[s].contains(&d)) {
                continue;
            }
            let p = |v: u32| mesh.positions[v as usize];
            let reference = cross(sub(p(a), p(b)), sub(p(d), p(b)));
            let n1 = cross(sub(p(d), p(a)), sub(p(c), p(a)));
            let n2 = cross(sub(p(b), p(d)), sub(p(c), p(d)));
            if dot(n1, reference) <= 0.0 || dot(n2, reference) <= 0.0 {
                continue;
            }
            mesh.triangles[t] = [a, d, c];
            mesh.triangles[n] = [d, b, c];
            around.added.extend([(c, n as u32), (d, t as u32)]);
            flips += 1;
            again.push(t);
            again.push(n);
        }
        if again.is_empty() {
            break;
        }
        todo = again;
    }
    flips
}

/// Triangles around each vertex: a compressed table of the mesh before any
/// flip plus the corners flips added. Entries a flip took away are filtered
/// out on lookup.
struct Around {
    start: Vec<u32>,
    tris: Vec<u32>,
    added: Vec<(u32, u32)>,
}

impl Around {
    fn new(mesh: &Mesh) -> Self {
        let mut start = vec![0u32; mesh.positions.len() + 1];
        for tri in &mesh.triangles {
            for &v in tri {
                start[v as usize + 1] += 1;
            }
        }
        for v in 0..mesh.positions.len() {
            start[v + 1] += start[v];
        }
        let mut fill = start.clone();
        let mut tris = vec![0u32; 3 * mesh.triangles.len()];
        for (t, tri) in mesh.triangles.iter().enumerate() {
            for &v in tri {
                tris[fill[v as usize] as usize] = t as u32;
                fill[v as usize] += 1;
            }
        }
        Self {
            start,
            tris,
            added: Vec::new(),
        }
    }

    fn of(&self, mesh: &Mesh, v: u32, out: &mut Vec<usize>) {
        out.clear();
        let range = self.start[v as usize] as usize..self.start[v as usize + 1] as usize;
        out.extend(self.tris[range].iter().map(|&t| t as usize));
        out.extend(self.added.iter().filter(|e| e.0 == v).map(|e| e.1 as usize));
        out.retain(|&t| mesh.triangles[t].contains(&v));
        out.sort_unstable();
        out.dedup();
    }
}

struct Welds<'a> {
    groups: &'a [Vec<u32>],
    /// Group of each vertex, `NONE` outside every group.
    group_of: &'a [u32],
    incident: &'a [Vec<u32>],
}

impl Welds<'_> {
    /// Weld every group (`None`) or one, if every edge at the merged
    /// vertices stays used exactly twice, in opposite directions.
    fn apply(&self, mesh: &mut Mesh, dead: &mut [bool], only: Option<usize>) -> Option<usize> {
        let picked = |g: u32| g != NONE && only.is_none_or(|o| o == g as usize);
        let rep = |v: u32| {
            let g = self.group_of[v as usize];
            if picked(g) {
                self.groups[g as usize][0]
            } else {
                v
            }
        };
        let is_rep = |v: u32| {
            let g = self.group_of[v as usize];
            picked(g) && self.groups[g as usize][0] == v
        };
        let mut affected: Vec<u32> = match only {
            Some(g) => self.incident[g].clone(),
            None => self.incident.iter().flatten().copied().collect(),
        };
        affected.sort_unstable();
        affected.dedup();
        affected.retain(|&t| !dead[t as usize]);
        let mut new: Vec<(u32, Option<[u32; 3]>)> = affected
            .iter()
            .map(|&t| {
                let tri = mesh.triangles[t as usize].map(rep);
                let keep = tri[0] != tri[1] && tri[1] != tri[2] && tri[2] != tri[0];
                (t, keep.then_some(tri))
            })
            .collect();
        // Faces doubled with opposite winding enclose nothing: drop both.
        let mut canon: Vec<([u32; 3], usize)> = new
            .iter()
            .enumerate()
            .filter_map(|(i, x)| {
                let mut s = x.1?;
                s.sort_unstable();
                Some((s, i))
            })
            .collect();
        canon.sort_unstable();
        for run in canon.chunk_by(|x, y| x.0 == y.0) {
            if let [(_, i), (_, j)] = *run {
                let (a, b) = (new[i].1?, new[j].1?);
                if parity(a) != parity(b) {
                    new[i].1 = None;
                    new[j].1 = None;
                }
            }
        }
        let mut uses: Vec<(u32, u32, i32)> = Vec::new();
        for tri in new.iter().filter_map(|x| x.1) {
            for k in 0..3 {
                let (a, b) = (tri[k], tri[(k + 1) % 3]);
                if is_rep(a) || is_rep(b) {
                    uses.push(if a < b { (a, b, 1) } else { (b, a, -1) });
                }
            }
        }
        uses.sort_unstable();
        let manifold = uses
            .chunk_by(|x, y| (x.0, x.1) == (y.0, y.1))
            .all(|run| run.len() == 2 && run[0].2 + run[1].2 == 0);
        if !manifold {
            return None;
        }
        for (t, tri) in new {
            match tri {
                Some(tri) => mesh.triangles[t as usize] = tri,
                None => dead[t as usize] = true,
            }
        }
        let welded = |g: usize| self.groups[g].len() - 1;
        Some(match only {
            Some(g) => welded(g),
            None => (0..self.groups.len()).map(welded).sum(),
        })
    }
}

/// Even or odd permutation of the sorted vertex triple.
fn parity(t: [u32; 3]) -> bool {
    let inversions = (t[0] > t[1]) as u8 + (t[0] > t[2]) as u8 + (t[1] > t[2]) as u8;
    inversions % 2 == 0
}
