//! Every boolean of valid closed inputs must be closed, two-manifold,
//! consistently wound, of the right volume and identical between the
//! sequential and parallel runs, including coplanar and grazing contact.

use motion_sdk_csg::*;

const OPS: [Op; 3] = [Op::Union, Op::Difference, Op::Intersection];

#[track_caller]
fn check(name: &str, a: &Mesh, b: &Mesh, op: Op) -> Mesh {
    let (m, s) = boolean_with(a, b, op, &Options::sequential());
    let (p, _) = boolean_with(a, b, op, &Options::parallel());
    let t = m.topology();
    assert!(t.is_watertight(), "{name} {op:?}: {t:?} {s:?}");
    assert_eq!(s.inconsistencies, 0, "{name} {op:?}: {s:?}");
    assert_eq!(m, p, "{name} {op:?}: parallel output differs");
    m
}

/// vol(A ∪ B) + vol(A ∩ B) = vol(A) + vol(B) and vol(A − B) = vol(A) − vol(A ∩ B).
#[track_caller]
fn check_volumes(name: &str, a: &Mesh, b: &Mesh) {
    let u = check(name, a, b, Op::Union).volume();
    let d = check(name, a, b, Op::Difference).volume();
    let i = check(name, a, b, Op::Intersection).volume();
    let (va, vb) = (a.volume(), b.volume());
    let tol = 1e-9 * (va.abs() + vb.abs()).max(1.0);
    assert!(
        (u + i - va - vb).abs() < tol,
        "{name}: union {u} + inter {i} != {va} + {vb}"
    );
    assert!((d - (va - i)).abs() < tol, "{name}: diff {d} != {va} - {i}");
    assert!(
        u >= va.max(vb) - tol && i >= -tol && d >= -tol,
        "{name}: {u} {i} {d}"
    );
}

struct Lcg(u64);
impl Lcg {
    fn f(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }
}

fn rotate(m: Mesh, r: &mut Lcg) -> Mesh {
    m.rotated(0, r.f() * 6.3)
        .rotated(1, r.f() * 6.3)
        .rotated(2, r.f() * 6.3)
}

#[test]
fn overlapping_cubes_have_exact_volumes() {
    let a = shapes::cuboid([0.0; 3], [1.0; 3]);
    let b = shapes::cuboid([0.5, 0.25, 0.25], [1.5, 0.75, 0.75]);
    assert!((check("cubes", &a, &b, Op::Union).volume() - 1.125).abs() < 1e-12);
    assert!((check("cubes", &a, &b, Op::Difference).volume() - 0.875).abs() < 1e-12);
    assert!((check("cubes", &a, &b, Op::Intersection).volume() - 0.125).abs() < 1e-12);
}

#[test]
fn random_rotated_solids() {
    let mut r = Lcg(7);
    for case in 0..40 {
        let mk = |k: u32, r: &mut Lcg| -> Mesh {
            let c = [r.f() * 0.6, r.f() * 0.6, r.f() * 0.6];
            let m = match k % 4 {
                0 => shapes::cuboid([-0.5; 3], [0.5, 0.7, 0.9]),
                1 => shapes::uv_sphere([0.0; 3], 0.7, 10, 14),
                2 => shapes::cylinder([0.0, 0.0], -0.6, 0.6, 0.45, 17),
                _ => shapes::torus([0.0; 3], 0.6, 0.2, 14, 9),
            };
            rotate(m, r).translated(c)
        };
        let a = mk(case, &mut r);
        let b = mk(case / 4 + case % 3, &mut r);
        check_volumes(&format!("random {case}"), &a, &b);
    }
}

#[test]
fn identical_operands() {
    for (name, m) in [
        ("cube", shapes::cuboid([0.0; 3], [1.0; 3])),
        ("grid box", shapes::grid_box([0.0; 3], [1.0; 3], 4)),
        ("sphere", shapes::uv_sphere([0.3, 0.1, 0.0], 1.0, 8, 12)),
        ("torus", shapes::torus([0.0; 3], 1.0, 0.3, 12, 8)),
    ] {
        let v = m.volume();
        assert!(
            (check(name, &m, &m, Op::Union).volume() - v).abs() < 1e-12,
            "{name}"
        );
        assert!(
            check(name, &m, &m, Op::Difference).volume().abs() < 1e-12,
            "{name}"
        );
        assert!(
            (check(name, &m, &m, Op::Intersection).volume() - v).abs() < 1e-12,
            "{name}"
        );
    }
}

