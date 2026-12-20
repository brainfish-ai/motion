//! Image textures: 2D array textures that hold every image the scene maps,
//! each resized to its array's edge ([`LAYER`]², or up to [`MAX_EDGE`]² for
//! textures that ask for a larger `size`) with a mip chain built on the CPU.
//!
//! Images arrive decoded (RGBA8): the browser loader decodes them with the
//! platform's image codecs, and native builds use [`decode`] (PNG, JPEG).

use crate::{Image, RenderError};

/// Default edge of every layer in pixels.
pub const LAYER: u32 = 1024;
/// Largest edge a scene can ask for (a texture's `size`).
pub const MAX_EDGE: u32 = 4096;

fn mips(size: u32) -> u32 {
    size.ilog2() + 1
}
/// Texture maps (material x map) the material table can reference.
pub const MAX_SLOTS: usize = 64;

/// One map's UV transform and layer (mesh.wgsl `TexSlot`).
#[repr(C)]
#[derive(Debug, Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub(crate) struct SlotRaw {
    /// Row 0 of the 2x3 UV matrix, layer.
    pub u: [f32; 4],
    /// Row 1, flags: 1 = legacy colour (sample values as stored), 2 = clamp
    /// to the edge (generated gradients), 4 = in the large-texture array.
    pub v: [f32; 4],
}

struct Entry {
    name: String,
    src: String,
    layer: u32,
    /// Some pixel is not fully opaque.
    alpha: bool,
}

/// One texture array: every layer at the same edge.
struct Tier {
    texture: wgpu::Texture,
    view: wgpu::TextureView,
    /// Resized level-0 pixels per layer, kept to refill a grown array.
    levels: Vec<Vec<u8>>,
    /// A handful at most: a Vec keeps map code out of the wasm player.
    entries: Vec<Entry>,
    /// Edge of every layer (images are resized to it).
    size: u32,
}

/// The texture arrays and what is in them. Most maps live in a [`LAYER`]²
/// array; textures that ask for a larger `size` share a second array at the
/// largest size asked for, so one detailed atlas does not blow every small
/// map up to 4096² (GPU memory and load time).
pub(crate) struct Textures {
    lo: Tier,
    hi: Tier,
    pub sampler: wgpu::Sampler,
    /// Sampler for the large array (anisotropic).
    pub hi_sampler: wgpu::Sampler,
}

/// Arrays always have at least two layers: GL backends treat a one-layer
/// texture as plain 2D, which a `texture_2d_array` binding rejects.
const MIN_LAYERS: u32 = 2;

fn array(device: &wgpu::Device, layers: u32, mips: u32, size: u32) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some("textures"),
        size: wgpu::Extent3d {
            width: size,
            height: size,
            depth_or_array_layers: layers.max(MIN_LAYERS),
        },
        mip_level_count: mips,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8UnormSrgb,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    })
}

fn array_view(texture: &wgpu::Texture) -> wgpu::TextureView {
    texture.create_view(&wgpu::TextureViewDescriptor {
        dimension: Some(wgpu::TextureViewDimension::D2Array),
        ..Default::default()
    })
}

impl Tier {
    /// An empty (tiny, white) array whose layers will be `size`².
    fn new(device: &wgpu::Device, queue: &wgpu::Queue, size: u32) -> Self {
        let texture = array(device, MIN_LAYERS, 1, 1);
        for layer in 0..MIN_LAYERS {
            write(queue, &texture, layer, 0, 1, &[255; 4]);
        }
        Self {
            view: array_view(&texture),
            texture,
            levels: Vec::new(),
            entries: Vec::new(),
            size,
        }
    }

    fn get(&self, name: &str, src: &str) -> Option<&Entry> {
        self.entries.iter().find(|e| e.name == name && e.src == src)
    }

