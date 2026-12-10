//! Seeded procedural generators. Each takes parameters (with defaults it
//! records, so `motion-sdk assets info` can list them), a seed and a level
//! of detail, and returns a mesh split by material slot, plus any lights,
//! rig and clips, environment or weather.
//!
//! A new asset is usually a new manifest pointing at an existing generator
//! with other parameters; a new generator is a function here added to
//! [`GENERATORS`].

use std::cell::RefCell;
use std::collections::BTreeMap;

use serde_json::{json, Value};

use crate::glb::Rig;
use crate::manifest::Slot;
use crate::math::Rng;
use crate::mesh::Mesh;

pub mod buildings;
pub mod characters;
pub mod fx;
pub mod interior;
pub mod nature;
pub mod skies;
pub mod street;

/// A generator's parameters, seed and level of detail.
pub struct Params {
    map: BTreeMap<String, Value>,
    pub seed: u64,
    pub lod: u32,
    used: RefCell<BTreeMap<String, Value>>,
}

impl Params {
    pub fn new(map: BTreeMap<String, Value>, seed: u64, lod: u32) -> Self {
        Self {
            map,
            seed,
            lod,
            used: RefCell::new(BTreeMap::new()),
        }
    }

    fn get(&self, key: &str, default: Value) -> Value {
        let v = self.map.get(key).cloned().unwrap_or(default.clone());
        self.used.borrow_mut().insert(key.to_string(), default);
        v
    }

    /// A number.
    pub fn f(&self, key: &str, default: f64) -> f64 {
        self.get(key, json!(default)).as_f64().unwrap_or(default)
    }
    /// A whole number.
    pub fn u(&self, key: &str, default: u64) -> u64 {
        let v = self.get(key, json!(default));
        v.as_u64()
            .or_else(|| v.as_f64().map(|f| f.max(0.0).round() as u64))
            .unwrap_or(default)
    }
    /// A string (styles, species).
    pub fn s(&self, key: &str, default: &str) -> String {
        self.get(key, json!(default))
            .as_str()
            .unwrap_or(default)
            .to_string()
    }
    pub fn b(&self, key: &str, default: bool) -> bool {
        self.get(key, json!(default)).as_bool().unwrap_or(default)
    }

    /// The parameters read, with their defaults.
    pub fn defaults(&self) -> BTreeMap<String, Value> {
        self.used.borrow().clone()
    }

    pub fn rng(&self) -> Rng {
        Rng::new(self.seed)
    }

    /// `n` segments at full detail, about half at LOD 1 (at least `min`).
    pub fn seg(&self, n: usize) -> usize {
        let min = 3;
        if self.lod == 0 {
            n.max(min)
        } else {
            (n / 2).max(min)
        }
    }

    /// Subdivision level for blobs: one less at LOD 1.
    pub fn sub(&self, n: u32) -> u32 {
        if self.lod == 0 {
            n
        } else {
            n.saturating_sub(1)
        }
    }

    /// Counts of repeated detail (leaves, slats, bricks): about half at LOD 1.
    pub fn count(&self, n: usize) -> usize {
        if self.lod == 0 {
            n
        } else {
            n.div_ceil(2)
        }
    }
}

/// What a generator makes.
#[derive(Default)]
pub struct Output {
    pub mesh: Mesh,
    pub rig: Option<Rig>,
    pub slots: Vec<(String, Slot)>,
    pub lights: Vec<Value>,
    pub environment: Option<Value>,
    pub weather: Option<Value>,
    /// Canonical humanoid bone -> joint name (characters).
    pub humanoid: BTreeMap<String, String>,
    pub default_clip: Option<String>,
    /// LODs make sense (false for presets without geometry).
    pub has_mesh: bool,
}

impl Output {
    pub fn model() -> Self {
        Output {
            has_mesh: true,
            ..Output::default()
        }
    }

    /// Declare a material slot (in the order parts should be listed).
    pub fn slot(&mut self, name: &str, material: Value) -> &mut Self {
        self.slots.push((
            name.to_string(),
            Slot {
                preset: None,
                tint: false,
                library: None,
                material,
            },
        ));
        self
    }

    /// A slot meant to look like the engine preset `preset` once it exists.
    pub fn slot_like(&mut self, name: &str, preset: &str, material: Value) -> &mut Self {
        self.slots.push((
            name.to_string(),
            Slot {
                preset: Some(preset.to_string()),
                tint: false,
                library: None,
                material,
            },
        ));
        self
    }

    /// A slot coloured by the placement's `tint`.
    pub fn slot_tint(&mut self, name: &str, material: Value) -> &mut Self {
        self.slots.push((
            name.to_string(),
            Slot {
                preset: None,
                tint: true,
                library: None,
                material,
            },
        ));
        self
    }

    /// Texture the slot declared last with the library material `id`
    /// (`materials/<name>`); its own material stays the fallback.
    pub fn textured(&mut self, id: &str) -> &mut Self {
        if let Some((_, s)) = self.slots.last_mut() {
            s.library = Some(id.to_string());
        }
        self
    }

