//! Pinhole and orthographic cameras orbiting the head, and pose fitting to
//! 2D landmarks (Levenberg-Marquardt with a fixed iteration count, so the
//! fit is deterministic).

use glam::DVec3;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// A solved camera, as written to `cameras.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CameraPose {
    /// Eye position in model space.
    pub position: [f64; 3],
    /// Point the camera looks at.
    pub target: [f64; 3],
    /// Up vector (roll).
    pub up: [f64; 3],
    /// `true` for orthographic.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub orthographic: bool,
    /// Vertical field of view in degrees (perspective).
    pub fov: f64,
    /// Visible height in model units (orthographic).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ortho_height: Option<f64>,
    /// Image width in pixels.
    pub width: u32,
    /// Image height in pixels.
    pub height: u32,
}

/// Orbit parameters: degrees and model units. Yaw turns the camera toward
/// the subject's left (+X), pitch raises it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Orbit {
    pub yaw: f64,
    pub pitch: f64,
    pub roll: f64,
    pub distance: f64,
    pub target: DVec3,
}

impl Orbit {
    pub fn pose(&self, fov: f64, ortho: Option<f64>, width: u32, height: u32) -> CameraPose {
        let (y, p, r) = (
            self.yaw.to_radians(),
            self.pitch.to_radians(),
            self.roll.to_radians(),
        );
        let dir = DVec3::new(
            libm::cos(p) * libm::sin(y),
            libm::sin(p),
            libm::cos(p) * libm::cos(y),
        );
        let position = self.target + dir * self.distance;
        let fwd = -dir;
        let right0 = fwd.cross(DVec3::Y).try_normalize().unwrap_or(DVec3::X);
        let up0 = right0.cross(fwd);
        // Roll turns the image clockwise for positive angles.
        let up = up0 * libm::cos(r) + right0 * libm::sin(r);
        CameraPose {
            position: position.to_array(),
            target: self.target.to_array(),
            up: up.to_array(),
            orthographic: ortho.is_some(),
            fov,
            ortho_height: ortho,
            width,
            height,
        }
    }
}

/// A camera ready to project points.
#[derive(Debug, Clone, Copy)]
pub struct Cam {
    pub pos: DVec3,
    pub right: DVec3,
    pub up: DVec3,
    pub fwd: DVec3,
    ortho: bool,
    /// Perspective: `1 / tan(fov / 2)`; orthographic: `2 / height`.
    k: f64,
    aspect: f64,
    pub w: u32,
    pub h: u32,
}

impl Cam {
    pub fn new(p: &CameraPose) -> Self {
        let pos = DVec3::from_array(p.position);
        let fwd = (DVec3::from_array(p.target) - pos)
            .try_normalize()
            .unwrap_or(-DVec3::Z);
        let right = fwd
            .cross(DVec3::from_array(p.up))
            .try_normalize()
            .unwrap_or(DVec3::X);
        let up = right.cross(fwd);
        let k = match (p.orthographic, p.ortho_height) {
            (true, Some(h)) => 2.0 / h.max(1e-9),
            _ => 1.0 / libm::tan((p.fov * 0.5).to_radians()),
        };
        Self {
            pos,
            right,
            up,
            fwd,
            ortho: p.orthographic,
            k,
            aspect: p.width as f64 / p.height.max(1) as f64,
            w: p.width,
            h: p.height,
        }
    }

    /// Pixel coordinates (origin top-left, pixel centres at `+0.5`) and
    /// depth along the view axis, or `None` behind the camera.
    pub fn project(&self, p: DVec3) -> Option<[f64; 3]> {
        let d = p - self.pos;
        let z = d.dot(self.fwd);
        if !self.ortho && z <= 1e-9 {
            return None;
        }
        let (x, y) = (d.dot(self.right), d.dot(self.up));
        let s = if self.ortho { self.k } else { self.k / z };
        let nx = x * s / self.aspect;
        let ny = y * s;
        Some([
            (nx + 1.0) * 0.5 * self.w as f64,
            (1.0 - ny) * 0.5 * self.h as f64,
            z,
        ])
    }

