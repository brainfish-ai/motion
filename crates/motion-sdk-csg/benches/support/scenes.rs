//! Benchmark scenes shared by the Criterion suite (`benches/csg.rs`) and the
//! report (`examples/csg_report.rs`): a 32-part procedural CAD-style suite
//! and dense, coplanar and N-ary stress cases, each an expression tree so
//! every engine evaluates the same inputs.

#![allow(dead_code)]

use motion_sdk_csg::{bsp, shapes, Mesh, Op, Options};
use std::f64::consts::{FRAC_PI_2, TAU};

pub enum Expr {
    Leaf(Mesh),
    Bin(Op, Box<Expr>, Box<Expr>),
    /// N-ary union.
    UnionAll(Vec<Expr>),
    /// First minus all the rest.
    DiffAll(Box<Expr>, Vec<Expr>),
}

pub struct Case {
    pub name: String,
    pub expr: Expr,
}

fn leaf(m: Mesh) -> Expr {
    Expr::Leaf(m)
}
fn bin(op: Op, a: Expr, b: Expr) -> Expr {
    Expr::Bin(op, Box::new(a), Box::new(b))
}
fn union(a: Expr, b: Expr) -> Expr {
    bin(Op::Union, a, b)
}
fn minus(a: Expr, b: Expr) -> Expr {
    bin(Op::Difference, a, b)
}
fn and(a: Expr, b: Expr) -> Expr {
    bin(Op::Intersection, a, b)
}
fn minus_all(a: Expr, cutters: Vec<Mesh>) -> Expr {
    Expr::DiffAll(Box::new(a), cutters.into_iter().map(leaf).collect())
}

impl Expr {
    pub fn input_triangles(&self) -> usize {
        match self {
            Expr::Leaf(m) => m.triangles.len(),
            Expr::Bin(_, a, b) => a.input_triangles() + b.input_triangles(),
            Expr::UnionAll(v) => v.iter().map(Expr::input_triangles).sum(),
            Expr::DiffAll(a, v) => {
                a.input_triangles() + v.iter().map(Expr::input_triangles).sum::<usize>()
            }
        }
    }

    pub fn booleans(&self) -> usize {
        match self {
            Expr::Leaf(_) => 0,
            Expr::Bin(_, a, b) => 1 + a.booleans() + b.booleans(),
            Expr::UnionAll(v) => {
                v.len().saturating_sub(1) + v.iter().map(Expr::booleans).sum::<usize>()
            }
            Expr::DiffAll(a, v) => {
                v.len() + a.booleans() + v.iter().map(Expr::booleans).sum::<usize>()
            }
        }
    }

    /// This crate, with its N-ary batches.
    pub fn eval(&self, opts: &Options) -> Mesh {
        match self {
            Expr::Leaf(m) => m.clone(),
            Expr::Bin(op, a, b) => {
                motion_sdk_csg::boolean_with(&a.eval(opts), &b.eval(opts), *op, opts).0
            }
            Expr::UnionAll(v) => {
                let parts: Vec<Mesh> = v.iter().map(|e| e.eval(opts)).collect();
                motion_sdk_csg::union_all_with(&parts, opts)
            }
            Expr::DiffAll(a, v) => {
                let cutters: Vec<Mesh> = v.iter().map(|e| e.eval(opts)).collect();
                motion_sdk_csg::difference_all_with(&a.eval(opts), &cutters, opts)
            }
        }
    }

    /// The BSP baseline, chaining N-ary nodes one boolean at a time the way
    /// a two-operand engine is used.
    pub fn eval_bsp(&self) -> Mesh {
        match self {
            Expr::Leaf(m) => m.clone(),
            Expr::Bin(op, a, b) => bsp::boolean(&a.eval_bsp(), &b.eval_bsp(), *op),
            Expr::UnionAll(v) => {
                let mut it = v.iter().map(Expr::eval_bsp);
                let first = it.next().unwrap_or_default();
                it.fold(first, |acc, m| bsp::union(&acc, &m))
            }
            Expr::DiffAll(a, v) => v
                .iter()
                .fold(a.eval_bsp(), |acc, e| bsp::difference(&acc, &e.eval_bsp())),
        }
    }

