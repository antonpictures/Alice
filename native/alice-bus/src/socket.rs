//! Socket transport: the daemon loop and the one-shot clients.
//!
//! Wire protocol (newline-delimited JSON, both directions):
//!   client → {"op":"pub","topic":"frame.camera","source":"agent","payload":{...}}
//!   server → {"op":"ack","seq":12}
//!   client → {"op":"sub","topics":["sense.*"]}
//!   server → replayed then live events, each {"op":"event",...}
//!   client → {"op":"latest","topics":["sense.view"]}
//!   server → {"op":"latest","events":[...]}
//!
//! Malformed lines are ignored, never fatal. A dead subscriber is dropped.

use crate::Hub;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::Path;
use std::sync::mpsc;
use std::sync::Arc;
use std::time::Duration;

/// Run the daemon: bind the socket and serve until killed. A stale socket
/// file from a dead daemon is removed; a live one is an error.
pub fn serve(sock: &Path, hub: Arc<Hub>) -> std::io::Result<()> {
    if let Some(parent) = sock.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    if sock.exists() {
        match UnixStream::connect(sock) {
            Ok(_) => {
                return Err(std::io::Error::new(
                    std::io::ErrorKind::AddrInUse,
                    format!("bus already running at {}", sock.display()),
                ));
            }
            Err(_) => {
                let _ = std::fs::remove_file(sock);
            }
        }
    }
    let listener = UnixListener::bind(sock)?;
    for conn in listener.incoming() {
        match conn {
            Ok(stream) => {
                let hub = hub.clone();
                std::thread::spawn(move || handle_client(stream, hub));
            }
            Err(_) => continue,
        }
    }
    Ok(())
}

fn handle_client(stream: UnixStream, hub: Arc<Hub>) {
    let write_half = match stream.try_clone() {
        Ok(s) => s,
        Err(_) => return,
    };
    let (tx, rx) = mpsc::channel::<String>();
    let writer_tx = tx.clone();
    let writer = std::thread::spawn(move || {
        let mut w = write_half;
        for line in rx {
            if w.write_all(line.as_bytes()).is_err() || w.write_all(b"\n").is_err() || w.flush().is_err() {
                break;
            }
        }
    });

    let mut reader = BufReader::new(stream);
    let mut sub_id: Option<u64> = None;
    loop {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(_) => continue, // malformed line ignored, connection kept
        };
        match req.get("op").and_then(Value::as_str) {
            Some("pub") => {
                let topic = req.get("topic").and_then(Value::as_str).unwrap_or("");
                if topic.is_empty() {
                    continue;
                }
                let source = req.get("source").and_then(Value::as_str).unwrap_or("");
                let payload = req.get("payload").cloned().unwrap_or_else(|| json!({}));
                let env = hub.publish(topic, source, payload);
                let ack = json!({ "op": "ack", "seq": env.get("seq").cloned().unwrap_or(Value::Null) });
                let _ = writer_tx.send(ack.to_string());
            }
            Some("sub") => {
                let topics = str_array(req.get("topics"));
                let topics = if topics.is_empty() { vec!["*".to_string()] } else { topics };
                if let Some(old) = sub_id.take() {
                    hub.remove_sub(old);
                }
                sub_id = Some(hub.subscribe(topics, writer_tx.clone()));
            }
            Some("latest") => {
                let topics = str_array(req.get("topics"));
                let topics = if topics.is_empty() { vec!["*".to_string()] } else { topics };
                let events = hub.latest(&topics);
                let _ = writer_tx.send(json!({ "op": "latest", "events": events }).to_string());
            }
            _ => continue,
        }
    }
    if let Some(id) = sub_id {
        hub.remove_sub(id);
    }
    drop(writer_tx);
    drop(tx);
    let _ = writer.join();
}

fn str_array(v: Option<&Value>) -> Vec<String> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default()
}

// ─── Clients ───────────────────────────────────────────────────────────────

pub fn connect(sock: &Path) -> Result<UnixStream, String> {
    UnixStream::connect(sock).map_err(|e| format!("connect {}: {e}", sock.display()))
}

fn read_one_line(stream: &UnixStream, timeout_ms: u64) -> Result<Value, String> {
    stream
        .set_read_timeout(Some(Duration::from_millis(timeout_ms)))
        .map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|e| format!("read: {e}"))?;
    if line.trim().is_empty() {
        return Err("empty response".into());
    }
    serde_json::from_str(line.trim()).map_err(|e| format!("bad response: {e}"))
}

/// One-shot publish. Returns the server's ack line.
pub fn publish_one(sock: &Path, topic: &str, source: &str, payload: Value) -> Result<Value, String> {
    let mut stream = connect(sock)?;
    let req = json!({ "op": "pub", "topic": topic, "source": source, "payload": payload });
    stream.write_all(format!("{req}\n").as_bytes()).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;
    read_one_line(&stream, 5_000)
}