    /// Unit vector from a surface point toward the camera.
    pub fn to_eye(&self, p: DVec3) -> DVec3 {
        if self.ortho {
            -self.fwd
        } else {
            (self.pos - p).try_normalize().unwrap_or(-self.fwd)
        }
    }
}

/// Result of fitting a camera to landmarks.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fit {
    pub orbit: Orbit,
    /// RMS reprojection error in pixels before and after.
    pub rms_before: f64,
    pub rms_after: f64,
}

/// Fit yaw, pitch, roll, distance and a target shift to 2D landmarks
/// (model-space point, observed pixel). A weak prior holds the angles near
/// the nominal ones so a handful of points stays well posed.
pub fn fit(
    nominal: Orbit,
    fov: f64,
    ortho: Option<f64>,
    size: (u32, u32),
    points: &[(DVec3, [f64; 2])],
) -> Fit {
    let fwd0 = (nominal.target
        - DVec3::from_array(nominal.pose(fov, ortho, size.0, size.1).position))
    .normalize();
    let right0 = fwd0.cross(DVec3::Y).try_normalize().unwrap_or(DVec3::X);
    let up0 = right0.cross(fwd0);
    let scale = nominal.distance.max(1e-6);
    // Parameters: yaw, pitch, roll (deg), ln(distance), shift right, shift up.
    let orbit_of = |x: &[f64; 6]| Orbit {
        yaw: x[0],
        pitch: x[1],
        roll: x[2],
        distance: libm::exp(x[3]),
        target: nominal.target + right0 * (x[4] * scale) + up0 * (x[5] * scale),
    };
    let prior = [nominal.yaw, nominal.pitch, nominal.roll];
    let sigma = [12.0, 12.0, 8.0];
    let h = size.1.max(1) as f64;
    let residuals = |x: &[f64; 6]| -> Vec<f64> {
        let cam = Cam::new(&orbit_of(x).pose(fov, ortho, size.0, size.1));
        let mut r = Vec::with_capacity(points.len() * 2 + 3);
        for (p, px) in points {
            match cam.project(*p) {
                Some(q) => {
                    r.push((q[0] - px[0]) / h);
                    r.push((q[1] - px[1]) / h);
                }
                None => {
                    r.push(1.0);
                    r.push(1.0);
                }
            }
        }
        for k in 0..3 {
            r.push((x[k] - prior[k]) / sigma[k] * 0.002);
        }
        r
    };
    let rms = |x: &[f64; 6]| {
        let r = residuals(x);
        let n = points.len().max(1);
        (r[..n * 2].iter().map(|v| v * v).sum::<f64>() / n as f64).sqrt() * h
    };
    let cost = |x: &[f64; 6]| residuals(x).iter().map(|v| v * v).sum::<f64>();
    let mut x = [
        nominal.yaw,
        nominal.pitch,
        nominal.roll,
        libm::log(scale),
        0.0,
        0.0,
    ];
    let before = rms(&x);
    let steps = [0.05, 0.05, 0.05, 1e-4, 1e-4, 1e-4];
    let mut lambda = 1e-3;
    let mut c = cost(&x);
    for _ in 0..60 {
        let r0 = residuals(&x);
        let m = r0.len();
        let mut jac = vec![[0.0f64; 6]; m];
        for (j, step) in steps.iter().enumerate() {
            let (mut xp, mut xm) = (x, x);
            xp[j] += step;
            xm[j] -= step;
            let (rp, rm) = (residuals(&xp), residuals(&xm));
            for i in 0..m {
                jac[i][j] = (rp[i] - rm[i]) / (2.0 * step);
            }
        }
        let mut a = [[0.0f64; 6]; 6];
        let mut g = [0.0f64; 6];
        for (row, r) in jac.iter().zip(&r0) {
            for p in 0..6 {
                g[p] += row[p] * r;
                for q in 0..6 {
                    a[p][q] += row[p] * row[q];
                }
            }
        }
        for (p, row) in a.iter_mut().enumerate() {
            row[p] *= 1.0 + lambda;
            row[p] += 1e-12;
        }
        let Some(dx) = solve6(a, g.map(|v| -v)) else {
            lambda *= 10.0;
            continue;
        };
        let mut xn = x;
        for k in 0..6 {
            xn[k] += dx[k];
        }
        let cn = cost(&xn);
        if cn < c {
            x = xn;
            c = cn;
            lambda = (lambda * 0.3).max(1e-9);
        } else {
            lambda = (lambda * 10.0).min(1e9);
        }
    }
    Fit {
        orbit: orbit_of(&x),
        rms_before: before,
        rms_after: rms(&x),
    }
}

