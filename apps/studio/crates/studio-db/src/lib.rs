//! Scene storage for Motion Studio.

pub mod history;
pub mod model;
pub mod project;
pub mod schema;
pub mod seeds;
pub mod store;

pub use history::History;
pub use model::*;
pub use store::{MaterialKey, ObjectKey, SceneStore};

#[cfg(test)]
mod tests {
    use super::*;

    fn lamp() -> SceneStore {
        SceneStore::from_document(seeds::load("architectural-desk-lamp").unwrap().document)
    }

    #[test]
    fn every_sample_project_loads() {
        for id in seeds::PROJECT_IDS {
            let seed = seeds::load(id).unwrap_or_else(|| panic!("{id}"));
            assert_eq!(seed.document.id, id);
            let store = SceneStore::from_document(seed.document.clone());
            assert_eq!(store.to_document(), seed.document);
        }
    }

    #[test]
    fn sample_lamp_is_deterministic() {
        assert_eq!(lamp().hash(), lamp().hash());
        assert_eq!(lamp().objects().count(), 11);
        let lines: usize = lamp()
            .settings
            .scripts
            .iter()
            .map(|s| s.source.lines().count())
            .sum();
        assert_eq!(lines as u32, lamp().settings.loc);
    }

    #[test]
    fn hash_changes_with_content() {
        let mut store = lamp();
        let before = store.hash();
        store.material_mut("brass").unwrap().roughness = 0.5;
        assert_ne!(store.hash(), before);
    }

    #[test]
    fn history_round_trip() {
        let mut history: History<u32, ()> = History::default();
        history.record("one", 0, ());
        history.record("two", 1, ());
        assert_eq!(history.undo(2).unwrap().snapshot, 1);
        assert_eq!(history.undo(1).unwrap().snapshot, 0);
        assert!(history.undo(0).is_none());
        assert_eq!(history.redo(0).unwrap().snapshot, 1);
        assert_eq!(history.redo_labels(), vec!["two"]);
    }

    #[test]
    fn project_folder_round_trip() {
        let dir = std::env::temp_dir().join(format!("motion-studio-db-{}", std::process::id()));
        let doc = lamp().to_document();
        let roles = [(
            "planner".to_string(),
            "anthropic/claude-opus-5-6".to_string(),
        )]
        .into();
        project::save(&dir, &doc, "dusk-brass-finish", roles).unwrap();
        let (file, loaded) = project::load(&dir).unwrap();
        assert_eq!(file.branch, "dusk-brass-finish");
        assert_eq!(loaded, doc);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn schema_lists_inspector_types() {
        let schema = schema::inspector_schema();
        assert!(schema["types"]["Material"]["properties"]["roughness"].is_object());
    }
}