    /// Store `image` as texture `name`. Returns true when the array was
    /// reallocated (bind groups must be rebuilt).
    fn insert(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        name: &str,
        src: &str,
        image: &Image,
    ) -> Result<bool, RenderError> {
        let size = self.size;
        let pixels = if image.width == size && image.height == size {
            image.data.clone()
        } else {
            resize(image, size)?
        };
        let alpha = pixels.chunks_exact(4).any(|p| p[3] < 255);
        let at = self.entries.iter().position(|e| e.name == name);
        let (layer, grown) = match at {
            Some(i) => (self.entries[i].layer, false),
            None => {
                let layer = self.levels.len() as u32;
                #[cfg(feature = "film")]
                let layer = self
                    .levels
                    .iter()
                    .position(Vec::is_empty)
                    .map_or(layer, |i| i as u32);
                (
                    layer,
                    self.texture.size().width != size
                        || layer >= self.texture.size().depth_or_array_layers,
                )
            }
        };
        if (layer as usize) < self.levels.len() {
            self.levels[layer as usize] = pixels;
        } else {
            self.levels.push(pixels);
        }
        let entry = Entry {
            name: name.to_string(),
            src: src.to_string(),
            layer,
            alpha,
        };
        match at {
            Some(i) => self.entries[i] = entry,
            None => self.entries.push(entry),
        }
        if grown {
            // Grow by doubling and refill every layer from the kept pixels.
            let layers = (self.levels.len() as u32)
                .next_power_of_two()
                .max(MIN_LAYERS);
            self.texture = array(device, layers, mips(size), size);
            self.view = array_view(&self.texture);
            for (i, px) in self.levels.iter().enumerate() {
                #[cfg(feature = "film")]
                if px.is_empty() {
                    continue;
                }
                upload_mips(queue, &self.texture, i as u32, size, px);
            }
        } else {
            upload_mips(
                queue,
                &self.texture,
                layer,
                size,
                &self.levels[layer as usize],
            );
        }
        Ok(grown)
    }

    /// Forget the textures `keep` rejects; their layers are reused.
    #[cfg(feature = "film")]
    fn retain(&mut self, keep: &impl Fn(&str) -> bool) {
        let levels = &mut self.levels;
        self.entries.retain(|e| {
            let k = keep(&e.name);
            if !k {
                levels[e.layer as usize] = Vec::new();
            }
            k
        });
    }

    #[cfg(feature = "film")]
    fn resident(&self) -> usize {
        self.entries.len()
    }
}

impl Textures {
    /// Empty (tiny, white) arrays.
    pub fn new(device: &wgpu::Device, queue: &wgpu::Queue) -> Self {
        let sampler_with = |label, anisotropy_clamp| {
            device.create_sampler(&wgpu::SamplerDescriptor {
                label: Some(label),
                address_mode_u: wgpu::AddressMode::Repeat,
                address_mode_v: wgpu::AddressMode::Repeat,
                mag_filter: wgpu::FilterMode::Linear,
                min_filter: wgpu::FilterMode::Linear,
                mipmap_filter: wgpu::MipmapFilterMode::Linear,
                anisotropy_clamp,
                ..Default::default()
            })
        };
        Self {
            lo: Tier::new(device, queue, LAYER),
            hi: Tier::new(device, queue, LAYER),
            sampler: sampler_with("textures", 1),
            // Large maps are the ones seen up close (an orbitable model's
            // atlas): anisotropic filtering keeps them crisp at grazing
            // angles. Default-size maps keep plain trilinear, as before.
            hi_sampler: sampler_with("textures-hi", 16),
        }
    }

    /// The [`LAYER`]² array.
    pub fn view(&self) -> &wgpu::TextureView {
        &self.lo.view
    }

    /// The array for textures with a larger `size`.
    pub fn hi_view(&self) -> &wgpu::TextureView {
        &self.hi.view
    }

    /// Edge the large-texture array stores layers at.
    pub fn hi_edge(&self) -> u32 {
        self.hi.size
    }

