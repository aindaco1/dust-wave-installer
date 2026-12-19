fn main() {
    println!("cargo:rustc-check-cfg=cfg(dustwave_siri_preview)");
    tauri_build::build()
}
