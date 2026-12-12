//! alice-bus — the one local spine every organ publishes to and reads from.
//!
//! A Unix socket speaking newline-delimited JSON. The server stamps every
//! event with a sequence number and timestamp, keeps the last 32 events per
//! topic for late joiners, fans out to subscribers, and appends every event
//! to a receipt log (`bus.jsonl`, rotated at 64 MB) with pixel payloads
//! omitted — receipts record what was perceived, never the pictures.
//!
//! The sense aggregator in this crate is the other half: it subscribes to
//! `frame.*`, measures each frame once (average hash, motion by hash
//! distance, OCR through alice-vision on a changed frame only) and publishes
//! `sense.view` / `sense.motion` / `sense.ocr`. Faces stay in the device
//! organ; the agent publishes `sense.face` from that result.
//!
//! No network, no second model, no cloud. If the bus is down, clients fail
//! open and the app behaves exactly as it did before the bus existed.

pub mod socket;

use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::mpsc::Sender;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const RING_PER_TOPIC: usize = 32;
pub const RECEIPT_ROTATE_BYTES: u64 = 64 * 1024 * 1024;
/// Perceptual-hash bit distance at or below which two frames are the same
/// scene — the same measure the web client and the agent already use.
pub const PHASH_MAX_DISTANCE: u32 = 6;

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Topic filter match: exact, `*` for everything, or a trailing-`*` prefix
/// such as `frame.*` / `sense.*`.
pub fn topic_matches(pattern: &str, topic: &str) -> bool {
    if pattern == "*" {
        return true;
    }
    if let Some(prefix) = pattern.strip_suffix('*') {
        return topic.starts_with(prefix);
    }
    pattern == topic
}

fn matches_any(patterns: &[String], topic: &str) -> bool {
    patterns.iter().any(|p| topic_matches(p, topic))
}

struct Sub {
    topics: Vec<String>,
    tx: Sender<String>,
}

struct HubState {
    seq: u64,
    next_sub: u64,
    rings: HashMap<String, VecDeque<Value>>,
    subs: HashMap<u64, Sub>,
}

/// The bus core: sequencing, ring buffers, fan-out, receipt log.
/// Cheap to clone behind an `Arc`; socket threads share one hub.
pub struct Hub {
    state: Mutex<HubState>,
    log_path: PathBuf,
    rotate_bytes: u64,
}

impl Hub {
    pub fn new(log_path: PathBuf) -> Self {
        Self::with_rotate(log_path, RECEIPT_ROTATE_BYTES)
    }

    pub fn with_rotate(log_path: PathBuf, rotate_bytes: u64) -> Self {
        Hub {
            state: Mutex::new(HubState { seq: 0, next_sub: 0, rings: HashMap::new(), subs: HashMap::new() }),
            log_path,
            rotate_bytes,
        }
    }

    pub fn log_path(&self) -> &Path {
        &self.log_path
    }

    /// Stamp, store, receipt and fan out one event. Returns the envelope.
    pub fn publish(&self, topic: &str, source: &str, payload: Value) -> Value {
        let (env, line, targets) = {
            let mut st = self.state.lock().unwrap();
            st.seq += 1;
            let env = json!({
                "op": "event",
                "v": 1,
                "seq": st.seq,
                "ts": now_ms(),
                "topic": topic,
                "source": source,
                "payload": payload,
            });
            let ring = st.rings.entry(topic.to_string()).or_default();
            ring.push_back(env.clone());
            while ring.len() > RING_PER_TOPIC {
                ring.pop_front();
            }
            let line = env.to_string();
            let targets: Vec<Sender<String>> = st
                .subs
                .values()
                .filter(|s| matches_any(&s.topics, topic))
                .map(|s| s.tx.clone())
                .collect();
            (env, line, targets)
        };
        self.append_receipt(&env);
        for tx in targets {
            let _ = tx.send(line.clone());
        }
        env
    }

    /// Register a subscriber and enqueue the replay (in seq order) into its
    /// channel while holding the lock, so no live event can overtake replay.
    pub fn subscribe(&self, topics: Vec<String>, tx: Sender<String>) -> u64 {
        let mut st = self.state.lock().unwrap();
        st.next_sub += 1;
        let id = st.next_sub;
        let mut replay: Vec<Value> = st
            .rings
            .iter()
            .filter(|(topic, _)| matches_any(&topics, topic))
            .flat_map(|(_, ring)| ring.iter().cloned())
            .collect();
        replay.sort_by_key(|e| e.get("seq").and_then(Value::as_u64).unwrap_or(0));
        for env in &replay {
            let _ = tx.send(env.to_string());
        }
        st.subs.insert(id, Sub { topics, tx });
        id
    }

