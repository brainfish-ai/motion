//! Skin (`materials.<id>.skin`): its uniform table, the scattering lookup
//! table and the pore tile shared by every skin material, and the blend
//! shape weights that drive wrinkles and the mouth's opening each frame.
//! The shading is in `shaders/skin_shading.wgsl`, behind the `skin` marker
//! of mesh.wgsl. Eye, tear and hair materials keep their parameters in the
//! same table (one row per material, tagged by kind), read by `eye.wgsl`
//! and `hair.wgsl`. Native only (the `face` feature).

use bytemuck::{Pod, Zeroable};
use motion_sdk_spec::{
    CatchlightShape, EyeMaterial, HairFlow, HairMaterial, Material, SkinMaterial, TearFilm,
    TextureMap,
};
use std::sync::OnceLock;

use crate::mesh_pass::MAX_MATERIALS;

/// One skin material in the shader's table (`SkinParams` in skin_shading.wgsl).
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Pod, Zeroable)]
pub(crate) struct SkinRaw {
    a: [f32; 4],
    b: [f32; 4],
    c: [f32; 4],
    d: [f32; 4],
    e: [f32; 4],
    f: [f32; 4],
    /// This frame: brow, squint, smile (times `strength`), open.
    g: [f32; 4],
    /// Oil lobe roughness (0: a third of the broad one), oil mask drive,
    /// thin transmission, kind (`KIND_*`).
    h: [f32; 4],
}

/// More of a material's face parameters (`SkinExtra` in skin_shading.wgsl),
/// in a second table: the first is a full uniform binding. All zero means
/// off, so materials without the newer fields shade as before.
#[repr(C)]
#[derive(Debug, Clone, Copy, Default, PartialEq, Pod, Zeroable)]
pub(crate) struct SkinExtra {
    /// Skin: cavity grazing-light block, specular lost, ambient lost,
    /// shadow offset scale. Eye: coat roughness, catchlight shape (1
    /// round, 2 rect), light extent (width, height; metres). Hair:
    /// roughness jitter, multiple scatter, root occlusion, root fade.
    i: [f32; 4],
    /// Skin: cavity map slot, zones map slot, cavity occlusion level,
    /// back scatter. Eye: sclera scatter, radius (mm), lash shade, lash
    /// band width (eyeball heights).
    j: [f32; 4],
    /// Skin: oil weight in the T-zone, nose tip, lower lids; teeth
    /// scatter. Eye: sclera tint.
    k: [f32; 4],
    /// Skin: mucosa roughness (0 none), mouth aperture darkening, edge
    /// translucency, warm occlusion.
    l: [f32; 4],
    /// Skin: micro detail strength, its tiles per UV, crosshatch depth,
    /// crosshatch lines per UV.
    m: [f32; 4],
}

impl SkinExtra {
    fn eye(e: &EyeMaterial, legacy: bool) -> Self {
        let c = &e.cornea;
        let [w, h] = c.light_extent.map_or([0.0; 2], |[w, h]| {
            [w.clamp(0.01, 10.0), h.clamp(0.01, 10.0)]
        });
        let shape = match c.catchlight_shape {
            None => 0.0,
            Some(CatchlightShape::Round) => 1.0,
            Some(CatchlightShape::Rect) => 2.0,
        };
        let (scatter, radius, tint) = e.sclera.map_or((0.0, 0.5, [1.0; 4]), |s| {
            (
                s.scatter.clamp(0.0, 1.0),
                s.radius.clamp(0.05, 5.0),
                crate::working(s.color, legacy),
            )
        });
        Self {
            i: [
                c.coat_roughness.map_or(0.0, |r| r.clamp(0.005, 0.1)),
                shape,
                w,
                h,
            ],
            j: [
                scatter,
                radius,
                e.lid.lash.clamp(0.0, 0.8),
                eye_lash_width(e.lid.lash_distance),
            ],
            k: [tint[0], tint[1], tint[2], 0.0],
            ..Self::zeroed()
        }
    }

    fn hair(h: &HairMaterial) -> Self {
        Self {
            i: [
                h.roughness_jitter.clamp(0.0, 0.5),
                h.multiple_scatter.clamp(0.0, 2.0),
                h.root_occlusion.clamp(0.0, 1.0),
                h.root_fade.clamp(0.01, 1.0),
            ],
            ..Self::zeroed()
        }
    }

