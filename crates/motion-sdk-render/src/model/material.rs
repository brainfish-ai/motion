//! A glTF file's own materials and images: PBR factors, alpha modes and
//! texture maps as spec [`Material`]s. Their maps name the decoded images
//! in [`Materials::images`] by a generated name (see [`is_own_texture`]),
//! so a scene's textures and fetch list never see them.

use motion_sdk_spec::{Color, Material, TextureMap};
use serde_json::Value;

use super::{arr, floats, index};
use crate::Image;

/// One spec material per glTF material (by index), and the images their
/// maps name.
#[derive(Debug, Clone, Default)]
pub(crate) struct Materials {
    pub materials: Vec<Material>,
    pub images: Vec<(String, Image)>,
}

/// Whether a texture name is one of a model's own images. They start with
/// a NUL, which no scene texture id the loaders fetch would.
pub fn is_own_texture(name: &str) -> bool {
    name.starts_with('\0')
}

/// The material-table name of material `k` of the model loaded from `src`.
pub fn material_name(src: &str, k: usize) -> String {
    format!("\0{src}#{k}")
}

pub(crate) fn read(doc: &Value, buffers: &[Vec<u8>], resolve: super::Resolve<'_>) -> Materials {
    let mut r = Reader {
        doc,
        buffers,
        resolve,
        decoded: Vec::new(),
        keys: Vec::new(),
        out: Materials::default(),
    };
    for m in arr(doc, "materials") {
        let mat = r.material(m);
        r.out.materials.push(mat);
    }
    r.out
}

struct Reader<'a, 'r> {
    doc: &'a Value,
    buffers: &'a [Vec<u8>],
    resolve: super::Resolve<'r>,
    /// Decoded glTF images by index (`None`: missing or not PNG/JPEG).
    decoded: Vec<(usize, Option<Image>)>,
    /// `(glTF image, alpha dropped) -> index into out.images`.
    keys: Vec<(usize, bool, usize)>,
    out: Materials,
}

fn num(v: &Value, default: f32) -> f32 {
    v.as_f64().map_or(default, |x| x as f32)
}

fn unit(v: f32) -> f32 {
    v.clamp(0.0, 1.0)
}

/// glTF factors are linear; spec colours are sRGB.
fn srgb(c: [f32; 3]) -> Color {
    let s = |v: f32| crate::linear_to_srgb(unit(v));
    Color::rgb(s(c[0]), s(c[1]), s(c[2]))
}

