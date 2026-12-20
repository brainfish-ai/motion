//! A deterministic test mesh: a latitude-longitude sphere with about the
//! asked-for number of triangles, as owned `Pod` streams.

pub struct Streams {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    pub triangles: Vec<[u32; 3]>,
}

/// `4 * rings^2` triangles with `rings = round(sqrt(triangles / 4))`.
pub fn sphere(triangles: usize) -> Streams {
    let rings = ((triangles as f64 / 4.0).sqrt().round() as u32).max(2);
    let segs = rings * 2;
    let mut s = Streams {
        positions: Vec::with_capacity(((rings + 1) * (segs + 1)) as usize),
        normals: Vec::with_capacity(((rings + 1) * (segs + 1)) as usize),
        uvs: Vec::with_capacity(((rings + 1) * (segs + 1)) as usize),
        triangles: Vec::with_capacity((2 * rings * segs) as usize),
    };
    for r in 0..=rings {
        let v = r as f32 / rings as f32;
        let (st, ct) = (v * std::f32::consts::PI).sin_cos();
        for g in 0..=segs {
            let u = g as f32 / segs as f32;
            let (sp, cp) = (u * std::f32::consts::TAU).sin_cos();
            let n = [st * cp, ct, st * sp];
            s.positions.push(n);
            s.normals.push(n);
            s.uvs.push([u, v]);
        }
    }
    let row = segs + 1;
    for r in 0..rings {
        for g in 0..segs {
            let a = r * row + g;
            let b = a + row;
            s.triangles.push([a, b, a + 1]);
            s.triangles.push([a + 1, b, b + 1]);
        }
    }
    s
}
