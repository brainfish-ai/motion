//! Offscreen render targets, recreated only when size or sample count change.

use crate::{DEPTH_FORMAT, HDR_FORMAT, OUTPUT_FORMAT};

pub struct Targets {
    /// Output size (the frame handed to the host).
    pub width: u32,
    pub height: u32,
    pub samples: u32,
    /// Multisampled HDR color (only when `samples > 1`).
    pub msaa: Option<wgpu::TextureView>,
    /// Single-sample HDR color the scene resolves into.
    pub hdr: wgpu::TextureView,
    pub depth: wgpu::TextureView,
    /// Overlay nodes' color (multisampled view, resolve view), when the
    /// scene has any.
    #[cfg(feature = "stylise")]
    pub overlay: Option<(Option<wgpu::TextureView>, wgpu::TextureView)>,
    /// Additive light over the uncovered background (multisampled view,
    /// resolve view), when the scene has `blend: "add"` materials.
    pub light: Option<(Option<wgpu::TextureView>, wgpu::TextureView)>,
    /// Offscreen output and readback (headless rendering only).
    pub output: Option<Headless>,
    /// The composite's low-resolution target (pixel-art frames only); the
    /// frame is then drawn from it to the output with nearest sampling.
    #[cfg(feature = "stylise")]
    pub art: Option<wgpu::TextureView>,
    /// Single-sample G-buffer for `print` effects: `(world_normal+id, local_pos+depth, depth)`.
    #[cfg(feature = "print")]
    pub gbuf: Option<(wgpu::TextureView, wgpu::TextureView, wgpu::TextureView)>,
    /// Lit volumetric particles rendered against scene depth when `gbuf` / AO is
    /// active, so opaque-scene AO never stamps behind-dust crevices onto foreground plumes.
    #[cfg(all(feature = "print", feature = "lit-particles"))]
    pub lit: Option<(Option<wgpu::TextureView>, wgpu::TextureView)>,
    /// Intermediate target when `post.passes` includes `stage: "post"` passes
    /// that run after the main composite.
    #[cfg(feature = "print")]
    pub post_stage: Option<wgpu::TextureView>,
}

pub struct Headless {
    pub texture: wgpu::Texture,
    pub view: wgpu::TextureView,
    pub readback: wgpu::Buffer,
    pub padded_row: u32,
}

pub(crate) fn tex(
    device: &wgpu::Device,
    label: &str,
    w: u32,
    h: u32,
    samples: u32,
    format: wgpu::TextureFormat,
    usage: wgpu::TextureUsages,
) -> wgpu::Texture {
    device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: samples,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage,
        view_formats: &[],
    })
}

/// What [`Targets::new`] builds.
pub struct TargetSpec {
    /// Output size.
    pub size: (u32, u32),
    /// Size of the scene targets: the output size, or a pixel-art frame's
    /// supersampled art grid.
    pub scene: (u32, u32),
    pub samples: u32,
    pub headless: bool,
    pub depth_sampled: bool,
    pub light: bool,
    #[cfg(feature = "stylise")]
    pub overlay: bool,
    /// Pixel-art composite target: art grid size and output format.
    #[cfg(feature = "stylise")]
    pub art: Option<((u32, u32), wgpu::TextureFormat)>,
    /// Allocate single-sample G-buffer (`gbuf_norm`, `gbuf_local`, `gbuf_depth`).
    #[cfg(feature = "print")]
    pub gbuf: bool,
    /// Allocate separate HDR target for lit particles when `gbuf` / AO is active.
    #[cfg(all(feature = "print", feature = "lit-particles"))]
    pub lit: bool,
    /// Allocate intermediate target for `stage: "post"` custom post passes.
    #[cfg(feature = "print")]
    pub post_stage: Option<wgpu::TextureFormat>,
}

