//! Socket daemon: NDJSON in, NDJSON out, one request per connection.
//! Sessions live in a map behind per-session locks, so two chats never
//! share a shell and one slow command never blocks another session.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;

use crate::shell::ShellSession;

#[derive(Debug, Deserialize)]
struct Request {
    op: String,
    #[serde(default)]
    session: String,
    #[serde(default)]
    root: Option<String>,
    /// Absolute starting cwd for a fresh session (defaults to root).
    #[serde(default)]
    cwd: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default)]
    timeout_s: Option<u64>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

type Sessions = Arc<Mutex<HashMap<String, Arc<Mutex<ShellSession>>>>>;

fn session_for(sessions: &Sessions, id: &str, root: &Path, start: &Path) -> Arc<Mutex<ShellSession>> {
    let mut map = sessions.lock().unwrap_or_else(|e| e.into_inner());
    map.entry(id.to_string())
        .or_insert_with(|| Arc::new(Mutex::new(ShellSession::with_start(root, start))))
        .clone()
}

fn handle(stream: UnixStream, sessions: Sessions) {
    let mut reader = BufReader::new(stream.try_clone().unwrap_or_else(|_| stream));
    let mut line = String::new();
    let reply: String = match reader.read_line(&mut line) {
        Ok(0) | Err(_) => return,
        Ok(_) => {
            let req: Result<Request, _> = serde_json::from_str(line.trim());
            match req {
                Err(e) => serde_json::json!({"ok":false,"error":format!("bad request JSON: {e}")}).to_string(),
                Ok(req) => dispatch(&sessions, &req),
            }
        }
    };
    let mut w = reader.into_inner();
    let _ = writeln!(w, "{reply}");
    let _ = w.flush();
}

fn dispatch(sessions: &Sessions, req: &Request) -> String {
    let started = now_ms();
    let out: serde_json::Value = match req.op.as_str() {
        "ping" => serde_json::json!({"ok":true}),
        "exec" => {
            let Some(command) = req.command.as_deref() else {
                return serde_json::json!({"ok":false,"error":"exec needs a command"}).to_string();
            };
            let root = req.root.as_deref().map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
            let start = req.cwd.as_deref().map(PathBuf::from).unwrap_or_else(|| root.clone());
            let id = if req.session.trim().is_empty() { "default".to_string() } else { req.session.clone() };
            let shell = session_for(sessions, &id, &root, &start);
            let mut guard = shell.lock().unwrap_or_else(|e| e.into_inner());
            // A different root than this session was confined to (folder
            // changed mid-call): restart there instead of failing oddly.
            let want = root.canonicalize().unwrap_or(root.clone());
            if guard.root() != want.as_path() {
                guard.reroot(&root, &start);
            }
            let reply = guard.exec(command, req.timeout_s);
            // Every command lands in the shared receipt ledger (truncated
            // detail: the command is an action record, not a transcript).
            let detail: String = command.chars().take(300).collect();
            alice_actions::receipts::record("shell", Some(reply.cwd.clone()), Some(detail), reply.ok);
            serde_json::to_value(&reply).unwrap_or(serde_json::json!({"ok":false,"error":"encode failed"}))
        }
        "reset" => {
            let id = if req.session.trim().is_empty() { "default".to_string() } else { req.session.clone() };
            let shell = session_for(sessions, &id, &PathBuf::from("."), &PathBuf::from("."));
            shell.lock().unwrap_or_else(|e| e.into_inner()).reset();
            serde_json::json!({"ok":true})
        }
        other => serde_json::json!({"ok":false,"error":format!("unknown op '{other}' (exec|reset|ping)")}),
    };
    let mut out = out;
    out.as_object_mut().map(|m| {
        m.entry("ms").or_insert_with(|| serde_json::json!(now_ms().saturating_sub(started)));
    });
    out.to_string()
}

/// Bind the socket (0600) and serve until killed. A live daemon on the
/// path is an error; a stale socket file is removed first.
pub fn serve(sock: &Path) -> std::io::Result<()> {
    if let Some(parent) = sock.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)?;
        }
    }
    if sock.exists() {
        match UnixStream::connect(sock) {
            Ok(_) => return Err(std::io::Error::new(std::io::ErrorKind::AddrInUse, format!("alice-shell already running at {}", sock.display()))),
            Err(_) => { let _ = std::fs::remove_file(sock); }
        }
    }
    let listener = UnixListener::bind(sock)?;
    std::fs::set_permissions(sock, std::fs::Permissions::from_mode(0o600))?;
    let sessions: Sessions = Arc::new(Mutex::new(HashMap::new()));
    for conn in listener.incoming() {
        match conn {
            Ok(stream) => {
                let sessions = sessions.clone();
                std::thread::spawn(move || handle(stream, sessions));
            }
            Err(_) => continue,
        }
    }
    Ok(())
}

/// One-shot client (used by the CLI): send one request line, print the
/// reply line. Returns the raw reply JSON.
pub fn call(sock: &Path, request: &serde_json::Value, timeout: Duration) -> Result<serde_json::Value, String> {
    let mut stream = UnixStream::connect(sock).map_err(|e| format!("cannot reach alice-shell at {}: {e}", sock.display()))?;
    stream.set_read_timeout(Some(timeout)).ok();
    stream.set_write_timeout(Some(Duration::from_secs(5))).ok();
    writeln!(stream, "{request}").map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|e| e.to_string())?;
    serde_json::from_str(line.trim()).map_err(|e| format!("alice-shell answered unreadably: {e}"))
}
