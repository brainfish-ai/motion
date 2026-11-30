use motion_sdk_render::Renderer;
use motion_sdk_spec::Scene;

/// A renderer, or `None` (skip) when no GPU adapter exists. CI sets
/// `MOTION_SDK_REQUIRE_GPU=1` so missing adapters fail loudly there.
pub fn renderer(scene: &Scene) -> Option<Renderer> {
    match Renderer::new(scene) {
        Ok(r) => Some(r),
        Err(e) if std::env::var_os("MOTION_SDK_REQUIRE_GPU").is_none() => {
            eprintln!("skipping GPU test: {e}");
            None
        }
        Err(e) => panic!("{e}"),
    }
}