    /// Store large textures at `edge`² from now on. A change forgets them
    /// (they show up as missing again and reload at the new size); returns
    /// true when it did (bind groups must be rebuilt).
    pub fn set_hi_edge(&mut self, device: &wgpu::Device, queue: &wgpu::Queue, edge: u32) -> bool {
        if edge == self.hi.size {
            return false;
        }
        self.hi = Tier::new(device, queue, edge);
        true
    }

    /// Layer, alpha flag and whether it is in the large array, of a loaded
    /// texture whose source is `src`.
    pub fn get(&self, name: &str, src: &str) -> Option<(u32, bool, bool)> {
        if let Some(e) = self.lo.get(name, src) {
            return Some((e.layer, e.alpha, false));
        }
        self.hi.get(name, src).map(|e| (e.layer, e.alpha, true))
    }

    /// A loaded texture's square RGBA pixels (top row first) and edge.
    #[cfg(feature = "motion-graphics")]
    pub fn pixels(&self, name: &str, src: &str) -> Option<(&[u8], u32)> {
        let (layer, _, hi) = self.get(name, src)?;
        let tier = if hi { &self.hi } else { &self.lo };
        tier.levels
            .get(layer as usize)
            .map(|px| (px.as_slice(), tier.size))
    }

    /// Store `image` as texture `name`, in the large array when `hi`.
    /// Returns true when an array was reallocated (bind groups must be
    /// rebuilt).
    pub fn insert(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        name: &str,
        src: &str,
        image: &Image,
        hi: bool,
    ) -> Result<bool, RenderError> {
        let len = (image.width as usize) * (image.height as usize) * 4;
        if image.width == 0 || image.height == 0 || image.data.len() != len {
            return Err(RenderError::Texture(format!(
                "`{name}`: expected {}x{} RGBA8 pixels",
                image.width, image.height
            )));
        }
        let tier = if hi { &mut self.hi } else { &mut self.lo };
        tier.insert(device, queue, name, src, image)
    }

    /// Unload the textures `keep` rejects (a film's other shots').
    #[cfg(feature = "film")]
    pub fn retain(&mut self, keep: impl Fn(&str) -> bool) {
        self.lo.retain(&keep);
        self.hi.retain(&keep);
    }

    /// Loaded textures, and the layers the arrays hold.
    #[cfg(feature = "film")]
    pub fn resident(&self) -> (usize, u32) {
        let layers = |t: &Tier| t.texture.size().depth_or_array_layers;
        (
            self.lo.resident() + self.hi.resident(),
            layers(&self.lo) + layers(&self.hi),
        )
    }
}

fn write(queue: &wgpu::Queue, texture: &wgpu::Texture, layer: u32, mip: u32, size: u32, px: &[u8]) {
    queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture,
            mip_level: mip,
            origin: wgpu::Origin3d {
                x: 0,
                y: 0,
                z: layer,
            },
            aspect: wgpu::TextureAspect::All,
        },
        px,
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(size * 4),
            rows_per_image: Some(size),
        },
        wgpu::Extent3d {
            width: size,
            height: size,
            depth_or_array_layers: 1,
        },
    );
}

/// Write level 0 and a box-filtered mip chain (averaged as stored, which
/// darkens high-contrast detail slightly at a distance but stays cheap).
fn upload_mips(queue: &wgpu::Queue, texture: &wgpu::Texture, layer: u32, edge: u32, level0: &[u8]) {
    write(queue, texture, layer, 0, edge, level0);
    let mut size = edge;
    let mut cur = level0.to_vec();
    for mip in 1..mips(edge) {
        let half = size / 2;
        let mut next = vec![0u8; (half * half * 4) as usize];
        for y in 0..half {
            for x in 0..half {
                let o = ((y * half + x) * 4) as usize;
                for c in 0..4 {
                    let at = |dx: u32, dy: u32| {
                        cur[(((2 * y + dy) * size + 2 * x + dx) * 4) as usize + c] as u32
                    };
                    next[o + c] = ((at(0, 0) + at(1, 0) + at(0, 1) + at(1, 1) + 2) / 4) as u8;
                }
            }
        }
        write(queue, texture, layer, mip, half, &next);
        cur = next;
        size = half;
    }
}

