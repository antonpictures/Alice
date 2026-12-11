//! alice-memory CLI — JSON in/out, one op per invocation.
//!
//!   alice-memory append {"text":"...","tag":"OWNER","organ":"companion","evidence_links":[]} [ledger]
//!   alice-memory recall {"query":"...","limit":5}                                   [ledger]
//!   alice-memory verify                                                           [ledger]
//!
//! Ledger default: $ALICE_MEMORY_LEDGER or ~/.alice-memory/memory_ledger.jsonl.

use std::io::Read as _;
use std::path::PathBuf;
use std::process::ExitCode;

use alice_memory::{append, read_ledger, recall, verify_chain};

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
    evidence_links: Vec<String>,
    #[serde(default)]
    corrects: Option<String>,
}

#[derive(serde::Deserialize, Default)]
struct RecallIn {
    #[serde(default)]
    query: String,
    #[serde(default)]
    limit: Option<usize>,
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let Some(op) = args.first() else {
        eprintln!("alice-memory: no operation (append|recall|verify)");
        return ExitCode::from(2);
    };
    let path = ledger_path(args.get(1));
    let result: Result<(), String> = match op.as_str() {
        "append" => match read_stdin_json::<AppendIn>() {
            Ok(a) => match append(&path, &a.text, &a.tag, &a.organ, a.evidence_links, a.corrects, None) {
                Ok(row) => print(&row),
                Err(e) => Err(e),
            },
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