/// Gaussian elimination with partial pivoting.
fn solve6(mut a: [[f64; 6]; 6], mut b: [f64; 6]) -> Option<[f64; 6]> {
    for col in 0..6 {
        let piv = (col..6).max_by(|&i, &j| a[i][col].abs().total_cmp(&a[j][col].abs()))?;
        if a[piv][col].abs() < 1e-18 {
            return None;
        }
        a.swap(col, piv);
        b.swap(col, piv);
        for row in col + 1..6 {
            let f = a[row][col] / a[col][col];
            for k in col..6 {
                a[row][k] -= f * a[col][k];
            }
            b[row] -= f * b[col];
        }
    }
    let mut x = [0.0; 6];
    for row in (0..6).rev() {
        let mut s = b[row];
        for k in row + 1..6 {
            s -= a[row][k] * x[k];
        }
        x[row] = s / a[row][row];
    }
    Some(x)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn front_camera_projects_the_target_to_the_centre() {
        let o = Orbit {
            yaw: 0.0,
            pitch: 0.0,
            roll: 0.0,
            distance: 1.0,
            target: DVec3::ZERO,
        };
        let cam = Cam::new(&o.pose(30.0, None, 200, 100));
        let p = cam.project(DVec3::ZERO).unwrap();
        assert!((p[0] - 100.0).abs() < 1e-9 && (p[1] - 50.0).abs() < 1e-9);
        // +X (subject's left) lands right of centre for a front camera.
        assert!(cam.project(DVec3::new(0.1, 0.0, 0.0)).unwrap()[0] > 100.0);
        // +Y lands above.
        assert!(cam.project(DVec3::new(0.0, 0.1, 0.0)).unwrap()[1] < 50.0);
    }

    #[test]
    fn fit_recovers_a_perturbed_pose() {
        let truth = Orbit {
            yaw: 41.0,
            pitch: 3.0,
            roll: 1.5,
            distance: 0.62,
            target: DVec3::new(0.004, -0.003, 0.0),
        };
        let pts: Vec<DVec3> = [
            [0.032, 0.0, 0.08],
            [-0.032, 0.0, 0.08],
            [0.0, -0.045, 0.115],
            [0.024, -0.075, 0.09],
            [-0.024, -0.075, 0.09],
            [0.0, -0.12, 0.085],
            [0.075, -0.02, -0.01],
        ]
        .into_iter()
        .map(DVec3::from_array)
        .collect();
        let cam = Cam::new(&truth.pose(20.0, None, 512, 512));
        let obs: Vec<(DVec3, [f64; 2])> = pts
            .iter()
            .map(|p| {
                let q = cam.project(*p).unwrap();
                (*p, [q[0], q[1]])
            })
            .collect();
        let nominal = Orbit {
            yaw: 45.0,
            pitch: 0.0,
            roll: 0.0,
            distance: 0.6,
            target: DVec3::ZERO,
        };
        let f = fit(nominal, 20.0, None, (512, 512), &obs);
        assert!(f.rms_before > 5.0, "{}", f.rms_before);
        assert!(f.rms_after < 0.5, "{}", f.rms_after);
        let again = fit(nominal, 20.0, None, (512, 512), &obs);
        assert_eq!(f, again);
    }
}
