//! The JavaScript bindings (wasm32 only).

use motion_sdk_render::Image;
use wasm_bindgen::prelude::*;

/// A traced still: sRGB RGBA8, row 0 at the top. Call `free()` when done.
#[wasm_bindgen]
pub struct Still(Image);

#[wasm_bindgen]
impl Still {
    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.0.width
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.0.height
    }

    /// The pixels, `width * height * 4` bytes.
    pub fn rgba(&self) -> Vec<u8> {
        self.0.data.clone()
    }

    /// The pixels as a PNG file.
    pub fn png(&self) -> Vec<u8> {
        self.0.encode_png()
    }
}

/// Path-trace `scene` (JSON) at time `time` with `samples` rays per pixel and
/// up to `bounces` bounces. A width or height of 0 takes the scene canvas.
/// `camera` is empty or `[px, py, pz, tx, ty, tz, fov]`, where NaN keeps the
/// scene's value. Throws with the validation issues for an invalid scene.
#[wasm_bindgen]
pub fn render(
    scene: &str,
    width: u32,
    height: u32,
    samples: u32,
    bounces: u32,
    time: f64,
    camera: &[f32],
) -> Result<Still, JsError> {
    crate::trace(scene, width, height, samples, bounces, time, camera)
        .map(Still)
        .map_err(|e| JsError::new(&e))
}