    fn skin(s: &SkinMaterial, cavity_slot: f32, zones_slot: f32) -> Self {
        let cav = s.cavity.as_ref();
        let on = cav.is_some_and(|c| cavity_slot >= 0.0 || c.from_occlusion > 0.0);
        let z = s.zones.as_ref().filter(|_| zones_slot >= 0.0);
        let (t_zone, nose, lids) = z.map_or((1.0, 1.0, 1.0), |z| {
            (
                z.t_zone.clamp(0.0, 4.0),
                z.nose_tip.clamp(0.0, 4.0),
                z.lower_lids.clamp(0.0, 4.0),
            )
        });
        Self {
            i: cav.filter(|_| on).map_or([0.0; 4], |c| {
                [
                    c.rim.clamp(0.0, 1.0),
                    c.specular.clamp(0.0, 1.0),
                    c.ambient.clamp(0.0, 1.0),
                    c.shadow_offset.clamp(0.0, 1.0),
                ]
            }),
            j: [
                if on { cavity_slot } else { -1.0 },
                if z.is_some() { zones_slot } else { -1.0 },
                cav.filter(|_| on)
                    .map_or(0.0, |c| c.from_occlusion.clamp(0.0, 1.0)),
                s.back_scatter.clamp(0.0, 1.0),
            ],
            k: [t_zone, nose, lids, s.mouth.teeth_scatter.clamp(0.0, 1.0)],
            l: [
                s.mouth.mucosa_roughness.map_or(0.0, |r| r.clamp(0.05, 0.6)),
                s.mouth.aperture.clamp(0.0, 1.0),
                s.edge_translucency.clamp(0.0, 1.0),
                s.warm_occlusion.clamp(0.0, 1.0),
            ],
            m: s.micro.map_or([0.0; 4], |m| {
                [
                    m.strength.clamp(0.0, 2.0),
                    m.scale.clamp(1.0, 1000.0),
                    m.hatch.clamp(0.0, 1.0),
                    m.hatch_scale.clamp(10.0, 10000.0),
                ]
            }),
        }
    }

    /// Whether a skin row turns on any of the newer paths.
    #[cfg(test)]
    fn skin_neutral(&self) -> bool {
        self.i == [0.0; 4]
            && self.j[0] < 0.0
            && self.j[1] < 0.0
            && self.j[2] == 0.0
            && self.j[3] == 0.0
            && self.k == [1.0, 1.0, 1.0, 0.0]
            && self.l == [0.0; 4]
            && self.m == [0.0; 4]
    }
}

/// Width of the lash shadow band in eyeball heights (-1..1 is the whole
/// eyeball, about 24 mm) for lashes `mm` off the surface: the penumbra
/// grows with the distance, and never closes to a hard line.
pub(crate) fn eye_lash_width(mm: f32) -> f32 {
    (0.04 + mm.clamp(0.1, 10.0) / 12.0).min(0.9)
}

/// Row kinds (`h.w`): skin (or nothing), eye, tear film, hair.
pub(crate) const KIND_EYE: u32 = 1;
pub(crate) const KIND_TEAR: u32 = 2;
pub(crate) const KIND_HAIR: u32 = 3;

impl SkinRaw {
    pub(crate) fn on(&self) -> bool {
        self.a[1] > 0.0 && self.kind() == 0
    }

    pub(crate) fn kind(&self) -> u32 {
        (self.h[3] + 0.5) as u32
    }

    fn tagged(kind: u32, rows: [[f32; 4]; 4]) -> Self {
        let [a, b, c, d] = rows;
        Self {
            a,
            b,
            c,
            d,
            h: [0.0, 0.0, 0.0, kind as f32],
            ..Self::zeroed()
        }
    }

    fn eye(e: &EyeMaterial) -> Self {
        let (i, c, l) = (&e.iris, &e.cornea, &e.lid);
        Self::tagged(
            KIND_EYE,
            [
                [
                    i.center[0],
                    i.center[1],
                    i.radius.max(0.01),
                    i.depth.max(0.0),
                ],
                [
                    i.concavity.clamp(0.0, 1.0),
                    i.limbus.clamp(0.0, 0.5),
                    i.limbus_darkness.clamp(0.0, 1.0),
                    c.bulge.clamp(0.0, 1.0),
                ],
                [
                    c.ior.max(1.0),
                    c.roughness.clamp(0.01, 0.5),
                    c.light_size.clamp(0.0, 1.0),
                    0.0,
                ],
                [
                    l.occlusion.clamp(0.0, 0.8),
                    l.from,
                    l.to.max(l.from + 0.01),
                    l.lower.clamp(0.0, 0.8),
                ],
            ],
        )
    }

