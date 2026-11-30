//! # scenewright-cli (planned)
//!
//! Command line entry point: `scenewright validate`, `scenewright render`
//! (headless PNG/MP4/GIF with X and slide presets). Not implemented yet.

fn main() {
    println!(
        "scenewright {} (spec v{}) - CLI coming in a later milestone",
        env!("CARGO_PKG_VERSION"),
        scenewright_spec::SPEC_VERSION
    );
}
