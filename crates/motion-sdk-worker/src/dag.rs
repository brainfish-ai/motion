//! The scene as a content-addressed DAG.
//!
//! Every node of the expanded scene gets an *own* hash (its JSON: transform,
//! geometry, material reference, parent, ...) and a *subtree* hash (own
//! hash, the content of its material, and its children's subtree hashes in
//! id order). Procedural geometry is keyed by the hash of its parameters
//! alone, so two nodes with the same sphere share one build, and moving or
//! recolouring a node never rebuilds its triangles or BVH.
//!
//! An update rehashes only what the edit touched (the nodes a patch named,
//! the nodes using a changed material) and walks up their ancestors; a full
//! document or a structural edit rehashes every node but still rebuilds
//! geometry only where the geometry hash changed. The authored document's
//! per-section, per-material and per-node hashes also give [`diff`], the
//! [`ChangeSet`] that turns one document into another, so a renderer kept
//! warm across full-document edits does the same minimum work as for a
//! patch.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::Arc;

use motion_sdk_spec::{parse_pointer, ChangeSet, Geometry, PatchOp, Scene};
use serde_json::Value;

use crate::cache::{Artifact, ArtifactCache, Counts};
use crate::hash::{self, Builder, Hash};

/// What an edit touched, from its JSON Pointers.
#[derive(Debug, Default, Clone)]
pub struct Touched {
    /// Rehash everything (a whole document, `/nodes`, an unparsable path).
    pub all: bool,
    /// Nodes were added, removed, re-parented or re-templated.
    pub structural: bool,
    pub sections: BTreeSet<String>,
    pub materials: BTreeSet<String>,
    pub all_materials: bool,
    pub nodes: BTreeSet<String>,
}

impl Touched {
    pub fn everything() -> Self {
        Self {
            all: true,
            ..Self::default()
        }
    }

    pub fn from_patch(patch: &[PatchOp]) -> Self {
        let mut t = Self::default();
        for op in patch {
            if matches!(op, PatchOp::Test { .. }) {
                continue;
            }
            t.touch(op.path());
            if let PatchOp::Move { from, .. } | PatchOp::Copy { from, .. } = op {
                t.touch(from);
            }
        }
        t
    }

    fn touch(&mut self, path: &str) {
        let Ok(tokens) = parse_pointer(path) else {
            self.all = true;
            return;
        };
        match tokens.as_slice() {
            [] => self.all = true,
            [n] if n == "nodes" => self.all = true,
            [n, id, rest @ ..] if n == "nodes" => {
                self.nodes.insert(id.clone());
                let structural = match rest.first().map(String::as_str) {
                    None => true,
                    Some(f) => matches!(f, "parent" | "use" | "params" | "with" | "repeat"),
                };
                self.structural |= structural;
            }
            [m] if m == "materials" => self.all_materials = true,
            [m, name, ..] if m == "materials" => {
                self.materials.insert(name.clone());
            }
            [p, ..] if p == "prefabs" => {
                self.structural = true;
                self.sections.insert(p.clone());
            }
            [key, ..] => {
                self.sections.insert(key.clone());
            }
        }
    }
}

#[derive(Debug, Clone)]
struct NodeEntry {
    own: Hash,
    mat: Hash,
    subtree: Hash,
    parent: Option<String>,
    geometry: Option<Hash>,
    artifact: Option<Arc<Artifact>>,
}

/// What one update did.
#[derive(Debug, Default, Clone)]
pub struct Update {
    /// Nodes whose content (or material) changed, or that are new, in id order.
    pub dirty: Vec<String>,
    pub removed: usize,
    pub counts: Counts,
    /// Every node was rehashed (whole document or structural edit).
    pub full: bool,
}

#[derive(Debug, Default, Clone)]
pub struct Dag {
    sections: BTreeMap<String, Hash>,
    materials: BTreeMap<String, Hash>,
    authored: BTreeMap<String, Hash>,
    nodes: HashMap<String, NodeEntry>,
    /// Child ids per parent id, sorted; roots under "".
    children: HashMap<String, Vec<String>>,
    root: Hash,
}