    fn tear(t: &TearFilm) -> Self {
        Self::tagged(
            KIND_TEAR,
            [
                [
                    t.roughness.clamp(0.01, 0.5),
                    t.f0.clamp(0.0, 0.2),
                    t.fade.clamp(0.0, 0.5),
                    0.0,
                ],
                [0.0; 4],
                [0.0; 4],
                [0.0; 4],
            ],
        )
    }

    fn hair(h: &HairMaterial, legacy: bool) -> Self {
        let dye = crate::working(h.dye, legacy);
        let rough = h.roughness.clamp(0.05, 1.0);
        let melanin = h.melanin.clamp(0.0, 1.0);
        let mut raw = Self::tagged(
            KIND_HAIR,
            [
                [
                    melanin,
                    h.redness.clamp(0.0, 1.0),
                    rough,
                    h.secondary_roughness
                        .unwrap_or(rough * 2.0)
                        .clamp(0.05, 1.0),
                ],
                [dye[0], dye[1], dye[2], h.radial_roughness.clamp(0.1, 1.0)],
                [
                    h.shift.clamp(-15.0, 15.0).to_radians(),
                    h.ior.max(1.0),
                    h.tip_melanin.unwrap_or(melanin).clamp(0.0, 1.0),
                    h.tip_roughness.unwrap_or(rough).clamp(0.05, 1.0),
                ],
                [
                    h.jitter.clamp(0.0, 0.5),
                    h.scatter.clamp(0.0, 2.0),
                    h.self_shadow.clamp(0.0, 2.0),
                    h.min_width.clamp(0.25, 4.0),
                ],
            ],
        );
        raw.e[0] = f32::from(u8::from(h.flow == HairFlow::V));
        raw
    }
}

/// Lookup table size: `n·l` across, curvature down.
pub(crate) const LUT_W: u32 = 128;
pub(crate) const LUT_H: u32 = 32;
/// Pore tile edge (texels); it holds `PORES` by `PORES` pores.
pub(crate) const TILE: u32 = 256;
pub(crate) const PORES: u32 = 32;

/// Blend shapes and weights for one driven value.
type Shapes = Vec<(String, f32)>;

/// A skin material's blend-shape drives: brow, squint, smile and open.
struct Drive {
    material: u32,
    groups: [Shapes; 4],
    strength: f32,
}

pub(crate) struct Skins {
    buf: wgpu::Buffer,
    extra_buf: wgpu::Buffer,
    lut: wgpu::TextureView,
    pores: wgpu::TextureView,
    params: Vec<SkinRaw>,
    extra: Vec<SkinExtra>,
    drives: Vec<Drive>,
}

pub(crate) fn layout_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    let ty = if binding == 11 || binding == 14 {
        wgpu::BindingType::Buffer {
            ty: wgpu::BufferBindingType::Uniform,
            has_dynamic_offset: false,
            min_binding_size: None,
        }
    } else {
        wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        }
    };
    // Strands read their material's narrowest width in the vertex stage.
    let visibility = if binding == 11 {
        wgpu::ShaderStages::VERTEX_FRAGMENT
    } else {
        wgpu::ShaderStages::FRAGMENT
    };
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility,
        ty,
        count: None,
    }
}

impl Skins {
    pub(crate) fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("skins"),
            size: (MAX_MATERIALS * std::mem::size_of::<SkinRaw>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let extra_buf = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("skins-extra"),
            size: (MAX_MATERIALS * std::mem::size_of::<SkinExtra>()) as u64,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let lut = texture(device, queue, "skin-lut", (LUT_W, LUT_H), &[lut()]);
        let pores = texture(device, queue, "skin-pores", (TILE, TILE), pore_mips());
        Self {
            buf,
            extra_buf,
            lut,
            pores,
            params: Vec::with_capacity(MAX_MATERIALS),
            extra: Vec::with_capacity(MAX_MATERIALS),
            drives: Vec::new(),
        }
    }

