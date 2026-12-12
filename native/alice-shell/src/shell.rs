//! One persistent zsh per session.
//!
//! The shell is spawned once (`zsh -f`, non-interactive but stateful: cwd
//! and variables persist because it is the same process) with stdout and
//! stderr merged into one pipe. Each command is followed by a sentinel
//! `printf` carrying the exit code and the new `$PWD`; a reader thread
//! forwards lines over a channel and `exec` collects until the sentinel
//! (or the deadline — then the child is killed and the session restarts
//! at its last known cwd rather than wedging forever).

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use serde::Serialize;

use crate::validate::validate_command;

pub const MAX_OUTPUT: usize = 32_768;
const DEFAULT_TIMEOUT_S: u64 = 120;
const MAX_TIMEOUT_S: u64 = 600;
const SENTINEL_PREFIX: &str = "__ALICE_DONE_9f3__";

#[derive(Debug, Serialize)]
pub struct ExecReply {
    pub ok: bool,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub cwd: String,
    pub timed_out: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn fail(cwd: &Path, msg: String) -> ExecReply {
    ExecReply { ok: false, exit_code: None, stdout: String::new(), cwd: cwd.display().to_string(), timed_out: false, error: Some(msg) }
}

fn cap(s: &str) -> String {
    if s.len() <= MAX_OUTPUT {
        s.to_string()
    } else {
        // Char-boundary safe truncation.
        let mut cut = MAX_OUTPUT;
        while !s.is_char_boundary(cut) { cut -= 1; }
        format!("{}\n…(output truncated at {MAX_OUTPUT} chars)", &s[..cut])
    }
}

pub struct ShellSession {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    lines: Option<std::sync::Arc<std::sync::Mutex<Receiver<String>>>>,
    /// Canonical root the session is confined to.
    root: PathBuf,
    /// Last known cwd (survives a killed shell).
    cwd: PathBuf,
    seq: u64,
}

impl ShellSession {
    pub fn new(root: &Path) -> Self {
        Self::with_start(root, root)
    }

    fn resolve(root: &Path, start: &Path) -> (PathBuf, PathBuf) {
        let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
        let cwd = start.canonicalize().unwrap_or_else(|_| root.clone());
        let cwd = if cwd == root || cwd.starts_with(&root) { cwd } else { root.clone() };
        (root, cwd)
    }

    pub fn with_start(root: &Path, start: &Path) -> Self {
        let (root, cwd) = Self::resolve(root, start);
        ShellSession { child: None, stdin: None, lines: None, root, cwd, seq: 0 }
    }

    pub fn cwd(&self) -> &Path { &self.cwd }
    pub fn root(&self) -> &Path { &self.root }

    /// Move confinement to a new root (the user picked another folder):
    /// kill the shell and restart at the new start dir.
    pub fn reroot(&mut self, root: &Path, start: &Path) {
        self.kill();
        let (root, cwd) = Self::resolve(root, start);
        self.root = root;
        self.cwd = cwd;
    }

    fn spawn(&mut self) -> Result<(), String> {
        if self.child.is_some() { return Ok(()); }
        let mut cmd = Command::new("/bin/zsh");
        cmd.args(["-f"])
            .current_dir(&self.cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .env("TERM", "dumb")
            .env("PAGER", "cat")
            .env("GIT_PAGER", "cat");
        let mut child = cmd.spawn().map_err(|e| format!("could not start zsh: {e}"))?;
        let (tx, rx) = channel::<String>();
        // Merge stderr into the same channel from its own reader thread;
        // stdout lines arrive in order, stderr interleaves approximately —
        // fine for build/test output, which is what this shell is for.
        if let Some(out) = child.stdout.take() {
            let tx2 = tx.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(out).lines() {
                    match line {
                        Ok(l) => { if tx2.send(l).is_err() { break; } }
                        Err(_) => break,
                    }
                }
            });
        }
        if let Some(err) = child.stderr.take() {
            let tx3 = tx.clone();
            std::thread::spawn(move || {
                for line in BufReader::new(err).lines() {
                    match line {
                        Ok(l) => { if tx3.send(l).is_err() { break; } }
                        Err(_) => break,
                    }
                }
            });
        }
        self.stdin = child.stdin.take();
        self.lines = Some(std::sync::Arc::new(std::sync::Mutex::new(rx)));
        self.child = Some(child);
        Ok(())
    }

    fn kill(&mut self) {
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.stdin = None;
        self.lines = None;
    }

    pub fn reset(&mut self) {
        self.kill();
        self.cwd = self.root.clone();
    }

