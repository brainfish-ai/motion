//! `.ply` (3D Gaussian Splatting export) and `.splat` readers.
//!
//! The formats and the SH0 colour convention follow `sparkjsdev/spark` (MIT,
//! https://github.com/sparkjsdev/spark) and the original 3DGS release.

use glam::{Mat3, Quat, Vec3};

use super::RawSplat;

/// Most splats read from one file (about 200 MB of GPU data).
pub const MAX_SPLATS: usize = 4_000_000;

const SH0: f32 = 0.282_094_8;

fn sigmoid(x: f32) -> f32 {
    1.0 / (1.0 + (-x).exp())
}

/// Covariance of an ellipsoid with the given per-axis std devs and rotation.
pub(super) fn covariance(scale: Vec3, q: Quat) -> [f32; 6] {
    let r = Mat3::from_quat(q.normalize());
    let m = r * Mat3::from_diagonal(scale * scale) * r.transpose();
    [
        m.x_axis.x, m.y_axis.x, m.z_axis.x, m.y_axis.y, m.z_axis.y, m.z_axis.z,
    ]
}

fn from_parts(center: Vec3, scale: Vec3, q: Quat, rgb: [f32; 3], alpha: f32) -> RawSplat {
    let c = covariance(scale, q);
    RawSplat {
        center: center.to_array(),
        cov_a: [c[0], c[1], c[2]],
        cov_b: [c[3], c[4], c[5]],
        color: [rgb[0], rgb[1], rgb[2], alpha],
    }
}

/// Read a `.splat` file: 32 bytes per splat (position f32x3, scale f32x3,
/// colour u8x4, rotation u8x4). Colours stay in sRGB 0..1.
pub fn read_splat(bytes: &[u8]) -> Result<Vec<RawSplat>, String> {
    if bytes.len() % 32 != 0 {
        return Err(format!(
            ".splat size {} is not a multiple of 32 bytes",
            bytes.len()
        ));
    }
    let n = bytes.len() / 32;
    if n > MAX_SPLATS {
        return Err(format!("{n} splats; at most {MAX_SPLATS}"));
    }
    let f = |b: &[u8], i: usize| f32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    Ok(bytes
        .chunks_exact(32)
        .map(|b| {
            let q = |i: usize| (b[i] as f32 - 128.0) / 128.0;
            // Stored (w, x, y, z).
            let rot = Quat::from_xyzw(q(29), q(30), q(31), q(28));
            from_parts(
                Vec3::new(f(b, 0), f(b, 4), f(b, 8)),
                Vec3::new(f(b, 12), f(b, 16), f(b, 20)),
                if rot.length_squared() > 1e-6 {
                    rot
                } else {
                    Quat::IDENTITY
                },
                [
                    b[24] as f32 / 255.0,
                    b[25] as f32 / 255.0,
                    b[26] as f32 / 255.0,
                ],
                b[27] as f32 / 255.0,
            )
        })
        .collect())
}

#[derive(Clone, Copy)]
enum Ty {
    F32,
    F64,
    U8,
    I8,
    U16,
    I16,
    U32,
    I32,
}

impl Ty {
    fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "float" | "float32" => Ty::F32,
            "double" | "float64" => Ty::F64,
            "uchar" | "uint8" | "char8" => Ty::U8,
            "char" | "int8" => Ty::I8,
            "ushort" | "uint16" => Ty::U16,
            "short" | "int16" => Ty::I16,
            "uint" | "uint32" => Ty::U32,
            "int" | "int32" => Ty::I32,
            _ => return None,
        })
    }
    fn size(self) -> usize {
        match self {
            Ty::U8 | Ty::I8 => 1,
            Ty::U16 | Ty::I16 => 2,
            Ty::F32 | Ty::U32 | Ty::I32 => 4,
            Ty::F64 => 8,
        }
    }
    fn read(self, b: &[u8]) -> f32 {
        match self {
            Ty::F32 => f32::from_le_bytes([b[0], b[1], b[2], b[3]]),
            Ty::F64 => f64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]]) as f32,
            Ty::U8 => b[0] as f32,
            Ty::I8 => b[0] as i8 as f32,
            Ty::U16 => u16::from_le_bytes([b[0], b[1]]) as f32,
            Ty::I16 => i16::from_le_bytes([b[0], b[1]]) as f32,
            Ty::U32 => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32,
            Ty::I32 => i32::from_le_bytes([b[0], b[1], b[2], b[3]]) as f32,
        }
    }
}

