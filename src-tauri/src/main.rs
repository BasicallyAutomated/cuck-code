// Release builds on Windows are GUI-subsystem apps (no console window); debug builds keep the console
// for logs. All logic lives in the library so mobile targets share it (see lib.rs).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    linux_gpu_defaults();
    app_shell_lib::run();
}

/// `WebKitGTK` on NVIDIA's proprietary driver: its DMA-BUF hand-off draws a blank window, and switching DMA-BUF off
/// drops `WebKit` to CPU rendering (measured on buildbox 2026-11-24: no GL library in the web process, a slow app). Keeping
/// the GPU renderer and handing frames over through shared memory is fast and draws. Only when the person set neither
/// variable, and only on NVIDIA's driver (other drivers keep `WebKit`'s own default). Runs before any thread exists.
#[cfg(target_os = "linux")]
#[allow(unsafe_code)] // std::env::set_var is unsafe in Rust 2024; sound here: it runs before any thread exists.
fn linux_gpu_defaults() {
    let unset = |name: &str| std::env::var_os(name).is_none();
    if std::path::Path::new("/proc/driver/nvidia/version").exists()
        && unset("WEBKIT_DMABUF_RENDERER_FORCE_SHM")
        && unset("WEBKIT_DISABLE_DMABUF_RENDERER")
    {
        // SAFETY: the first thing main does, before tauri or any other thread starts.
        unsafe { std::env::set_var("WEBKIT_DMABUF_RENDERER_FORCE_SHM", "1") };
    }
}

#[cfg(not(target_os = "linux"))]
fn linux_gpu_defaults() {}
