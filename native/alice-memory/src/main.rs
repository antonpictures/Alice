//! alice-memory CLI — JSON in/out, one op per invocation.
//!
//!   alice-memory append    {"text":"...","tag":"OWNER","organ":"companion","who":"Maria","rank":"family","place":"lake house","agent":"alice/chat"} [ledger]
//!   alice-memory recall    {"query":"...","limit":5}        [ledger]
//!   alice-memory verify                                    [ledger]
//!   alice-memory reinforce {"id":"..."}                    [ledger]
//!   alice-memory who       {"who":"Maria","limit":10}      [ledger]
//!   alice-memory where     {"place":"lake house"}          [ledger]
//!   alice-memory when      {"from":1700000000,"to":1700086400} [ledger]
//!   alice-memory tick                                      [ledger]
//!   alice-memory header    {"limit_chars":1400}            [ledger]
//!
//! Ledger default: $ALICE_MEMORY_LEDGER or ~/.alice-memory/memory_ledger.jsonl.
//! `half_life_s`: absent = by-rank default, -1 = never decays.

use std::io::Read as _;
use std::path::PathBuf;
use std::process::ExitCode;

use alice_memory::{
    append_full, by_place, by_when, by_who, header, read_ledger, recall, reinforce, tick,
    verify_chain, NewRow,
};

fn read_stdin_json<T: serde::de::DeserializeOwned>() -> Result<T, String> {
    let mut buf = String::new();
    std::io::stdin()
        .read_to_string(&mut buf)
        .map_err(|e| format!("read stdin: {e}"))?;
    let trimmed = buf.trim();
    if trimmed.is_empty() {
        return Ok(serde_json::from_str("{}").map_err(|e| e.to_string())?);
    }
    serde_json::from_str(trimmed).map_err(|e| format!("bad JSON input: {e}"))
}

fn ledger_path(arg: Option<&String>) -> PathBuf {
    if let Some(a) = arg {
        return PathBuf::from(a);
    }
    if let Ok(env) = std::env::var("ALICE_MEMORY_LEDGER") {
        if !env.trim().is_empty() {
            return PathBuf::from(env.trim());
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
    PathBuf::from(home).join(".alice-memory").join("memory_ledger.jsonl")
}

fn print<T: serde::Serialize>(v: &T) -> Result<(), String> {
    println!("{}", serde_json::to_string(v).map_err(|e| e.to_string())?);
    Ok(())
}

#[derive(serde::Deserialize, Default)]
struct AppendIn {
    #[serde(default)]
    text: String,
    #[serde(default)]
    tag: String,
    #[serde(default)]
    organ: String,
    #[serde(default)]
    who: String,
    #[serde(default)]
    rank: String,
    #[serde(default)]
    place: String,
    #[serde(default)]
    agent: String,
    #[serde(default)]
    chat_id: String,
    #[serde(default)]
    msg_seq: Option<u64>,
    #[serde(default)]
    evidence_links: Vec<String>,
    #[serde(default)]
    corrects: Option<String>,
    #[serde(default)]
    base_weight: f64,
    #[serde(default)]
    half_life_s: Option<f64>,
    #[serde(default)]
    ts: Option<f64>,
}

#[derive(serde::Deserialize, Default)]
struct RecallIn {
    #[serde(default)]
    query: String,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(serde::Deserialize, Default)]
struct IdIn {
    #[serde(default)]
    id: String,
}

#[derive(serde::Deserialize, Default)]
struct WhoIn {
    #[serde(default)]
    who: String,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(serde::Deserialize, Default)]
struct WhereIn {
    #[serde(default)]
    place: String,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(serde::Deserialize, Default)]
struct WhenIn {
    #[serde(default)]
    from: f64,
    #[serde(default)]
    to: f64,
    #[serde(default)]
    limit: Option<usize>,
}

#[derive(serde::Deserialize, Default)]
struct HeaderIn {
    #[serde(default)]
    limit_chars: Option<usize>,
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(op) = args.first() else {
        eprintln!("alice-memory: no operation (append|recall|verify|reinforce|who|where|when|tick|header)");
        return ExitCode::from(2);
    };
    let path = ledger_path(args.get(1));
    let result: Result<(), String> = match op.as_str() {
        "append" => match read_stdin_json::<AppendIn>() {
            Ok(a) => {
                let row = NewRow {
                    text: a.text,
                    tag: a.tag,
                    organ: a.organ,
                    who: a.who,
                    rank: a.rank,
                    place: a.place,
                    agent: a.agent,
                    chat_id: a.chat_id,
                    msg_seq: a.msg_seq,
                    evidence_links: a.evidence_links,
                    corrects: a.corrects,
                    base_weight: a.base_weight,
                    half_life_s: a.half_life_s,
                    reinforcements: 0,
                };
                match append_full(&path, &row, a.ts) {
                    Ok(r) => print(&r),
                    Err(e) => Err(e),
                }
            }
            Err(e) => Err(e),
        },
        "recall" => match read_stdin_json::<RecallIn>() {
            Ok(a) => match read_ledger(&path) {
                Ok(rows) => print(&recall(&rows, &a.query, a.limit.unwrap_or(5))),
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        },
        "verify" => match verify_chain(&path) {
            Ok(n) => print(&serde_json::json!({"ok": true, "valid_links": n})),
            Err(e) => Err(e),
        },
        "reinforce" => match read_stdin_json::<IdIn>() {
            Ok(a) => match reinforce(&path, &a.id, None) {
                Ok(r) => print(&r),
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        },
        "who" => match read_stdin_json::<WhoIn>() {
            Ok(a) => match read_ledger(&path) {
                Ok(rows) => print(&by_who(&rows, &a.who, a.limit.unwrap_or(10))),
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        },
        "where" => match read_stdin_json::<WhereIn>() {
            Ok(a) => match read_ledger(&path) {
                Ok(rows) => print(&by_place(&rows, &a.place, a.limit.unwrap_or(10))),
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        },
        "when" => match read_stdin_json::<WhenIn>() {
            Ok(a) => match read_ledger(&path) {
                Ok(rows) => print(&by_when(&rows, a.from, a.to, a.limit.unwrap_or(10))),
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        },
        "tick" => match read_ledger(&path) {
            Ok(rows) => {
                let now = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs_f64())
                    .unwrap_or(0.0);
                print(&tick(&rows, now))
            }
            Err(e) => Err(e),
        },
        "header" => match read_stdin_json::<HeaderIn>() {
            Ok(a) => match read_ledger(&path) {
                Ok(rows) => {
                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_secs_f64())
                        .unwrap_or(0.0);
                    print(&serde_json::json!({"header": header(&rows, now, a.limit_chars.unwrap_or(1400))}))
                }
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        },
        other => Err(format!("unknown operation '{other}'")),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("alice-memory: {e}");
            ExitCode::from(1)
        }
    }
}
