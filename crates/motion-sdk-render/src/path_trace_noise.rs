#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Baked 3D tileable procedural noise volume shared by the GPU compute and
//! CPU film path tracers.
//!
//! Each texel stores four periodic `[0, 1]` channels encoded as `RGBA8`:
//! - `R`: 4-octave tileable Perlin fBm (periods 4, 8, 16, 32)
//! - `G`: 2-octave high-frequency detail Perlin (periods 16, 32)
//! - `B`: inverted tileable Worley cellular F1 (period 8; cracks are dark)
//! - `A`: single-octave smooth tileable Perlin (period 8)

use glam::{Vec3, Vec4};
use rayon::prelude::*;

pub const NOISE_VOL_DIM: usize = 64;

/// Strictly periodic 3D RGBA8 noise volume for GPU texture upload and CPU
/// trilinear sampling with matching wrap semantics.
#[derive(Clone)]
pub struct NoiseVolume3D {
    pub dim: u32,
    /// Tightly packed RGBA8 voxels (`dim * dim * dim * 4` bytes).
    pub data: Vec<u8>,
}

impl NoiseVolume3D {
    /// Bake a deterministic `64x64x64` tileable noise volume in parallel.
    pub fn bake(seed: u32) -> Self {
        let dim = NOISE_VOL_DIM;
        let slice_len = dim * dim * 4;
        let slices: Vec<Vec<u8>> = (0..dim)
            .into_par_iter()
            .map(|z| {
                let mut row = vec![0u8; slice_len];
                let fz = z as f32 / dim as f32;
                for y in 0..dim {
                    let fy = y as f32 / dim as f32;
                    for x in 0..dim {
                        let fx = x as f32 / dim as f32;
                        let p = Vec3::new(fx, fy, fz);

                        let fbm = (perlin_tile(p, 4, seed) * 0.50
                            + perlin_tile(p, 8, seed.wrapping_add(17)) * 0.25
                            + perlin_tile(p, 16, seed.wrapping_add(37)) * 0.15
                            + perlin_tile(p, 32, seed.wrapping_add(73)) * 0.10)
                            .clamp(0.0, 1.0);

                        let detail = (perlin_tile(p, 16, seed.wrapping_add(101)) * 0.60
                            + perlin_tile(p, 32, seed.wrapping_add(149)) * 0.40)
                            .clamp(0.0, 1.0);

                        let worley = worley_tile(p, 8, seed.wrapping_add(211)).clamp(0.0, 1.0);
                        let single = perlin_tile(p, 8, seed.wrapping_add(307)).clamp(0.0, 1.0);

                        let off = (y * dim + x) * 4;
                        row[off] = to_u8(fbm);
                        row[off + 1] = to_u8(detail);
                        row[off + 2] = to_u8(worley);
                        row[off + 3] = to_u8(single);
                    }
                }
                row
            })
            .collect();

        let mut data = Vec::with_capacity(dim * slice_len);
        for s in slices {
            data.extend_from_slice(&s);
        }
        Self {
            dim: dim as u32,
            data,
        }
    }

    /// Sample the noise volume with wrapping trilinear filtering matching WGSL
    /// `textureSampleLevel(noise_tex, noise_samp, fract(p), 0.0)`.
    #[inline]
    pub fn sample(&self, p: Vec3) -> Vec4 {
        let d = self.dim as usize;
        let df = self.dim as f32;
        let u = p.x.rem_euclid(1.0) * df - 0.5;
        let v = p.y.rem_euclid(1.0) * df - 0.5;
        let w = p.z.rem_euclid(1.0) * df - 0.5;

        let x0 = u.floor() as isize;
        let y0 = v.floor() as isize;
        let z0 = w.floor() as isize;
        let fx = u - x0 as f32;
        let fy = v - y0 as f32;
        let fz = w - z0 as f32;

        let ix0 = x0.rem_euclid(d as isize) as usize;
        let iy0 = y0.rem_euclid(d as isize) as usize;
        let iz0 = z0.rem_euclid(d as isize) as usize;
        let ix1 = (ix0 + 1) % d;
        let iy1 = (iy0 + 1) % d;
        let iz1 = (iz0 + 1) % d;

        let c000 = self.texel(ix0, iy0, iz0);
        let c100 = self.texel(ix1, iy0, iz0);
        let c010 = self.texel(ix0, iy1, iz0);
        let c110 = self.texel(ix1, iy1, iz0);
        let c001 = self.texel(ix0, iy0, iz1);
        let c101 = self.texel(ix1, iy0, iz1);
        let c011 = self.texel(ix0, iy1, iz1);
        let c111 = self.texel(ix1, iy1, iz1);

        let x00 = c000.lerp(c100, fx);
        let x10 = c010.lerp(c110, fx);
        let x01 = c001.lerp(c101, fx);
        let x11 = c011.lerp(c111, fx);
        let y0v = x00.lerp(x10, fy);
        let y1v = x01.lerp(x11, fy);
        y0v.lerp(y1v, fz)
    }