    /// JSON for `scripts/csg-ts-bench.mjs`:
    /// `{"leaf":{"verts":[[x,y,z]...],"faces":[[i,j,k]...]}}`,
    /// `{"op":"union"|"difference"|"intersection","a":..,"b":..}`,
    /// `{"union_all":[..]}`, `{"diff_all":[base, ..cutters]}`.
    pub fn to_json(&self, out: &mut String) {
        use std::fmt::Write;
        match self {
            Expr::Leaf(m) => {
                out.push_str("{\"leaf\":{\"verts\":[");
                for (i, p) in m.positions.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    let _ = write!(out, "[{:?},{:?},{:?}]", p[0], p[1], p[2]);
                }
                out.push_str("],\"faces\":[");
                for (i, t) in m.triangles.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    let _ = write!(out, "[{},{},{}]", t[0], t[1], t[2]);
                }
                out.push_str("]}}");
            }
            Expr::Bin(op, a, b) => {
                let name = match op {
                    Op::Union => "union",
                    Op::Difference => "difference",
                    Op::Intersection => "intersection",
                };
                let _ = write!(out, "{{\"op\":\"{name}\",\"a\":");
                a.to_json(out);
                out.push_str(",\"b\":");
                b.to_json(out);
                out.push('}');
            }
            Expr::UnionAll(v) => {
                out.push_str("{\"union_all\":[");
                list(v.iter(), out);
                out.push_str("]}");
            }
            Expr::DiffAll(a, v) => {
                out.push_str("{\"diff_all\":[");
                list(std::iter::once(&**a).chain(v.iter()), out);
                out.push_str("]}");
            }
        }
    }
}

fn list<'a>(items: impl Iterator<Item = &'a Expr>, out: &mut String) {
    for (i, e) in items.enumerate() {
        if i > 0 {
            out.push(',');
        }
        e.to_json(out);
    }
}

fn cyl(c: [f64; 2], z0: f64, z1: f64, r: f64, segs: u32) -> Mesh {
    shapes::cylinder(c, z0, z1, r, segs)
}

/// Cylinder along +x at height `(y, z)`.
fn cyl_x(y: f64, z: f64, x0: f64, x1: f64, r: f64, segs: u32) -> Mesh {
    // Rotating +z onto +x about y maps (x, y, z) to (z, y, -x).
    shapes::cylinder([-z, y], x0, x1, r, segs).rotated(1, FRAC_PI_2)
}

/// Flange: plate and hub, bore, bolt circle.
fn flange(v: u32) -> Expr {
    let segs = 32 + 16 * v;
    let body = union(
        leaf(cyl([0.0, 0.0], 0.0, 0.5, 2.0, segs)),
        leaf(cyl([0.0, 0.0], 0.0, 1.5, 1.0, segs)),
    );
    let mut cutters = vec![cyl([0.0, 0.0], -0.1, 1.6, 0.6, segs)];
    let holes = 4 + 2 * v;
    for i in 0..holes {
        let a = TAU * i as f64 / holes as f64;
        cutters.push(cyl([1.5 * a.cos(), 1.5 * a.sin()], -0.1, 0.6, 0.15, 16));
    }
    minus_all(body, cutters)
}

/// L-bracket: two plates sharing coplanar faces, holes in both legs.
fn bracket(v: u32) -> Expr {
    let body = union(
        leaf(shapes::cuboid([0.0, 0.0, 0.0], [4.0, 2.0, 0.4])),
        leaf(shapes::cuboid([0.0, 0.0, 0.0], [0.4, 2.0, 3.0])),
    );
    let n = 2 + v;
    let mut cutters = Vec::new();
    for i in 0..n {
        let y = 2.0 * (i as f64 + 0.5) / n as f64;
        cutters.push(cyl([2.4, y], -0.1, 0.5, 0.15, 20 + 4 * v));
        cutters.push(cyl_x(y, 2.0, -0.1, 0.5, 0.15, 20 + 4 * v));
    }
    minus_all(body, cutters)
}