/// The browser loader hands over images already at the array edge (the
/// canvas resizes them), which keeps the resampler out of the wasm player.
/// Only square images an integer factor smaller (generated gradients at
/// [`LAYER`]²) are scaled up, by repeating texels.
#[cfg(target_arch = "wasm32")]
fn resize(image: &Image, size: u32) -> Result<Vec<u8>, RenderError> {
    let w = image.width;
    if w != image.height || w > size || size % w != 0 {
        return Err(RenderError::Texture(format!(
            "expected {size}x{size} pixels, got {}x{}",
            image.width, image.height
        )));
    }
    let k = size / w;
    let mut out = Vec::with_capacity((size * size * 4) as usize);
    for y in 0..size {
        for x in 0..size {
            out.extend_from_slice(&image.pixel(x / k, y / k));
        }
    }
    Ok(out)
}

/// Bilinear resize to `size`² (the UV square covers the whole image).
#[cfg(not(target_arch = "wasm32"))]
fn resize(image: &Image, size: u32) -> Result<Vec<u8>, RenderError> {
    let (w, h) = (image.width as f32, image.height as f32);
    let mut out = vec![0u8; (size * size * 4) as usize];
    for y in 0..size {
        let fy = ((y as f32 + 0.5) * h / size as f32 - 0.5).clamp(0.0, h - 1.0);
        let (y0, ty) = (fy.floor() as u32, fy.fract());
        let y1 = (y0 + 1).min(image.height - 1);
        for x in 0..size {
            let fx = ((x as f32 + 0.5) * w / size as f32 - 0.5).clamp(0.0, w - 1.0);
            let (x0, tx) = (fx.floor() as u32, fx.fract());
            let x1 = (x0 + 1).min(image.width - 1);
            let (a, b) = (image.pixel(x0, y0), image.pixel(x1, y0));
            let (c, d) = (image.pixel(x0, y1), image.pixel(x1, y1));
            let o = ((y * size + x) * 4) as usize;
            for k in 0..4 {
                let top = a[k] as f32 + (b[k] as f32 - a[k] as f32) * tx;
                let bot = c[k] as f32 + (d[k] as f32 - c[k] as f32) * tx;
                out[o + k] = (top + (bot - top) * ty + 0.5) as u8;
            }
        }
    }
    Ok(out)
}

/// Rasterise a gradient at full layer size (sampled at texel centres).
#[cfg(feature = "motion-graphics")]
pub fn gradient_image(g: &motion_sdk_spec::Gradient) -> Image {
    raster(|u, v| g.sample(u, v))
}

/// Rasterise a procedural `paper`/`watercolor`/`bristle` pattern.
#[cfg(feature = "motion-graphics")]
pub fn pattern_image(p: &motion_sdk_spec::Pattern) -> Image {
    raster(|u, v| p.sample(u, v))
}

/// The image of a generated texture `src`: a pattern, or in film builds a
/// finish map. `None` when `src` is neither, or is malformed.
#[cfg(feature = "motion-graphics")]
pub fn generated_image(src: &str) -> Option<Image> {
    match motion_sdk_spec::Pattern::parse(src) {
        Some(Ok(p)) => Some(pattern_image(&p)),
        #[cfg(feature = "film")]
        None => finish_image(src),
        _ => None,
    }
}