#[test]
fn coplanar_stacked_and_overlapping_boxes() {
    let a = shapes::cuboid([0.0; 3], [1.0; 3]);
    let cases = [
        ("stacked", shapes::cuboid([0.0, 0.0, 1.0], [1.0, 1.0, 2.0])),
        (
            "stacked offset",
            shapes::cuboid([0.5, 0.0, 1.0], [1.5, 1.0, 2.0]),
        ),
        (
            "stacked inset",
            shapes::cuboid([0.25, 0.25, 1.0], [0.75, 0.75, 2.0]),
        ),
        (
            "stacked overhang",
            shapes::cuboid([-0.5, -0.5, 1.0], [1.5, 1.5, 2.0]),
        ),
        (
            "side by side",
            shapes::cuboid([1.0, 0.0, 0.0], [2.0, 1.0, 1.0]),
        ),
        (
            "shared face half",
            shapes::cuboid([0.5, 0.0, 0.0], [1.5, 1.0, 1.0]),
        ),
        (
            "flush pocket",
            shapes::cuboid([0.25, 0.25, 0.5], [0.75, 0.75, 1.0]),
        ),
        (
            "flush slot",
            shapes::cuboid([-0.5, 0.25, 0.5], [1.5, 0.75, 1.0]),
        ),
        (
            "flush through",
            shapes::cuboid([0.25, 0.25, 0.0], [0.75, 0.75, 1.0]),
        ),
        (
            "shared corner region",
            shapes::cuboid([0.5, 0.5, 0.5], [1.0, 1.0, 1.0]),
        ),
        (
            "edge contact",
            shapes::cuboid([1.0, 1.0, 0.0], [2.0, 2.0, 1.0]),
        ),
        (
            "vertex contact",
            shapes::cuboid([1.0, 1.0, 1.0], [2.0, 2.0, 2.0]),
        ),
        (
            "grid vs plain",
            shapes::grid_box([0.0, 0.0, 0.0], [1.0, 1.0, 0.5], 5),
        ),
    ];
    for (name, b) in &cases {
        check_volumes(name, &a, b);
        check_volumes(&format!("{name} swapped"), b, &a);
    }
    let g = shapes::grid_box([0.0; 3], [1.0; 3], 6);
    for (name, b) in &cases {
        check_volumes(&format!("grid {name}"), &g, b);
    }
    // Merges really merge: two stacked boxes give the 1x1x2 box.
    let u = check("stacked", &a, &cases[0].1, Op::Union);
    assert!((u.volume() - 2.0).abs() < 1e-12);
    assert_eq!(u.bounds(), Some(([0.0; 3], [1.0, 1.0, 2.0])));
}

#[test]
fn tangent_cylinders() {
    let a = shapes::cylinder([0.0, 0.0], 0.0, 1.0, 0.5, 32);
    // Tangent along a vertex line (both have a vertex at the contact).
    let b = shapes::cylinder([1.0, 0.0], 0.0, 1.0, 0.5, 32);
    check_volumes("tangent", &a, &b);
    // Tangent and sharing the top and bottom planes, rotated.
    let c = shapes::cylinder([0.0, 1.0], 0.0, 1.0, 0.5, 32);
    check_volumes("tangent y", &a, &c);
    // Tangent to a box face.
    let bx = shapes::cuboid([0.5, -1.0, 0.0], [1.5, 1.0, 1.0]);
    check_volumes("tangent box", &a, &bx);
    // Crossed cylinders of equal radius (the classic grazing case).
    let d =
        shapes::cylinder([0.0, 0.0], -1.0, 1.0, 0.5, 32).rotated(0, std::f64::consts::FRAC_PI_2);
    let e =
        shapes::cylinder([0.0, 0.0], -1.0, 1.0, 0.5, 32).rotated(1, std::f64::consts::FRAC_PI_2);
    check_volumes("crossed", &d, &e);
}

#[test]
fn concentric_hollow_shells() {
    let outer = shapes::uv_sphere([0.0; 3], 1.0, 16, 24);
    let inner = shapes::uv_sphere([0.0; 3], 0.8, 16, 24);
    let shell = check("shell", &outer, &inner, Op::Difference);
    assert!((shell.volume() - (outer.volume() - inner.volume())).abs() < 1e-9);
    let core = shapes::uv_sphere([0.0; 3], 0.5, 12, 16);
    check_volumes("shell and core", &shell, &core);
    let cut = shapes::cuboid([0.0, -2.0, -2.0], [2.0, 2.0, 2.0]);
    let half = check("half shell", &shell, &cut, Op::Difference);
    assert!((half.volume() - shell.volume() / 2.0).abs() < 1e-3);
    // Same tessellation, different radius: concentric and coaxial cylinders.
    let tube = check(
        "tube",
        &shapes::cylinder([0.0, 0.0], 0.0, 2.0, 1.0, 40),
        &shapes::cylinder([0.0, 0.0], 0.0, 2.0, 0.7, 40),
        Op::Difference,
    );
    check_volumes(
        "tube and plug",
        &tube,
        &shapes::cylinder([0.0, 0.0], 0.5, 1.5, 0.85, 40),
    );
}

