//! alice-bus CLI:
//!   alice-bus all                          daemon + aggregator in one process (the launcher runs this)
//!   alice-bus run                          daemon only: serve the socket, receipt every event
//!   alice-bus senses                       aggregator only: frame.* in, sense.* out (needs `run`)
//!   alice-bus pub <topic> <json>           one-shot publish, prints the ack
//!   alice-bus sub <topic...>               print every matching event as it lands
//!   alice-bus latest <topic...>            print the newest event per topic
//!   alice-bus tail [-n N]                  print the last N receipt lines
//!
//! Paths: --sock / --log flags, else $ALICE_BUS_SOCK, else
//! $OPENLIVE_HOME/bus.sock, else ~/.openlive/bus.sock (log sits beside it).

use alice_bus::socket;
use alice_bus::{Hub, SenseAggregator};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write as _};
use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;

const USAGE: &str = "alice-bus all|run|senses|pub <topic> <json>|sub <topic...>|latest <topic...> | tail [-n N] [--sock PATH] [--log PATH]";

fn home_sock() -> PathBuf {
    if let Ok(p) = std::env::var("ALICE_BUS_SOCK") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    if let Ok(h) = std::env::var("OPENLIVE_HOME") {
        if !h.trim().is_empty() {
            return PathBuf::from(h).join("bus.sock");
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".openlive").join("bus.sock")
}

fn sibling_log(sock: &PathBuf) -> PathBuf {
    sock.with_file_name("bus.jsonl")
}

struct Args {
    op: String,
    rest: Vec<String>,
    sock: PathBuf,
    log: PathBuf,
    lines: usize,
}

fn parse_args() -> Result<Args, String> {
    let raw: Vec<String> = std::env::args().skip(1).collect();
    let mut sock: Option<PathBuf> = None;
    let mut log: Option<PathBuf> = None;
    let mut lines: usize = 20;
    let mut positional: Vec<String> = Vec::new();
    let mut i = 0;
    while i < raw.len() {
        match raw[i].as_str() {
            "--sock" => {
                i += 1;
                sock = raw.get(i).map(PathBuf::from);
                if sock.is_none() {
                    return Err("--sock needs a path".into());
                }
            }
            "--log" => {
                i += 1;
                log = raw.get(i).map(PathBuf::from);
                if log.is_none() {
                    return Err("--log needs a path".into());
                }
            }
            "-n" | "--lines" => {
                i += 1;
                lines = raw.get(i).and_then(|s| s.parse().ok()).unwrap_or(lines);
            }
            "-h" | "--help" | "help" => return Err(USAGE.to_string()),
            other => positional.push(other.to_string()),
        }
        i += 1;
    }
    let op = positional.first().cloned().unwrap_or_else(|| "run".to_string());
    let rest = if positional.len() > 1 { positional[1..].to_vec() } else { Vec::new() };
    let sock = sock.unwrap_or_else(home_sock);
    let log = log.unwrap_or_else(|| sibling_log(&sock));
    Ok(Args { op, rest, sock, log, lines })
}

fn senses_once(sock: &PathBuf, agg: &mut SenseAggregator) -> Result<(), String> {
    let stream = socket::connect(sock)?;
    stream.set_read_timeout(None).map_err(|e| e.to_string())?;
    let req = json!({ "op": "sub", "topics": ["frame.*"] });
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    writer.write_all(format!("{req}\n").as_bytes()).map_err(|e| e.to_string())?;
    writer.flush().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => return Ok(()),
            Ok(_) => {}
            Err(e) => return Err(format!("read: {e}")),
        }
        let v: Value = match serde_json::from_str(line.trim()) {
            Ok(v) => v,
            Err(_) => continue,
        };
        if v.get("op").and_then(Value::as_str) != Some("event") {
            continue; // acks for our own publishes land here too
        }
        let topic = v.get("topic").and_then(Value::as_str).unwrap_or("").to_string();
        if !topic.starts_with("frame.") {
            continue;
        }
        let payload = v.get("payload").cloned().unwrap_or_else(|| json!({}));
        for (sense_topic, sense_payload) in agg.process(&topic, &payload) {
            let _ = socket::publish_on(&writer, &sense_topic, "alice-bus-senses", sense_payload);
        }
    }
}