/// Generate one map of a material `finish` (`finish:<channel>:<json>`, or
/// `finish:<channel>:wet<pct>:<json>` for wet puddles).
/// The three maps of a finish come from one generation, kept for the next
/// call.
#[cfg(feature = "film")]
pub fn finish_image(src: &str) -> Option<Image> {
    use motion_sdk_spec::finish::{FinishMaps, MAP_SIZE};
    use motion_sdk_spec::Finish;
    use std::cell::RefCell;
    thread_local! {
        static LAST: RefCell<Option<(Finish, f32, FinishMaps)>> = const { RefCell::new(None) };
    }
    let (finish, channel, wet) = Finish::parse_src(src)?.ok()?;
    LAST.with(|last| {
        let mut last = last.borrow_mut();
        if last
            .as_ref()
            .is_none_or(|(f, w, _)| *f != finish || *w != wet)
        {
            let maps = finish.maps(MAP_SIZE, wet)?;
            *last = Some((finish, wet, maps));
        }
        let (_, _, maps) = last.as_ref()?;
        Some(Image {
            width: maps.size,
            height: maps.size,
            data: maps.channel(channel).to_vec(),
        })
    })
}

#[cfg(feature = "motion-graphics")]
fn raster(sample: impl Fn(f32, f32) -> [f32; 4]) -> Image {
    let n = LAYER as usize;
    let mut data = Vec::with_capacity(n * n * 4);
    let inv = 1.0 / LAYER as f32;
    for y in 0..n {
        for x in 0..n {
            let c = sample((x as f32 + 0.5) * inv, (y as f32 + 0.5) * inv);
            data.extend(c.map(|v| (v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8));
        }
    }
    Image {
        width: LAYER,
        height: LAYER,
        data,
    }
}

/// [`decode`] every `(name, src)` texture on the thread pool and hand the
/// results to `each` in the given order. A few images per thread are
/// decoded at a time, so memory stays bounded on scenes with many large
/// textures.
#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn decode_each(
    textures: &[(String, String)],
    base: &std::path::Path,
    mut each: impl FnMut(&str, &str, Result<Image, RenderError>),
) {
    use rayon::prelude::*;
    let batch = 2 * rayon::current_num_threads().max(1);
    for chunk in textures.chunks(batch) {
        let decoded: Vec<_> = chunk.par_iter().map(|(_, src)| decode(src, base)).collect();
        for ((name, src), image) in chunk.iter().zip(decoded) {
            each(name, src, image);
        }
    }
}

/// Decode a texture `src` (data URI or file path relative to `base`) to
/// RGBA8. PNG, JPEG and WebP. URLs are left to the browser loader.
#[cfg(not(target_arch = "wasm32"))]
pub fn decode(src: &str, base: &std::path::Path) -> Result<Image, RenderError> {
    let src = src.trim();
    let bytes = if let Some(rest) = src.strip_prefix("data:") {
        let (_, data) = rest
            .split_once(";base64,")
            .ok_or_else(|| RenderError::Texture("data URI is not base64".into()))?;
        base64(data).ok_or_else(|| RenderError::Texture("invalid base64 in data URI".into()))?
    } else if src.starts_with("http://") || src.starts_with("https://") {
        return Err(RenderError::Texture(format!(
            "{src}: URLs load in the browser only; download the image and use a path"
        )));
    } else {
        std::fs::read(base.join(src))
            .map_err(|e| RenderError::Texture(format!("{}: {e}", base.join(src).display())))?
    };
    decode_bytes(&bytes)
}

