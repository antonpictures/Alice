//! alice-mirage — the Mirage vision organ, in Rust.
//!
//!   alice-mirage read [--compact] < image → {"ok":bool,"text":"<mirage json>","error":...}
//!
//! The Cactus engine is a native dylib with a C ABI; this organ dlopens it
//! (no build-time link, no Python) and calls cactus_load + cactus_describe.
//! Resolution order: $ALICE_MIRAGE_LIB / $CACTUS_LIB_PATH, then the cactus
//! cache (~/.cache/cactus/engine/*/*/libcactus.dylib); weights likewise via
//! $ALICE_MIRAGE_WEIGHTS or ~/.cache/cactus/models/mirage/*/*.cact. Missing
//! engine or weights fail open as ok:false — the caller falls back to OCR,
//! never to an invented description. Image bytes on stdin, JSON on stdout.

use std::io::Read as _;
use std::os::raw::{c_char, c_int, c_uchar};
use std::path::PathBuf;
use std::process::ExitCode;

use libloading::{Library, Symbol};

type LoadFn = unsafe extern "C" fn(*const c_uchar, u64) -> c_int;
type ModelsFn = unsafe extern "C" fn() -> c_int;
type LastErrorFn = unsafe extern "C" fn() -> *const c_char;
type DescribeFn = unsafe extern "C" fn(
    *const c_uchar,
    c_int,
    c_int,
    *const c_char,
    *const c_char,
    *const c_char,
    *mut c_char,
    c_int,
) -> c_int;

const OUT_BUFFER: usize = 16 * 1024 * 1024;
const MAX_SIDE: u32 = 1280;

fn fail(error: impl Into<String>) -> ExitCode {
    println!(
        "{}",
        serde_json::json!({ "ok": false, "text": "", "error": error.into() })
    );
    ExitCode::from(1)
}

/// Frame-quality measurement on the decoded (pre-resize) pixels: mean
/// luminance + edge energy, classified to one factual line. Mirrors
/// `alice_vision::measure_frame` — keep thresholds in sync with alice-vision.
fn measure_quality(img: &image::DynamicImage) -> (f64, f64, String) {
    let gray = img.to_luma8();
    let (w, h) = (gray.width() as usize, gray.height() as usize);
    let px = gray.as_raw();
    let n = (w * h).max(1);
    let mean: f64 = px.iter().map(|&p| p as f64).sum::<f64>() / n as f64 / 255.0;
    let mut diff = 0.0f64;
    let mut pairs = 0usize;
    for y in 0..h {
        let row = y * w;
        for x in 0..w.saturating_sub(1) {
            diff += (px[row + x + 1] as f64 - px[row + x] as f64).abs() / 255.0;
            pairs += 1;
        }
    }
    let edge = if pairs > 0 { diff / pairs as f64 } else { 0.0 };
    let bright = if mean < 0.03 {
        "almost black"
    } else if mean < 0.12 {
        "very dark"
    } else if mean < 0.30 {
        "dim"
    } else if mean > 0.92 {
        "almost white (blown out)"
    } else {
        "normal brightness"
    };
    let detail = if edge < 0.002 {
        "no detail (flat/blank)"
    } else if edge < 0.010 {
        "little detail"
    } else if edge < 0.040 {
        "some detail"
    } else {
        "good detail"
    };
    let label = if mean < 0.12 && edge < 0.010 {
        "very dark, little detail".to_string()
    } else {
        format!("{bright}, {detail}")
    };
    (mean, edge, label)
}

fn read_stdin_bytes() -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    std::io::stdin()
        .read_to_end(&mut buf)
        .map_err(|e| format!("read stdin: {e}"))?;
    Ok(buf)
}

/// Env override first, then the newest libcactus.dylib in the cactus cache.
fn find_engine() -> Option<PathBuf> {
    for var in ["ALICE_MIRAGE_LIB", "CACTUS_LIB_PATH"] {
        if let Ok(p) = std::env::var(var) {
            let p = p.trim();
            if !p.is_empty() && PathBuf::from(p).exists() {
                return Some(PathBuf::from(p));
            }
        }
    }
    let home = std::env::var_os("HOME")?;
    let base = PathBuf::from(home).join(".cache/cactus/engine");
    let mut found: Option<(std::time::SystemTime, PathBuf)> = None;
    for ver in walk(&base, 1) {
        for sha in walk(&ver, 1) {
            let cand = sha.join("libcactus.dylib");
            if cand.exists() {
                let t = std::fs::metadata(&cand)
                    .and_then(|m| m.modified())
                    .unwrap_or(std::time::UNIX_EPOCH);
                if found.as_ref().map_or(true, |(best, _)| t > *best) {
                    found = Some((t, cand));
                }
            }
        }
    }
    found.map(|(_, p)| p)
}

fn find_weights() -> Option<PathBuf> {
    if let Ok(p) = std::env::var("ALICE_MIRAGE_WEIGHTS") {
        let p = p.trim();
        if !p.is_empty() && PathBuf::from(p).exists() {
            return Some(PathBuf::from(p));
        }
    }
    let home = std::env::var_os("HOME")?;
    let base = PathBuf::from(home).join(".cache/cactus/models/mirage");
    for sha in walk(&base, 1) {
        let cand = sha.join("mirage.cact");
        if cand.exists() {
            return Some(cand);
        }
    }
    None
}