    /// Run one validated command string in this session's shell.
    pub fn exec(&mut self, command: &str, timeout_s: Option<u64>) -> ExecReply {
        if let Err(e) = validate_command(command) {
            return fail(&self.cwd, e);
        }
        if let Err(e) = self.spawn() {
            return fail(&self.cwd, e);
        }
        let timeout = Duration::from_secs(timeout_s.unwrap_or(DEFAULT_TIMEOUT_S).clamp(1, MAX_TIMEOUT_S));
        self.seq += 1;
        let id = self.seq;
        // Trailing newline so a command without one still terminates; the
        // sentinel prints on its own line with exit code and cwd.
        let script = format!(
            "{}\nprintf '\\n{SENTINEL_PREFIX}{id}__:%s__:%s__\\n' \"$?\" \"$PWD\"\n",
            command.trim_end()
        );
        let Some(stdin) = self.stdin.as_mut() else { return fail(&self.cwd, "shell stdin closed".into()) };
        if stdin.write_all(script.as_bytes()).is_err() || stdin.flush().is_err() {
            self.kill();
            return fail(&self.cwd, "shell died while writing the command; it will restart next call".into());
        }
        let marker = format!("{SENTINEL_PREFIX}{id}__:");
        let mut out = String::new();
        let mut exit_code: Option<i32> = None;
        let mut new_cwd: Option<PathBuf> = None;
        let deadline = Instant::now() + timeout;
        let Some(rx) = self.lines.clone() else { return fail(&self.cwd, "shell reader closed".into()) };
        loop {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                self.kill();
                return ExecReply {
                    ok: false,
                    exit_code: None,
                    stdout: cap(&out),
                    cwd: self.cwd.display().to_string(),
                    timed_out: true,
                    error: Some(format!("command timed out after {}s; the shell was restarted at {}", timeout.as_secs(), self.cwd.display())),
                };
            }
            let received = {
                let guard = rx.lock().unwrap_or_else(|e| e.into_inner());
                guard.recv_timeout(remaining)
            };
            match received {
                Ok(line) => {
                    if let Some(rest) = line.strip_prefix(&marker) {
                        // "<exit>__:<cwd>__"
                        let mut parts = rest.splitn(2, "__:");
                        if let (Some(code), Some(cwdpart)) = (parts.next(), parts.next()) {
                            exit_code = code.trim().parse().ok();
                            new_cwd = Some(PathBuf::from(cwdpart.trim_end_matches('_')));
                        }
                        break;
                    }
                    out.push_str(&line);
                    out.push('\n');
                }
                Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => {
                    self.kill();
                    return ExecReply {
                        ok: false, exit_code: None, stdout: cap(&out),
                        cwd: self.cwd.display().to_string(), timed_out: false,
                        error: Some("the shell exited mid-command; it will restart next call".into()),
                    };
                }
            }
        }
        if let Some(dir) = new_cwd {
            let canon = dir.canonicalize().unwrap_or(dir.clone());
            if canon == self.root || canon.starts_with(&self.root) {
                self.cwd = canon;
            } else {
                // Escaped the root (e.g. `cd /` in a picked-folder session):
                // kill and restart at the root; what ran already ran.
                self.kill();
                self.cwd = self.root.clone();
                return ExecReply {
                    ok: false,
                    exit_code,
                    stdout: cap(&out),
                    cwd: self.cwd.display().to_string(),
                    timed_out: false,
                    error: Some(format!("that command left the workspace (now in {}); the shell was reset to the workspace root", dir.display())),
                };
            }
        }
        ExecReply {
            ok: exit_code == Some(0),
            exit_code,
            stdout: cap(out.trim_end_matches('\n')),
            cwd: self.cwd.display().to_string(),
            timed_out: false,
            error: None,
        }
    }
}

impl Drop for ShellSession {
    fn drop(&mut self) { self.kill(); }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn tmp(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!("alice-shell-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        p.canonicalize().unwrap()
    }

    #[test]
    fn cwd_survives_between_calls() {
        let root = tmp("cwd");
        fs::create_dir_all(root.join("sub")).unwrap();
        let mut sh = ShellSession::new(&root);
        let r1 = sh.exec("cd sub && pwd", None);
        assert!(r1.ok, "{:?}", r1.error);
        assert_eq!(r1.cwd, root.join("sub").display().to_string());
        // The whole point: the NEXT call starts where the last one ended.
        let r2 = sh.exec("pwd", None);
        assert!(r2.ok, "{:?}", r2.error);
        assert!(r2.stdout.contains("sub"), "stdout: {}", r2.stdout);
        sh.reset();
        let r3 = sh.exec("pwd", None);
        assert_eq!(r3.cwd, root.display().to_string());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn pipes_and_exit_codes_work() {
        let root = tmp("pipe");
        let mut sh = ShellSession::new(&root);
        let r = sh.exec("printf 'a\\nb\\n' | wc -l", None);
        assert!(r.ok, "{:?}", r.error);
        assert!(r.stdout.trim().ends_with('2'), "stdout: {}", r.stdout);
        let bad = sh.exec("ls /nonexistent-alice-dir", None);
        assert!(!bad.ok);
        assert_ne!(bad.exit_code, Some(0));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn variables_survive() {
        let root = tmp("var");
        let mut sh = ShellSession::new(&root);
        assert!(sh.exec("GREETING=hello-alice", None).ok);
        let r = sh.exec("printf %s \"$GREETING\"", None);
        assert_eq!(r.stdout, "hello-alice");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn timeout_kills_command_not_session() {
        let root = tmp("tout");
        let mut sh = ShellSession::new(&root);
        let r = sh.exec("sleep 30", Some(1));
        assert!(r.timed_out, "{r:?}");
        // And the session still answers afterwards.
        let r2 = sh.exec("echo alive", None);
        assert!(r2.ok && r2.stdout.contains("alive"), "{r2:?}");
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn refused_commands_never_run() {
        let root = tmp("refuse");
        let mut sh = ShellSession::new(&root);
        let r = sh.exec("curl https://example.com", None);
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("not allowed"));
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn leaving_root_resets_shell() {
        let root = tmp("escape");
        let mut sh = ShellSession::new(&root);
        let r = sh.exec("cd /", None);
        assert!(!r.ok, "{r:?}");
        assert_eq!(r.cwd, root.display().to_string());
        let _ = fs::remove_dir_all(&root);
    }
}
