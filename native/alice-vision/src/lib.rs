//! alice-vision — turn a picture into honest text a blind model can use.
//!
//! Preprocessing: decode PNG/JPEG/WebP, strip EXIF by re-encoding,
//! downscale to MAX_SIDE, emit PNG bytes; content fingerprint (FNV-1a
//! over ORIGINAL bytes + salient facts); original + output byte caps.
//!
//! Reading: OCR only (tesseract when present). There is no second model in
//! this organ and no network call: every model the owner picks sees images
//! itself, so loading another LLM to describe a picture only doubled the
//! memory. What OCR cannot read comes back as an honest blind note, never an
//! invented description.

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
    /// OCR text, or a blind note; never invented.
    pub text: String,
    pub ocr: bool,
    pub truncated: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Mean luminance 0..=1 (1 = white). None until measured.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub luminance: Option<f64>,
    /// Edge energy: mean absolute neighbour difference, 0..=1.
    /// Near 0 = flat image (blank wall, covered lens, solid colour).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge_energy: Option<f64>,
    /// One factual quality line, e.g. "very dark, little detail".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quality: Option<String>,
}

/// Cheap frame-quality metrics measured on the decoded (pre-resize) pixels:
/// mean luminance and mean absolute horizontal neighbour difference ("edge
/// energy"). Turns "I can't see you" from a guess into a verifiable fact.
pub struct FrameQuality {
    pub luminance: f64,
    pub edge_energy: f64,
    pub label: String,
}

pub fn measure_frame(img: &image::DynamicImage) -> FrameQuality {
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
    let label = quality_label(mean, edge);
    FrameQuality { luminance: mean, edge_energy: edge, label }
}

fn quality_label(lum: f64, edge: f64) -> String {
    let bright = if lum < 0.03 {
        "almost black"
    } else if lum < 0.12 {
        "very dark"
    } else if lum < 0.30 {
        "dim"
    } else if lum > 0.92 {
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
    if lum < 0.12 && edge < 0.010 {
        "very dark, little detail".to_string()
    } else if edge < 0.002 {
        format!("{bright}, {detail}")
    } else {
        format!("{bright}, {detail}")
    }
}

pub fn blind_note() -> String {
    "[A picture came with this message, but nothing readable was found in it, so it was not sent. Don't describe it or say you can see it: say plainly you can't read it, and work from text — a tool that reads the screen as text, or what they tell you.]".to_string()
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

/// Tesseract OCR on an image already prepared for reading, when the binary exists.
/// Polarity fallback: white-on-dark label text (a woven CK label on cream
/// knit) is invisible to tesseract as-is, so an empty first pass retries on
/// the inverted image before giving up.
pub fn ocr_tesseract(png_bytes: &[u8]) -> Option<String> {
    let first = run_tesseract(png_bytes).map(|t| t.trim().to_string());
    if let Some(t) = &first {
        if !t.is_empty() {
            return Some(truncate_chars(t, MAX_CAPTION_CHARS * 4));
        }
    }
    let img = image::load_from_memory(png_bytes).ok()?;
    let mut gray = img.to_luma8();
    image::imageops::invert(&mut gray);
    let mut png: Vec<u8> = Vec::new();
    gray.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
    let second = run_tesseract(&png).map(|t| t.trim().to_string());
    match second {
        Some(t) if !t.is_empty() => Some(truncate_chars(&t, MAX_CAPTION_CHARS * 4)),
        _ => first.map(|t| truncate_chars(&t, MAX_CAPTION_CHARS * 4)),
    }
}

/// OCR tuned for a screen, from the ORIGINAL bytes: the chat path shrinks to
/// 768px, where small text is already gone, so this keeps up to 1280px, reads
/// it in grey, stretches the contrast, and flips a dark theme to dark-on-light
/// (tesseract expects ink on paper). This is what makes a shared terminal or
/// browser legible instead of a soup of letters.
pub fn ocr_screen(input: &[u8]) -> Option<String> {
    let img = image::load_from_memory(input).ok()?;
    let max_side = 1280u32;
    let (w0, h0) = (img.width(), img.height());
    let scale = (max_side as f64 / w0.max(h0) as f64).min(1.0);
    let img = if scale < 1.0 {
        img.resize(
            ((w0 as f64 * scale).round() as u32).max(1),
            ((h0 as f64 * scale).round() as u32).max(1),
            image::imageops::FilterType::Lanczos3,
        )
    } else {
        img
    };
    let mut gray = img.to_luma8();
    // Contrast stretch: JPEG + antialiasing leave text at a few greys.
    let (mut lo, mut hi) = (255u8, 0u8);
    for p in gray.pixels() {
        lo = lo.min(p[0]);
        hi = hi.max(p[0]);
    }
    if hi > lo + 8 {
        let span = (hi - lo) as f32;
        for p in gray.pixels_mut() {
            p[0] = (((p[0] - lo) as f32 / span) * 255.0) as u8;
        }
    }
    // Dark background (a dark-theme screen): flip so the text is the ink.
    let mean: f64 = gray.pixels().map(|p| p[0] as f64).sum::<f64>() / (gray.width() as f64 * gray.height() as f64);
    if mean < 128.0 {
        image::imageops::invert(&mut gray);
    }
    let mut png: Vec<u8> = Vec::new();
    gray.write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).ok()?;
    run_tesseract(&png).map(|t| truncate_chars(t.trim(), MAX_CAPTION_CHARS * 4))
}

/// One tesseract call on a PNG, text or nothing. No shell, no network.
fn run_tesseract(png_bytes: &[u8]) -> Option<String> {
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
    text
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
    fn measure_frame_dark_and_bright() {
        let black = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(16, 16, image::Rgb([0, 0, 0])));
        let q = measure_frame(&black);
        assert!(q.luminance < 0.03, "luminance {}", q.luminance);
        assert!(q.edge_energy < 0.002, "edge {}", q.edge_energy);
        assert!(q.label.contains("dark"), "label: {}", q.label);

        let white = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(16, 16, image::Rgb([255, 255, 255])));
        let q = measure_frame(&white);
        assert!(q.luminance > 0.95, "luminance {}", q.luminance);
    }

    #[test]
    fn measure_frame_checkerboard_has_edge() {
        let mut img = image::RgbImage::new(16, 16);
        for (x, y, p) in img.enumerate_pixels_mut() {
            *p = if (x + y) % 2 == 0 { image::Rgb([0, 0, 0]) } else { image::Rgb([255, 255, 255]) };
        }
        let q = measure_frame(&image::DynamicImage::ImageRgb8(img));
        assert!(q.edge_energy > 0.3, "edge {}", q.edge_energy);
    }

    #[test]
    fn blind_note_never_invents() {
        let n = blind_note();
        assert!(n.contains("can't read it"));
        assert!(!n.contains("describe what"));
    }
}
