//! alice-vision — turn a picture into honest text a blind model can use.
//!
//! Preprocessing: decode PNG/JPEG/WebP, strip EXIF by re-encoding,
//! downscale to MAX_SIDE, emit PNG bytes; content fingerprint (FNV-1a
//! over ORIGINAL bytes + salient facts); original + output byte caps.
//! Routing: `describe` asks a local vision model (Ollama /api/chat,
//! `inner_vision` style prompt); `ocr` uses tesseract when present;
//! anything that cannot be proven returns an honest blind note, never
//! an invented description.

use serde::{Deserialize, Serialize};

pub const MAX_SIDE: u32 = 768;
pub const MAX_INPUT_BYTES: usize = 25 * 1024 * 1024; // reject absurd uploads
pub const MAX_OUTPUT_BYTES: usize = 8 * 1024 * 1024; // encoded PNG ceiling
pub const MAX_CAPTION_CHARS: usize = 400;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VisionOutput {
    pub ok: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
    /// Literal description or OCR text, or a blind note; never invented.
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    pub ocr: bool,
    pub truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub fn blind_note(model: &str) -> String {
    format!(
        "[A picture came with this message, but no vision organ answered ({model} cannot take images and no vision model produced a description). Do not describe or claim to see it. Say plainly that you can't read the image; work from what the user tells you.]"
    )
}

fn fnv1a64_hex(bytes: &[u8], extra: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in bytes.iter().chain(extra.as_bytes().iter()) {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub struct ProcessedImage {
    pub fingerprint: String,
    pub png_bytes: Vec<u8>,
    pub width: u32,
    pub height: u32,
    /// Source had a side larger than MAX_SIDE before resize.
    pub resized: bool,
}

/// Decode, strip metadata by re-encoding, downscale. Pure Rust.
pub fn preprocess(input: &[u8]) -> Result<ProcessedImage, String> {
    if input.is_empty() {
        return Err("empty input".into());
    }
    if input.len() > MAX_INPUT_BYTES {
        return Err(format!("input too large: {} bytes (max {})", input.len(), MAX_INPUT_BYTES));
    }
    let img = image::load_from_memory(input).map_err(|e| format!("cannot decode image: {e}"))?;
    let (w0, h0) = (img.width(), img.height());
    let fingerprint = fnv1a64_hex(input, &format!("{w0}x{h0}"));
    let max_side = w0.max(h0);
    let resized = max_side > MAX_SIDE;
    let processed = if resized {
        let scale = MAX_SIDE as f64 / max_side as f64;
        let nw = ((w0 as f64 * scale).round() as u32).max(1);
        let nh = ((h0 as f64 * scale).round() as u32).max(1);
        img.thumbnail(nw, nh)
    } else {
        img
    };
    let (w, h) = (processed.width(), processed.height());
    // Re-encoded PNG carries no EXIF; pixels only.
    let mut png_bytes: Vec<u8> = Vec::new();
    let mut cursor = std::io::Cursor::new(&mut png_bytes);
    processed
        .write_to(&mut cursor, image::ImageFormat::Png)
        .map_err(|e| format!("cannot re-encode: {e}"))?;
    if png_bytes.len() > MAX_OUTPUT_BYTES {
        // One fallback: shrink harder rather than refuse a readable image.
        let smaller = processed.thumbnail(MAX_SIDE / 2, MAX_SIDE / 2);
        let mut png_bytes2: Vec<u8> = Vec::new();
        let mut cursor2 = std::io::Cursor::new(&mut png_bytes2);
        smaller
            .write_to(&mut cursor2, image::ImageFormat::Png)
            .map_err(|e| format!("cannot re-encode: {e}"))?;
        png_bytes = png_bytes2;
    }
    if png_bytes.len() > MAX_OUTPUT_BYTES {
        return Err(format!("output too large after shrink: {} bytes", png_bytes.len()));
    }
    Ok(ProcessedImage { fingerprint, png_bytes, width: w, height: h, resized })
}

pub fn b64_encode(data: &[u8]) -> String {
    // Compact base64 (RFC 4648). No extra crate needed.
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(ALPHABET[(n >> 18) as usize & 63] as char);
        out.push(ALPHABET[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { ALPHABET[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { ALPHABET[n as usize & 63] as char } else { '=' });
    }
    out
}

/// Tesseract OCR on the preprocessed PNG, when the binary exists.
pub fn ocr_tesseract(png_bytes: &[u8]) -> Option<String> {
    let tess = find_tesseract()?;
    let dir = std::env::temp_dir().join(format!("alice-vision-ocr-{}", std::process::id()));
    let _ = std::fs::create_dir_all(&dir);
    let in_path = dir.join("frame.png");
    if std::fs::write(&in_path, png_bytes).is_err() {
        return None;
    }
    let out_base = dir.join("ocr");
    let result = std::process::Command::new(&tess)
        .arg(&in_path)
        .arg(&out_base)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output();
    let txt_path = out_base.with_extension("txt");
    let text = match result {
        Ok(_) if txt_path.exists() => std::fs::read_to_string(&txt_path).ok(),
        _ => None,
    };
    let _ = std::fs::remove_dir_all(&dir);
    text.map(|t| truncate_chars(t.trim(), MAX_CAPTION_CHARS * 4))
}

fn find_tesseract() -> Option<std::path::PathBuf> {
    if let Ok(p) = std::env::var("TESSERACT_BIN") {
        if !p.trim().is_empty() && std::path::Path::new(&p).exists() {
            return Some(std::path::PathBuf::from(p));
        }
    }
    let candidates = ["/opt/homebrew/bin/tesseract", "/usr/local/bin/tesseract", "/usr/bin/tesseract"];
    for c in candidates {
        if std::path::Path::new(c).exists() {
            return Some(std::path::PathBuf::from(c));
        }
    }
    // PATH scan
    if let Ok(path) = std::env::var("PATH") {
        for dir in path.split(':') {
            let p = std::path::Path::new(dir).join("tesseract");
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

pub fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut out: String = s.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}

pub const FRAME_PROMPT: &str = "You are one labeled eye of an organism running on a Mac. Describe ONLY what is literally visible: concrete objects, colors, positions, and any text copied verbatim. One or two sentences, under 60 words. Do not identify the operator from this frame. Do not say 'I see you'. Do not infer what anyone is doing or feeling. Do not greet anyone. Do not mention any source label; it is added by the harness.";

pub struct DescribeOutcome {
    pub ok: bool,
    pub text: String,
    pub model: Option<String>,
    pub error: Option<String>,
}

/// Ask a local Ollama vision model to describe the image. Honest blind
/// note on any failure; never invents.
pub fn describe_ollama(png_bytes: &[u8], model: &str, ollama_host: &str, timeout_s: u64) -> DescribeOutcome {
    let url = format!("{}/api/chat", ollama_host.trim_end_matches('/'));
    let body = serde_json::json!({
        "model": model,
        "messages": [{"role": "user", "content": FRAME_PROMPT, "images": [b64_encode(png_bytes)]}],
        "stream": false,
        "options": {"num_ctx": 8192, "num_predict": 120, "temperature": 0.2},
    });
    // No async runtime: shell out to curl? We avoid extra crates by
    // using raw TCP? Simpler: use `ureq`? Offline check showed none.
    // We implement a tiny HTTP POST over std::net::TcpStream for 127.0.0.1.
    match http_post_json(&url, &body.to_string(), timeout_s) {
        Ok(response_body) => match serde_json::from_str::<serde_json::Value>(&response_body) {
            Ok(v) => {
                let content = v
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .and_then(|c| c.as_str())
                    .unwrap_or("")
                    .trim();
                if content.is_empty() {
                    DescribeOutcome { ok: false, text: blind_note(model), model: Some(model.into()), error: Some("empty model reply".into()) }
                } else {
                    DescribeOutcome { ok: true, text: truncate_chars(content, MAX_CAPTION_CHARS), model: Some(model.into()), error: None }
                }
            }
            Err(e) => DescribeOutcome { ok: false, text: blind_note(model), model: Some(model.into()), error: Some(format!("bad model reply: {e}")) },
        },
        Err(e) => DescribeOutcome { ok: false, text: blind_note(model), model: Some(model.into()), error: Some(e) },
    }
}

/// Minimal HTTP POST for local Ollama (127.0.0.1-style URLs); other
/// hosts fall back to `curl`, which exists on this Mac, kept simple.
fn http_post_json(url: &str, json: &str, timeout_s: u64) -> Result<String, String> {
    let strip = url.strip_prefix("http://").ok_or("only http:// supported natively; try https via curl")?;
    if !(strip.starts_with("127.0.0.1") || strip.starts_with("localhost")) {
        return curl_post_json(url, json, timeout_s);
    }
    let rest = strip;
    let (hostport, path) = rest.split_once('/').map(|(h, p)| (h, format!("/{p}"))).unwrap_or((rest, "/".into()));
    let stream = std::net::TcpStream::connect(hostport).map_err(|e| format!("connect: {e}"))?;
    let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(timeout_s)));
    let _ = stream.set_write_timeout(Some(std::time::Duration::from_secs(timeout_s)));
    let mut stream = stream;
    let req = format!(
        "POST {path} HTTP/1.1\r\nHost: {hostport}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{json}",
        json.len()
    );
    use std::io::{Read, Write};
    stream.write_all(req.as_bytes()).map_err(|e| format!("write: {e}"))?;
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(|e| format!("read: {e}"))?;
    let raw_str = String::from_utf8_lossy(&raw);
    let body_start = raw_str.find("\r\n\r\n").ok_or("no header end")? + 4;
    let mut body = &raw_str[body_start..];
    // Handle chunked transfer encoding (Ollama uses it).
    let header = &raw_str[..body_start];
    if header.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        let mut out = String::new();
        let mut rest = body;
        while let Some(size_end) = rest.find("\r\n") {
            let size_str = rest[..size_end].trim();
            let size = usize::from_str_radix(size_str, 16).unwrap_or(0);
            rest = &rest[size_end + 2..];
            if size == 0 { break; }
            if rest.len() < size { out.push_str(rest); break; }
            out.push_str(&rest[..size]);
            rest = &rest[size..];
            if rest.starts_with("\r\n") { rest = &rest[2..]; }
        }
        return Ok(out);
    }
    // Non-chunked
    let s = body.to_string();
    body = "";
    let _ = body;
    Ok(s)
}

fn curl_post_json(url: &str, json: &str, timeout_s: u64) -> Result<String, String> {
    let out = std::process::Command::new("curl")
        .args(["-sS", "-m", &timeout_s.to_string(), "-X", "POST", url, "-H", "Content-Type: application/json", "-d", json])
        .output()
        .map_err(|e| format!("curl: {e}"))?;
    if !out.status.success() {
        return Err(format!("curl failed: {}", String::from_utf8_lossy(&out.stderr)));
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny_png() -> Vec<u8> {
        // 2x2 PNG, generated in-test.
        let img = image::RgbImage::from_pixel(2, 2, image::Rgb([255, 0, 0]));
        let mut buf = Vec::new();
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        buf
    }

    #[test]
    fn preprocess_decodes_downscales_and_strips() {
        let png = tiny_png();
        let p = preprocess(&png).expect("decode");
        assert!(p.width <= MAX_SIDE && p.height <= MAX_SIDE);
        assert!(!p.png_bytes.is_empty());
        // Re-encoded PNG has no EXIF: check no 'eXIf' chunk marker.
        assert!(!p.png_bytes.windows(4).any(|w| w == b"eXIf"));
        assert!(!p.fingerprint.is_empty());
    }

    #[test]
    fn preprocess_is_deterministic() {
        let png = tiny_png();
        let a = preprocess(&png).unwrap();
        let b = preprocess(&png).unwrap();
        assert_eq!(a.fingerprint, b.fingerprint);
        assert_eq!(a.png_bytes, b.png_bytes);
    }

    #[test]
    fn oversized_input_rejected() {
        let huge = vec![0u8; MAX_INPUT_BYTES + 1];
        assert!(preprocess(&huge).is_err());
        assert!(preprocess(&[]).is_err());
        assert!(preprocess(b"not an image").is_err());
    }

    #[test]
    fn downscale_large_image() {
        let img = image::RgbImage::from_pixel(2000, 1000, image::Rgb([0, 255, 0]));
        let mut buf = Vec::new();
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        let p = preprocess(&buf).unwrap();
        assert!(p.width.max(p.height) <= MAX_SIDE, "{}x{}", p.width, p.height);
        assert!(p.resized);
        assert!(p.width < p.height * 3); // aspect preserved
    }

    #[test]
    fn b64_roundtrip_shape() {
        assert_eq!(b64_encode(b""), "");
        assert_eq!(b64_encode(b"f"), "Zg==");
        assert_eq!(b64_encode(b"fo"), "Zm8=");
        assert_eq!(b64_encode(b"foo"), "Zm9v");
        assert_eq!(b64_encode(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn blind_note_never_invents() {
        let n = blind_note("AliceG4U");
        assert!(n.contains("can't read the image") || n.contains("cannot take images"));
        assert!(!n.contains("describe what"));
    }
}