    #[inline]
    fn texel(&self, x: usize, y: usize, z: usize) -> Vec4 {
        let d = self.dim as usize;
        let off = ((z * d + y) * d + x) * 4;
        let inv = 1.0 / 255.0;
        Vec4::new(
            self.data[off] as f32 * inv,
            self.data[off + 1] as f32 * inv,
            self.data[off + 2] as f32 * inv,
            self.data[off + 3] as f32 * inv,
        )
    }

    /// Upload this volume as a linear-repeating 3D `Rgba8Unorm` texture.
    pub fn upload_gpu(
        &self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
    ) -> (wgpu::Texture, wgpu::TextureView, wgpu::Sampler) {
        let size = wgpu::Extent3d {
            width: self.dim,
            height: self.dim,
            depth_or_array_layers: self.dim,
        };
        let texture = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("film pt noise3d"),
            size,
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D3,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &self.data,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(self.dim * 4),
                rows_per_image: Some(self.dim),
            },
            size,
        );
        let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("film pt noise3d sampler"),
            address_mode_u: wgpu::AddressMode::Repeat,
            address_mode_v: wgpu::AddressMode::Repeat,
            address_mode_w: wgpu::AddressMode::Repeat,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::MipmapFilterMode::Nearest,
            ..Default::default()
        });
        (texture, view, sampler)
    }
}