    pub fn remove_sub(&self, id: u64) {
        let _ = self.state.lock().map(|mut st| {
            st.subs.remove(&id);
        });
    }

    pub fn subscriber_count(&self) -> usize {
        self.state.lock().map(|st| st.subs.len()).unwrap_or(0)
    }

    /// The newest event per matching topic, in seq order.
    pub fn latest(&self, topics: &[String]) -> Vec<Value> {
        let st = self.state.lock().unwrap();
        let mut out: Vec<Value> = st
            .rings
            .iter()
            .filter(|(topic, _)| matches_any(topics, topic))
            .filter_map(|(_, ring)| ring.back().cloned())
            .collect();
        out.sort_by_key(|e| e.get("seq").and_then(Value::as_u64).unwrap_or(0));
        out
    }

    fn append_receipt(&self, env: &Value) {
        let line = sanitize_for_receipt(env).to_string();
        if let Some(parent) = self.log_path.parent() {
            if !parent.as_os_str().is_empty() {
                let _ = std::fs::create_dir_all(parent);
            }
        }
        // Rotation: one generation kept (bus.jsonl.1), replaced each time.
        if self.rotate_bytes > 0 {
            if let Ok(meta) = std::fs::metadata(&self.log_path) {
                if meta.len() >= self.rotate_bytes {
                    let prev = PathBuf::from(format!("{}.1", self.log_path.display()));
                    let _ = std::fs::rename(&self.log_path, prev);
                }
            }
        }
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&self.log_path) {
            let _ = writeln!(f, "{line}");
        }
    }
}

/// Receipts record that a frame arrived, not its pixels: a base64 picture in
/// the log would balloon it within minutes. The ring buffer in memory keeps
/// the full payload for subscribers; the log keeps the fact and the size.
pub fn sanitize_for_receipt(env: &Value) -> Value {
    let mut out = env.clone();
    if let Some(payload) = out.get_mut("payload").and_then(Value::as_object_mut) {
        for key in ["data", "b64"] {
            if let Some(v) = payload.get(key).and_then(Value::as_str) {
                let stub = json!({ "omitted": true, "chars": v.len() });
                payload.insert(key.to_string(), stub);
            }
        }
    }
    out
}

// ─── Hashing / decoding ────────────────────────────────────────────────────

/// Bit distance between two hex average-hashes, or `None` when incomparable
/// (different lengths, empty, or non-hex). Port of the measure the web
/// client and the agent already use.
pub fn hamming_hex(a: &str, b: &str) -> Option<u32> {
    if a.is_empty() || a.len() != b.len() {
        return None;
    }
    let mut d = 0u32;
    for (ca, cb) in a.chars().zip(b.chars()) {
        let va = ca.to_digit(16)?;
        let vb = cb.to_digit(16)?;
        d += (va ^ vb).count_ones();
    }
    Some(d)
}