/// One-shot latest snapshot for the given topic filters.
pub fn latest(sock: &Path, topics: &[String]) -> Result<Vec<Value>, String> {
    let mut stream = connect(sock)?;
    let req = json!({ "op": "latest", "topics": topics });
    stream.write_all(format!("{req}\n").as_bytes()).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;
    let resp = read_one_line(&stream, 5_000)?;
    Ok(resp
        .get("events")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default())
}

/// Subscribe and call `on_event` for every event line until the callback
/// returns false or the connection drops. Acks and other lines are skipped.
pub fn subscribe_foreach<F: FnMut(&Value) -> bool>(sock: &Path, topics: &[String], mut on_event: F) -> Result<(), String> {
    let mut stream = connect(sock)?;
    let req = json!({ "op": "sub", "topics": topics });
    stream.write_all(format!("{req}\n").as_bytes()).map_err(|e| e.to_string())?;
    stream.flush().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => return Ok(()),
            Ok(_) => {}
            Err(e) => return Err(format!("read: {e}")),
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
            if v.get("op").and_then(Value::as_str) == Some("event") && !on_event(&v) {
                return Ok(());
            }
        }
    }
}

/// Write one publish request on an already-open stream (the senses loop
/// publishes on its subscription connection and skips the acks).
pub fn publish_on(stream: &UnixStream, topic: &str, source: &str, payload: Value) -> Result<(), String> {
    let req = json!({ "op": "pub", "topic": topic, "source": source, "payload": payload });
    let mut w = stream.try_clone().map_err(|e| e.to_string())?;
    w.write_all(format!("{req}\n").as_bytes()).map_err(|e| e.to_string())?;
    w.flush().map_err(|e| e.to_string())?;
    Ok(())
}

/// Drain a stream to EOF (used by tests to prove a dead peer is dropped).
pub fn drain_lines(stream: &UnixStream) -> usize {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut n = 0;
    let mut line = String::new();
    while reader.read_line(&mut line).unwrap_or(0) > 0 {
        n += 1;
        line.clear();
    }
    let _ = reader;
    n
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn test_paths(name: &str) -> (PathBuf, PathBuf) {
        let dir = std::env::temp_dir().join(format!("alice-bus-sock-{}-{name}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        (dir.join("bus.sock"), dir.join("bus.jsonl"))
    }

    fn start(name: &str) -> (PathBuf, Arc<Hub>) {
        let (sock, log) = test_paths(name);
        let hub = Arc::new(Hub::new(log));
        let server_sock = sock.clone();
        let server_hub = hub.clone();
        std::thread::spawn(move || {
            let _ = serve(&server_sock, server_hub);
        });
        // Wait for the socket to accept.
        for _ in 0..100 {
            if UnixStream::connect(&sock).is_ok() {
                return (sock, hub);
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        panic!("bus did not come up at {}", sock.display());
    }

    #[test]
    fn socket_pub_sub_latest_and_malformed_line() {
        let (sock, _hub) = start("wire");
        // A malformed line is ignored; the connection stays usable.
        {
            let mut raw = connect(&sock).unwrap();
            raw.write_all(b"this is not json\n").unwrap();
            raw.write_all(b"{\"op\":\"pub\",\"topic\":\"sense.view\",\"source\":\"t\",\"payload\":{\"n\":1}}\n").unwrap();
            raw.flush().unwrap();
            raw.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
            let mut reader = BufReader::new(raw.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let ack: Value = serde_json::from_str(line.trim()).unwrap();
            assert_eq!(ack["op"], "ack");
        }

        // Subscriber receives the replay of what was just published.
        let (tx, rx) = mpsc::channel::<Value>();
        let sub_sock = sock.clone();
        std::thread::spawn(move || {
            let _ = subscribe_foreach(&sub_sock, &["sense.view".into()], |v| {
                let _ = tx.send(v.clone());
                false // one event is enough
            });
        });
        let replay = rx.recv_timeout(Duration::from_secs(3)).expect("replay arrives");
        assert_eq!(replay["payload"]["n"], 1);

        // Latest snapshot sees it too.
        let latest = latest(&sock, &["sense.view".to_string()]).unwrap();
        assert_eq!(latest.len(), 1);
        assert_eq!(latest[0]["payload"]["n"], 1);
    }

    #[test]
    fn stale_socket_is_replaced_live_one_is_refused() {
        let (sock, log) = test_paths("stale");
        // Stale file: nothing listening.
        std::fs::write(&sock, b"stale").unwrap();
        let hub = Arc::new(Hub::new(log));
        let first = sock.clone();
        std::thread::spawn(move || {
            let _ = serve(&first, hub);
        });
        for _ in 0..100 {
            if UnixStream::connect(&sock).is_ok() {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        // A second daemon on the live socket is refused.
        let hub2 = Arc::new(Hub::new(sock.with_extension("jsonl")));
        let err = serve(&sock, hub2).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::AddrInUse);
    }
}