/// Heat sink: base and fins flush with its sides and bottom.
fn heatsink(v: u32) -> Expr {
    let fins = 6 + 2 * v;
    let mut parts = vec![leaf(shapes::cuboid([0.0, 0.0, 0.0], [4.0, 3.0, 0.5]))];
    for i in 0..fins {
        let x = 0.1 + 3.65 * i as f64 / (fins - 1) as f64;
        parts.push(leaf(shapes::cuboid([x, 0.0, 0.0], [x + 0.15, 3.0, 2.5])));
    }
    let base = Expr::UnionAll(parts);
    minus_all(base, vec![cyl([2.0, 1.5], -0.1, 0.6, 0.3, 24)])
}

/// Gear blank: disc and radial teeth, bore and keyway.
fn gear(v: u32) -> Expr {
    let teeth = 12 + 4 * v;
    let mut parts = vec![leaf(cyl([0.0, 0.0], 0.0, 0.6, 2.0, 48 + 16 * v))];
    for i in 0..teeth {
        let a = TAU * i as f64 / teeth as f64 + 0.01;
        parts.push(leaf(
            shapes::cuboid([1.9, -0.12, 0.0], [2.35, 0.12, 0.6]).rotated(2, a),
        ));
    }
    let body = Expr::UnionAll(parts);
    minus_all(
        body,
        vec![
            cyl([0.0, 0.0], -0.1, 0.7, 0.5, 32),
            shapes::cuboid([0.45, -0.1, -0.1], [0.65, 0.1, 0.7]),
        ],
    )
}

/// Pipe tee: two crossing tubes.
fn tee(v: u32) -> Expr {
    let segs = 24 + 8 * v;
    let outer = union(
        leaf(cyl([0.0, 0.0], -2.0, 2.0, 1.0, segs)),
        leaf(cyl_x(0.0, 0.0, 0.0, 2.0, 1.0, segs)),
    );
    minus_all(
        outer,
        vec![
            cyl([0.0, 0.0], -2.1, 2.1, 0.8, segs),
            cyl_x(0.0, 0.0, -0.1, 2.1, 0.8, segs),
        ],
    )
}

/// Rounded block: sphere and cube intersected, three cross bores.
fn knob(v: u32) -> Expr {
    let body = and(
        leaf(shapes::uv_sphere([0.0; 3], 1.35, 12 + 4 * v, 24 + 8 * v)),
        leaf(shapes::cuboid([-1.0; 3], [1.0; 3])),
    );
    let s = 24 + 8 * v;
    minus_all(
        body,
        vec![
            cyl([0.0, 0.0], -1.5, 1.5, 0.5, s),
            cyl_x(0.0, 0.0, -1.5, 1.5, 0.5, s),
            shapes::cylinder([0.0, 0.0], -1.5, 1.5, 0.5, s).rotated(0, FRAC_PI_2),
        ],
    )
}

/// Housing: shell with an open top flush with the outer box, corner bosses
/// and their holes.
fn housing(v: u32) -> Expr {
    let shell = minus(
        leaf(shapes::cuboid([0.0, 0.0, 0.0], [4.0, 3.0, 2.0])),
        leaf(shapes::cuboid([0.2, 0.2, 0.2], [3.8, 2.8, 2.0])),
    );
    let segs = 20 + 8 * v;
    let corners = [[0.5, 0.5], [3.5, 0.5], [3.5, 2.5], [0.5, 2.5]];
    let mut parts = vec![shell];
    for c in corners {
        parts.push(leaf(cyl(c, 0.0, 2.0, 0.35, segs)));
    }
    let body = Expr::UnionAll(parts);
    minus_all(
        body,
        corners
            .iter()
            .map(|&c| cyl(c, 0.5, 2.1, 0.15, segs))
            .collect(),
    )
}