    /// A point light riding on the asset at `pos`.
    pub fn point_light(&mut self, color: &str, intensity: f64, pos: [f64; 3], range: f64) {
        self.lights.push(json!({ "point": {
            "color": color, "intensity": intensity,
            "position": pos.map(|x| (x * 1000.0).round() / 1000.0), "range": range,
        }}));
    }
}

/// A plain PBR material.
pub fn mat(color: &str, roughness: f64, metalness: f64) -> Value {
    json!({ "color": color, "roughness": roughness, "metalness": metalness })
}

/// `mat` with procedural surface detail (`noise`, `gravel`, `rock`, `rust`,
/// `stucco`) at feature size `scale` metres.
pub fn mat_surface(
    color: &str,
    roughness: f64,
    metalness: f64,
    pattern: &str,
    scale: f64,
) -> Value {
    json!({
        "color": color, "roughness": roughness, "metalness": metalness,
        "surface": { "pattern": pattern, "scale": scale },
    })
}

/// A glowing material (bulbs, flames, lit windows).
pub fn glow(color: &str, emissive: &str, intensity: f64) -> Value {
    json!({ "color": color, "emissive": emissive, "emissive_intensity": intensity, "roughness": 0.4 })
}

/// A generator function.
pub type Generator = fn(&Params) -> Output;

/// Every generator by name, with a one-line description.
pub const GENERATORS: &[(&str, Generator, &str)] = &[
    (
        "lamp_post",
        street::lamp_post,
        "street lamp: iron lantern, modern arm or globe",
    ),
    (
        "bench",
        street::bench,
        "bench: park slats on iron legs, or concrete",
    ),
    ("bin", street::bin, "litter bin or wheelie bin"),
    ("hydrant", street::hydrant, "fire hydrant"),
    (
        "sign",
        street::sign,
        "road sign on a pole: stop, give way, round, street name",
    ),
    ("bicycle", street::bicycle, "city bicycle"),
    ("car", street::car, "car: sedan, hatchback or van"),
    ("awning", street::awning, "striped shop awning"),
    ("puddle", street::puddle, "rain puddle"),
    (
        "kerb",
        street::kerb,
        "kerb run with its gutter, straight or corner",
    ),
    ("bollard", street::bollard, "bollard"),
    (
        "traffic_light",
        street::traffic_light,
        "traffic light on a pole",
    ),
    ("post_box", street::post_box, "pillar post box"),
    (
        "facade",
        buildings::facade,
        "modular building facade: brick, stucco or shopfront",
    ),
    (
        "door",
        buildings::door,
        "door in its frame: panelled or glazed",
    ),
    ("window", buildings::window, "window: sash or arched"),
    ("roof", buildings::roof, "roof: gable or hipped"),
    ("bridge", buildings::bridge, "arched footbridge"),
    ("fence", buildings::fence, "fence: picket or iron railing"),
    (
        "stairs",
        buildings::stairs,
        "stairs: straight flight or front stoop",
    ),
    (
        "tree",
        nature::tree,
        "tree: oak, birch, pine, palm, maple or willow",
    ),
    ("bush", nature::bush, "bush: round shrub or clipped hedge"),
    ("grass", nature::grass, "grass clump"),
    ("rock", nature::rock, "rock: boulder, cluster or slab"),
    (
        "flowers",
        nature::flowers,
        "flower patch: tulips or daisies",
    ),
    (
        "terrain_tile",
        nature::terrain_tile,
        "terrain tile: meadow or hills",
    ),
    ("chair", interior::chair, "chair: wooden, armchair or stool"),
    ("table", interior::table, "table: dining, coffee or desk"),
    ("bed", interior::bed, "bed with mattress, pillows and duvet"),
    ("shelf", interior::shelf, "bookcase with books"),
    ("lamp", interior::lamp, "lamp: floor or desk"),
    ("cup", interior::cup, "cup: mug or teacup"),
    ("book", interior::book, "book: single or a stack"),
    ("sofa", interior::sofa, "sofa"),
    ("plant_pot", interior::plant_pot, "house plant in a pot"),
    (
        "humanoid",
        characters::humanoid,
        "rigged humanoid (adult or child) that plays every library: clip",
    ),
    (
        "sky",
        skies::sky,
        "sky preset: day, dusk, night or overcast",
    ),
    ("lantern", fx::lantern, "hand lantern with a candle"),
    ("candle", fx::candle, "candle with a flame"),
    ("weather", fx::weather, "weather preset: rain, snow or mist"),
];

pub fn find(name: &str) -> Option<Generator> {
    GENERATORS
        .iter()
        .find(|(n, _, _)| *n == name)
        .map(|(_, g, _)| *g)
}

/// Run a generator; the mesh is moved onto the library pivot.
pub fn run(name: &str, params: &Params) -> Option<Output> {
    let mut out = find(name)?(params);
    if out.has_mesh && out.rig.is_none() {
        out.mesh.ground();
    }
    out.mesh.unwrap();
    Some(out)
}
