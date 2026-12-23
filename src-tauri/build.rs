fn main() {
    // The context macro needs the frontend folder to exist, even for `cargo test` on a fresh clone.
    let _ = std::fs::create_dir_all("../dist");
    tauri_build::build();
}
