//! alice-memory — hash-chained, append-only stigmergic memory for Alice.
//!
//! SIFTA holds the research answer: memory cannot live in weights that
//! forget; it lives in the body as an append-only ledger, and any richer
//! index (embeddings, Alice Space) sits *over* it. This crate is the Rust
//! form: every memory is a chained row; people are anchored first (the
//! owner→family→friend→celebrity→public pyramid), time and place attach
//! after. Evaporation is *computed* (`effective_strength`), never written:
//! rows are immutable, so the chain always verifies. `CORRECTED` rows are
//! negative pheromones — they suppress their target and rank first.
//!
//! Epistemology tags mirror SIFTA (`OBSERVED`, `INFERRED`, `CLAIMED`,
//! `CORRECTED`, `OWNER`, `TOOL_RECEIPT`, `AVOID`, …); CORRECTED/AVOID rows
//! name the trace id they act on in `corrects`.
//!
//! Agents are fractal: `agent` is a hierarchical path (`alice/chat/voice`,
//! `alice/consolidator`, `pi/driver`, …). One writer today, multi-writer
//! ready: appends hold an exclusive file lock.

use fs4::FileExt as _;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::{Read as _, Seek as _, SeekFrom, Write as _};

pub const EPISTEMOLOGY_TAGS: [&str; 9] = [
    "OBSERVED",
    "INFERRED",
    "CLAIMED",
    "CORRECTED",
    "OWNER",
    "TOOL_RECEIPT",
    "REFLECTIVE",
    "SPECULATIVE",
    "AVOID",
];

pub const DAY_S: f64 = 86_400.0;
/// Rows below this effective strength are "evaporated" for tick/pruning
/// purposes (the collective-memory paper prunes at 0.2). The row stays.
pub const EVAPORATION_THRESHOLD: f64 = 0.2;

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
    /// For tag=CORRECTED/AVOID, the trace id this row acts on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corrects: Option<String>,
    pub prev: String,
    pub hash: String,
    // ── v2: people pyramid + stigmergy ──────────────────────────────────────
    #[serde(default)]
    pub who: String,
    /// owner | family | friend | celebrity | public ("" = unranked).
    #[serde(default)]
    pub rank: String,
    #[serde(default)]
    pub place: String,
    #[serde(default)]
    pub agent: String,
    #[serde(default)]
    pub chat_id: String,
    #[serde(default)]
    pub msg_seq: Option<u64>,
    /// Initial pheromone strength. 0/missing reads as 1.0.
    #[serde(default)]
    pub base_weight: f64,
    /// Evaporation half-life in seconds. None = resolve by rank at read time;
    /// rows written by `append_full` store the resolved value.
    #[serde(default)]
    pub half_life_s: Option<f64>,
    #[serde(default)]
    pub reinforcements: u32,
    /// Last reinforcement time (epoch s). 0 = never; reads fall back to `ts`.
    #[serde(default)]
    pub last_touched: f64,
    /// "active" (default, incl. "") | "archived".
    #[serde(default)]
    pub status: String,
}

