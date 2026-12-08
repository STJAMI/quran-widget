use flate2::{write::GzEncoder, Compression};
use std::env;
use std::fs;
use std::io::Write;
use std::path::PathBuf;

fn main() {
    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR"));
    let data_path = manifest_dir.join("..").join("assets").join("data").join("ayats.json");
    println!("cargo:rerun-if-changed={}", data_path.display());

    let raw = fs::read(&data_path).unwrap_or_else(|e| {
        panic!("Failed to read {}: {}", data_path.display(), e);
    });

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR"));
    let gz_path = out_dir.join("ayats.json.gz");

    let mut encoder = GzEncoder::new(Vec::new(), Compression::best());
    encoder.write_all(&raw).expect("gzip write failed");
    let compressed = encoder.finish().expect("gzip finish failed");
    fs::write(&gz_path, compressed).expect("failed to write compressed ayats.json.gz");

    tauri_build::build();
}