/// Read a binary little-endian `.ply` written by 3D Gaussian Splatting
/// trainers: `x y z`, `f_dc_0..2` (or `red green blue`), `opacity` (logit),
/// `scale_0..2` (log) and `rot_0..3` (w x y z). Colours are sRGB 0..1.
pub fn read_ply(bytes: &[u8]) -> Result<Vec<RawSplat>, String> {
    let end = bytes
        .windows(10)
        .position(|w| w == b"end_header")
        .ok_or("not a .ply file (no end_header)")?;
    let header = std::str::from_utf8(&bytes[..end]).map_err(|_| "unreadable .ply header")?;
    if !header.starts_with("ply") {
        return Err("not a .ply file".into());
    }
    // Skip "end_header" and its line break.
    let mut body = end + "end_header".len();
    if bytes.get(body) == Some(&b'\r') {
        body += 1;
    }
    if bytes.get(body) == Some(&b'\n') {
        body += 1;
    }
    let mut count = 0usize;
    let mut props: Vec<(String, Ty, usize)> = Vec::new();
    let mut stride = 0usize;
    let mut in_vertex = false;
    for line in header.lines() {
        let w: Vec<&str> = line.split_whitespace().collect();
        match w.as_slice() {
            ["format", f, ..] if *f != "binary_little_endian" => {
                return Err(format!(
                    "`{f}` .ply files are not supported; export binary little endian"
                ));
            }
            ["element", name, n] => {
                in_vertex = *name == "vertex";
                if in_vertex {
                    count = n.parse().map_err(|_| "bad vertex count")?;
                } else if count > 0 && props.is_empty() {
                    break;
                }
            }
            ["property", "list", ..] if in_vertex => {
                return Err("list properties on vertices are not supported".into())
            }
            ["property", ty, name] if in_vertex => {
                let ty = Ty::parse(ty).ok_or_else(|| format!("unknown property type `{ty}`"))?;
                props.push((name.to_string(), ty, stride));
                stride += ty.size();
            }
            _ => {}
        }
    }
    if count == 0 {
        return Ok(Vec::new());
    }
    if count > MAX_SPLATS {
        return Err(format!("{count} splats; at most {MAX_SPLATS}"));
    }
    if bytes.len() < body + count * stride {
        return Err(".ply is shorter than its header says".into());
    }
    let find = |n: &str| props.iter().find(|(p, ..)| p == n).map(|&(_, t, o)| (t, o));
    let pos = [find("x"), find("y"), find("z")];
    if pos.iter().any(Option::is_none) {
        return Err(".ply has no x y z".into());
    }
    let pos = pos.map(Option::unwrap);
    let dc = [find("f_dc_0"), find("f_dc_1"), find("f_dc_2")];
    let rgb = [find("red"), find("green"), find("blue")];
    let opacity = find("opacity");
    let scale = [find("scale_0"), find("scale_1"), find("scale_2")];
    let rot = [find("rot_0"), find("rot_1"), find("rot_2"), find("rot_3")];
    let get = |row: &[u8], p: Option<(Ty, usize)>| p.map(|(t, o)| t.read(&row[o..]));
    let mut out = Vec::with_capacity(count);
    for row in bytes[body..body + count * stride].chunks_exact(stride) {
        let center = Vec3::new(
            get(row, Some(pos[0])).unwrap(),
            get(row, Some(pos[1])).unwrap(),
            get(row, Some(pos[2])).unwrap(),
        );
        let color = if let [Some(a), Some(b), Some(c)] = dc.map(|p| get(row, p)) {
            [0.5 + SH0 * a, 0.5 + SH0 * b, 0.5 + SH0 * c]
        } else if let [Some(a), Some(b), Some(c)] = rgb.map(|p| get(row, p)) {
            [a / 255.0, b / 255.0, c / 255.0]
        } else {
            [0.7; 3]
        };
        let scales = if let [Some(a), Some(b), Some(c)] = scale.map(|p| get(row, p)) {
            Vec3::new(a.exp(), b.exp(), c.exp())
        } else {
            Vec3::splat(0.01)
        };
        let q = if let [Some(w), Some(x), Some(y), Some(z)] = rot.map(|p| get(row, p)) {
            let q = Quat::from_xyzw(x, y, z, w);
            if q.length_squared() > 1e-8 {
                q
            } else {
                Quat::IDENTITY
            }
        } else {
            Quat::IDENTITY
        };
        let alpha = get(row, opacity).map_or(1.0, sigmoid);
        if !(center.is_finite() && scales.is_finite()) {
            continue;
        }
        out.push(from_parts(center, scales, q, color, alpha));
    }
    Ok(out)
}