#[test]
fn plate_with_64_holes() {
    let plate = shapes::cuboid([0.0, 0.0, 0.0], [8.0, 8.0, 0.5]);
    let holes: Vec<Mesh> = (0..64)
        .map(|i| {
            let (x, y) = ((i % 8) as f64 + 0.5, (i / 8) as f64 + 0.5);
            shapes::cylinder([x, y], -0.5, 1.0, 0.3, 24)
        })
        .collect();
    let seq = difference_all_with(&plate, &holes, &Options::sequential());
    let par = difference_all_with(&plate, &holes, &Options::parallel());
    assert_eq!(seq, par);
    let t = seq.topology();
    assert!(t.is_watertight(), "{t:?}");
    let disc = shapes::cylinder([0.0, 0.0], 0.0, 0.5, 0.3, 24).volume();
    assert!((seq.volume() - (32.0 - 64.0 * disc)).abs() < 1e-9);
    // Flush through-holes: cutters exactly as thick as the plate.
    let flush: Vec<Mesh> = (0..64)
        .map(|i| {
            let (x, y) = ((i % 8) as f64 + 0.5, (i / 8) as f64 + 0.5);
            shapes::cylinder([x, y], 0.0, 0.5, 0.3, 24)
        })
        .collect();
    let f = difference_all(&plate, &flush);
    assert!(f.topology().is_watertight(), "{:?}", f.topology());
    assert!((f.volume() - (32.0 - 64.0 * disc)).abs() < 1e-9);
    // 64-way union of overlapping bosses on the plate.
    let mut parts = vec![plate.clone()];
    parts.extend((0..64).map(|i| {
        let (x, y) = ((i % 8) as f64 + 0.5, (i / 8) as f64 + 0.5);
        shapes::cylinder([x, y], 0.25, 1.0, 0.6, 16)
    }));
    let u = union_all(&parts);
    assert!(u.topology().is_watertight(), "{:?}", u.topology());
    assert!(u.volume() > 32.0);
}

#[test]
fn three_equal_cross_bores() {
    // Seams of equal-radius cylinders graze each other along whole curves:
    // rounded crossings land on the wrong side of their triangles and the
    // perturbation leaves rounding-sized slivers for the next boolean.
    use std::f64::consts::FRAC_PI_2;
    let s = 32;
    let bores = [
        shapes::cylinder([0.0, 0.0], -1.5, 1.5, 0.5, s),
        shapes::cylinder([0.0, 0.0], -1.5, 1.5, 0.5, s).rotated(1, FRAC_PI_2),
        shapes::cylinder([0.0, 0.0], -1.5, 1.5, 0.5, s).rotated(0, FRAC_PI_2),
    ];
    for order in [[0, 1, 2], [0, 2, 1], [1, 2, 0], [2, 1, 0]] {
        let ab = check("bores", &bores[order[0]], &bores[order[1]], Op::Union);
        check("bores", &ab, &bores[order[2]], Op::Union);
    }
    let body = shapes::cuboid([-1.0; 3], [1.0; 3]);
    let knob = difference_all(&body, &bores);
    assert!(knob.topology().is_watertight(), "{:?}", knob.topology());
    assert!(knob.volume() > 0.0 && knob.volume() < body.volume());
}

#[test]
fn holes_sharing_a_bridge_corner() {
    // Rows of holes in an L-bracket's foot: several holes of one face bridge
    // to the same corner of its triangle.
    let body = union(
        &shapes::cuboid([0.0, 0.0, 0.0], [4.0, 2.0, 0.4]),
        &shapes::cuboid([0.0, 0.0, 0.0], [0.4, 2.0, 3.0]),
    );
    for n in 2..=5 {
        let holes: Vec<Mesh> = (0..n)
            .map(|i| {
                let y = 2.0 * (i as f64 + 0.5) / n as f64;
                shapes::cylinder([2.4, y], -0.1, 0.5, 0.15, 20 + 4 * (n - 2))
            })
            .collect();
        let seq = difference_all_with(&body, &holes, &Options::sequential());
        let par = difference_all_with(&body, &holes, &Options::parallel());
        assert_eq!(seq, par);
        assert!(
            seq.topology().is_watertight(),
            "{n} holes: {:?}",
            seq.topology()
        );
        let disc = holes[0].volume() * 0.4 / 0.6;
        assert!((seq.volume() - (body.volume() - n as f64 * disc)).abs() < 1e-9);
    }
}

#[test]
fn chained_booleans_stay_watertight() {
    let mut m = shapes::cuboid([0.0; 3], [4.0, 2.0, 1.0]);
    let mut r = Lcg(99);
    for k in 0..24 {
        let c = [r.f() * 4.0, r.f() * 2.0, r.f()];
        let tool = match k % 3 {
            0 => shapes::cylinder([c[0], c[1]], -1.0, 2.0, 0.2 + 0.2 * r.f(), 12),
            1 => shapes::cuboid([c[0] - 0.3, c[1] - 0.3, 0.5], [c[0] + 0.3, c[1] + 0.3, 1.5]),
            _ => shapes::uv_sphere(c, 0.4, 6, 10),
        };
        let op = OPS[k % 3];
        let next = check(&format!("chain {k}"), &m, &tool, op);
        if next.volume() > 0.5 {
            m = next;
        }
    }
}
