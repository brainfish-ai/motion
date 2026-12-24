//! Arena storage for a scene. Objects and materials live in slotmaps and are
//! addressed externally by their stable string ids.

use crate::model::{Document, Material, SceneObject};
use slotmap::{SlotMap, new_key_type};
use std::collections::HashMap;

new_key_type! {
    pub struct ObjectKey;
    pub struct MaterialKey;
}

#[derive(Debug, Clone)]
pub struct SceneStore {
    objects: SlotMap<ObjectKey, SceneObject>,
    object_order: Vec<ObjectKey>,
    object_ids: HashMap<String, ObjectKey>,
    materials: SlotMap<MaterialKey, Material>,
    material_order: Vec<MaterialKey>,
    material_ids: HashMap<String, MaterialKey>,
    /// Everything that is not an arena. Its `objects` and `materials` stay empty.
    pub settings: Document,
}

impl SceneStore {
    pub fn from_document(mut doc: Document) -> Self {
        let mut objects = SlotMap::with_key();
        let mut object_order = Vec::new();
        let mut object_ids = HashMap::new();
        for object in doc.objects.drain(..) {
            let id = object.id.clone();
            let key = objects.insert(object);
            object_order.push(key);
            object_ids.insert(id, key);
        }
        let mut materials = SlotMap::with_key();
        let mut material_order = Vec::new();
        let mut material_ids = HashMap::new();
        for material in doc.materials.drain(..) {
            let id = material.id.clone();
            let key = materials.insert(material);
            material_order.push(key);
            material_ids.insert(id, key);
        }
        Self {
            objects,
            object_order,
            object_ids,
            materials,
            material_order,
            material_ids,
            settings: doc,
        }
    }

    pub fn to_document(&self) -> Document {
        let mut doc = self.settings.clone();
        doc.objects = self.objects().cloned().collect();
        doc.materials = self.materials().cloned().collect();
        doc
    }

    pub fn objects(&self) -> impl Iterator<Item = &SceneObject> {
        self.object_order.iter().map(|k| &self.objects[*k])
    }

    pub fn materials(&self) -> impl Iterator<Item = &Material> {
        self.material_order.iter().map(|k| &self.materials[*k])
    }

    pub fn object(&self, id: &str) -> Option<&SceneObject> {
        self.object_ids.get(id).map(|k| &self.objects[*k])
    }

    pub fn object_mut(&mut self, id: &str) -> Option<&mut SceneObject> {
        let key = *self.object_ids.get(id)?;
        self.objects.get_mut(key)
    }

    pub fn object_index(&self, id: &str) -> Option<usize> {
        let key = self.object_ids.get(id)?;
        self.object_order.iter().position(|k| k == key)
    }

    /// Adds an object at `index` in outliner order. The caller checks the id is free.
    pub fn insert_object(&mut self, index: usize, object: SceneObject) {
        let id = object.id.clone();
        let key = self.objects.insert(object);
        let index = index.min(self.object_order.len());
        self.object_order.insert(index, key);
        self.object_ids.insert(id, key);
    }

    pub fn remove_object(&mut self, id: &str) -> Option<(usize, SceneObject)> {
        let index = self.object_index(id)?;
        let key = self.object_ids.remove(id)?;
        self.object_order.remove(index);
        self.objects.remove(key).map(|object| (index, object))
    }

    pub fn material_index(&self, id: &str) -> Option<usize> {
        let key = self.material_ids.get(id)?;
        self.material_order.iter().position(|k| k == key)
    }

    pub fn insert_material(&mut self, index: usize, material: Material) {
        let id = material.id.clone();
        let key = self.materials.insert(material);
        let index = index.min(self.material_order.len());
        self.material_order.insert(index, key);
        self.material_ids.insert(id, key);
    }

    pub fn remove_material(&mut self, id: &str) -> Option<(usize, Material)> {
        let index = self.material_index(id)?;
        let key = self.material_ids.remove(id)?;
        self.material_order.remove(index);
        self.materials.remove(key).map(|material| (index, material))
    }

    pub fn material(&self, id: &str) -> Option<&Material> {
        self.material_ids.get(id).map(|k| &self.materials[*k])
    }

    pub fn material_mut(&mut self, id: &str) -> Option<&mut Material> {
        let key = *self.material_ids.get(id)?;
        self.materials.get_mut(key)
    }

    pub fn script(&self, name: &str) -> Option<&str> {
        self.settings
            .scripts
            .iter()
            .find(|s| s.name == name)
            .map(|s| s.source.as_str())
    }

    pub fn set_script(&mut self, name: &str, source: String) -> bool {
        match self.settings.scripts.iter_mut().find(|s| s.name == name) {
            Some(script) => {
                script.source = source;
                true
            }
            None => false,
        }
    }

    /// Content hash of the whole document.
    pub fn hash(&self) -> String {
        let bytes = serde_json::to_vec(&self.to_document()).expect("document serialises");
        blake3::hash(&bytes).to_hex().to_string()
    }
}