impl Reader<'_, '_> {
    fn material(&mut self, m: &Value) -> Material {
        let pbr = &m["pbrMetallicRoughness"];
        let f = floats::<4>(&pbr["baseColorFactor"]).unwrap_or([1.0; 4]);
        let mode = m["alphaMode"].as_str().unwrap_or("OPAQUE");
        let x = &m["extensions"];
        let mut out = Material {
            color: Some(srgb([f[0], f[1], f[2]])),
            metalness: Some(unit(num(&pbr["metallicFactor"], 1.0))),
            roughness: Some(unit(num(&pbr["roughnessFactor"], 1.0))),
            // glTF's F0 is 0.04 unless `KHR_materials_specular` says otherwise.
            specular: Some(unit(num(
                &x["KHR_materials_specular"]["specularFactor"],
                1.0,
            ))),
            double_sided: m["doubleSided"].as_bool().filter(|&d| d),
            ..Default::default()
        };
        match mode {
            "MASK" => {
                out.alpha_cutoff = Some(unit(num(&m["alphaCutoff"], 0.5)));
                out.opacity = (f[3] < 1.0).then_some(unit(f[3]));
            }
            "BLEND" => out.opacity = (f[3] < 1.0).then_some(unit(f[3])),
            _ => {}
        }
        // An opaque material ignores the image's alpha.
        out.map = self.map(&pbr["baseColorTexture"], mode == "OPAQUE");
        out.metallic_roughness_map = self.map(&pbr["metallicRoughnessTexture"], false);
        out.normal_map = self.map(&m["normalTexture"], false);
        if out.normal_map.is_some() {
            let k = num(&m["normalTexture"]["scale"], 1.0);
            out.normal_scale = (k != 1.0).then_some(k.clamp(0.0, 10.0));
        }
        if num(&m["occlusionTexture"]["strength"], 1.0) > 0.0 {
            out.occlusion_map = self.map(&m["occlusionTexture"], false);
        }
        let e = floats::<3>(&m["emissiveFactor"]).unwrap_or([0.0; 3]);
        if e.iter().any(|&v| v > 0.0) {
            out.emissive = Some(srgb(e));
            out.emissive_intensity = Some(
                num(
                    &x["KHR_materials_emissive_strength"]["emissiveStrength"],
                    1.0,
                )
                .clamp(0.0, 100.0),
            );
            out.emissive_map = self.map(&m["emissiveTexture"], false);
        }
        let cc = &x["KHR_materials_clearcoat"];
        if num(&cc["clearcoatFactor"], 0.0) > 0.0 {
            out.clearcoat = Some(unit(num(&cc["clearcoatFactor"], 0.0)));
            out.clearcoat_roughness = Some(unit(num(&cc["clearcoatRoughnessFactor"], 0.0)));
        }
        let tr = num(&x["KHR_materials_transmission"]["transmissionFactor"], 0.0);
        out.transmission = (tr > 0.0).then_some(unit(tr));
        // glTF allows any ior >= 1 (0 is a legacy "no refraction").
        let ior = num(&x["KHR_materials_ior"]["ior"], 0.0);
        out.ior = (ior >= 1.0).then_some(ior.min(3.0));
        let sh = &x["KHR_materials_sheen"];
        let sc = floats::<3>(&sh["sheenColorFactor"]).unwrap_or([0.0; 3]);
        let peak = sc[0].max(sc[1]).max(sc[2]);
        if peak > 0.0 {
            // A strength times a colour: the brightest channel is the strength.
            out.sheen = Some(unit(peak));
            out.sheen_color = Some(srgb(sc.map(|c| c / peak)));
            out.sheen_roughness = Some(unit(num(&sh["sheenRoughnessFactor"], 0.0)));
        }
        if let Some(c) = floats::<3>(&x["KHR_materials_specular"]["specularColorFactor"])
            .filter(|c| c.iter().any(|&v| v != 1.0))
        {
            out.specular_color = Some(srgb(c));
        }
        let ir = num(&x["KHR_materials_iridescence"]["iridescenceFactor"], 0.0);
        out.iridescence = (ir > 0.0).then_some(unit(ir));
        if x.get("KHR_materials_unlit").is_some() {
            out.unlit = Some(true);
        }
        out
    }

    /// A texture info's map, with `KHR_texture_transform`. `opaque` drops
    /// the image's alpha.
    fn map(&mut self, info: &Value, opaque: bool) -> Option<TextureMap> {
        let tex = index(&info["index"])?;
        let source = index(&self.doc["textures"].get(tex)?["source"])?;
        let k = self.image(source, opaque)?;
        let mut map = TextureMap::new(self.out.images[k].0.clone());
        let t = &info["extensions"]["KHR_texture_transform"];
        if let Some(s) = floats::<2>(&t["scale"]) {
            map.repeat = s;
        }
        if let Some(o) = floats::<2>(&t["offset"]) {
            map.offset = o;
        }
        // glTF turns UVs as u' = c u + s v, v' = -s u + c v (counter-
        // clockwise with V pointing down the image); spec maps turn the
        // other way in degrees.
        map.rotation = -num(&t["rotation"], 0.0).to_degrees();
        Some(map)
    }

