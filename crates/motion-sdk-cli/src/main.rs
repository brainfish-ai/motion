//! # motion-sdk-cli (planned)
//!
//! Command line entry point: `motion-sdk validate`, `motion-sdk render`
//! (headless PNG/MP4/GIF with X and slide presets). Not implemented yet.

fn main() {
    println!(
        "motion-sdk {} (spec v{}) - CLI coming in a later milestone",
        env!("CARGO_PKG_VERSION"),
        motion_sdk_spec::SPEC_VERSION
    );
}