/// Decode PNG, JPEG or WebP bytes to RGBA8.
#[cfg(not(target_arch = "wasm32"))]
pub fn decode_bytes(bytes: &[u8]) -> Result<Image, RenderError> {
    let err = |e: &dyn std::fmt::Display| RenderError::Texture(e.to_string());
    if bytes.starts_with(b"\x89PNG") {
        let mut dec = png::Decoder::new(std::io::Cursor::new(bytes));
        dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut reader = dec.read_info().map_err(|e| err(&e))?;
        let mut buf = vec![0; reader.output_buffer_size().unwrap_or(0)];
        let info = reader.next_frame(&mut buf).map_err(|e| err(&e))?;
        buf.truncate(info.buffer_size());
        let data = match info.color_type {
            png::ColorType::Rgba => buf,
            png::ColorType::Rgb => buf
                .chunks_exact(3)
                .flat_map(|p| [p[0], p[1], p[2], 255])
                .collect(),
            png::ColorType::GrayscaleAlpha => buf
                .chunks_exact(2)
                .flat_map(|p| [p[0], p[0], p[0], p[1]])
                .collect(),
            png::ColorType::Grayscale => buf.iter().flat_map(|&g| [g, g, g, 255]).collect(),
            png::ColorType::Indexed => return Err(err(&"unexpanded indexed PNG")),
        };
        return Ok(Image {
            width: info.width,
            height: info.height,
            data,
        });
    }
    if bytes.starts_with(&[0xff, 0xd8]) {
        let mut dec = jpeg_decoder::Decoder::new(bytes);
        let px = dec.decode().map_err(|e| err(&e))?;
        let info = dec.info().ok_or_else(|| err(&"JPEG without a header"))?;
        let data = match info.pixel_format {
            jpeg_decoder::PixelFormat::RGB24 => px
                .chunks_exact(3)
                .flat_map(|p| [p[0], p[1], p[2], 255])
                .collect(),
            jpeg_decoder::PixelFormat::L8 => px.iter().flat_map(|&g| [g, g, g, 255]).collect(),
            other => return Err(err(&format!("unsupported JPEG pixel format {other:?}"))),
        };
        return Ok(Image {
            width: info.width as u32,
            height: info.height as u32,
            data,
        });
    }
    if bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        let mut dec =
            image_webp::WebPDecoder::new(std::io::Cursor::new(bytes)).map_err(|e| err(&e))?;
        let (width, height) = dec.dimensions();
        let mut buf = vec![
            0;
            dec.output_buffer_size()
                .ok_or_else(|| err(&"WebP too large"))?
        ];
        dec.read_image(&mut buf).map_err(|e| err(&e))?;
        let data = if dec.has_alpha() {
            buf
        } else {
            buf.chunks_exact(3)
                .flat_map(|p| [p[0], p[1], p[2], 255])
                .collect()
        };
        return Ok(Image {
            width,
            height,
            data,
        });
    }
    Err(err(&"not a PNG, JPEG or WebP image"))
}

/// Decode standard or URL-safe base64 (padding and whitespace skipped).
#[cfg(any(not(target_arch = "wasm32"), feature = "models"))]
pub(crate) fn base64(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b' ' | b'\n' | b'\r' | b'\t' => continue,
            _ => return None,
        };
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;

    #[test]
    fn base64_decodes() {
        assert_eq!(base64("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(base64("aGVs\nbG8").unwrap(), b"hello");
        assert!(base64("a*b").is_none());
    }

    #[test]
    fn png_data_uri_roundtrips() {
        let img = Image {
            width: 2,
            height: 1,
            data: vec![255, 0, 0, 255, 0, 0, 255, 128],
        };
        let png = img.encode_png();
        let b64: String = {
            const T: &[u8; 64] =
                b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            png.chunks(3)
                .flat_map(|c| {
                    let n = (c[0] as u32) << 16
                        | (*c.get(1).unwrap_or(&0) as u32) << 8
                        | *c.get(2).unwrap_or(&0) as u32;
                    (0..4).map(move |i| {
                        if i <= c.len() {
                            T[(n >> (18 - 6 * i) & 63) as usize] as char
                        } else {
                            '='
                        }
                    })
                })
                .collect()
        };
        let back = decode(
            &format!("data:image/png;base64,{b64}"),
            std::path::Path::new("."),
        )
        .unwrap();
        assert_eq!(back, img);
    }

    #[test]
    fn resize_keeps_flat_colour() {
        let img = Image {
            width: 3,
            height: 5,
            data: [10, 20, 30, 255].repeat(15),
        };
        let out = resize(&img, 8).unwrap();
        assert!(out.chunks_exact(4).all(|p| p == [10, 20, 30, 255]));
    }
}