impl Targets {
    pub fn new(device: &wgpu::Device, spec: TargetSpec) -> Self {
        let TargetSpec {
            size: (width, height),
            scene: (sw, sh),
            samples,
            headless,
            depth_sampled,
            light,
            #[cfg(feature = "stylise")]
            overlay,
            #[cfg(feature = "stylise")]
            art,
            #[cfg(feature = "print")]
            gbuf,
            #[cfg(all(feature = "print", feature = "lit-particles"))]
            lit,
            #[cfg(feature = "print")]
            post_stage,
        } = spec;
        use wgpu::TextureUsages as U;
        let view = |t: wgpu::Texture| t.create_view(&Default::default());
        let msaa = (samples > 1).then(|| {
            view(tex(
                device,
                "hdr-msaa",
                sw,
                sh,
                samples,
                HDR_FORMAT,
                U::RENDER_ATTACHMENT,
            ))
        });
        let hdr = view(tex(
            device,
            "hdr",
            sw,
            sh,
            1,
            HDR_FORMAT,
            U::RENDER_ATTACHMENT | U::TEXTURE_BINDING,
        ));
        let depth = view(tex(
            device,
            "depth",
            sw,
            sh,
            samples,
            DEPTH_FORMAT,
            if depth_sampled {
                U::RENDER_ATTACHMENT | U::TEXTURE_BINDING
            } else {
                U::RENDER_ATTACHMENT
            },
        ));
        // A multisampled colour target (when `samples > 1`) and the
        // single-sample texture it resolves into.
        let pair = |label: &str| {
            let ms = (samples > 1).then(|| {
                view(tex(
                    device,
                    label,
                    sw,
                    sh,
                    samples,
                    HDR_FORMAT,
                    U::RENDER_ATTACHMENT,
                ))
            });
            let one = view(tex(
                device,
                label,
                sw,
                sh,
                1,
                HDR_FORMAT,
                U::RENDER_ATTACHMENT | U::TEXTURE_BINDING,
            ));
            (ms, one)
        };
        let light = light.then(|| pair("light"));
        #[cfg(feature = "stylise")]
        let overlay = overlay.then(|| pair("overlay"));
        #[cfg(all(feature = "print", feature = "lit-particles"))]
        let lit = lit.then(|| pair("lit-particles"));
        let output = headless.then(|| {
            let texture = tex(
                device,
                "output",
                width,
                height,
                1,
                OUTPUT_FORMAT,
                U::RENDER_ATTACHMENT | U::COPY_SRC,
            );
            let view = texture.create_view(&Default::default());
            let padded_row = (width * 4).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT)
                * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
            let readback = device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("readback"),
                size: (padded_row * height) as u64,
                usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
                mapped_at_creation: false,
            });
            Headless {
                texture,
                view,
                readback,
                padded_row,
            }
        });
        #[cfg(feature = "stylise")]
        let art = art.map(|((w, h), format)| {
            view(tex(
                device,
                "pixel-art",
                w,
                h,
                1,
                format,
                U::RENDER_ATTACHMENT | U::TEXTURE_BINDING,
            ))
        });
        #[cfg(feature = "print")]
        let gbuf = gbuf.then(|| {
            let norm = view(tex(
                device,
                "gbuf-norm",
                sw,
                sh,
                1,
                HDR_FORMAT,
                U::RENDER_ATTACHMENT | U::TEXTURE_BINDING,
            ));
            let local = view(tex(
                device,
                "gbuf-local",
                sw,
                sh,
                1,
                HDR_FORMAT,
                U::RENDER_ATTACHMENT | U::TEXTURE_BINDING,
            ));
            let gdepth = view(tex(
                device,
                "gbuf-depth",
                sw,
                sh,
                1,
                DEPTH_FORMAT,
                U::RENDER_ATTACHMENT,
            ));
            (norm, local, gdepth)
        });
        #[cfg(feature = "print")]
        let post_stage = post_stage.map(|format| {
            view(tex(
                device,
                "post-stage",
                width,
                height,
                1,
                format,
                U::RENDER_ATTACHMENT | U::TEXTURE_BINDING,
            ))
        });
        Self {
            width,
            height,
            samples,
            msaa,
            hdr,
            depth,
            light,
            #[cfg(feature = "stylise")]
            overlay,
            output,
            #[cfg(feature = "stylise")]
            art,
            #[cfg(feature = "print")]
            gbuf,
            #[cfg(all(feature = "print", feature = "lit-particles"))]
            lit,
            #[cfg(feature = "print")]
            post_stage,
        }
    }
}
