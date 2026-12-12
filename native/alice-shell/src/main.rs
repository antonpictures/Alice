//! alice-shell CLI:
//!   alice-shell serve [--sock PATH]     daemon (the launcher runs this)
//!   alice-shell exec [--sock PATH] [--session ID] [--root DIR] [--timeout N] "<command>"
//!   alice-shell reset [--sock PATH] [--session ID]
//!   alice-shell ping [--sock PATH]
//!
//! Socket: --sock, else $ALICE_SHELL_SOCK, else $OPENLIVE_HOME/shell.sock,
//! else ~/.openlive/shell.sock.

use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Duration;

use alice_shell::server;

const USAGE: &str = "alice-shell serve|exec|reset|ping [--sock PATH] [--session ID] [--root DIR] [--timeout N] [command]";

fn home_sock() -> PathBuf {
    if let Ok(p) = std::env::var("ALICE_SHELL_SOCK") {
        if !p.trim().is_empty() { return PathBuf::from(p); }
    }
    if let Ok(h) = std::env::var("OPENLIVE_HOME") {
        if !h.trim().is_empty() { return PathBuf::from(h).join("shell.sock"); }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".openlive").join("shell.sock")
}

struct Args {
    op: String,
    sock: PathBuf,
    session: String,
    root: Option<String>,
    timeout: u64,
    command: String,
}

fn parse() -> Result<Args, String> {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    let mut sock: Option<PathBuf> = None;
    let mut session = "default".to_string();
    let mut root: Option<String> = None;
    let mut timeout: u64 = 120;
    let mut positional: Vec<String> = vec![];
    let mut i = 0;
    while i < raw.len() {
        match raw[i].as_str() {
            "--sock" => { i += 1; sock = raw.get(i).map(PathBuf::from); }
            "--session" => { i += 1; session = raw.get(i).cloned().unwrap_or_default(); }
            "--root" => { i += 1; root = raw.get(i).cloned(); }
            "--timeout" => { i += 1; timeout = raw.get(i).and_then(|v| v.parse().ok()).unwrap_or(120); }
            other => positional.push(other.to_string()),
        }
        i += 1;
    }
    let op = positional.first().cloned().unwrap_or_default();
    let command = positional.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
    Ok(Args { op, sock: sock.unwrap_or_else(home_sock), session, root, timeout, command })
}

fn main() -> ExitCode {
    let args = match parse() {
        Ok(a) => a,
        Err(e) => { eprintln!("alice-shell: {e}\n{USAGE}"); return ExitCode::from(2); }
    };
    match args.op.as_str() {
        "serve" => match server::serve(&args.sock) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => { eprintln!("alice-shell: {e}"); ExitCode::from(1) }
        },
        "ping" | "exec" | "reset" => {
            let req = if args.op == "exec" {
                serde_json::json!({
                    "op":"exec","session":args.session,"command":args.command,
                    "timeout_s":args.timeout,
                    "root": args.root.unwrap_or_else(|| ".".into()),
                })
            } else {
                serde_json::json!({"op":args.op,"session":args.session})
            };
            let wait = Duration::from_secs(args.timeout + 10);
            match server::call(&args.sock, &req, wait) {
                Ok(v) => {
                    println!("{}", serde_json::to_string_pretty(&v).unwrap_or_default());
                    if v.get("ok").and_then(|x| x.as_bool()) == Some(true) { ExitCode::SUCCESS } else { ExitCode::from(1) }
                }
                Err(e) => { eprintln!("alice-shell: {e}"); ExitCode::from(1) }
            }
        }
        "" | "-h" | "--help" | "help" => { println!("{USAGE}"); ExitCode::SUCCESS }
        other => { eprintln!("alice-shell: unknown command '{other}'\n{USAGE}"); ExitCode::from(2) }
    }
}