fn geometry_of(scene: &Scene, id: &str) -> Option<Geometry> {
    let g = &scene.nodes.get(id)?.mesh.as_ref()?.geometry;
    // Models come from files the renderer loads; they have no procedural build.
    (!matches!(g, Geometry::Model(_))).then(|| g.clone())
}

impl Dag {
    /// Hash of the whole scene's content.
    pub fn root(&self) -> &Hash {
        &self.root
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Nodes holding a geometry artifact.
    pub fn mesh_nodes(&self) -> usize {
        self.nodes.values().filter(|n| n.artifact.is_some()).count()
    }

    /// Distinct geometries in use.
    pub fn geometries(&self) -> usize {
        let keys: BTreeSet<&Hash> = self
            .nodes
            .values()
            .filter_map(|n| n.geometry.as_ref())
            .collect();
        keys.len()
    }

    pub fn artifact(&self, id: &str) -> Option<&Arc<Artifact>> {
        self.nodes.get(id)?.artifact.as_ref()
    }

    pub fn subtree(&self, id: &str) -> Option<&Hash> {
        self.nodes.get(id).map(|n| &n.subtree)
    }

    /// The authored-document hashes only, to [`Dag::diff`] against after an
    /// update.
    pub fn snapshot(&self) -> Dag {
        Dag {
            sections: self.sections.clone(),
            materials: self.materials.clone(),
            authored: self.authored.clone(),
            ..Dag::default()
        }
    }

    /// Give every geometry back to the cache (the session is closing).
    pub fn release(&mut self, cache: &mut ArtifactCache) {
        for n in self.nodes.values() {
            if let Some(k) = &n.geometry {
                cache.release(k);
            }
        }
        self.nodes.clear();
    }

    /// Bring the DAG up to date with `doc` (the canonical document) and
    /// `scene` (its typed form), rehashing what `touched` names.
    pub fn update(
        &mut self,
        doc: &Value,
        scene: &Scene,
        touched: &Touched,
        cache: &mut ArtifactCache,
    ) -> Update {
        let empty = serde_json::Map::new();
        let obj = doc.as_object().unwrap_or(&empty);
        let all = touched.all;

        if all {
            self.sections.clear();
        }
        let keys: Vec<&String> = if all {
            obj.keys().collect()
        } else {
            touched.sections.iter().collect()
        };
        for key in keys {
            if key == "nodes" || key == "materials" {
                continue;
            }
            match obj.get(key.as_str()) {
                Some(v) => self
                    .sections
                    .insert(key.clone(), hash_keyed("section", key, v)),
                None => self.sections.remove(key.as_str()),
            };
        }

        let mats = obj.get("materials").and_then(Value::as_object);
        let mut changed_mats: BTreeSet<String> = BTreeSet::new();
        if all || touched.all_materials {
            let mut next = BTreeMap::new();
            for (name, v) in mats.into_iter().flatten() {
                next.insert(name.clone(), hash_keyed("material", name, v));
            }
            for name in self.materials.keys().chain(next.keys()) {
                if self.materials.get(name) != next.get(name) {
                    changed_mats.insert(name.clone());
                }
            }
            self.materials = next;
        } else {
            for name in &touched.materials {
                let next = mats
                    .and_then(|m| m.get(name))
                    .map(|v| hash_keyed("material", name, v));
                if self.materials.get(name) != next.as_ref() {
                    changed_mats.insert(name.clone());
                }
                match next {
                    Some(h) => self.materials.insert(name.clone(), h),
                    None => self.materials.remove(name),
                };
            }
        }

        let docs = obj.get("nodes").and_then(Value::as_object);
        if all {
            self.authored.clear();
            for (id, v) in docs.into_iter().flatten() {
                self.authored.insert(id.clone(), hash_keyed("node", id, v));
            }
        } else {
            for id in &touched.nodes {
                match docs.and_then(|d| d.get(id)) {
                    Some(v) => self.authored.insert(id.clone(), hash_keyed("node", id, v)),
                    None => self.authored.remove(id),
                };
            }
        }

        let expanded = scene.expanded();
        let templated = matches!(expanded, std::borrow::Cow::Owned(_));
        let full = all || touched.structural || templated;
        let mut up = Update {
            full,
            ..Update::default()
        };
        let mat_hash = |materials: &BTreeMap<String, Hash>, id: &str| -> Hash {
            match expanded.nodes.get(id).and_then(|n| n.material()) {
                Some(name) => materials.get(name).copied().unwrap_or_else(|| {
                    Builder::new("material-ref").bytes(name.as_bytes()).finish()
                }),
                None => [0; 32],
            }
        };
        let own_hash = |authored: &BTreeMap<String, Hash>, id: &str| -> Hash {
            match (templated, authored.get(id)) {
                (false, Some(h)) => *h,
                _ => expanded
                    .nodes
                    .get(id)
                    .map_or([0; 32], |n| hash_keyed("expanded-node", id, n)),
            }
        };

        let mut dirty: BTreeSet<String> = BTreeSet::new();
        if full {
            let mut old = std::mem::take(&mut self.nodes);
            for (id, node) in &expanded.nodes {
                let own = own_hash(&self.authored, id);
                let mat = mat_hash(&self.materials, id);
                let prev = old.remove(id);
                let clean = prev.as_ref().is_some_and(|p| p.own == own && p.mat == mat);
                let mut entry = prev.unwrap_or(NodeEntry {
                    own,
                    mat,
                    subtree: [0; 32],
                    parent: None,
                    geometry: None,
                    artifact: None,
                });
                entry.parent = node
                    .parent
                    .clone()
                    .filter(|p| expanded.nodes.contains_key(p));
                if !clean {
                    entry.own = own;
                    entry.mat = mat;
                    set_geometry(
                        &mut entry,
                        geometry_of(&expanded, id),
                        cache,
                        &mut up.counts,
                    );
                    dirty.insert(id.clone());
                }
                self.nodes.insert(id.clone(), entry);
            }
            up.removed = old.len();
            for gone in old.values() {
                if let Some(k) = &gone.geometry {
                    cache.release(k);
                }
            }
            self.children.clear();
            let mut ids: Vec<&String> = self.nodes.keys().collect();
            ids.sort();
            for id in ids {
                let parent = self.nodes[id].parent.clone().unwrap_or_default();
                self.children.entry(parent).or_default().push(id.clone());
            }
            self.rehash_all_subtrees();
        } else {
            let mut todo: BTreeSet<String> = touched
                .nodes
                .iter()
                .filter(|id| self.nodes.contains_key(*id))
                .cloned()
                .collect();
            if !changed_mats.is_empty() {
                for (id, node) in &expanded.nodes {
                    if node.material().is_some_and(|m| changed_mats.contains(m)) {
                        todo.insert(id.clone());
                    }
                }
            }
            for id in todo {
                let own = own_hash(&self.authored, &id);
                let mat = mat_hash(&self.materials, &id);
                let entry = self.nodes.get_mut(&id).expect("filtered above");
                if entry.own == own && entry.mat == mat {
                    continue;
                }
                entry.own = own;
                entry.mat = mat;
                set_geometry(entry, geometry_of(&expanded, &id), cache, &mut up.counts);
                dirty.insert(id);
            }
            // Ancestors of a dirty node change subtree hash; deepest first is
            // not needed because each walk recomputes up to the root.
            for id in &dirty {
                let mut at = Some(id.clone());
                while let Some(cur) = at {
                    self.rehash_subtree(&cur);
                    at = self.nodes[&cur].parent.clone();
                }
            }
        }

        let mut root = Builder::new("scene");
        for (k, h) in &self.sections {
            root.bytes(k.as_bytes()).hash(h);
        }
        for (k, h) in &self.materials {
            root.bytes(k.as_bytes()).hash(h);
        }
        for id in self.children.get("").into_iter().flatten() {
            root.bytes(id.as_bytes()).hash(&self.nodes[id].subtree);
        }
        self.root = root.finish();

        let served = self.nodes.values().filter(|n| n.artifact.is_some()).count() as u32;
        up.counts.hits = served.saturating_sub(up.counts.misses);
        up.dirty = dirty.into_iter().collect();
        cache.trim();
        up
    }

    fn rehash_subtree(&mut self, id: &str) {
        let n = &self.nodes[id];
        let mut b = Builder::new("subtree");
        b.hash(&n.own).hash(&n.mat);
        for c in self.children.get(id).into_iter().flatten() {
            b.bytes(c.as_bytes()).hash(&self.nodes[c].subtree);
        }
        let h = b.finish();
        self.nodes.get_mut(id).expect("present").subtree = h;
    }

    /// Post-order over the forest without recursion (deep rigs are fine).
    fn rehash_all_subtrees(&mut self) {
        let mut stack: Vec<(String, bool)> = self
            .children
            .get("")
            .into_iter()
            .flatten()
            .map(|id| (id.clone(), false))
            .collect();
        let mut seen: BTreeSet<String> = BTreeSet::new();
        while let Some((id, expanded)) = stack.pop() {
            if expanded {
                self.rehash_subtree(&id);
                continue;
            }
            if !seen.insert(id.clone()) {
                continue;
            }
            stack.push((id.clone(), true));
            for c in self.children.get(&id).into_iter().flatten() {
                stack.push((c.clone(), false));
            }
        }
        // Parent cycles are reported by validation; give their nodes a hash too.
        let rest: Vec<String> = self
            .nodes
            .keys()
            .filter(|id| !seen.contains(*id))
            .cloned()
            .collect();
        for id in rest {
            self.rehash_subtree(&id);
        }
    }

    /// The change set that turns the document hashed in `self` (`old_doc`)
    /// into the one hashed in `new` (`new_doc`), at field granularity, as
    /// if the edit had been sent as a patch.
    pub fn diff(&self, new: &Dag, old_doc: &Value, new_doc: &Value) -> ChangeSet {
        let mut ops: Vec<PatchOp> = Vec::new();
        let mut path = |p: String| {
            ops.push(PatchOp::Replace {
                path: p,
                value: Value::Null,
            })
        };
        for key in union(&self.sections, &new.sections) {
            if self.sections.get(key) != new.sections.get(key) {
                path(format!("/{}", escape(key)));
            }
        }
        for name in union(&self.materials, &new.materials) {
            if self.materials.get(name) != new.materials.get(name) {
                path(format!("/materials/{}", escape(name)));
            }
        }
        for id in union(&self.authored, &new.authored) {
            let (a, b) = (self.authored.get(id), new.authored.get(id));
            if a == b {
                continue;
            }
            let base = format!("/nodes/{}", escape(id));
            let (Some(_), Some(_)) = (a, b) else {
                path(base);
                continue;
            };
            let field = |doc: &Value| doc.get("nodes").and_then(|n| n.get(id)).cloned();
            let (Some(Value::Object(x)), Some(Value::Object(y))) = (field(old_doc), field(new_doc))
            else {
                path(base);
                continue;
            };
            for k in union_keys(&x, &y) {
                let (fa, fb) = (x.get(k), y.get(k));
                if fa == fb {
                    continue;
                }
                match (k.as_str(), fa, fb) {
                    ("mesh" | "text", Some(Value::Object(ma)), Some(Value::Object(mb))) => {
                        for sub in union_keys(ma, mb) {
                            if ma.get(sub) != mb.get(sub) {
                                path(format!("{base}/{k}/{}", escape(sub)));
                            }
                        }
                    }
                    _ => path(format!("{base}/{}", escape(k))),
                }
            }
        }
        ChangeSet::from_patch(&ops)
    }
}

fn set_geometry(
    entry: &mut NodeEntry,
    g: Option<Geometry>,
    cache: &mut ArtifactCache,
    counts: &mut Counts,
) {
    let key = g.as_ref().map(|g| hash::of("geometry", g));
    if key == entry.geometry {
        return;
    }
    if let Some(old) = &entry.geometry {
        cache.release(old);
    }
    entry.artifact = match (&key, &g) {
        (Some(k), Some(g)) => Some(cache.acquire(*k, g, counts)),
        _ => None,
    };
    entry.geometry = key;
}

fn hash_keyed<T: serde::Serialize + ?Sized>(tag: &str, key: &str, v: &T) -> Hash {
    Builder::new(tag)
        .bytes(key.as_bytes())
        .hash(&hash::of(tag, v))
        .finish()
}

fn union<'a>(a: &'a BTreeMap<String, Hash>, b: &'a BTreeMap<String, Hash>) -> BTreeSet<&'a String> {
    a.keys().chain(b.keys()).collect()
}

fn union_keys<'a>(
    a: &'a serde_json::Map<String, Value>,
    b: &'a serde_json::Map<String, Value>,
) -> BTreeSet<&'a String> {
    a.keys().chain(b.keys()).collect()
}