    pub(crate) fn entry(&self, binding: u32) -> wgpu::BindGroupEntry<'_> {
        let resource = match binding {
            11 => self.buf.as_entire_binding(),
            14 => self.extra_buf.as_entire_binding(),
            12 => wgpu::BindingResource::TextureView(&self.lut),
            _ => wgpu::BindingResource::TextureView(&self.pores),
        };
        wgpu::BindGroupEntry { binding, resource }
    }

    pub(crate) fn clear(&mut self) {
        self.params.clear();
        self.extra.clear();
        self.drives.clear();
    }

    /// The next material's row: its hair, eye, tear or skin, in that order
    /// (none when the material is not `lit`, physically based shading).
    /// `slot` resolves a data map to its texture slot.
    pub(crate) fn push(
        &mut self,
        m: &Material,
        lit: bool,
        mut slot: impl FnMut(&Option<TextureMap>, bool) -> (f32, bool),
        legacy: bool,
    ) {
        let index = self.params.len() as u32;
        let layer = match (&m.hair, &m.eye, &m.tear) {
            _ if !lit => Some((SkinRaw::zeroed(), SkinExtra::zeroed())),
            (Some(h), _, _) => Some((SkinRaw::hair(h, legacy), SkinExtra::hair(h))),
            (_, Some(e), _) => Some((SkinRaw::eye(e), SkinExtra::eye(e, legacy))),
            (_, _, Some(t)) => Some((SkinRaw::tear(t), SkinExtra::zeroed())),
            _ => None,
        };
        let skin: Option<&SkinMaterial> = m.skin.as_ref();
        let (Some(s), None) = (skin, layer) else {
            let (raw, extra) = layer.unwrap_or_else(Zeroable::zeroed);
            self.params.push(raw);
            self.extra.push(extra);
            return;
        };
        let w = s.wrinkles.as_ref();
        let mut map = |m: Option<&TextureMap>| slot(&m.cloned(), true).0;
        let slots = [
            map(s.regions.as_ref()),
            map(s.shape.as_ref()),
            map(w.and_then(|w| w.map.as_ref())),
            map(w.and_then(|w| w.mask.as_ref())),
        ];
        self.extra.push(SkinExtra::skin(
            s,
            map(s.cavity.as_ref().and_then(|c| c.map.as_ref())),
            map(s.zones.as_ref().and_then(|z| z.map.as_ref())),
        ));
        let c = crate::working(s.color, legacy);
        self.params.push(SkinRaw {
            a: [
                s.scatter.clamp(0.0, 1.0),
                s.radius.max(0.01),
                s.translucency.clamp(0.0, 1.0),
                s.thickness.max(0.1),
            ],
            b: [c[0], c[1], c[2], s.pores.strength.max(0.0)],
            c: [
                s.pores.scale.max(0.0),
                s.oil,
                s.matte,
                s.gloss.clamp(0.0, 1.0),
            ],
            d: [
                s.lips.roughness.clamp(0.03, 1.0),
                s.lips.wet.clamp(0.0, 1.0),
                s.lips.creases.clamp(0.0, 1.0),
                s.lips.edge.clamp(0.0, 1.0),
            ],
            e: [
                s.lips.crease_scale.max(0.0),
                s.lips.angle.to_radians(),
                s.mouth.depth.max(0.0),
                s.mouth.enamel.clamp(0.0, 1.0),
            ],
            f: slots,
            g: [0.0; 4],
            h: [
                s.gloss_roughness.map_or(0.0, |r| r.clamp(0.05, 0.6)),
                s.gloss_mask.clamp(0.0, 1.0),
                s.thin_transmission.clamp(0.0, 1.0),
                0.0,
            ],
        });
        let list = |m: &std::collections::BTreeMap<String, f32>| -> Shapes {
            m.iter().map(|(k, v)| (k.clone(), *v)).collect()
        };
        let none = Default::default;
        let groups = [
            w.map_or_else(none, |w| list(&w.brow)),
            w.map_or_else(none, |w| list(&w.squint)),
            w.map_or_else(none, |w| list(&w.smile)),
            list(&s.mouth.open),
        ];
        if groups.iter().any(|g| !g.is_empty()) {
            self.drives.push(Drive {
                material: index,
                groups,
                strength: w.map_or(0.0, |w| w.strength),
            });
        }
    }

    pub(crate) fn on(&self, material: u32) -> bool {
        self.params.get(material as usize).is_some_and(SkinRaw::on)
    }

    /// The material's row kind (`KIND_*`; 0 skin or nothing).
    pub(crate) fn kind(&self, material: u32) -> u32 {
        self.params.get(material as usize).map_or(0, SkinRaw::kind)
    }

    pub(crate) fn write(&self, queue: &wgpu::Queue) {
        if !self.params.is_empty() {
            queue.write_buffer(&self.buf, 0, bytemuck::cast_slice(&self.params));
            queue.write_buffer(&self.extra_buf, 0, bytemuck::cast_slice(&self.extra));
        }
    }

    /// Start a frame's drives: nothing driven yet.
    pub(crate) fn begin(&mut self) {
        for d in &self.drives {
            self.params[d.material as usize].g = [0.0; 4];
        }
    }

    /// Drive the skin materials `items` (mesh, material) draw `mesh` with
    /// from its blend shape weights: the strongest of the meshes sharing a
    /// material.
    pub(crate) fn drive(
        &mut self,
        mesh: u32,
        items: impl Iterator<Item = (u32, u32)>,
        weight: &dyn Fn(&str, usize) -> Option<f32>,
    ) {
        if self.drives.is_empty() {
            return;
        }
        for (m, material) in items {
            if m != mesh {
                continue;
            }
            for d in self.drives.iter().filter(|d| d.material == material) {
                let g = &mut self.params[material as usize].g;
                for (k, shapes) in d.groups.iter().enumerate() {
                    let sum: f32 = shapes
                        .iter()
                        .map(|(n, w)| weight(n, usize::MAX).unwrap_or(0.0) * w)
                        .sum();
                    let v = if k == 3 {
                        sum.clamp(0.0, 1.0)
                    } else {
                        (sum * d.strength).clamp(0.0, 2.0)
                    };
                    g[k] = g[k].max(v);
                }
            }
        }
    }

    /// This frame's drive weights.
    pub(crate) fn upload(&self, queue: &wgpu::Queue) {
        for d in &self.drives {
            let at = d.material as usize * std::mem::size_of::<SkinRaw>()
                + std::mem::offset_of!(SkinRaw, g);
            let g = &self.params[d.material as usize].g;
            queue.write_buffer(&self.buf, at as u64, bytemuck::cast_slice(g));
        }
    }
}