    fn image(&mut self, source: usize, opaque: bool) -> Option<usize> {
        if let Some(&(_, _, k)) = self
            .keys
            .iter()
            .find(|(s, o, _)| *s == source && *o == opaque)
        {
            return Some(k);
        }
        let at = match self.decoded.iter().position(|(s, _)| *s == source) {
            Some(i) => i,
            None => {
                let img = self.decode(source);
                self.decoded.push((source, img));
                self.decoded.len() - 1
            }
        };
        let img = self.decoded[at].1.as_ref()?;
        let has_alpha = img.data.chunks_exact(4).any(|p| p[3] < 255);
        // Without alpha both variants are the same pixels.
        let drop = opaque && has_alpha;
        let k = match self
            .keys
            .iter()
            .find(|(s, o, _)| *s == source && *o == drop)
        {
            Some(&(_, _, k)) => k,
            None => {
                let mut img = img.clone();
                if drop {
                    for p in img.data.chunks_exact_mut(4) {
                        p[3] = 255;
                    }
                }
                self.out.images.push((own_name(&img), img));
                self.out.images.len() - 1
            }
        };
        self.keys.push((source, opaque, k));
        Some(k)
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn decode(&mut self, source: usize) -> Option<Image> {
        let img = self.doc["images"].get(source)?;
        let bytes = match img["uri"].as_str() {
            Some(uri) => match uri.strip_prefix("data:") {
                Some(rest) => crate::texture::base64(rest.split_once(";base64,")?.1)?,
                None => (self.resolve)(&percent_decoded(uri)).ok()?,
            },
            None => {
                let v = self.doc["bufferViews"].get(index(&img["bufferView"])?)?;
                let buf = self.buffers.get(index(&v["buffer"])?)?;
                let start = v["byteOffset"].as_u64().unwrap_or(0) as usize;
                let len = v["byteLength"].as_u64()? as usize;
                buf.get(start..start.checked_add(len)?)?.to_vec()
            }
        };
        // KTX2, WebP and the like are skipped: the factors still apply.
        crate::texture::decode_bytes(&bytes).ok()
    }

    /// Browser builds decode images with the platform's codecs, not here.
    #[cfg(target_arch = "wasm32")]
    fn decode(&mut self, _: usize) -> Option<Image> {
        let _ = (self.buffers, &mut self.resolve);
        None
    }
}

/// A name from the pixels, so models that ship the same atlas share one
/// texture layer.
fn own_name(img: &Image) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut eat = |b: u8| {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    };
    for b in img
        .width
        .to_le_bytes()
        .into_iter()
        .chain(img.height.to_le_bytes())
    {
        eat(b);
    }
    for &b in &img.data {
        eat(b);
    }
    format!("\0image:{h:016x}")
}

/// URIs are percent-encoded (`My%20Texture.png`).
#[cfg(not(target_arch = "wasm32"))]
fn percent_decoded(uri: &str) -> String {
    let b = uri.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        let hex = |c: u8| (c as char).to_digit(16);
        match (
            b[i],
            b.get(i + 1).copied().and_then(hex),
            b.get(i + 2).copied().and_then(hex),
        ) {
            (b'%', Some(hi), Some(lo)) => {
                out.push((hi * 16 + lo) as u8);
                i += 3;
            }
            (c, _, _) => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| uri.to_string())
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;

    #[test]
    fn percent_escapes_decode() {
        assert_eq!(percent_decoded("My%20Tex%2fa.png"), "My Tex/a.png");
        assert_eq!(percent_decoded("100%.png"), "100%.png");
    }

    #[test]
    fn texture_transform_matches_gltf() {
        // glTF: uv' = T * R * S * uv, R = [[c, s], [-s, c]] (row-major).
        let (offset, rotation, scale) = ([0.25f32, 0.5], 0.7f32, [2.0f32, 0.5]);
        let doc: Value = serde_json::json!({
            "images": [{"uri": "data:image/png;base64,"}],
            "textures": [{"source": 0}],
        });
        let mut no_files = |_: &str| Err(String::new());
        let mut r = Reader {
            doc: &doc,
            buffers: &[],
            resolve: &mut no_files,
            decoded: vec![(
                0,
                Some(Image {
                    width: 1,
                    height: 1,
                    data: vec![255; 4],
                }),
            )],
            keys: Vec::new(),
            out: Materials::default(),
        };
        let info = serde_json::json!({
            "index": 0,
            "extensions": {"KHR_texture_transform": {
                "offset": offset, "rotation": rotation, "scale": scale,
            }},
        });
        let rows = r.map(&info, false).unwrap().uv_rows();
        let (s, c) = rotation.sin_cos();
        for uv in [[0.0f32, 0.0], [1.0, 0.0], [0.0, 1.0], [0.3, 0.8]] {
            let (su, sv) = (uv[0] * scale[0], uv[1] * scale[1]);
            let want = [c * su + s * sv + offset[0], -s * su + c * sv + offset[1]];
            let got = [0, 1].map(|k| rows[k][0] * uv[0] + rows[k][1] * uv[1] + rows[k][2]);
            for k in 0..2 {
                assert!(
                    (got[k] - want[k]).abs() < 1e-5,
                    "{uv:?}: {got:?} != {want:?}"
                );
            }
        }
    }
}