/// Read by file extension (or sniffing a `ply` magic).
pub fn read(src: &str, bytes: &[u8]) -> Result<Vec<RawSplat>, String> {
    let s = src
        .split(['?', '#'])
        .next()
        .unwrap_or(src)
        .to_ascii_lowercase();
    if s.ends_with(".ply") || bytes.starts_with(b"ply") {
        read_ply(bytes)
    } else if s.ends_with(".splat") || s.starts_with("data:") {
        read_splat(bytes)
    } else {
        Err(format!(
            "`{src}`: splats are read from .ply or .splat files"
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splat_files_round_trip() {
        let mut b = Vec::new();
        for v in [1.0f32, 2.0, 3.0, 0.1, 0.2, 0.3] {
            b.extend(v.to_le_bytes());
        }
        b.extend([255u8, 128, 0, 200]);
        b.extend([255u8, 128, 128, 128]); // identity rotation
        let s = read_splat(&b).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].center, [1.0, 2.0, 3.0]);
        assert!((s[0].cov_a[0] - 0.01).abs() < 1e-4);
        assert!((s[0].cov_b[0] - 0.04).abs() < 1e-4);
        assert!((s[0].color[3] - 200.0 / 255.0).abs() < 1e-4);
        assert!(read_splat(&b[..31]).is_err());
    }

    #[test]
    fn ply_reads_3dgs_properties() {
        let names = [
            "x", "y", "z", "f_dc_0", "f_dc_1", "f_dc_2", "opacity", "scale_0", "scale_1",
            "scale_2", "rot_0", "rot_1", "rot_2", "rot_3",
        ];
        let mut b = b"ply\nformat binary_little_endian 1.0\nelement vertex 1\n".to_vec();
        for n in names {
            b.extend(format!("property float {n}\n").bytes());
        }
        b.extend(b"end_header\n");
        let vals = [
            0.5f32, 1.0, -2.0, 0.0, 0.0, 0.0, 0.0, -2.0, -2.0, -2.0, 1.0, 0.0, 0.0, 0.0,
        ];
        for v in vals {
            b.extend(v.to_le_bytes());
        }
        let s = read_ply(&b).unwrap();
        assert_eq!(s.len(), 1);
        assert_eq!(s[0].center, [0.5, 1.0, -2.0]);
        // f_dc 0 is mid grey; logit 0 is half opacity; exp(-2) std dev.
        assert!((s[0].color[0] - 0.5).abs() < 1e-5);
        assert!((s[0].color[3] - 0.5).abs() < 1e-5);
        assert!((s[0].cov_a[0] - (-2.0f32).exp().powi(2)).abs() < 1e-6);
        assert!(read_ply(b"nope").is_err());
        assert!(read(".x.bin", &b[..4]).is_err());
    }
}
