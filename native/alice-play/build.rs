fn main() {
    // ol-input's lib root is a napi surface: its rlib references Node-API
    // symbols that only exist inside the Electron process that loads the
    // cdylib. alice-play links the rlib for its platform/control/capture
    // modules and never calls a napi entry point, so — exactly as napi
    // cdylibs do — leave those symbols for lazy resolution at runtime.
    #[cfg(target_os = "macos")]
    println!("cargo:rustc-link-arg=-Wl,-undefined,dynamic_lookup");
}
