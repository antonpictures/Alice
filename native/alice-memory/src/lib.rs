//! alice-memory — hash-chained, append-only memory for Alice.
//!
//! SIFTA holds the research answer: memory cannot live in weights that
//! forget; it lives in the body as an append-only ledger, and any richer
//! index (Alice Space embeddings) sits *over* it. This crate is the Rust
//! form: every memory is a signed-by-context row chained to the previous
//! row's hash; recall today is deterministic token overlap (IDF), shaped
//! so an `embed` hook can replace scoring without changing the ledger.
//!
//! Epistemology tags mirror SIFTA (`OBSERVED`, `INFERRED`, `CLAIMED`,
//! `CORRECTED`, `OWNER`, `TOOL_RECEIPT`, …); CORRECTED rows name the
//! trace id they correct.

use serde::{Deserialize, Serialize};

pub const EPISTEMOLOGY_TAGS: [&str; 8] = [
    "OBSERVED",
    "INFERRED",
    "CLAIMED",
    "CORRECTED",
    "OWNER",
    "TOOL_RECEIPT",
    "REFLECTIVE",
    "SPECULATIVE",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MemoryRow {
    pub id: String,
    pub ts: f64,
    pub text: String,
    #[serde(default)]
    pub tag: String,
    #[serde(default)]
    pub organ: String,
    /// Source receipts (e.g. alice-actions receipt hashes, message ids).
    #[serde(default)]
    pub evidence_links: Vec<String>,
    /// For tag=CORRECTED, which earlier trace id this corrects.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corrects: Option<String>,
    pub prev: String,
    pub hash: String,
}

pub fn fnv1a64(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

pub fn fnv1a64_hex(s: &str) -> String {
    format!("{:016x}", fnv1a64(s))
}

fn chain_hash(prev: &str, ts: f64, text: &str, tag: &str, organ: &str, corrects: &Option<String>) -> String {
    let payload = format!(
        "{prev}|{ts:.6}|{organ}|{tag}|{text}|{}",
        corrects.as_deref().unwrap_or("")
    );
    fnv1a64_hex(&payload)
}

/// Read all rows from a JSONL ledger (corrupt lines stop the read; verify
/// separately checks the chain).
pub fn read_ledger(path: &std::path::Path) -> Result<Vec<MemoryRow>, String> {
    let content = match std::fs::read_to_string(path) {
        Ok(c) => c,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("read ledger: {e}")),
    };
    let mut out = Vec::new();
    for (i, line) in content.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let row: MemoryRow = serde_json::from_str(line).map_err(|e| format!("ledger line {}: {e}", i + 1))?;
        out.push(row);
    }
    Ok(out)
}

/// Append one memory. Tag defaults OBSERVED; epistemology tags are
/// uppercased; unknown tags are preserved rather than rejected (SIFTA keeps
/// its audit trail honest, it doesn't silently drop rows).
pub fn append(
    path: &std::path::Path,
    text: &str,
    tag: &str,
    organ: &str,
    evidence_links: Vec<String>,
    corrects: Option<String>,
    ts: Option<f64>,
) -> Result<MemoryRow, String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("memory text must not be empty".into());
    }
    let tag = if tag.trim().is_empty() { "OBSERVED" } else { tag.trim() }.to_uppercase();
    let ts = ts.unwrap_or_else(|| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs_f64())
            .unwrap_or(0.0)
    });
    let existing = read_ledger(path)?;
    let prev = existing.last().map(|r| r.hash.clone()).unwrap_or_else(|| "genesis".into());
    let id = fnv1a64_hex(&format!("{organ}:{text}:{ts}"))[..12].to_string();
    let hash = chain_hash(&prev, ts, text, &tag, organ, &corrects);
    let row = MemoryRow {
        id,
        ts,
        text: text.to_string(),
        tag,
        organ: if organ.trim().is_empty() { "companion".into() } else { organ.trim().into() },
        evidence_links,
        corrects,
        prev,
        hash,
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let line = serde_json::to_string(&row).map_err(|e| e.to_string())?;
    {
        use std::io::Write;
        let mut f = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .map_err(|e| format!("open ledger: {e}"))?;
        writeln!(f, "{line}").map_err(|e| format!("append: {e}"))?;
    }
    Ok(row)
}

/// Verify the chain from genesis. Returns number of valid links; stops at
/// the first broken/tampered row.
pub fn verify_chain(path: &std::path::Path) -> Result<usize, String> {
    let rows = read_ledger(path)?;
    let mut prev = "genesis".to_string();
    let mut valid = 0usize;
    for row in &rows {
        let recomputed = chain_hash(&prev, row.ts, &row.text, &row.tag, &row.organ, &row.corrects);
        if recomputed != row.hash || row.prev != prev {
            return Ok(valid);
        }
        prev = row.hash.clone();
        valid += 1;
    }
    Ok(valid)
}