fn escape(token: &str) -> String {
    token.replace('~', "~0").replace('/', "~1")
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_spec::{Dirty, SceneStream};
    use serde_json::json;

    fn scene(n: usize) -> Value {
        let mut nodes = serde_json::Map::new();
        nodes.insert("group".into(), json!({}));
        for i in 0..n {
            nodes.insert(
                format!("n{i}"),
                json!({"parent": "group", "transform": {"position": [i as f32, 0, 0]},
                       "mesh": {"geometry": {"sphere": {"radius": 0.1 + (i % 4) as f32 * 0.1}}, "material": "m"}}),
            );
        }
        json!({"materials": {"m": {"color": "#ff0000"}}, "nodes": nodes})
    }

    fn open(v: &Value, cache: &mut ArtifactCache) -> (SceneStream, Dag, Update) {
        let s = SceneStream::from_value(v).unwrap();
        let mut d = Dag::default();
        let up = d.update(s.document(), s.scene(), &Touched::everything(), cache);
        (s, d, up)
    }

    fn patch(s: &mut SceneStream, d: &mut Dag, ops: Value, cache: &mut ArtifactCache) -> Update {
        let ops: Vec<PatchOp> = serde_json::from_value(ops).unwrap();
        s.apply(&ops).unwrap();
        d.update(s.document(), s.scene(), &Touched::from_patch(&ops), cache)
    }

    #[test]
    fn shared_geometry_builds_once() {
        let mut c = ArtifactCache::new(1 << 30);
        let (_, d, up) = open(&scene(20), &mut c);
        assert!(up.full);
        assert_eq!(up.counts.misses, 4, "four distinct radii");
        assert_eq!(up.counts.hits, 16);
        assert_eq!(up.dirty.len(), 21);
        assert_eq!(
            (d.node_count(), d.mesh_nodes(), d.geometries()),
            (21, 20, 4)
        );
    }

    #[test]
    fn transform_edit_rebuilds_nothing() {
        let mut c = ArtifactCache::new(1 << 30);
        let (mut s, mut d, _) = open(&scene(20), &mut c);
        let (root, group) = (*d.root(), *d.subtree("group").unwrap());
        let other = *d.subtree("n7").unwrap();
        let up = patch(
            &mut s,
            &mut d,
            json!([{"op": "replace", "path": "/nodes/n3/transform/position", "value": [9, 9, 9]}]),
            &mut c,
        );
        assert!(!up.full);
        assert_eq!(up.dirty, vec!["n3"]);
        assert_eq!(
            up.counts,
            Counts {
                hits: 20,
                misses: 0
            }
        );
        assert_ne!(*d.root(), root);
        assert_ne!(*d.subtree("group").unwrap(), group, "ancestors change");
        assert_eq!(*d.subtree("n7").unwrap(), other, "siblings do not");
    }

    #[test]
    fn material_and_geometry_edits() {
        let mut c = ArtifactCache::new(1 << 30);
        let (mut s, mut d, _) = open(&scene(8), &mut c);
        let up = patch(
            &mut s,
            &mut d,
            json!([{"op": "replace", "path": "/materials/m/color", "value": "#00ff00"}]),
            &mut c,
        );
        assert_eq!(up.dirty.len(), 8, "every user of the material");
        assert_eq!(up.counts.misses, 0);
        let up = patch(
            &mut s,
            &mut d,
            json!([{"op": "replace", "path": "/nodes/n1/mesh/geometry", "value": {"box": {}}}]),
            &mut c,
        );
        assert_eq!(up.dirty, vec!["n1"]);
        assert_eq!(up.counts.misses, 1);
        // Back to a sphere radius another node uses: a hit, no build.
        let up = patch(
            &mut s,
            &mut d,
            json!([{"op": "replace", "path": "/nodes/n1/mesh/geometry", "value": {"sphere": {"radius": 0.1}}}]),
            &mut c,
        );
        assert_eq!(up.counts.misses, 0);
    }

    #[test]
    fn same_content_same_root_and_structure_edits() {
        let mut c = ArtifactCache::new(1 << 30);
        let (_, a, _) = open(&scene(10), &mut c);
        let (mut s, mut b, up) = open(&scene(10), &mut c);
        assert_eq!(a.root(), b.root());
        assert_eq!(up.counts.misses, 0, "second session hits the shared cache");
        let up = patch(
            &mut s,
            &mut b,
            json!([{"op": "remove", "path": "/nodes/n9"}]),
            &mut c,
        );
        assert!(up.full);
        assert_eq!(up.removed, 1);
        assert!(up.dirty.is_empty());
        assert_eq!(b.node_count(), 10);
    }

    #[test]
    fn diff_matches_the_patch_classification() {
        let mut c = ArtifactCache::new(1 << 30);
        let base = scene(6);
        let (s0, d0, _) = open(&base, &mut c);
        let edit = |f: &dyn Fn(&mut Value)| {
            let mut v = base.clone();
            f(&mut v);
            let (s1, d1, _) = open(&v, &mut ArtifactCache::new(1 << 30));
            d0.diff(&d1, s0.document(), s1.document())
        };
        let cs = edit(&|v| v["nodes"]["n2"]["transform"]["position"] = json!([5, 5, 5]));
        assert_eq!(cs.dirty, Dirty::TRANSFORM);
        assert_eq!(cs.nodes.iter().collect::<Vec<_>>(), vec!["n2"]);
        let cs = edit(&|v| v["camera"] = json!({"position": [0, 2, 9]}));
        assert_eq!(cs.dirty, Dirty::CAMERA);
        let cs = edit(&|v| v["materials"]["m"]["roughness"] = json!(0.9));
        assert_eq!(cs.dirty, Dirty::MATERIAL);
        assert!(cs.materials.contains("m"));
        let cs = edit(&|v| v["nodes"]["n1"]["mesh"]["material"] = json!("other"));
        assert_eq!(cs.dirty, Dirty::MATERIAL);
        let cs = edit(&|v| v["nodes"]["n1"]["mesh"]["geometry"] = json!({"box": {}}));
        assert_eq!(cs.dirty, Dirty::GEOMETRY);
        let cs = edit(&|v| {
            v["nodes"].as_object_mut().unwrap().remove("n5");
        });
        assert!(cs.dirty.contains(Dirty::STRUCTURE));
        assert_eq!(edit(&|_| {}).dirty, Dirty::NONE);
    }
}
