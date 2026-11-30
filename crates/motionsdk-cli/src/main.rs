//! # motionsdk-cli (planned)
//!
//! Command line entry point: `motionsdk validate`, `motionsdk render`
//! (headless PNG/MP4/GIF with X and slide presets). Not implemented yet.

fn main() {
    println!(
        "motionsdk {} (spec v{}) - CLI coming in a later milestone",
        env!("CARGO_PKG_VERSION"),
        motionsdk_spec::SPEC_VERSION
    );
}