impl MemoryRow {
    pub fn is_archived(&self) -> bool {
        self.status.eq_ignore_ascii_case("archived")
    }
    fn last_touched_at(&self) -> f64 {
        self.last_touched.max(self.ts)
    }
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

/// Legacy (v1) chain payload, kept so pre-v2 ledgers still verify.
fn chain_hash_v1(prev: &str, ts: f64, text: &str, tag: &str, organ: &str, corrects: &Option<String>) -> String {
    let payload = format!(
        "{prev}|{ts:.6}|{organ}|{tag}|{text}|{}",
        corrects.as_deref().unwrap_or("")
    );
    fnv1a64_hex(&payload)
}

fn chain_hash(row: &MemoryRow, prev: &str) -> String {
    let payload = format!(
        "{prev}|{:.6}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
        row.ts,
        row.organ,
        row.tag,
        row.text,
        row.corrects.as_deref().unwrap_or(""),
        row.who,
        row.rank,
        row.place,
        row.agent,
        row.chat_id,
    );
    fnv1a64_hex(&payload)
}

/// Rank → default evaporation half-life (seconds). Owner never evaporates.
pub fn default_half_life(rank: &str) -> Option<f64> {
    match norm(rank).as_str() {
        "owner" => None,
        "family" => Some(365.0 * DAY_S),
        "friend" => Some(90.0 * DAY_S),
        "celebrity" => Some(30.0 * DAY_S),
        "public" => Some(14.0 * DAY_S),
        _ => Some(30.0 * DAY_S),
    }
}

/// Pyramid multiplier for recall/header scoring. Owner first, always.
pub fn rank_multiplier(rank: &str) -> f64 {
    match norm(rank).as_str() {
        "owner" => 3.0,
        "family" => 2.2,
        "friend" => 1.6,
        "celebrity" => 1.2,
        _ => 1.0,
    }
}

fn norm(s: &str) -> String {
    s.trim().to_ascii_lowercase()
}

/// Effective pheromone strength at `now`: base × evaporation since last touch
/// × reinforcement boost (capped at 2×, per the consensus cap in the
/// collective-memory literature). Pure function of the row — reads never
/// rewrite the ledger.
pub fn effective_strength(row: &MemoryRow, now: f64) -> f64 {
    let base = if row.base_weight > 0.0 { row.base_weight } else { 1.0 };
    let age = (now - row.last_touched_at()).max(0.0);
    let half_life = row.half_life_s.or_else(|| default_half_life(&row.rank));
    let decay = match half_life {
        Some(hl) if hl > 0.0 => 2f64.powf(-age / hl),
        _ => 1.0,
    };
    let boost = (1.25f64.powi(row.reinforcements.min(16) as i32)).min(2.0);
    base * decay * boost
}

/// Read all rows from a JSONL ledger (missing file = empty ledger).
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

/// Fields for a new row. `half_life_s`: None = resolve by rank; Some(-1.0) =
/// never decays; Some(x) = x seconds.
#[derive(Debug, Clone, Default)]
pub struct NewRow {
    pub text: String,
    pub tag: String,
    pub organ: String,
    pub who: String,
    pub rank: String,
    pub place: String,
    pub agent: String,
    pub chat_id: String,
    pub msg_seq: Option<u64>,
    pub evidence_links: Vec<String>,
    pub corrects: Option<String>,
    pub base_weight: f64,
    pub half_life_s: Option<f64>,
    pub reinforcements: u32,
}

fn now_secs() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

/// Append one row under an exclusive file lock (multi-writer safe).
/// Tag defaults OBSERVED; epistemology tags are uppercased; unknown tags are
/// preserved rather than rejected (the audit trail stays honest).
pub fn append_full(path: &std::path::Path, new: &NewRow, ts_override: Option<f64>) -> Result<MemoryRow, String> {
    let text = new.text.trim();
    if text.is_empty() {
        return Err("memory text must not be empty".into());
    }
    let tag = if new.tag.trim().is_empty() { "OBSERVED" } else { new.tag.trim() }.to_uppercase();
    let ts = ts_override.unwrap_or_else(now_secs);
    let rank = norm(&new.rank);
    let half_life_s = match new.half_life_s {
        Some(v) if v < 0.0 => None,
        Some(v) => Some(v),
        None => default_half_life(&rank),
    };
    let mut row = MemoryRow {
        id: String::new(),
        ts,
        text: text.to_string(),
        tag,
        organ: if new.organ.trim().is_empty() { "companion".into() } else { new.organ.trim().into() },
        evidence_links: new.evidence_links.clone(),
        corrects: new.corrects.clone(),
        prev: String::new(),
        hash: String::new(),
        who: new.who.trim().into(),
        rank,
        place: new.place.trim().into(),
        agent: if new.agent.trim().is_empty() { "alice".into() } else { new.agent.trim().into() },
        chat_id: new.chat_id.trim().into(),
        msg_seq: new.msg_seq,
        base_weight: new.base_weight,
        half_life_s,
        reinforcements: new.reinforcements,
        last_touched: 0.0,
        status: String::new(),
    };

    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let mut f = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("open ledger: {e}"))?;
    f.lock_exclusive().map_err(|e| format!("lock ledger: {e}"))?;
    // Read the tail under the lock so prev is the true last hash.
    f.seek(SeekFrom::Start(0)).map_err(|e| e.to_string())?;
    let mut content = String::new();
    f.read_to_string(&mut content).map_err(|e| e.to_string())?;
    let prev = content
        .lines()
        .rev()
        .find(|l| !l.trim().is_empty())
        .and_then(|l| serde_json::from_str::<MemoryRow>(l).ok())
        .map(|r| r.hash)
        .unwrap_or_else(|| "genesis".into());
    row.prev = prev;
    // The id hashes the row's identity fields (not its position), so a
    // reinforced copy carries a different id via its evidence link + ts.
    row.id = fnv1a64_hex(&format!("{}:{}:{}:{}:{}", row.agent, row.who, text, ts, row.evidence_links.join(",")))[..12].to_string();
    row.hash = chain_hash(&row, &row.prev.clone());
    let line = serde_json::to_string(&row).map_err(|e| e.to_string())?;
    // Append mode: writes land at EOF regardless of the seek above.
    writeln!(f, "{line}").map_err(|e| format!("append: {e}"))?;
    let _ = f.flush();
    let _ = f.unlock();
    Ok(row)
}