/// Direct children directories of `dir`, depth-limited. Missing dir → empty.
fn walk(dir: &std::path::Path, _depth: u32) -> Vec<PathBuf> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    rd.flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect()
}

struct Engine {
    describe: Symbol<'static, DescribeFn>,
    last_error: Symbol<'static, LastErrorFn>,
}

fn error_text(sym: &Symbol<'static, LastErrorFn>) -> String {
    unsafe {
        let p = sym();
        if p.is_null() {
            return "unknown cactus error".to_string();
        }
        std::ffi::CStr::from_ptr(p).to_string_lossy().into_owned()
    }
}

fn load_engine(weights: &[u8]) -> Result<Engine, String> {
    let path = find_engine().ok_or_else(|| "cactus engine not found (set ALICE_MIRAGE_LIB)".to_string())?;
    // Symbols borrow the Library; leak it for 'static symbols. This process
    // describes one image and exits, so the leak is the right trade.
    let lib: &'static Library = Box::leak(Box::new(
        unsafe { Library::new(&path) }.map_err(|e| format!("dlopen {}: {e}", path.display()))?,
    ));
    let load: Symbol<'static, LoadFn> =
        unsafe { lib.get(b"cactus_load\0") }.map_err(|e| format!("cactus_load symbol: {e}"))?;
    let models: Symbol<'static, ModelsFn> =
        unsafe { lib.get(b"cactus_models\0") }.map_err(|e| format!("cactus_models symbol: {e}"))?;
    let last_error: Symbol<'static, LastErrorFn> = unsafe { lib.get(b"cactus_last_error\0") }
        .map_err(|e| format!("cactus_last_error symbol: {e}"))?;
    let describe: Symbol<'static, DescribeFn> = unsafe { lib.get(b"cactus_describe\0") }
        .map_err(|e| format!("cactus_describe symbol: {e}"))?;

    let code = unsafe { load(weights.as_ptr(), weights.len() as u64) };
    if code < 0 {
        return Err(format!("cactus_load failed: {}", error_text(&last_error)));
    }
    let model_bits = unsafe { models() };
    if model_bits & 4 == 0 {
        return Err("loaded archive is not a Mirage vision model (models bit 4 clear)".to_string());
    }
    Ok(Engine { describe, last_error })
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let compact = args.iter().any(|a| a == "--compact");
    let op = args.iter().find(|a| !a.starts_with('-')).map(|s| s.as_str()).unwrap_or("read");
    if op != "read" && op != "describe" {
        eprintln!("alice-mirage: op must be read|describe");
        return ExitCode::from(2);
    }

    let bytes = match read_stdin_bytes() {
        Ok(b) => b,
        Err(e) => return fail(e),
    };
    if bytes.is_empty() {
        return fail("empty input");
    }
    let img = match image::load_from_memory(&bytes) {
        Ok(i) => i,
        Err(e) => return fail(format!("cannot decode image: {e}")),
    };
    let (luminance, edge_energy, quality) = measure_quality(&img);
    let img = if img.width().max(img.height()) > MAX_SIDE {
        img.thumbnail(MAX_SIDE, MAX_SIDE)
    } else {
        img
    };
    let rgb = img.to_rgb8();
    let (w, h) = (rgb.width() as c_int, rgb.height() as c_int);

    let weights_path = match find_weights() {
        Some(p) => p,
        None => return fail("mirage weights not found (set ALICE_MIRAGE_WEIGHTS)"),
    };
    let weights = match std::fs::read(&weights_path) {
        Ok(b) => b,
        Err(e) => return fail(format!("read weights {}: {e}", weights_path.display())),
    };

    let engine = match load_engine(&weights) {
        Ok(e) => e,
        Err(e) => return fail(e),
    };

    let options = if compact {
        r#"{"sections":["scene","text","reasoning"]}"#
    } else {
        r#"{"sections":["scene","objects","text","relations","reasoning"]}"#
    };
    let options_c = match std::ffi::CString::new(options) {
        Ok(c) => c,
        Err(e) => return fail(format!("options: {e}")),
    };
    let mut out = vec![0u8; OUT_BUFFER];
    let code = unsafe {
        (engine.describe)(
            rgb.as_raw().as_ptr(),
            w,
            h,
            options_c.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            out.as_mut_ptr() as *mut c_char,
            OUT_BUFFER as c_int,
        )
    };
    if code < 0 {
        return fail(format!("cactus_describe failed: {}", error_text(&engine.last_error)));
    }
    let end = out.iter().position(|&b| b == 0).unwrap_or(out.len());
    let text = String::from_utf8_lossy(&out[..end]).into_owned();
    // The engine writes JSON; surface it verbatim as the text payload.
    println!(
        "{}",
        serde_json::json!({
            "ok": true,
            "text": text,
            "mirage": true,
            "luminance": luminance,
            "edge_energy": edge_energy,
            "quality": quality,
        })
    );
    ExitCode::SUCCESS
}