/// Hex nut: prism, chamfer cone, bore.
fn nut(v: u32) -> Expr {
    let body = and(
        leaf(cyl([0.0, 0.0], 0.0, 0.8, 1.0, 6)),
        leaf(shapes::frustum(
            [0.0, 0.0],
            -0.2,
            1.0,
            1.3,
            0.85,
            32 + 16 * v,
        )),
    );
    minus(body, leaf(cyl([0.0, 0.0], -0.1, 0.9, 0.5, 24 + 8 * v)))
}

/// The 32-part CAD-style suite: 8 families at 4 levels of detail.
pub fn cad_suite() -> Vec<Case> {
    type Family = fn(u32) -> Expr;
    let families: [(&str, Family); 8] = [
        ("flange", flange),
        ("bracket", bracket),
        ("heatsink", heatsink),
        ("gear", gear),
        ("tee", tee),
        ("knob", knob),
        ("housing", housing),
        ("nut", nut),
    ];
    let mut out = Vec::new();
    for (name, f) in families {
        for v in 0..4 {
            out.push(Case {
                name: format!("{name}-{v}"),
                expr: f(v),
            });
        }
    }
    out
}

fn sphere_pair(total: usize) -> Case {
    // 2 segments (rings - 1) triangles each, with segments = 2 rings.
    let rings = ((total as f64 / 8.0).sqrt().round() as u32).max(4);
    let a = shapes::uv_sphere([0.0; 3], 1.0, rings, 2 * rings);
    let b = shapes::uv_sphere([0.7, 0.3, 0.2], 1.0, rings, 2 * rings).rotated(0, 0.3);
    Case {
        name: format!(
            "dense spheres {}k",
            (a.triangles.len() + b.triangles.len() + 500) / 1000
        ),
        expr: union(leaf(a), leaf(b)),
    }
}

fn coplanar_boxes(total: usize) -> Case {
    let n = ((total as f64 / 24.0).sqrt().round() as u32).max(1);
    let a = shapes::grid_box([0.0; 3], [1.0; 3], n);
    let b = shapes::grid_box([0.5, 0.0, 0.0], [1.5, 1.0, 1.0], n);
    Case {
        name: format!(
            "coplanar boxes {}k",
            (a.triangles.len() + b.triangles.len() + 500) / 1000
        ),
        expr: minus(leaf(a), leaf(b)),
    }
}

/// 64 overlapping spheres in an 8 x 8 grid, one batched union.
fn union_64() -> Case {
    let mut parts = Vec::new();
    for i in 0..8 {
        for j in 0..8 {
            parts.push(leaf(shapes::uv_sphere(
                [i as f64 * 0.8, j as f64 * 0.8, 0.0],
                0.5,
                12,
                24,
            )));
        }
    }
    Case {
        name: "64-way union".into(),
        expr: Expr::UnionAll(parts),
    }
}

/// A plate minus 64 holes whose caps are flush with both faces.
fn difference_64() -> Case {
    let plate = shapes::grid_box([0.0, 0.0, 0.0], [8.0, 8.0, 0.5], 8);
    let mut holes = Vec::new();
    for i in 0..8 {
        for j in 0..8 {
            holes.push(cyl([0.5 + i as f64, 0.5 + j as f64], 0.0, 0.5, 0.3, 24));
        }
    }
    Case {
        name: "64-way difference (flush)".into(),
        expr: minus_all(leaf(plate), holes),
    }
}

/// Dense, coplanar and N-ary stress cases, small to large.
pub fn stress() -> Vec<Case> {
    vec![
        sphere_pair(10_000),
        sphere_pair(50_000),
        sphere_pair(100_000),
        coplanar_boxes(10_000),
        coplanar_boxes(50_000),
        coplanar_boxes(100_000),
        union_64(),
        difference_64(),
    ]
}