fn texture(
    device: &wgpu::Device,
    queue: &wgpu::Queue,
    label: &str,
    (w, h): (u32, u32),
    mips: &[Vec<u8>],
) -> wgpu::TextureView {
    let t = device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: mips.len() as u32,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    for (level, px) in mips.iter().enumerate() {
        let (lw, lh) = ((w >> level).max(1), (h >> level).max(1));
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &t,
                mip_level: level as u32,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            px,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(lw * 4),
                rows_per_image: Some(lh),
            },
            wgpu::Extent3d {
                width: lw,
                height: lh,
                depth_or_array_layers: 1,
            },
        );
    }
    t.create_view(&Default::default())
}

/// A sum-of-Gaussians diffusion profile for skin: variances in mm² and
/// the red, green and blue weights of each.
const PROFILE: [(f32, [f32; 3]); 6] = [
    (0.0064, [0.233, 0.455, 0.649]),
    (0.0484, [0.100, 0.336, 0.344]),
    (0.187, [0.118, 0.198, 0.0]),
    (0.567, [0.113, 0.007, 0.007]),
    (1.99, [0.358, 0.004, 0.0]),
    (7.41, [0.078, 0.0, 0.0]),
];

/// Curvature (1/mm, times `radius`) of a lookup table row's centre.
pub(crate) fn lut_curvature(row: u32) -> f32 {
    let v = (row as f32 + 0.5) / LUT_H as f32;
    v * v
}

/// Light on a sphere of radius `r` mm scattered by the profile: for each
/// of red, green and blue, the diffuse response at `cos_theta` between the
/// normal and the light (Lambert's `max(cos, 0)` as `r` grows).
pub(crate) fn scattered(cos_theta: f32, r: f32) -> [f32; 3] {
    let theta = cos_theta.clamp(-1.0, 1.0).acos();
    let mut num = [0.0f64; 3];
    let mut den = [0.0f64; 3];
    for (var, w) in PROFILE {
        let sigma = var.sqrt();
        // Arc angle out to four standard deviations of this Gaussian.
        let reach = (4.0 * sigma / (2.0 * r)).min(1.0);
        let half = (2.0 * reach.asin()).min(std::f32::consts::PI) as f64;
        const N: usize = 96;
        let dx = 2.0 * half / N as f64;
        let (mut lit, mut all) = (0.0f64, 0.0f64);
        for k in 0..N {
            let x = -half + (k as f64 + 0.5) * dx;
            let d = 2.0 * r as f64 * (x * 0.5).sin();
            let g = (-d * d / (2.0 * var as f64)).exp() / (2.0 * std::f64::consts::PI * var as f64);
            lit += (theta as f64 + x).cos().max(0.0) * g * dx;
            all += g * dx;
        }
        for c in 0..3 {
            num[c] += w[c] as f64 * lit;
            den[c] += w[c] as f64 * all;
        }
    }
    std::array::from_fn(|c| (num[c] / den[c].max(1e-30)) as f32)
}

