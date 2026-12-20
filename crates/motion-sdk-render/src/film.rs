//! Film rendering: per-shot post, dissolves (each shot rendered, then
//! blended in linear light) and per-shot texture residency, so a film can
//! use far more textures than one frame holds.

use std::path::PathBuf;

use motion_sdk_spec::film::{blend_at, mix_post, needs_film, shot_posts, view};
use motion_sdk_spec::{shot_at, Dof, PostFx, Scene, Shot, Timeline};

use super::{RenderOptions, Renderer};
use crate::gpu::RenderError;
use crate::image::Image;

pub(super) struct Film {
    /// The expanded scene, to cut each shot's view from.
    scene: Scene,
    shots: Vec<Shot>,
    timeline: Timeline,
    posts: Vec<PostFx>,
    /// Some shot owns nodes, so only the playing shots' are built.
    owned: bool,
    /// The scene as built on the GPU for `resident` shots.
    pub(super) view: Option<Scene>,
    resident: Vec<usize>,
    /// Where texture files are, once the host loaded textures.
    pub(super) base: Option<PathBuf>,
    errors: Vec<RenderError>,
}

impl Film {
    fn new(scene: &Scene) -> Option<Self> {
        if scene.shots.is_empty() || !needs_film(scene) {
            return None;
        }
        let mut posts = shot_posts(scene);
        // Bloom and depth-of-field targets are made once: when any shot
        // wants them, every shot runs them (at no strength).
        let bloom = posts.iter().any(|p| p.bloom > 0.0 || p.mist > 0.0);
        let dof = posts.iter().find_map(|p| p.dof.clone());
        for p in &mut posts {
            if bloom && p.bloom <= 0.0 && p.mist <= 0.0 {
                p.bloom = 1e-4;
            }
            if let (None, Some(d)) = (&p.dof, &dof) {
                p.dof = Some(Dof {
                    max_blur: 0.0,
                    ..d.clone()
                });
            }
        }
        let mut timeline = scene.timeline.clone();
        timeline.tracks.clear();
        Some(Self {
            owned: scene.shots.iter().any(|s| !s.nodes.is_empty()),
            scene: scene.clone(),
            shots: scene.shots.clone(),
            timeline,
            posts,
            view: None,
            resident: Vec::new(),
            base: None,
            errors: Vec::new(),
        })
    }
}

/// sRGB byte to linear light.
fn linear_table() -> [f32; 256] {
    std::array::from_fn(|i| {
        let c = i as f32 / 255.0;
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    })
}

fn encode(l: f32) -> u8 {
    let c = if l <= 0.003_130_8 {
        l * 12.92
    } else {
        1.055 * l.powf(1.0 / 2.4) - 0.055
    };
    (c.clamp(0.0, 1.0) * 255.0).round() as u8
}

/// Cross-dissolve two frames in linear light (`k` 0 is all `a`).
pub fn dissolve(mut a: Image, b: &Image, k: f32) -> Image {
    let lin = linear_table();
    for (pa, pb) in a.data.chunks_exact_mut(4).zip(b.data.chunks_exact(4)) {
        for c in 0..3 {
            let (x, y) = (lin[pa[c] as usize], lin[pb[c] as usize]);
            pa[c] = encode(x + (y - x) * k);
        }
        pa[3] = (pa[3] as f32 + (pb[3] as f32 - pa[3] as f32) * k).round() as u8;
    }
    a
}

impl Renderer {
    pub(super) fn film_init(&mut self, scene: &Scene) {
        self.film = Film::new(scene).map(Box::new);
        if let Some(f) = &self.film {
            self.settings.post = f.posts[0].clone();
        }
        self.film_resident(&[0]);
    }

    /// Rebuild film state after a patch.
    pub(super) fn film_sync(&mut self, scene: &Scene) {
        let old = self.film.take();
        let had_view = old.as_ref().is_some_and(|f| f.view.is_some());
        self.film = Film::new(scene).map(Box::new);
        match (&mut self.film, old) {
            (Some(f), Some(o)) => {
                f.base = o.base;
                f.resident = o.resident;
            }
            (None, _) => self.evaluator.set_film_shot(None),
            _ => {}
        }
        let need = self
            .film
            .as_ref()
            .map(|f| f.resident.clone())
            .filter(|r| !r.is_empty())
            .unwrap_or_else(|| vec![0]);
        if let Some(f) = self.film.as_mut() {
            f.resident.clear();
        }
        self.film_resident(&need);
        let viewed = self.film.as_ref().is_some_and(|f| f.view.is_some());
        if had_view && !viewed {
            self.meshes.rebuild(
                &self.gpu.device,
                &self.gpu.queue,
                scene,
                self.evaluator.graph(),
            );
        }
    }

