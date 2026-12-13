//! alice-vision CLI:
//!   alice-vision read [--ocr] [--screen] < image → OCR text, or the honest blind note
//!   alice-vision process < image        → {fingerprint,width,height,truncated,png_b64}
//!   alice-vision fingerprint < image    → fingerprint only
//!
//! JSON out. Image bytes on stdin. No second model, no network: OCR only, and
//! whatever it cannot read comes back as a blind note. Never invents.

use std::io::Read as _;
use std::process::ExitCode;

use alice_vision::{blind_note, ocr_tesseract, preprocess, VisionOutput};

fn has_flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

fn read_stdin_bytes() -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    std::io::stdin().read_to_end(&mut buf).map_err(|e| format!("read stdin: {e}"))?;
    Ok(buf)
}

fn fail(error: String) -> ExitCode {
    let out = VisionOutput { ok: false, text: blind_note(), error: Some(error), ..Default::default() };
    println!("{}", serde_json::to_string(&out).unwrap_or_else(|_| "{}".into()));
    ExitCode::from(1)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let op = args.first().map(|s| s.as_str()).unwrap_or("read");
    let rest: &[String] = if args.len() > 1 { &args[1..] } else { &[] };

    match op {
        "fingerprint" => match read_stdin_bytes() {
            Ok(bytes) => match preprocess(&bytes) {
                Ok(p) => { println!("{}", p.fingerprint); ExitCode::SUCCESS }
                Err(e) => { eprintln!("alice-vision: {e}"); ExitCode::from(1) }
            },
            Err(e) => { eprintln!("alice-vision: {e}"); ExitCode::from(1) }
        },
        "process" => match read_stdin_bytes() {
            Ok(bytes) => match preprocess(&bytes) {
                Ok(p) => {
                    println!("{}", serde_json::json!({
                        "ok": true,
                        "fingerprint": p.fingerprint,
                        "width": p.width,
                        "height": p.height,
                        "truncated": p.resized,
                        "png_b64": alice_vision::b64_encode(&p.png_bytes),
                    }));
                    ExitCode::SUCCESS
                }
                Err(e) => fail(e),
            },
            Err(e) => fail(e),
        },
        "read" | "describe" => {
            let bytes = match read_stdin_bytes() {
                Ok(b) => b,
                Err(e) => return fail(e),
            };
            let frame_quality = image::load_from_memory(&bytes).ok().map(|im| alice_vision::measure_frame(&im));
            let p = match preprocess(&bytes) {
                Ok(p) => p,
                Err(e) => return fail(e),
            };
            // OCR unless the caller plainly wants pixels only. The flag is kept
            // so existing callers don't have to change; there is nothing else
            // this organ can do.
            let want_ocr = has_flag(rest, "--ocr") || !has_flag(rest, "--no-ocr");
            let mut text = String::new();
            let mut used_ocr = false;
            if want_ocr {
                // --screen: the original resolution and polarity, for a screen
                // whose small text the 768px chat shrink already destroys.
                let read = if has_flag(rest, "--screen") { alice_vision::ocr_screen(&bytes) } else { ocr_tesseract(&p.png_bytes) };
                if let Some(read) = read {
                    if !read.trim().is_empty() {
                        text.push_str("Text read from the picture:\n");
                        text.push_str(read.trim());
                        used_ocr = true;
                    }
                }
            }
            let (lum, edge, quality) = match &frame_quality {
                Some(q) => (Some(q.luminance), Some(q.edge_energy), Some(q.label.clone())),
                None => (None, None, None),
            };
            let out = VisionOutput {
                ok: used_ocr,
                fingerprint: Some(p.fingerprint),
                text: if used_ocr { text } else { blind_note() },
                ocr: used_ocr,
                truncated: p.resized,
                width: Some(p.width),
                height: Some(p.height),
                error: None,
                luminance: lum,
                edge_energy: edge,
                quality,
            };
            println!("{}", serde_json::to_string_pretty(&out).unwrap_or_else(|_| "{}".into()));
            ExitCode::SUCCESS
        }
        _ => { eprintln!("alice-vision: op must be read|process|fingerprint"); ExitCode::from(2) }
    }
}