const STOPWORDS: [&str; 12] = [
    "the", "and", "for", "with", "this", "that", "from", "into", "your", "when", "what", "how",
];

fn tokens(text: &str) -> std::collections::HashSet<String> {
    text.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 3 && !STOPWORDS.contains(w))
        .map(str::to_string)
        .collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct RecallHit {
    pub id: String,
    pub score: i64,
    pub tag: String,
    pub ts: f64,
    pub text: String,
}

/// Deterministic recall: token overlap with IDF across the ledger, tag
/// bonus for CORRECTED + OWNER (SIFTA ranks corrections first), newest
/// first on ties. Later CORRECTED rows for a trace id mask nothing but
/// are simply scored normally.
pub fn recall(rows: &[MemoryRow], query: &str, limit: usize) -> Vec<RecallHit> {
    let q = tokens(query);
    if q.is_empty() || rows.is_empty() {
        return Vec::new();
    }
    let mut df: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for row in rows {
        for t in tokens(&row.text) {
            *df.entry(t).or_default() += 1;
        }
    }
    let total = rows.len() as f64;
    let idf = |t: &str| -> f64 { ((total + 1.0) / (df.get(t).copied().unwrap_or(0) as f64 + 1.0)).ln() + 1.0 };
    let mut scored: Vec<RecallHit> = Vec::new();
    for row in rows {
        let rt = tokens(&row.text);
        let mut score: f64 = q.intersection(&rt).map(|t| idf(t)).sum();
        if score <= 0.0 {
            continue;
        }
        match row.tag.as_str() {
            "CORRECTED" => score += 3.0,
            "OWNER" => score += 2.0,
            "TOOL_RECEIPT" | "OBSERVED" => score += 0.5,
            _ => {}
        }
        scored.push(RecallHit {
            id: row.id.clone(),
            score: (score * 10.0).round() as i64,
            tag: row.tag.clone(),
            ts: row.ts,
            text: row.text.chars().take(400).collect(),
        });
    }
    scored.sort_by(|a, b| b.score.cmp(&a.score).then(b.ts.partial_cmp(&a.ts).unwrap_or(std::cmp::Ordering::Equal)));
    scored.truncate(limit.clamp(1, 100));
    scored
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("alice-memory-{tag}-{}-{}", std::process::id(), tag));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn append_chains_and_verify() {
        let dir = tmp("chain");
        let p = dir.join("memory_ledger.jsonl");
        let r1 = append(&p, "George prefers Rust for the hands", "OWNER", "companion", vec![], None, Some(1.0)).unwrap();
        let r2 = append(&p, "Gate verified Pong creation", "TOOL_RECEIPT", "alice-actions", vec!["abc".into()], None, Some(2.0)).unwrap();
        assert_eq!(r1.prev, "genesis");
        assert_eq!(r2.prev, r1.hash);
        assert_eq!(verify_chain(&p).unwrap(), 2);
    }

    #[test]
    fn tamper_stops_verification() {
        let dir = tmp("tamper");
        let p = dir.join("memory_ledger.jsonl");
        append(&p, "original", "OBSERVED", "c", vec![], None, Some(1.0)).unwrap();
        append(&p, "second", "OBSERVED", "c", vec![], None, Some(2.0)).unwrap();
        let mut content = std::fs::read_to_string(&p).unwrap();
        content = content.replacen("original", "tampered", 1);
        std::fs::write(&p, content).unwrap();
        assert_eq!(verify_chain(&p).unwrap(), 0);
    }

    #[test]
    fn correction_rows_carry_target_and_rank_first() {
        let dir = tmp("correct");
        let p = dir.join("memory_ledger.jsonl");
        let r = append(&p, "SIFTA uses only Python", "CLAIMED", "c", vec![], None, Some(1.0)).unwrap();
        append(&p, "SIFTA uses Rust for companion hands", "CORRECTED", "c", vec![], Some(r.id.clone()), Some(2.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        let hits = recall(&rows, "SIFTA uses Rust", 3);
        assert!(!hits.is_empty());
        assert_eq!(hits[0].tag, "CORRECTED");
    }

    #[test]
    fn empty_text_refused() {
        let dir = tmp("empty");
        let p = dir.join("memory_ledger.jsonl");
        assert!(append(&p, "   ", "OBSERVED", "c", vec![], None, None).is_err());
    }

    #[test]
    fn recall_returns_nothing_without_overlap() {
        let rows = vec![MemoryRow {
            id: "x".into(), ts: 1.0, text: "hello world".into(), tag: "OBSERVED".into(),
            organ: "c".into(), evidence_links: vec![], corrects: None, prev: "genesis".into(), hash: "h".into(),
        }];
        assert!(recall(&rows, "zzz qqq www", 5).is_empty());
    }
}