    /// Rebuild the meshes from the resident shots' view again (after a
    /// rebuild from the whole scene).
    pub(super) fn film_refresh(&mut self) {
        let need = self
            .film
            .as_mut()
            .and_then(|f| f.view.take().map(|_| std::mem::take(&mut f.resident)));
        if let Some(k) = need {
            self.film_resident(&k);
        }
    }

    /// Make the `need` shots' nodes, materials and textures resident (and
    /// unload the others'), unless they already are.
    fn film_resident(&mut self, need: &[usize]) {
        let Some(f) = self.film.as_mut() else { return };
        if !f.owned || need.iter().all(|k| f.resident.contains(k)) {
            return;
        }
        f.resident = need.to_vec();
        let v = view(&f.scene, &f.resident);
        self.meshes.retain_textures(|n| v.textures.contains_key(n));
        let (device, queue) = (&self.gpu.device, &self.gpu.queue);
        self.meshes
            .rebuild(device, queue, &v, self.evaluator.graph());
        self.meshes.set_lighting(&v, self.evaluator.graph());
        if let Some(base) = &f.base {
            let missing: Vec<(String, String)> = self
                .meshes
                .missing_textures()
                .map(|(n, s)| (n.to_string(), s.to_string()))
                .collect();
            let meshes = &mut self.meshes;
            crate::texture::decode_each(&missing, base, |name, src, image| {
                let loaded =
                    image.and_then(|img| meshes.insert_texture(device, queue, name, src, &img));
                if let Err(e) = loaded {
                    f.errors
                        .push(RenderError::Texture(format!("`{name}`: {e}")));
                }
            });
            if !missing.is_empty() {
                self.meshes
                    .rebuild(device, queue, &v, self.evaluator.graph());
            }
        }
        f.view = Some(v);
    }

    /// Render one film frame: the playing shot with its post, or both
    /// shots of a dissolve blended.
    pub(super) fn render_film(
        &mut self,
        t: f64,
        opts: RenderOptions,
    ) -> Result<Image, RenderError> {
        let f = self.film.as_ref().expect("film");
        let lt = f.timeline.local_time(t);
        let k = shot_at(&f.shots, lt).map_or(0, |(k, _)| k);
        let out = match blend_at(&f.shots, lt) {
            Some(b) if b.dissolve => {
                let (pa, pb) = (f.posts[b.from].clone(), f.posts[b.to].clone());
                self.film_resident(&[b.from, b.to]);
                let a = self.film_pass(t, opts, Some(b.from), pa)?;
                let c = self.film_pass(t, opts, Some(b.to), pb)?;
                dissolve(a, &c, b.mix)
            }
            blend => {
                let post = match blend {
                    Some(b) => mix_post(&f.posts[b.from], &f.posts[b.to], b.mix),
                    None => f.posts[k].clone(),
                };
                self.film_resident(&[k]);
                self.film_pass(t, opts, None, post)?
            }
        };
        self.evaluator.set_film_shot(None);
        Ok(out)
    }

    fn film_pass(
        &mut self,
        t: f64,
        opts: RenderOptions,
        shot: Option<usize>,
        post: PostFx,
    ) -> Result<Image, RenderError> {
        self.evaluator.set_film_shot(shot);
        if post != self.settings.post {
            self.dof_focus = post
                .dof
                .as_ref()
                .and_then(|d| d.focus.as_deref())
                .and_then(|id| self.evaluator.graph().index_of(id));
            self.settings.post = post;
        }
        self.prepare(t, opts);
        self.encode();
        self.read_back()
    }

    /// Textures that failed to load when a shot became resident.
    pub fn take_film_errors(&mut self) -> Vec<RenderError> {
        self.film
            .as_mut()
            .map_or_else(Vec::new, |f| std::mem::take(&mut f.errors))
    }

    /// Loaded textures and the texture-array layers holding them (a film
    /// keeps only the playing shots' textures).
    pub fn resident_textures(&self) -> (usize, u32) {
        self.meshes.resident_textures()
    }
}