/// Back-compatible append (v1 call shape).
pub fn append(
    path: &std::path::Path,
    text: &str,
    tag: &str,
    organ: &str,
    evidence_links: Vec<String>,
    corrects: Option<String>,
    ts: Option<f64>,
) -> Result<MemoryRow, String> {
    append_full(
        path,
        &NewRow {
            text: text.to_string(),
            tag: tag.to_string(),
            organ: organ.to_string(),
            evidence_links,
            corrects,
            ..Default::default()
        },
        ts,
    )
}

/// Reinforce an existing memory: appends a copy (same text/who/rank/place)
/// with `reinforcements+1` and `last_touched=now`, evidence-linked to the
/// original. The original row is untouched — the chain only grows.
pub fn reinforce(path: &std::path::Path, id: &str, ts_override: Option<f64>) -> Result<MemoryRow, String> {
    let rows = read_ledger(path)?;
    let src = rows.iter().find(|r| r.id == id).ok_or_else(|| format!("no memory row with id {id}"))?;
    let mut ev = src.evidence_links.clone();
    ev.push(src.id.clone());
    // Half-life passthrough: an explicitly stored value carries over; a
    // stored None means "never decays" only when the rank default is also
    // None (owner) — otherwise re-resolve by rank at append.
    let half_life_s = match src.half_life_s {
        Some(v) => Some(v),
        None if default_half_life(&src.rank).is_none() => Some(-1.0),
        None => None,
    };
    let reinforced = NewRow {
        text: src.text.clone(),
        tag: src.tag.clone(),
        organ: src.organ.clone(),
        who: src.who.clone(),
        rank: src.rank.clone(),
        place: src.place.clone(),
        agent: src.agent.clone(),
        chat_id: src.chat_id.clone(),
        msg_seq: src.msg_seq,
        evidence_links: ev,
        corrects: src.corrects.clone(),
        base_weight: src.base_weight,
        half_life_s,
        reinforcements: src.reinforcements + 1,
    };
    let ts = ts_override.unwrap_or_else(now_secs);
    append_full(path, &reinforced, Some(ts))
}

/// How many times a row id has been reinforced (copies citing it in evidence).
pub fn reinforcement_count(rows: &[MemoryRow], id: &str) -> u32 {
    rows.iter().filter(|r| r.evidence_links.iter().any(|e| e == id)).count() as u32
}