/// The pre-integrated lookup table, square roots in RGBA8 (more precision
/// near the terminator, where it matters).
pub(crate) fn lut() -> Vec<u8> {
    static LUT: OnceLock<Vec<u8>> = OnceLock::new();
    LUT.get_or_init(|| {
        let mut px = Vec::with_capacity((LUT_W * LUT_H * 4) as usize);
        for y in 0..LUT_H {
            let r = 1.0 / lut_curvature(y);
            for x in 0..LUT_W {
                let nl = (x as f32 + 0.5) / LUT_W as f32 * 2.0 - 1.0;
                let d = scattered(nl, r);
                for c in d {
                    px.push((c.clamp(0.0, 1.0).sqrt() * 255.0).round() as u8);
                }
                px.push(255);
            }
        }
        px
    })
    .clone()
}

fn hash(mut x: u32) -> u32 {
    x ^= x >> 16;
    x = x.wrapping_mul(0x7feb_352d);
    x ^= x >> 15;
    x = x.wrapping_mul(0x846c_a68b);
    x ^ (x >> 16)
}

fn rand(seed: u32, k: u32) -> f32 {
    (hash(seed.wrapping_mul(0x9e37_79b9) ^ hash(k)) >> 8) as f32 / (1u32 << 24) as f32
}

/// The pore tile's height field (texel units, tiling): jittered round
/// pores, a few fine lines, and a faint grain.
pub(crate) fn pore_heights() -> Vec<f32> {
    let n = TILE as usize;
    let cell = (TILE / PORES) as f32;
    let mut h = vec![0.0f32; n * n];
    for cy in 0..PORES {
        for cx in 0..PORES {
            let id = cy * PORES + cx;
            let px = (cx as f32 + 0.2 + 0.6 * rand(id, 1)) * cell;
            let py = (cy as f32 + 0.2 + 0.6 * rand(id, 2)) * cell;
            let radius = cell * (0.16 + 0.14 * rand(id, 3));
            let depth = radius * (0.45 + 0.35 * rand(id, 4));
            let reach = (radius * 3.0).ceil() as i32;
            for dy in -reach..=reach {
                for dx in -reach..=reach {
                    let x = (px.floor() as i32 + dx).rem_euclid(n as i32) as usize;
                    let y = (py.floor() as i32 + dy).rem_euclid(n as i32) as usize;
                    let ox = px.floor() + dx as f32 + 0.5 - px;
                    let oy = py.floor() + dy as f32 + 0.5 - py;
                    let q = (ox * ox + oy * oy) / (radius * radius);
                    h[y * n + x] -= depth * (-q).exp();
                }
            }
        }
    }
    // Fine lines: shallow creases along a few directions, wrapping with the
    // tile (whole periods along each axis).
    for k in 0..6u32 {
        let (a, b) = (
            1 + (rand(k, 11) * 3.0) as i32,
            (rand(k, 12) * 7.0) as i32 - 3,
        );
        let depth = 0.35 + 0.3 * rand(k, 13);
        let phase = rand(k, 14);
        for y in 0..n {
            for x in 0..n {
                let t = (a as f32 * x as f32 + b as f32 * y as f32) / n as f32 + phase;
                let f = t - t.floor() - 0.5;
                let along = (b as f32 * x as f32 - a as f32 * y as f32) / n as f32;
                let fade = 0.5 + 0.5 * (std::f32::consts::TAU * (along * 3.0 + rand(k, 15))).sin();
                h[y * n + x] -= depth * fade * (-f * f * 4000.0).exp();
            }
        }
    }
    for (i, v) in h.iter_mut().enumerate() {
        *v += 0.06 * (rand(i as u32, 21) - 0.5);
    }
    h
}