#[inline]
fn to_u8(x: f32) -> u8 {
    (x.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
}

#[inline]
fn hash_lattice(x: u32, y: u32, z: u32, seed: u32) -> u32 {
    let mut h = x.wrapping_mul(374_761_393);
    h = h.wrapping_add(y.wrapping_mul(668_265_263));
    h = h.wrapping_add(z.wrapping_mul(2_147_483_647));
    h = h.wrapping_add(seed.wrapping_mul(1_274_126_177));
    h = (h ^ (h >> 13)).wrapping_mul(1_274_126_177);
    h ^ (h >> 16)
}

#[inline]
fn grad_dot(ix: u32, iy: u32, iz: u32, seed: u32, fx: f32, fy: f32, fz: f32) -> f32 {
    let h = hash_lattice(ix, iy, iz, seed) & 15;
    let u = if h < 8 { fx } else { fy };
    let v = if h < 4 {
        fy
    } else if h == 12 || h == 14 {
        fx
    } else {
        fz
    };
    let su = if (h & 1) == 0 { u } else { -u };
    let sv = if (h & 2) == 0 { v } else { -v };
    su + sv
}

#[inline]
fn fade(t: f32) -> f32 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

fn perlin_tile(p: Vec3, period: u32, seed: u32) -> f32 {
    let pf = period as f32;
    let x = p.x * pf;
    let y = p.y * pf;
    let z = p.z * pf;

    let ix0 = (x.floor() as i32).rem_euclid(period as i32) as u32;
    let iy0 = (y.floor() as i32).rem_euclid(period as i32) as u32;
    let iz0 = (z.floor() as i32).rem_euclid(period as i32) as u32;
    let ix1 = (ix0 + 1) % period;
    let iy1 = (iy0 + 1) % period;
    let iz1 = (iz0 + 1) % period;

    let fx = x - x.floor();
    let fy = y - y.floor();
    let fz = z - z.floor();
    let u = fade(fx);
    let v = fade(fy);
    let w = fade(fz);

    let g000 = grad_dot(ix0, iy0, iz0, seed, fx, fy, fz);
    let g100 = grad_dot(ix1, iy0, iz0, seed, fx - 1.0, fy, fz);
    let g010 = grad_dot(ix0, iy1, iz0, seed, fx, fy - 1.0, fz);
    let g110 = grad_dot(ix1, iy1, iz0, seed, fx - 1.0, fy - 1.0, fz);
    let g001 = grad_dot(ix0, iy0, iz1, seed, fx, fy, fz - 1.0);
    let g101 = grad_dot(ix1, iy0, iz1, seed, fx - 1.0, fy, fz - 1.0);
    let g011 = grad_dot(ix0, iy1, iz1, seed, fx, fy - 1.0, fz - 1.0);
    let g111 = grad_dot(ix1, iy1, iz1, seed, fx - 1.0, fy - 1.0, fz - 1.0);

    let x00 = g000 + (g100 - g000) * u;
    let x10 = g010 + (g110 - g010) * u;
    let x01 = g001 + (g101 - g001) * u;
    let x11 = g011 + (g111 - g011) * u;
    let y0 = x00 + (x10 - x00) * v;
    let y1 = x01 + (x11 - x01) * v;
    0.5 + 0.5 * (y0 + (y1 - y0) * w)
}

fn worley_tile(p: Vec3, period: u32, seed: u32) -> f32 {
    let pf = period as f32;
    let scaled = p * pf;
    let cx = scaled.x.floor() as i32;
    let cy = scaled.y.floor() as i32;
    let cz = scaled.z.floor() as i32;
    let pi = period as i32;

    let mut min_d2 = 9.0f32;
    for dz in -1..=1 {
        let wz = (cz + dz).rem_euclid(pi) as u32;
        for dy in -1..=1 {
            let wy = (cy + dy).rem_euclid(pi) as u32;
            for dx in -1..=1 {
                let wx = (cx + dx).rem_euclid(pi) as u32;
                let h = hash_lattice(wx, wy, wz, seed);
                let jx = (h & 1023) as f32 * (1.0 / 1024.0);
                let jy = ((h >> 10) & 1023) as f32 * (1.0 / 1024.0);
                let jz = ((h >> 20) & 1023) as f32 * (1.0 / 1024.0);
                let fx = (cx + dx) as f32 + jx - scaled.x;
                let fy = (cy + dy) as f32 + jy - scaled.y;
                let fz = (cz + dz) as f32 + jz - scaled.z;
                let d2 = fx * fx + fy * fy + fz * fz;
                if d2 < min_d2 {
                    min_d2 = d2;
                }
            }
        }
    }
    1.0 - min_d2.sqrt().clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noise_volume_is_periodic_and_varied() {
        let vol = NoiseVolume3D::bake(42);
        assert_eq!(vol.data.len(), NOISE_VOL_DIM.pow(3) * 4);
        let a = vol.sample(Vec3::new(0.13, 0.41, 0.77));
        let b = vol.sample(Vec3::new(1.13, -0.59, 2.77));
        assert!((a - b).abs().max_element() < 1e-4, "wrap mismatch: {a} {b}");
        let mut r_min = 1.0f32;
        let mut r_max = 0.0f32;
        let mut b_min = 1.0f32;
        let mut b_max = 0.0f32;
        for i in 0..32 {
            let s = vol.sample(Vec3::new(i as f32 * 0.17, i as f32 * 0.29, 0.31));
            r_min = r_min.min(s.x);
            r_max = r_max.max(s.x);
            b_min = b_min.min(s.z);
            b_max = b_max.max(s.z);
        }
        assert!(r_max - r_min > 0.2, "perlin fbm flat: {r_min}..{r_max}");
        assert!(b_max - b_min > 0.25, "worley flat: {b_min}..{b_max}");
    }
}