/// Verify the chain from genesis. Accepts v2 payloads and, per row, the
/// legacy v1 payload. Returns valid links; stops at the first break.
pub fn verify_chain(path: &std::path::Path) -> Result<usize, String> {
    let rows = read_ledger(path)?;
    let mut prev = "genesis".to_string();
    let mut valid = 0usize;
    for row in &rows {
        let v2 = chain_hash(row, &prev);
        let v1 = chain_hash_v1(&prev, row.ts, &row.text, &row.tag, &row.organ, &row.corrects);
        if row.prev != prev || (row.hash != v2 && row.hash != v1) {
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

fn tokens(text: &str) -> HashSet<String> {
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
    pub who: String,
    pub rank: String,
    pub place: String,
    /// Effective strength ×1000 at query time (evaporation made visible).
    pub strength_x1000: i64,
}

/// Ids suppressed by CORRECTED/AVOID rows (negative pheromones).
fn suppressed_ids(rows: &[MemoryRow]) -> HashSet<String> {
    let mut out = HashSet::new();
    for r in rows {
        if r.tag == "CORRECTED" || r.tag == "AVOID" {
            if let Some(t) = &r.corrects {
                out.insert(t.clone());
            }
        }
    }
    out
}

fn tag_bonus(tag: &str) -> f64 {
    match tag {
        "CORRECTED" => 3.0,
        "OWNER" => 2.0,
        "TOOL_RECEIPT" | "OBSERVED" => 0.5,
        _ => 0.0,
    }
}

/// Deterministic recall at time `now`: IDF token overlap × rank multiplier ×
/// effective strength, grouped by text with a distinct-agent consensus boost
/// (capped 2×). CORRECTED/AVOID targets are suppressed.
pub fn recall_at(rows: &[MemoryRow], query: &str, limit: usize, now: f64) -> Vec<RecallHit> {
    let q = tokens(query);
    if q.is_empty() || rows.is_empty() {
        return Vec::new();
    }
    let suppressed = suppressed_ids(rows);
    let mut df: HashMap<String, usize> = HashMap::new();
    for row in rows {
        for t in tokens(&row.text) {
            *df.entry(t).or_default() += 1;
        }
    }
    let total = rows.len() as f64;
    let idf = |t: &str| -> f64 { ((total + 1.0) / (df.get(t).copied().unwrap_or(0) as f64 + 1.0)).ln() + 1.0 };

    // Score rows, then group identical texts: reinforcement copies and
    // independent agents citing the same fact collapse to one hit.
    struct Scored {
        row_idx: usize,
        score: f64,
        strength: f64,
    }
    // Reinforcement counts once per recall (evidence-link census), not a
    // rescan per row — that was O(n²) at 10k rows (58 ms/query in the bench).
    let mut reinf_counts: HashMap<&str, u32> = HashMap::new();
    for r in rows {
        for link in &r.evidence_links {
            *reinf_counts.entry(link.as_str()).or_default() += 1;
        }
    }
    let mut scored: Vec<Scored> = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        if row.is_archived() || row.tag == "AVOID" || suppressed.contains(&row.id) {
            continue;
        }
        let rt = tokens(&row.text);
        let overlap: f64 = q.intersection(&rt).map(|t| idf(t)).sum();
        if overlap <= 0.0 {
            continue;
        }
        let strength = effective_strength(row, now);
        let reinf = reinf_counts.get(row.id.as_str()).copied().unwrap_or(0).max(row.reinforcements) as f64;
        let boost = (1.25f64.powf(reinf.min(16.0))).min(2.0);
        let score = (overlap + tag_bonus(&row.tag)) * rank_multiplier(&row.rank) * strength * boost;
        scored.push(Scored { row_idx: i, score, strength });
    }

    // Group by text+who+rank: reinforcement copies collapse, but the same
    // words about two different people stay two hits.
    let mut groups: HashMap<String, Vec<usize>> = HashMap::new();
    for (pos, s) in scored.iter().enumerate() {
        let r = &rows[s.row_idx];
        groups.entry(format!("{}|{}|{}", norm(&r.text), norm(&r.who), norm(&r.rank))).or_default().push(pos);
    }
    let mut hits: Vec<RecallHit> = Vec::new();
    for (_text, positions) in &groups {
        let best = positions.iter().copied().max_by(|&a, &b| scored[a].score.partial_cmp(&scored[b].score).unwrap_or(std::cmp::Ordering::Equal)).unwrap();
        let agents: HashSet<&str> = positions.iter().map(|&p| rows[scored[p].row_idx].agent.as_str()).collect();
        let consensus = if agents.len() >= 2 { (1.0 + 0.3 * (agents.len() as f64 - 1.0)).min(2.0) } else { 1.0 };
        let rep = &rows[scored[best].row_idx];
        hits.push(RecallHit {
            id: rep.id.clone(),
            score: (scored[best].score * consensus * 10.0).round() as i64,
            tag: rep.tag.clone(),
            ts: rep.ts,
            text: rep.text.chars().take(400).collect(),
            who: rep.who.clone(),
            rank: rep.rank.clone(),
            place: rep.place.clone(),
            strength_x1000: (scored[best].strength * 1000.0).round() as i64,
        });
    }
    hits.sort_by(|a, b| b.score.cmp(&a.score).then(b.ts.partial_cmp(&a.ts).unwrap_or(std::cmp::Ordering::Equal)));
    hits.truncate(limit.clamp(1, 100));
    hits
}

/// Recall now (system clock).
pub fn recall(rows: &[MemoryRow], query: &str, limit: usize) -> Vec<RecallHit> {
    recall_at(rows, query, limit, now_secs())
}

fn newest_first(mut rows: Vec<MemoryRow>, limit: usize) -> Vec<MemoryRow> {
    rows.sort_by(|a, b| b.ts.partial_cmp(&a.ts).unwrap_or(std::cmp::Ordering::Equal));
    rows.truncate(limit.clamp(1, 500));
    rows
}

/// Rows about one person (exact `who`, case-insensitive), newest first.
pub fn by_who(rows: &[MemoryRow], who: &str, limit: usize) -> Vec<MemoryRow> {
    let w = norm(who);
    newest_first(rows.iter().filter(|r| norm(&r.who) == w).cloned().collect(), limit)
}

/// Rows mentioning one place (exact, case-insensitive), newest first.
pub fn by_place(rows: &[MemoryRow], place: &str, limit: usize) -> Vec<MemoryRow> {
    let p = norm(place);
    newest_first(rows.iter().filter(|r| norm(&r.place) == p).cloned().collect(), limit)
}

/// Rows in an epoch-second window [from, to], newest first.
pub fn by_when(rows: &[MemoryRow], from: f64, to: f64, limit: usize) -> Vec<MemoryRow> {
    newest_first(rows.iter().filter(|r| r.ts >= from && r.ts <= to).cloned().collect(), limit)
}

#[derive(Debug, Clone, Serialize)]
pub struct StalePerson {
    pub who: String,
    pub rank: String,
    pub last_touched: f64,
    pub age_s: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct DecayingRow {
    pub id: String,
    pub text: String,
    pub effective: f64,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct TickReport {
    pub stale_people: Vec<StalePerson>,
    /// Active rows evaporated below threshold (prune candidates, kept rows).
    pub decaying: Vec<DecayingRow>,
}

/// Environment pressure scan — no orchestrator: whatever reads this acts.
/// Stale = a ranked non-owner person untouched for >30 days. Decaying =
/// effective strength below the evaporation threshold.
pub fn tick(rows: &[MemoryRow], now: f64) -> TickReport {
    let suppressed = suppressed_ids(rows);
    let mut by_person: HashMap<String, (String, f64)> = HashMap::new(); // who -> (rank, newest touch)
    for r in rows {
        if r.who.trim().is_empty() || r.is_archived() {
            continue;
        }
        let e = by_person.entry(norm(&r.who)).or_insert_with(|| (r.rank.clone(), 0.0));
        let t = r.last_touched_at();
        if t >= e.1 {
            *e = (r.rank.clone(), t);
        }
    }
    let mut stale_people: Vec<StalePerson> = Vec::new();
    for (who, (rank, last)) in by_person {
        let age = now - last;
        if norm(&rank) != "owner" && age > 30.0 * DAY_S {
            stale_people.push(StalePerson { who, rank, last_touched: last, age_s: age });
        }
    }
    stale_people.sort_by(|a, b| b.age_s.partial_cmp(&a.age_s).unwrap_or(std::cmp::Ordering::Equal));

    let mut decaying: Vec<DecayingRow> = Vec::new();
    for r in rows {
        if r.is_archived() || r.tag == "AVOID" || suppressed.contains(&r.id) {
            continue;
        }
        let eff = effective_strength(r, now);
        if eff < EVAPORATION_THRESHOLD {
            decaying.push(DecayingRow { id: r.id.clone(), text: r.text.chars().take(120).collect(), effective: eff });
        }
    }
    decaying.sort_by(|a, b| a.effective.partial_cmp(&b.effective).unwrap_or(std::cmp::Ordering::Equal));
    decaying.truncate(20);
    TickReport { stale_people, decaying }
}

fn fmt_date(ts: f64) -> String {
    match chrono::DateTime::from_timestamp(ts as i64, 0) {
        Some(dt) => dt.format("%Y-%m-%d").to_string(),
        None => "unknown-date".into(),
    }
}

/// Compact memory header for a prompt: top rows by effective×rank score,
/// `- [rank] who: text (place, YYYY-MM-DD)`, HARD character cap (mirrors the
/// TS `memoryHeader` budget). The LLM context is the scarce resource; this
/// is the compressed pheromone surface it reads instead of transcripts.
pub fn header(rows: &[MemoryRow], now: f64, max_chars: usize) -> String {
    let suppressed = suppressed_ids(rows);
    let mut scored: Vec<(f64, &MemoryRow)> = rows
        .iter()
        .filter(|r| !r.is_archived() && r.tag != "AVOID" && !suppressed.contains(&r.id))
        .map(|r| {
            let tag_factor = match r.tag.as_str() {
                "CORRECTED" => 1.5,
                "OWNER" => 1.25,
                _ => 1.0,
            };
            (effective_strength(r, now) * rank_multiplier(&r.rank) * tag_factor, r)
        })
        .filter(|(s, _)| *s > 0.0)
        .collect();
    scored.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal).then(b.1.ts.partial_cmp(&a.1.ts).unwrap_or(std::cmp::Ordering::Equal)));

    let mut out = String::new();
    for (_score, r) in scored {
        let who_part = if r.who.trim().is_empty() { String::new() } else { format!("{}: ", r.who) };
        let place_part = if r.place.trim().is_empty() { String::new() } else { format!("{}, ", r.place) };
        let line = format!("- [{}] {}{} ({}{})\n", if r.rank.is_empty() { "named" } else { &r.rank }, who_part, r.text, place_part, fmt_date(r.ts));
        if out.len() + line.len() > max_chars {
            break;
        }
        out.push_str(&line);
    }
    out.trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("alice-memory-{tag}-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    fn nr(text: &str) -> NewRow {
        NewRow { text: text.to_string(), ..Default::default() }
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
        let r1 = append(&p, "SIFTA uses only Python", "CLAIMED", "c", vec![], None, Some(1.0)).unwrap();
        append(&p, "SIFTA uses Rust for companion hands", "CORRECTED", "c", vec![], Some(r1.id.clone()), Some(2.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        let hits = recall_at(&rows, "SIFTA uses Rust", 3, 10.0);
        assert!(!hits.is_empty());
        assert_eq!(hits[0].tag, "CORRECTED");
        // The corrected claim is suppressed, not silently edited away.
        assert!(hits.iter().all(|h| h.id != r1.id));
    }

    #[test]
    fn empty_text_refused() {
        let dir = tmp("empty");
        let p = dir.join("memory_ledger.jsonl");
        assert!(append(&p, "   ", "OBSERVED", "c", vec![], None, None).is_err());
    }

    #[test]
    fn recall_returns_nothing_without_overlap() {
        let p = tmp("nooverlap").join("m.jsonl");
        append(&p, "hello world", "OBSERVED", "c", vec![], None, Some(1.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        assert!(recall_at(&rows, "zzz qqq www", 5, 10.0).is_empty());
    }

    #[test]
    fn legacy_rows_parse_with_defaults_and_verify_v1() {
        // A v1-format row (no v2 fields), hash computed with the v1 payload.
        let p = tmp("legacy").join("m.jsonl");
        let prev = "genesis";
        let hash = chain_hash_v1(prev, 5.0, "old row", "OBSERVED", "c", &None);
        let line = format!(
            "{{\"id\":\"legacy1\",\"ts\":5.0,\"text\":\"old row\",\"tag\":\"OBSERVED\",\"organ\":\"c\",\"evidence_links\":[],\"prev\":\"{prev}\",\"hash\":\"{hash}\"}}"
        );
        std::fs::write(&p, format!("{line}\n")).unwrap();
        let rows = read_ledger(&p).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].rank, "");
        assert_eq!(verify_chain(&p).unwrap(), 1);
    }

    #[test]
    fn percent_and_brace_text_is_safe() {
        let p = tmp("percent").join("m.jsonl");
        let r = append(&p, "100% sure %s %d {}", "OBSERVED", "c", vec![], None, Some(1.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        assert_eq!(rows[0].id, r.id);
        assert_eq!(rows[0].text, "100% sure %s %d {}");
        assert_eq!(verify_chain(&p).unwrap(), 1);
    }

    #[test]
    fn evaporation_halves_per_half_life_and_owner_never_decays() {
        let p = tmp("decay").join("m.jsonl");
        let mut friend = nr("friend fact");
        friend.rank = "friend".into();
        let rf = append_full(&p, &friend, Some(0.0)).unwrap();
        assert_eq!(rf.half_life_s, Some(90.0 * DAY_S));
        assert!((effective_strength(&rf, 90.0 * DAY_S) - 0.5).abs() < 1e-9);
        assert!((effective_strength(&rf, 180.0 * DAY_S) - 0.25).abs() < 1e-9);

        let mut owner = nr("owner fact");
        owner.rank = "owner".into();
        let ro = append_full(&p, &owner, Some(0.0)).unwrap();
        assert_eq!(ro.half_life_s, None);
        assert!((effective_strength(&ro, 100.0 * 365.0 * DAY_S) - 1.0).abs() < 1e-9);
    }

    #[test]
    fn reinforcement_copies_boost_effective_strength() {
        let p = tmp("reinforce").join("m.jsonl");
        let mut a = nr("Maria is family");
        a.rank = "family".into();
        a.who = "Maria".into();
        let first = append_full(&p, &a, Some(100.0)).unwrap();
        let second = reinforce(&p, &first.id, Some(200.0)).unwrap();
        assert_eq!(reinforcement_count(&read_ledger(&p).unwrap(), &first.id), 1);
        // The newest copy is younger (last_touched = its ts) so it reads stronger.
        let rows = read_ledger(&p).unwrap();
        let hits = recall_at(&rows, "Maria family", 5, 200.0);
        assert_eq!(hits.len(), 1, "copies collapse to one hit");
        assert_eq!(hits[0].id, second.id);
        assert_eq!(verify_chain(&p).unwrap(), 2);
    }

    #[test]
    fn avoid_suppresses_its_target() {
        let p = tmp("avoid").join("m.jsonl");
        let bad = append(&p, "the side door is a shortcut", "CLAIMED", "c", vec![], None, Some(1.0)).unwrap();
        let mut av = nr("do not use the side door");
        av.tag = "AVOID".into();
        av.corrects = Some(bad.id.clone());
        append_full(&p, &av, Some(2.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        let hits = recall_at(&rows, "side door", 5, 10.0);
        assert!(hits.iter().all(|h| h.id != bad.id));
        assert!(hits.iter().all(|h| h.tag != "AVOID"));
    }

    #[test]
    fn rank_and_consensus_ordering() {
        let p = tmp("rank").join("m.jsonl");
        let mut pub_row = nr("Tom appears in the photo");
        pub_row.rank = "public".into();
        pub_row.who = "Tom".into();
        append_full(&p, &pub_row, Some(10.0)).unwrap();
        let mut own_row = nr("Tom appears in the photo");
        own_row.rank = "owner".into();
        own_row.who = "George".into();
        own_row.agent = "alice/chat".into();
        let owner_hit = append_full(&p, &own_row, Some(10.0)).unwrap();
        // Second independent agent citing the owner text: consensus boost.
        let mut own2 = own_row.clone();
        own2.agent = "alice/consolidator".into();
        append_full(&p, &own2, Some(10.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        let hits = recall_at(&rows, "Tom photo", 5, 10.0);
        assert_eq!(hits[0].rank, "owner", "owner rank + consensus wins");
        assert_eq!(hits[0].who, "George");
        let _ = owner_hit; // group representative is whichever tied owner row scores last
        assert!(hits[0].score > hits.iter().find(|h| h.rank == "public").map(|h| h.score).unwrap_or(0));
    }

    #[test]
    fn who_where_when_queries() {
        let p = tmp("queries").join("m.jsonl");
        let mut a = nr("Maria at the lake house");
        a.who = "Maria".into();
        a.rank = "family".into();
        a.place = "lake house".into();
        append_full(&p, &a, Some(100.0)).unwrap();
        let mut b = nr("Maria at the office");
        b.who = "maria".into();
        b.place = "office".into();
        append_full(&p, &b, Some(200.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        assert_eq!(by_who(&rows, "MARIA", 10).len(), 2);
        assert_eq!(by_who(&rows, "Maria", 10)[0].place, "office");
        assert_eq!(by_place(&rows, "Lake House", 10).len(), 1);
        assert_eq!(by_when(&rows, 150.0, 250.0, 10).len(), 1);
    }

    #[test]
    fn tick_flags_stale_people_and_decayed_rows() {
        let p = tmp("tick").join("m.jsonl");
        let mut f = nr("old friend fact");
        f.rank = "friend".into();
        f.who = "OldFriend".into();
        append_full(&p, &f, Some(0.0)).unwrap();
        let mut o = nr("owner fact");
        o.rank = "owner".into();
        o.who = "George".into();
        append_full(&p, &o, Some(0.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        let report = tick(&rows, 40.0 * DAY_S);
        assert_eq!(report.stale_people.len(), 1);
        assert_eq!(report.stale_people[0].who, "oldfriend");
    }

    #[test]
    fn header_is_ranked_capped_and_formatted() {
        let p = tmp("header").join("m.jsonl");
        let mut a = nr("Maria is family");
        a.who = "Maria".into();
        a.rank = "family".into();
        a.place = "lake house".into();
        append_full(&p, &a, Some(1_700_000_000.0)).unwrap();
        let rows = read_ledger(&p).unwrap();
        let h = header(&rows, 1_700_000_000.0, 1400);
        assert!(h.contains("- [family] Maria: Maria is family (lake house, "));
        assert!(h.len() <= 1400);
        assert!(header(&rows, 1_700_000_000.0, 10).len() <= 10);
    }

    #[test]
    fn concurrent_appends_keep_one_chain() {
        let p = tmp("conc").join("m.jsonl");
        let mut handles = Vec::new();
        for t in 0..8 {
            let path = p.clone();
            handles.push(std::thread::spawn(move || {
                for i in 0..25 {
                    let mut r = nr(&format!("thread {t} memory {i}"));
                    r.agent = format!("agent/{t}");
                    append_full(&path, &r, None).unwrap();
                }
            }));
        }
        for h in handles {
            h.join().unwrap();
        }
        assert_eq!(verify_chain(&p).unwrap(), 200);
        assert_eq!(read_ledger(&p).unwrap().len(), 200);
    }
}
