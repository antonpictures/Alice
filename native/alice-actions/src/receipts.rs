//! Receipts: every effect leaves a hash-chained, append-only record.
//!
//! The gate reads this ledger to verify claims ("I deleted it" must be
//! backed by a receipt within the last few seconds). The file lives at
//! ~/.alice-receipts.jsonl so it survives process restarts and is shared
//! by every surface that uses alice-actions.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Receipt {
    pub ts: f64,
    pub op: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub ok: bool,
    pub prev: String,
    pub hash: String,
}

const MAX_RECEIPTS: usize = 20_000;

thread_local! {
    /// Test-only ledger redirect: thread-local, so parallel tests never
    /// race on the process env var.
    static LEDGER_OVERRIDE: std::cell::RefCell<Option<PathBuf>> = const { std::cell::RefCell::new(None) };
}

fn ledger_path() -> PathBuf {
    if let Some(p) = LEDGER_OVERRIDE.with(|o| o.borrow().clone()) {
        return p;
    }
    if let Ok(dir) = std::env::var("ALICE_RECEIPTS_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir.trim()).join(".alice-receipts.jsonl");
        }
    }
    #[cfg(test)]
    {
        // Test builds must never append to the owner's real ledger.
        return std::env::temp_dir().join("alice-actions-test-receipts.jsonl");
    }
    #[allow(unreachable_code)]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".to_string());
        PathBuf::from(home).join(".alice-receipts.jsonl")
    }
}

#[cfg(test)]
fn set_ledger_for_test(dir: &std::path::Path) {
    LEDGER_OVERRIDE.with(|o| *o.borrow_mut() = Some(dir.join(".alice-receipts.jsonl")));
}

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn chain_hash(prev: &str, ts: f64, op: &str, path: &Option<String>, detail: &Option<String>, ok: bool) -> String {
    let mut buf = String::with_capacity(128);
    buf.push_str(prev);
    buf.push('|');
    buf.push_str(&format!("{ts:.6}"));
    buf.push('|');
    buf.push_str(op);
    buf.push('|');
    if let Some(p) = path {
        buf.push_str(p);
    }
    buf.push('|');
    if let Some(d) = detail {
        buf.push_str(d);
    }
    buf.push('|');
    buf.push_str(if ok { "1" } else { "0" });
    // FNV-1a 64-bit, hex. Deterministic, no crypto crate needed.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in buf.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

fn last_hash() -> String {
    let path = ledger_path();
    let Ok(content) = std::fs::read_to_string(&path) else { return "genesis".to_string() };
    let mut last = "genesis".to_string();
    for line in content.lines().rev() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Ok(r) = serde_json::from_str::<Receipt>(line) {
            last = r.hash;
        }
        break;
    }
    last
}

/// Append one receipt and return it. Never panics: ledger failure is silent.
/// Serialized on a process-wide lock: the chain reads the previous hash then
/// appends, so concurrent records (parallel tests, overlapping calls) would
/// otherwise fork the chain.
pub fn record(op: &str, path: Option<String>, detail: Option<String>, ok: bool) -> Receipt {
    use std::sync::{Mutex, OnceLock};
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    let _guard = LOCK.get_or_init(|| Mutex::new(())).lock().unwrap_or_else(|e| e.into_inner());
    let ts = now_secs();
    let prev = last_hash();
    let hash = chain_hash(&prev, ts, op, &path, &detail, ok);
    let receipt = Receipt { ts, op: op.to_string(), path, detail, ok, prev, hash };
    let path = ledger_path();
    if let Ok(line) = serde_json::to_string(&receipt) {
        let _ = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .and_then(|mut f| {
                use std::io::Write;
                writeln!(f, "{line}")
            });
        // Trim the ledger if it grows past the cap, keeping the tail (recent
        // history is all the gate needs; the head is already hashed into it).
        if let Ok(meta) = std::fs::metadata(&path) {
            if meta.len() > 4 * 1024 * 1024 {
                trim(&path);
            }
        }
    }
    receipt
}

fn trim(path: &PathBuf) {
    let Ok(content) = std::fs::read_to_string(path) else { return };
    let lines: Vec<&str> = content.lines().filter(|l| !l.trim().is_empty()).collect();
    if lines.len() <= MAX_RECEIPTS {
        return;
    }
    let keep = &lines[lines.len() - MAX_RECEIPTS..];
    let _ = std::fs::write(path, keep.join("\n") + "\n");
}

/// Read the last `seconds` of receipts (newest first).
pub fn recent(seconds: f64) -> Vec<Receipt> {
    let path = ledger_path();
    let Ok(content) = std::fs::read_to_string(&path) else { return Vec::new() };
    let cutoff = now_secs() - seconds;
    let mut out: Vec<Receipt> = Vec::new();
    for line in content.lines().rev() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        if let Ok(r) = serde_json::from_str::<Receipt>(line) {
            if r.ts >= cutoff {
                out.push(r);
            } else {
                break;
            }
        }
    }
    out
}

/// Did any receipt in the last `seconds` back a mutating op on `path`?
pub fn has_receipt(op: &str, path: &str, seconds: f64) -> bool {
    recent(seconds).iter().any(|r| r.ok && r.op == op && r.path.as_deref() == Some(path))
}

/// Verify the chain from genesis: returns the number of valid links.
pub fn verify_chain() -> usize {
    let path = ledger_path();
    let Ok(content) = std::fs::read_to_string(&path) else { return 0 };
    let mut prev = "genesis".to_string();
    let mut valid = 0usize;
    for line in content.lines() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let Ok(r) = serde_json::from_str::<Receipt>(line) else { return valid };
        let recomputed = chain_hash(&prev, r.ts, &r.op, &r.path, &r.detail, r.ok);
        if recomputed != r.hash {
            return valid;
        }
        prev = r.hash.clone();
        valid += 1;
    }
    valid
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn record_and_read_back() {
        let dir = tempfile::tempdir().expect("tmp");
        set_ledger_for_test(dir.path());
        let r = record("delete", Some("a/b.txt".into()), None, true);
        assert!(!r.hash.is_empty());
        assert_eq!(r.prev, "genesis");
        let recent = recent(60.0);
        assert_eq!(recent.len(), 1);
        assert!(has_receipt("delete", "a/b.txt", 60.0));
        assert!(!has_receipt("delete", "nope.txt", 60.0));
        let v = verify_chain();
        assert_eq!(v, 1);
    }

    #[test]
    fn chain_links_second_receipt_to_first() {
        let dir = tempfile::tempdir().expect("tmp");
        set_ledger_for_test(dir.path());
        let r1 = record("mkdir", Some("x".into()), None, true);
        let r2 = record("run", Some("x".into()), Some("cargo test".into()), true);
        assert_eq!(r2.prev, r1.hash);
        assert_eq!(verify_chain(), 2);
    }

    #[test]
    fn failed_op_is_recorded_but_not_a_backing_receipt() {
        let dir = tempfile::tempdir().expect("tmp");
        set_ledger_for_test(dir.path());
        record("delete", Some("nope.txt".into()), None, false);
        assert!(!has_receipt("delete", "nope.txt", 60.0));
        assert_eq!(recent(60.0).len(), 1);
    }
}