fn run_senses_loop(sock: &PathBuf) -> ! {
    let mut agg = SenseAggregator::with_real_ocr();
    loop {
        match senses_once(sock, &mut agg) {
            Ok(()) => eprintln!("alice-bus senses: bus closed the connection; reconnecting"),
            Err(e) => eprintln!("alice-bus senses: {e}; reconnecting in 1s"),
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// Poll until the socket accepts a connection (the daemon thread binds it).
fn wait_ready(sock: &PathBuf) {
    for _ in 0..100 {
        if socket::connect(sock).is_ok() {
            return;
        }
        std::thread::sleep(Duration::from_millis(20));
    }
}

fn main() -> ExitCode {
    let args = match parse_args() {
        Ok(a) => a,
        Err(e) => {
            eprintln!("alice-bus: {e}");
            return ExitCode::from(2);
        }
    };
    match args.op.as_str() {
        "run" => {
            let hub = Arc::new(Hub::new(args.log.clone()));
            eprintln!("alice-bus listening on {} (receipts {})", args.sock.display(), args.log.display());
            match socket::serve(&args.sock, hub) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("alice-bus: {e}");
                    ExitCode::from(1)
                }
            }
        }
        "all" => {
            // One process, two threads: the daemon serves the socket while
            // the aggregator subscribes to it. If a daemon already owns the
            // socket, the serve thread reports it and the aggregator simply
            // attaches to that daemon instead.
            let hub = Arc::new(Hub::new(args.log.clone()));
            let serve_sock = args.sock.clone();
            std::thread::spawn(move || {
                if let Err(e) = socket::serve(&serve_sock, hub) {
                    eprintln!("alice-bus all: daemon: {e}");
                }
            });
            eprintln!("alice-bus all: daemon + senses on {} (receipts {})", args.sock.display(), args.log.display());
            wait_ready(&args.sock);
            run_senses_loop(&args.sock);
        }
        "senses" => run_senses_loop(&args.sock),
        "pub" => {
            let topic = match args.rest.first() {
                Some(t) => t.clone(),
                None => {
                    eprintln!("alice-bus pub <topic> <json>");
                    return ExitCode::from(2);
                }
            };
            let raw = args.rest.get(1).cloned().unwrap_or_else(|| "{}".to_string());
            let payload: Value = match serde_json::from_str(&raw) {
                Ok(v) => v,
                Err(e) => {
                    eprintln!("alice-bus: bad payload json: {e}");
                    return ExitCode::from(2);
                }
            };
            match socket::publish_one(&args.sock, &topic, "alice-bus-cli", payload) {
                Ok(ack) => {
                    println!("{ack}");
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("alice-bus: {e}");
                    ExitCode::from(1)
                }
            }
        }
        "sub" => {
            let topics = if args.rest.is_empty() { vec!["*".to_string()] } else { args.rest.clone() };
            match socket::subscribe_foreach(&args.sock, &topics, |v| {
                println!("{}", serde_json::to_string(v).unwrap_or_default());
                let _ = std::io::stdout().flush();
                true
            }) {
                Ok(()) => ExitCode::SUCCESS,
                Err(e) => {
                    eprintln!("alice-bus: {e}");
                    ExitCode::from(1)
                }
            }
        }
        "latest" => {
            let topics = if args.rest.is_empty() { vec!["*".to_string()] } else { args.rest.clone() };
            match socket::latest(&args.sock, &topics) {
                Ok(events) => {
                    for e in &events {
                        println!("{}", serde_json::to_string(e).unwrap_or_default());
                    }
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("alice-bus: {e}");
                    ExitCode::from(1)
                }
            }
        }
        "tail" => match std::fs::read_to_string(&args.log) {
            Ok(text) => {
                let lines: Vec<&str> = text.lines().collect();
                let start = lines.len().saturating_sub(args.lines);
                for l in &lines[start..] {
                    println!("{l}");
                }
                ExitCode::SUCCESS
            }
            Err(e) => {
                eprintln!("alice-bus: cannot read {}: {e}", args.log.display());
                ExitCode::from(1)
            }
        },
        other => {
            eprintln!("alice-bus: unknown op '{other}'\n{USAGE}");
            ExitCode::from(2)
        }
    }
}
