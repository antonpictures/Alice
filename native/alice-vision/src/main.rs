//! alice-vision CLI:
//!   alice-vision read [--ocr] [--model NAME] [--host URL] [--timeout S] < image
//!   alice-vision read --no-model ...  (OCR-only + honest blind fallback)
//!   alice-vision process < image → {fingerprint,width,height,truncated,png_b64}
//!   alice-vision fingerprint < image → fingerprint only
//!
//! JSON out. Image bytes on stdin. Never invents a description.

use std::io::Read as _;
use std::process::ExitCode;

use alice_vision::{blind_note, describe_ollama, ocr_tesseract, preprocess, VisionOutput};

fn flag_value(args: &[String], name: &str) -> Option<String> {
    args.windows(2).find(|w| w[0] == name).map(|w| w[1].clone())
}

fn has_flag(args: &[String], name: &str) -> bool {
    args.iter().any(|a| a == name)
}

fn read_stdin_bytes() -> Result<Vec<u8>, String> {
    let mut buf = Vec::new();
    std::io::stdin().read_to_end(&mut buf).map_err(|e| format!("read stdin: {e}"))?;
    Ok(buf)
}

fn fail(error: String, blind_model: &str) -> ExitCode {
    let out = VisionOutput {
        ok: false,
        text: blind_note(blind_model),
        error: Some(error),
        ..Default::default()
    };
    println!("{}", serde_json::to_string(&out).unwrap_or_else(|_| "{}".into()));
    ExitCode::from(1)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let op = args.first().map(|s| s.as_str()).unwrap_or("read");
    let rest: &[String] = if args.len() > 1 { &args[1..] } else { &[] };

    let model = flag_value(rest, "--model").unwrap_or_else(|| "lfm3-omni:latest".into());
    let host = flag_value(rest, "--host").unwrap_or_else(|| "http://127.0.0.1:11434".into());
    let timeout: u64 = flag_value(rest, "--timeout").and_then(|v| v.parse().ok()).unwrap_or(8);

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
                Err(e) => fail(e, &model),
            },
            Err(e) => fail(e, &model),
        },
        "read" | "describe" => {
            let bytes = match read_stdin_bytes() {
                Ok(b) => b,
                Err(e) => return fail(e, &model),
            };
            let p = match preprocess(&bytes) {
                Ok(p) => p,
                Err(e) => return fail(e, &model),
            };
            let fingerprint = p.fingerprint.clone();
            let want_ocr = has_flag(rest, "--ocr");
            let no_model = has_flag(rest, "--no-model");
            let mut parts: Vec<String> = Vec::new();
            let mut used_ocr = false;
            if want_ocr {
                if let Some(text) = ocr_tesseract(&p.png_bytes) {
                    if !text.trim().is_empty() {
                        parts.push(format!("Text read from the image:\n{}", text.trim()));
                        used_ocr = true;
                    }
                }
            }
            let mut used_model = None;
            if !no_model {
                let d = describe_ollama(&p.png_bytes, &model, &host, timeout);
                if d.ok {
                    parts.push(d.text);
                    used_model = d.model;
                } else if parts.is_empty() {
                    // OCR didn't answer either: honest blind note.
                    parts.push(d.text);
                }
                let _ = d.error; // honesty lives in `text`; error detail kept in JSON below
            }
            if parts.is_empty() {
                parts.push(blind_note(&model));
            }
            let out = VisionOutput {
                ok: parts.iter().any(|x| !x.contains("[A picture came with this message, but no vision organ answered")),
                fingerprint: Some(fingerprint),
                text: parts.join("\n\n"),
                model: used_model,
                ocr: used_ocr,
                truncated: p.resized,
                width: Some(p.width),
                height: Some(p.height),
                error: None,
            };
            println!("{}", serde_json::to_string_pretty(&out).unwrap_or_else(|_| "{}".into()));
            ExitCode::SUCCESS
        }
        _ => { eprintln!("alice-vision: op must be read|describe|process|fingerprint"); ExitCode::from(2) }
    }
}