fn valid_phash(s: &str) -> bool {
    s.len() == 16 && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// 8×8 average hash of an encoded image, as 16 hex chars: the same squashed
/// luminance-vs-mean measure the browser computes, done once here so every
/// organ compares the same hash.
pub fn avg_hash(bytes: &[u8]) -> Option<String> {
    let img = image::load_from_memory(bytes).ok()?;
    let small = img.resize_exact(8, 8, image::imageops::FilterType::Triangle);
    let luma = small.to_luma8();
    let px = luma.as_raw();
    if px.len() != 64 {
        return None;
    }
    let avg: f32 = px.iter().map(|&v| v as f32).sum::<f32>() / 64.0;
    let mut hex = String::with_capacity(16);
    for chunk in px.chunks(4) {
        let mut nibble: u32 = 0;
        for (i, &v) in chunk.iter().enumerate() {
            if v as f32 >= avg {
                nibble |= 1 << (3 - i);
            }
        }
        hex.push_str(&format!("{nibble:x}"));
    }
    Some(hex)
}

fn b64_val(b: u8) -> Option<u32> {
    match b {
        b'A'..=b'Z' => Some((b - b'A') as u32),
        b'a'..=b'z' => Some((b - b'a' + 26) as u32),
        b'0'..=b'9' => Some((b - b'0' + 52) as u32),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

/// Standard base64 decode (whitespace tolerated, padding optional).
/// `None` on any character outside the alphabet.
pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4 + 3);
    let mut acc: u32 = 0;
    let mut nbits: u32 = 0;
    for &b in s.as_bytes() {
        if b == b'=' {
            break;
        }
        if b.is_ascii_whitespace() {
            continue;
        }
        let v = b64_val(b)?;
        acc = (acc << 6) | v;
        nbits += 6;
        if nbits >= 8 {
            nbits -= 8;
            out.push((acc >> nbits) as u8);
            acc &= (1u32 << nbits) - 1;
        }
    }
    Some(out)
}

// ─── Sense aggregator ──────────────────────────────────────────────────────

/// One measured sense event for the aggregator to publish.
pub type SenseEvent = (String, Value);

/// Measures frames once and decides what is worth publishing:
/// `sense.view` per frame (with `changed`), `sense.motion` only when the
/// moving state flips, `sense.ocr` only on a changed frame whose
/// fingerprint the aggregator has not OCR'd before for that source.
/// The OCR step is injected so tests never need tesseract.
pub struct SenseAggregator {
    last_hash: HashMap<String, String>,
    last_moving: HashMap<String, bool>,
    last_ocr_fp: HashMap<String, String>,
    ocr: Box<dyn Fn(&[u8]) -> Option<(String, String)> + Send>,
}

impl SenseAggregator {
    pub fn new(ocr: Box<dyn Fn(&[u8]) -> Option<(String, String)> + Send>) -> Self {
        SenseAggregator {
            last_hash: HashMap::new(),
            last_moving: HashMap::new(),
            last_ocr_fp: HashMap::new(),
            ocr,
        }
    }

    /// The real OCR: alice-vision's screen-tuned reader (original resolution,
    /// grey, contrast-stretched, dark themes flipped) then tesseract. The
    /// fingerprint still comes from the shared preprocess, so a screen frame
    /// is OCR'd once per distinct picture.
    pub fn with_real_ocr() -> Self {
        Self::new(Box::new(|bytes: &[u8]| {
            let p = alice_vision::preprocess(bytes).ok()?;
            let text = alice_vision::ocr_screen(bytes)?;
            let text = text.trim();
            if text.is_empty() {
                return None;
            }
            Some((p.fingerprint, alice_vision::truncate_chars(text, 1600)))
        }))
    }

    /// Measure one `frame.*` payload. Returns the sense events to publish,
    /// in order. An unreadable frame (no data and no usable hash) yields
    /// nothing — the aggregator never invents a scene.
    pub fn process(&mut self, topic: &str, payload: &Value) -> Vec<SenseEvent> {
        let source = topic.strip_prefix("frame.").unwrap_or(topic).to_string();
        let data_b64 = payload
            .get("data")
            .or_else(|| payload.get("b64"))
            .and_then(Value::as_str);
        let bytes: Option<Vec<u8>> = data_b64.and_then(b64_decode);
        let phash = payload
            .get("phash")
            .and_then(Value::as_str)
            .filter(|s| valid_phash(s))
            .map(str::to_string)
            .or_else(|| bytes.as_deref().and_then(avg_hash));
        let Some(phash) = phash else { return Vec::new() };

        let prev = self.last_hash.get(&source).cloned();
        let dist = prev.as_deref().and_then(|p| hamming_hex(p, &phash));
        let changed = prev.is_none() || dist.map(|d| d > PHASH_MAX_DISTANCE).unwrap_or(true);
        let moving = prev.is_some() && dist.map(|d| d > PHASH_MAX_DISTANCE).unwrap_or(false);

        let mut out: Vec<SenseEvent> = vec![(
            "sense.view".to_string(),
            json!({ "source": source, "phash": phash, "changed": changed, "moving": moving }),
        )];

        let was_moving = self.last_moving.get(&source).copied();
        if prev.is_some() && was_moving != Some(moving) {
            out.push((
                "sense.motion".to_string(),
                json!({ "source": source, "moving": moving }),
            ));
        }

        if changed {
            if let Some(raw) = bytes.as_deref() {
                if let Some((fingerprint, text)) = (self.ocr)(raw) {
                    if self.last_ocr_fp.get(&source) != Some(&fingerprint) {
                        self.last_ocr_fp.insert(source.clone(), fingerprint.clone());
                        out.push((
                            "sense.ocr".to_string(),
                            json!({ "source": source, "text": text, "fingerprint": fingerprint }),
                        ));
                    }
                }
            }
        }

        self.last_hash.insert(source.clone(), phash);
        self.last_moving.insert(source, moving);
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Arc};

    fn tmp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alice-bus-test-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir.join("bus.jsonl")
    }

    fn pattern_png(vertical: bool) -> Vec<u8> {
        let mut img = image::RgbImage::new(16, 16);
        for y in 0..16 {
            for x in 0..16 {
                let white = if vertical { x >= 8 } else { y >= 8 };
                img.put_pixel(x, y, if white { image::Rgb([255, 255, 255]) } else { image::Rgb([0, 0, 0]) });
            }
        }
        let mut buf = Vec::new();
        image::DynamicImage::ImageRgb8(img)
            .write_to(&mut std::io::Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        buf
    }

    #[test]
    fn topic_matching() {
        assert!(topic_matches("sense.view", "sense.view"));
        assert!(topic_matches("sense.*", "sense.view"));
        assert!(topic_matches("frame.*", "frame.camera"));
        assert!(topic_matches("*", "anything.at.all"));
        assert!(!topic_matches("sense.*", "frame.camera"));
        assert!(!topic_matches("sense.view", "sense.motion"));
    }

    #[test]
    fn hamming_and_hash() {
        assert_eq!(hamming_hex("ffffffffffffffff", "fffffffffffffffc"), Some(2));
        assert_eq!(hamming_hex("ffffffffffffffff", "0000000000000000"), Some(64));
        assert_eq!(hamming_hex("zz", "zz"), None);
        assert_eq!(hamming_hex("ab", "abcd"), None);
        let a = avg_hash(&pattern_png(true)).expect("hash a");
        let b = avg_hash(&pattern_png(false)).expect("hash b");
        assert_eq!(a.len(), 16);
        assert!(hamming_hex(&a, &b).unwrap() > PHASH_MAX_DISTANCE);
        assert_eq!(avg_hash(&pattern_png(true)).unwrap(), a);
    }

    #[test]
    fn b64_decode_roundtrips() {
        assert_eq!(b64_decode("Zm9vYmFy").unwrap(), b"foobar");
        assert_eq!(b64_decode("Zm9v").unwrap(), b"foo");
        assert_eq!(b64_decode("Zg==").unwrap(), b"f");
        assert_eq!(b64_decode("Zm8=").unwrap(), b"fo");
        assert_eq!(b64_decode("not!base64"), None);
        assert_eq!(b64_decode(""), Some(vec![]));
    }

    #[test]
    fn publish_subscribe_ordering_and_filter() {
        let hub = Hub::new(tmp("order"));
        let (tx, rx) = mpsc::channel();
        let _id = hub.subscribe(vec!["sense.*".to_string()], tx);
        let e1 = hub.publish("sense.view", "test", json!({ "source": "camera" }));
        hub.publish("frame.camera", "test", json!({}));
        let e2 = hub.publish("sense.motion", "test", json!({ "moving": true }));
        let got: Vec<Value> = rx.try_iter().map(|l| serde_json::from_str(&l).unwrap()).collect();
        assert_eq!(got.len(), 2);
        assert_eq!(got[0]["seq"], e1["seq"]);
        assert_eq!(got[1]["seq"], e2["seq"]);
        assert!(got[0]["seq"].as_u64().unwrap() < got[1]["seq"].as_u64().unwrap());
    }

    #[test]
    fn late_subscriber_gets_replay_and_latest() {
        let hub = Hub::new(tmp("replay"));
        hub.publish("sense.view", "t", json!({ "n": 1 }));
        hub.publish("sense.view", "t", json!({ "n": 2 }));
        let (tx, rx) = mpsc::channel();
        hub.subscribe(vec!["sense.view".to_string()], tx);
        let replay: Vec<Value> = rx.try_iter().map(|l| serde_json::from_str(&l).unwrap()).collect();
        assert_eq!(replay.len(), 2);
        assert_eq!(replay[1]["payload"]["n"], 2);
        let latest = hub.latest(&["sense.view".to_string()]);
        assert_eq!(latest.len(), 1);
        assert_eq!(latest[0]["payload"]["n"], 2);
    }

    #[test]
    fn ring_caps_at_32() {
        let hub = Hub::new(tmp("ring"));
        for n in 0..40 {
            hub.publish("sense.view", "t", json!({ "n": n }));
        }
        let (tx, rx) = mpsc::channel();
        hub.subscribe(vec!["sense.view".to_string()], tx);
        let replay: Vec<Value> = rx.try_iter().map(|l| serde_json::from_str(&l).unwrap()).collect();
        assert_eq!(replay.len(), RING_PER_TOPIC);
        assert_eq!(replay[0]["payload"]["n"], 8);
        assert_eq!(replay[31]["payload"]["n"], 39);
    }

    #[test]
    fn receipt_appended_and_pixels_omitted() {
        let log = tmp("receipt");
        let hub = Hub::new(log.clone());
        hub.publish("frame.camera", "agent", json!({ "mime": "image/jpeg", "data": "QUJDREVGRw==" }));
        let text = std::fs::read_to_string(&log).unwrap();
        assert!(text.contains("frame.camera"));
        assert!(text.contains("\"omitted\":true"));
        assert!(!text.contains("QUJDREVGRw"));
    }

    #[test]
    fn receipt_rotates() {
        let log = tmp("rotate");
        let hub = Hub::with_rotate(log.clone(), 120);
        for _ in 0..10 {
            hub.publish("sense.view", "t", json!({ "source": "camera", "phash": "0123456789abcdef" }));
        }
        let prev = PathBuf::from(format!("{}.1", log.display()));
        assert!(prev.exists(), "rotated generation kept");
        assert!(log.exists());
    }

    #[test]
    fn aggregator_measures_once_and_dedups_ocr() {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let mut agg = SenseAggregator::new(Box::new(move |_bytes: &[u8]| {
            let n = counter.fetch_add(1, Ordering::SeqCst);
            Some((format!("fp{n}"), "hello".to_string()))
        }));
        let a = pattern_png(true);
        let b = pattern_png(false);
        let payload = |bytes: &[u8]| json!({ "mime": "image/png", "data": alice_vision::b64_encode(bytes) });

        // First sighting: changed, OCR runs once, no motion event yet.
        let out = agg.process("frame.camera", &payload(&a));
        let topics: Vec<&str> = out.iter().map(|(t, _)| t.as_str()).collect();
        assert_eq!(topics, ["sense.view", "sense.ocr"]);
        assert_eq!(out[0].1["changed"], true);

        // Same scene again: unchanged, motion flips to false publish? prev
        // existed and was_moving=false, stays false -> no motion event.
        let out = agg.process("frame.camera", &payload(&a));
        let topics: Vec<&str> = out.iter().map(|(t, _)| t.as_str()).collect();
        assert_eq!(topics, ["sense.view"]);
        assert_eq!(out[0].1["changed"], false);

        // New scene: changed + moving, OCR runs again with a new fingerprint.
        let out = agg.process("frame.camera", &payload(&b));
        let topics: Vec<&str> = out.iter().map(|(t, _)| t.as_str()).collect();
        assert_eq!(topics, ["sense.view", "sense.motion", "sense.ocr"]);
        assert_eq!(out[1].1["moving"], true);

        // Back to still: motion flips off, published; OCR not rerun (unchanged).
        let out = agg.process("frame.camera", &payload(&b));
        let topics: Vec<&str> = out.iter().map(|(t, _)| t.as_str()).collect();
        assert_eq!(topics, ["sense.view", "sense.motion"]);
        assert_eq!(out[1].1["moving"], false);
        assert_eq!(calls.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn aggregator_ignores_unreadable_frames() {
        let mut agg = SenseAggregator::new(Box::new(|_| None));
        assert!(agg.process("frame.camera", &json!({})).is_empty());
        assert!(agg.process("frame.camera", &json!({ "data": "!!!" })).is_empty());
        // A supplied phash alone still measures the view.
        let out = agg.process("frame.screen", &json!({ "phash": "0123456789abcdef" }));
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].0, "sense.view");
        assert_eq!(out[0].1["phash"], "0123456789abcdef");
    }

    #[test]
    fn sanitize_keeps_everything_else() {
        let env = json!({ "topic": "sense.view", "payload": { "source": "camera", "n": 3 } });
        assert_eq!(sanitize_for_receipt(&env), env);
    }
}
