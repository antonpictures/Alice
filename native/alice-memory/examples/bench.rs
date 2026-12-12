//! Phase 0 bench: append 10k pyramid rows, then recall/header/tick timings.
//! Run: cargo run --release --example bench
use alice_memory::{append_full, header, read_ledger, recall, tick, verify_chain, NewRow};
use std::time::Instant;

fn main() {
    let dir = std::env::temp_dir().join(format!("alice-memory-bench-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let p = dir.join("bench.jsonl");
    let ranks = ["owner", "family", "friend", "celebrity", "public"];
    let t0 = Instant::now();
    for i in 0..10_000u32 {
        let rank = ranks[(i as usize) % ranks.len()];
        let mut r = NewRow {
            text: format!("bench memory {i} about person{} at place{}", i % 97, i % 13),
            tag: "OBSERVED".into(),
            organ: "bench".into(),
            who: format!("Person{}", i % 97),
            rank: rank.into(),
            place: format!("place{}", i % 13),
            agent: format!("agent/{}", i % 4),
            ..Default::default()
        };
        if i % 10 == 0 {
            r.tag = "OWNER".into();
        }
        append_full(&p, &r, Some(1_700_000_000.0 + (i as f64) * 60.0)).unwrap();
    }
    let append_ms = t0.elapsed().as_secs_f64() * 1000.0;

    let t1 = Instant::now();
    let valid = verify_chain(&p).unwrap();
    let verify_ms = t1.elapsed().as_secs_f64() * 1000.0;

    let rows = read_ledger(&p).unwrap();
    let now = 1_700_000_000.0 + 10_000.0 * 60.0;
    let t2 = Instant::now();
    let mut total_hits = 0usize;
    for q in 0..100 {
        total_hits += recall(&rows, &format!("bench memory person{} place{}", q % 97, q % 13), 5).len();
    }
    let recall_ms = t2.elapsed().as_secs_f64() * 1000.0;

    let t3 = Instant::now();
    let h = header(&rows, now, 1400);
    let header_ms = t3.elapsed().as_secs_f64() * 1000.0;
    let report = tick(&rows, now);

    println!("rows={} valid_chain={}", rows.len(), valid);
    println!("append_10k_ms={:.1} ({:.3} ms/row)", append_ms, append_ms / 10_000.0);
    println!("verify_10k_ms={:.1}", verify_ms);
    println!("recall_100_queries_ms={:.1} ({:.3} ms/query, hits={})", recall_ms, recall_ms / 100.0, total_hits);
    println!("header_ms={:.2} header_chars={}", header_ms, h.chars().count());
    println!("tick: stale_people={} decaying={}", report.stale_people.len(), report.decaying.len());
    let _ = std::fs::remove_dir_all(&dir);
}
