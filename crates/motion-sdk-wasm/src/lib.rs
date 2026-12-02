//! # motion-sdk-wasm
//!
//! Motion SDK in the browser. The renderer draws into a canvas on WebGPU, or
//! on WebGL2 through the fallback build (feature `webgl`), and JavaScript
//! drives it with **one call per frame**:
//!
//! ```js
//! engine.frame(t, width, height, inputCount, messages /* NDJSON or undefined */)
//! ```
//!
//! * Pointer and scroll input is written into a shared `Float32Array`
//!   ([`input`] records) before the call, so no objects cross the boundary.
//! * `messages` batches everything textual that arrived since the last frame:
//!   JSON patches (an op object or an array of ops per line) plus `key` and
//!   `event` inputs. It is `undefined` on most frames.
//! * Frame counters come back through a shared stats array.
//! * Hosts that drive nodes every frame (games, physics, drag handles) write
//!   transform [`overrides`] into a second shared array and set the camera
//!   directly, skipping patch parsing and validation.
//!
//! * The opt-in WebXR bundles (feature `xr`) add `set_view`: the host
//!   renders each eye with the headset's view and projection ([`xr`]).
//!
//! The input and message handling in this crate is platform independent and
//! tested natively; only the canvas glue in `web` is wasm-specific.

pub mod input;
pub mod messages;
pub mod overrides;
#[cfg(any(feature = "xr", test))]
pub mod xr;

#[cfg(target_arch = "wasm32")]
mod web;

pub use motion_sdk_render as render;

/// Validate scene JSON with the full authoring validator and return the
/// report as JSON (`{"issues": [...]}`, see `schema/report.schema.json`).
/// `final_doc` treats dangling references as errors instead of warnings.
#[cfg(feature = "authoring")]
pub fn validate_json(scene: &str, final_doc: bool) -> String {
    let mode = if final_doc {
        motion_sdk_spec::Mode::Final
    } else {
        motion_sdk_spec::Mode::Streaming
    };
    let report = motion_sdk_spec::validate_str(scene, mode).report;
    serde_json::to_string(&report).unwrap_or_else(|_| r#"{"issues":[]}"#.into())
}

#[cfg(all(test, feature = "authoring"))]
mod tests {
    use super::validate_json;
    use serde_json::Value;

    #[test]
    fn validate_json_returns_structured_issues() {
        let ok: Value = serde_json::from_str(&validate_json("{}", true)).unwrap();
        assert_eq!(ok["issues"].as_array().unwrap().len(), 0);
        let bad: Value = serde_json::from_str(&validate_json(
            r#"{"nodes": {"a": {"mesh": {"geometry": {"spher": {}}}}}}"#,
            true,
        ))
        .unwrap();
        let issue = &bad["issues"][0];
        assert_eq!(issue["severity"], "error");
        assert!(issue["path"].as_str().unwrap().starts_with("/nodes/a"));
        assert!(!issue["suggested_fix"].as_str().unwrap().is_empty());
        let broken: Value = serde_json::from_str(&validate_json("{", true)).unwrap();
        assert_eq!(broken["issues"][0]["code"], "invalid_json");
    }
}