/// The pore tile with its mips: slopes (red, green; ×0.5 + 0.5), height
/// (blue) and the mean squared slope over two (alpha), so a mip's slope
/// variance survives filtering and turns into roughness.
pub(crate) fn pore_mips() -> &'static [Vec<u8>] {
    static MIPS: OnceLock<Vec<Vec<u8>>> = OnceLock::new();
    MIPS.get_or_init(|| {
        let n = TILE as usize;
        let h = pore_heights();
        let at = |x: usize, y: usize| h[(y % n) * n + (x % n)];
        let (lo, hi) = h
            .iter()
            .fold((f32::MAX, f32::MIN), |(a, b), &v| (a.min(v), b.max(v)));
        // Slopes, then the moments each mip averages: slope x, slope y,
        // height, squared slope.
        let mut level: Vec<[f32; 4]> = (0..n * n)
            .map(|i| {
                let (x, y) = (i % n, i / n);
                let sx = 0.5 * (at(x + 1, y) - at(x + n - 1, y));
                let sy = 0.5 * (at(x, y + 1) - at(x, y + n - 1));
                let (sx, sy) = (sx.clamp(-1.0, 1.0), sy.clamp(-1.0, 1.0));
                let height = (h[i] - lo) / (hi - lo).max(1e-6);
                [sx, sy, height, (sx * sx + sy * sy) * 0.5]
            })
            .collect();
        let mut out = Vec::new();
        let mut size = n;
        loop {
            out.push(
                level
                    .iter()
                    .flat_map(|m| {
                        [m[0] * 0.5 + 0.5, m[1] * 0.5 + 0.5, m[2], m[3]]
                            .map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8)
                    })
                    .collect(),
            );
            if size == 1 {
                break;
            }
            let half = size / 2;
            level = (0..half * half)
                .map(|i| {
                    let (x, y) = (i % half * 2, i / half * 2);
                    let s = [(x, y), (x + 1, y), (x, y + 1), (x + 1, y + 1)];
                    std::array::from_fn(|c| {
                        s.iter().map(|&(a, b)| level[b * size + a][c]).sum::<f32>() / 4.0
                    })
                })
                .collect();
            size = half;
        }
        out
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn flat_skin_scatters_like_lambert() {
        for nl in [-0.5f32, 0.0, 0.3, 0.7, 1.0] {
            let d = scattered(nl, 1e4);
            for c in d {
                assert!((c - nl.max(0.0)).abs() < 0.01, "{nl}: {d:?}");
            }
        }
    }

    #[test]
    fn red_reaches_past_the_terminator() {
        // A 2 mm curve (an ear's rim) at the terminator.
        let d = scattered(0.0, 2.0);
        assert!(d[0] > d[1] && d[1] > d[2], "{d:?}");
        assert!(d[0] > 0.04, "{d:?}");
        // Behind it light falls off, red last.
        let back = scattered(-0.2, 2.0);
        assert!(back[0] > back[1] * 5.0 && back[0] < d[0], "{back:?}");
        // Facing the light, scattering takes a little away.
        let lit = scattered(1.0, 2.0);
        assert!(lit[0] < 1.0 && lit[0] > 0.9, "{lit:?}");
        // A gentle curve is nearly Lambert.
        assert!(scattered(0.0, 50.0)[0] < 0.003);
    }

    #[test]
    fn lut_rows_soften_with_curvature() {
        let px = lut();
        assert_eq!(px.len(), (LUT_W * LUT_H * 4) as usize);
        let at = |x: u32, y: u32| px[((y * LUT_W + x) * 4) as usize];
        let edge = LUT_W / 2;
        // Red at the terminator grows with curvature.
        assert!(at(edge, LUT_H - 1) > at(edge, 0));
        // Every row rises from shadow to light.
        for y in 0..LUT_H {
            for x in 1..LUT_W {
                assert!(at(x, y) + 1 >= at(x - 1, y), "row {y} at {x}");
            }
        }
    }

    #[test]
    fn pore_tile_is_dimpled_and_its_mips_keep_the_variance() {
        let mips = pore_mips();
        assert_eq!(mips.len(), 9);
        assert_eq!(mips[0].len(), (TILE * TILE * 4) as usize);
        let mean = |px: &[u8], c: usize| {
            px.chunks(4).map(|t| t[c] as f32 / 255.0).sum::<f32>() / (px.len() / 4) as f32
        };
        // Slopes average to zero over the tile; their square does not.
        let top = mips.last().unwrap();
        assert!((top[0] as f32 / 255.0 - 0.5).abs() < 0.02);
        assert!((top[1] as f32 / 255.0 - 0.5).abs() < 0.02);
        assert!(top[3] as f32 / 255.0 > 0.01);
        assert!((mean(&mips[0], 3) - top[3] as f32 / 255.0).abs() < 0.01);
        // Pores are pits: most of the tile sits high.
        assert!(mean(&mips[0], 2) > 0.6);
    }

    #[test]
    fn only_skin_shaders_carry_the_skin_code() {
        use crate::mesh_pass::{feature, mesh_source, specialized};
        let src = mesh_source();
        let skin = specialized(&src, feature::SKIN | feature::PBRMAPS);
        assert!(skin.contains("var sk=skin_in(") && skin.contains("fn skin_detail("));
        assert!(skin.contains("@group(0)@binding(11)var<uniform>skins:Skins;"));
        let plain = specialized(&src, feature::PBRMAPS);
        assert!(!plain.contains("skin"), "skin code in a plain variant");
        for name in ["fn hair_shade(", "fn eye_shade(", "fn soft_out("] {
            assert!(!plain.contains(name) && !skin.contains(name), "{name}");
        }
        let hair = specialized(&src, feature::HAIR | feature::COVERAGE | feature::SKIN);
        assert!(hair.contains("fn hair_shade(") && hair.contains("fn soft_out("));
        let eye = specialized(&src, feature::EYE | feature::SKIN);
        assert!(eye.contains("fn eye_shade(") && !eye.contains("fn hair_shade("));
    }

    #[test]
    fn the_table_fits_one_uniform_binding() {
        // WebGPU's (and wgpu's default) cap on a uniform binding.
        assert!(std::mem::size_of::<SkinRaw>() * MAX_MATERIALS <= 16384);
        assert!(std::mem::size_of::<SkinExtra>() * MAX_MATERIALS <= 16384);
    }

    #[test]
    fn the_extra_table_is_bound_with_the_skin_code_only() {
        use crate::mesh_pass::{feature, mesh_source, specialized};
        let src = mesh_source();
        let decl = "@group(0)@binding(14)var<uniform>skin_extra:SkinExtras;";
        for f in [
            feature::SKIN | feature::PBRMAPS,
            feature::EYE | feature::SKIN,
            feature::HAIR | feature::COVERAGE | feature::SKIN,
        ] {
            let s = specialized(&src, f);
            assert!(s.contains(decl), "{f:b}");
        }
        let skin = specialized(&src, feature::SKIN | feature::PBRMAPS | feature::SHADOW);
        for name in [
            "skin_cavity(",
            "skin_block(",
            "skin_back(",
            "skin_shadow_normal(",
        ] {
            assert!(skin.contains(name), "{name}");
        }
        let plain = specialized(&src, feature::PBRMAPS | feature::SHADOW);
        assert!(!plain.contains("binding(14)") && !plain.contains("skin_x("));
    }

    #[test]
    fn materials_without_the_new_fields_leave_the_extra_rows_off() {
        let s = SkinMaterial::default();
        assert!(SkinExtra::skin(&s, -1.0, -1.0).skin_neutral());
        // A cavity with nothing to find it by, or zones without their map,
        // stay off too.
        let mut s2: SkinMaterial =
            serde_json::from_value(serde_json::json!({"cavity": {}, "zones": {}})).unwrap();
        assert!(SkinExtra::skin(&s2, -1.0, -1.0).skin_neutral());
        s2.cavity.as_mut().unwrap().from_occlusion = 0.35;
        let on = SkinExtra::skin(&s2, -1.0, 4.0);
        assert_eq!(on.i, [1.0, 1.0, 0.6, 0.25]);
        assert_eq!((on.j[0], on.j[1], on.j[2]), (-1.0, 4.0, 0.35));
        assert_eq!(on.k, [1.5, 2.0, 1.3, 0.0]);
        let body: SkinMaterial = serde_json::from_value(serde_json::json!({
            "micro": {"strength": 0.25, "scale": 30},
            "warm_occlusion": 0.6,
            "edge_translucency": 0.4
        }))
        .unwrap();
        let b = SkinExtra::skin(&body, -1.0, -1.0);
        assert_eq!(b.m, [0.25, 30.0, 0.3, 900.0]);
        assert_eq!((b.l[2], b.l[3]), (0.4, 0.6));

        let e = SkinExtra::eye(&EyeMaterial::default(), false);
        assert_eq!(e.i, [0.0; 4], "no coat, shape or extent");
        assert_eq!((e.j[0], e.j[2]), (0.0, 0.0), "no sclera scatter, no lash");
        let full: EyeMaterial = serde_json::from_value(serde_json::json!({
            "cornea": {"coat_roughness": 0.015, "catchlight_shape": "rect", "light_extent": [0.6, 0.9]},
            "lid": {"lash": 0.3, "lash_distance": 3},
            "sclera": {"scatter": 0.6}
        }))
        .unwrap();
        let e = SkinExtra::eye(&full, false);
        assert_eq!(e.i, [0.015, 2.0, 0.6, 0.9]);
        assert_eq!(e.j[0], 0.6);
        assert_eq!(e.j[2], 0.3);
        assert!((e.j[3] - eye_lash_width(3.0)).abs() < 1e-6);
        // The tint is a warm pink: red over green over blue.
        assert!(e.k[0] > e.k[1] && e.k[1] > e.k[2], "{:?}", e.k);

        let h = SkinExtra::hair(&HairMaterial::default());
        assert_eq!(h.i, [0.0, 0.0, 0.0, 0.15]);
    }

    #[test]
    fn lash_shadows_widen_with_distance() {
        assert!(eye_lash_width(1.0) < eye_lash_width(4.0));
        assert!(eye_lash_width(0.0) > 0.0 && eye_lash_width(100.0) <= 0.9);
    }
}
