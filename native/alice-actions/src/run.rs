//! Guarded command runs: argv array, no shell, allowlisted binaries,
//! confined cwd, timeout, capped output. This is how she builds and tests
//! what she writes (cargo test, pnpm test…) without a general shell.

use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::{confine, receipts};

pub const ALLOWED_BINARIES: [&str; 13] = [
    "cargo", "rustc", "node", "pnpm", "npm", "npx", "python3", "git", "ls", "echo", "cat", "pwd", "open",
];

const MAX_OUTPUT: usize = 32_768;
const DEFAULT_TIMEOUT_S: u64 = 120;
const MAX_TIMEOUT_S: u64 = 600;

#[derive(Debug, Deserialize)]
pub struct RunArgs {
    pub argv: Vec<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub timeout_s: Option<u64>,
}

#[derive(Debug, Serialize)]
pub struct RunResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn fail(error: String) -> RunResult {
    RunResult {
        ok: false,
        exit_code: None,
        stdout: String::new(),
        stderr: String::new(),
        timed_out: false,
        error: Some(error),
    }
}

fn cap(bytes: &[u8]) -> String {
    let s = String::from_utf8_lossy(&bytes[..bytes.len().min(MAX_OUTPUT)]);
    if bytes.len() > MAX_OUTPUT {
        format!("{s}\n…(output truncated at {} chars)", MAX_OUTPUT)
    } else {
        s.into_owned()
    }
}

pub fn run(root: &Path, args: &RunArgs) -> RunResult {
    let Some(argv0) = args.argv.first() else {
        return fail("no command given".into());
    };
    if argv0.is_empty() || argv0.contains('\0') {
        return fail("bad command".into());
    }
    let binary = Path::new(argv0)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| argv0.clone());
    if !ALLOWED_BINARIES.contains(&binary.as_str()) {
        return fail(format!(
            "command '{binary}' is not allowed; allowed: {}",
            ALLOWED_BINARIES.join(", ")
        ));
    }
    if args.argv.iter().any(|a| a.contains('\0')) {
        return fail("bad argument".into());
    }
    let cwd = match &args.cwd {
        Some(rel) if !rel.trim().is_empty() => match confine(root, rel) {
            Ok(p) if p.is_dir() => p,
            Ok(_) => return fail(format!("cwd is not a folder: {rel}")),
            Err(e) => return fail(e),
        },
        _ => match root.canonicalize() {
            Ok(r) => r,
            Err(e) => return fail(format!("folder unavailable: {e}")),
        },
    };
    let timeout_s = args
        .timeout_s
        .unwrap_or(DEFAULT_TIMEOUT_S)
        .clamp(1, MAX_TIMEOUT_S);
    let mut cmd = Command::new(&binary);
    cmd.args(&args.argv[1..])
        .current_dir(&cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            receipts::record("run", Some(cwd.display().to_string()), Some(args.argv.join(" ")), false);
            return fail(format!("could not start {binary}: {e}"));
        }
    };
    let deadline = Instant::now() + Duration::from_secs(timeout_s);
    let mut timed_out = false;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if Instant::now() >= deadline {
                    timed_out = true;
                    let _ = child.kill();
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                receipts::record("run", Some(cwd.display().to_string()), Some(args.argv.join(" ")), false);
                return fail(format!("waiting on {binary} failed: {e}"));
            }
        }
    }
    let output = match child.wait_with_output() {
        Ok(o) => o,
        Err(e) => {
            receipts::record("run", Some(cwd.display().to_string()), Some(args.argv.join(" ")), false);
            return fail(format!("collecting {binary} output failed: {e}"));
        }
    };
    let ok = !timed_out && output.status.success();
    receipts::record("run", Some(cwd.display().to_string()), Some(args.argv.join(" ")), ok);
    RunResult {
        ok,
        exit_code: output.status.code(),
        stdout: cap(&output.stdout),
        stderr: cap(&output.stderr),
        timed_out,
        error: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::tests::TempRoot;

    #[test]
    fn runs_allowlisted_echo() {
        let t = TempRoot::new("run");
        let r = run(
            &t.0,
            &RunArgs { argv: vec!["echo".into(), "hello".into()], cwd: None, timeout_s: None },
        );
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.stdout.trim(), "hello");
        assert_eq!(r.exit_code, Some(0));
    }

    #[test]
    fn denies_shell_and_unknown_binaries() {
        let t = TempRoot::new("rundeny");
        for argv in [
            vec!["rm".into(), "-rf".into(), "/".into()],
            vec!["sh".into(), "-c".into(), "echo hi".into()],
            vec!["curl".into(), "https://example.com".into()],
        ] {
            let r = run(&t.0, &RunArgs { argv, cwd: None, timeout_s: None });
            assert!(!r.ok && r.error.is_some());
        }
        let r = run(&t.0, &RunArgs { argv: vec![], cwd: None, timeout_s: None });
        assert!(!r.ok);
    }

    #[test]
    fn cwd_escape_refused() {
        let t = TempRoot::new("runcwd");
        let r = run(
            &t.0,
            &RunArgs {
                argv: vec!["echo".into(), "x".into()],
                cwd: Some("../".into()),
                timeout_s: None,
            },
        );
        assert!(!r.ok);
    }

    #[test]
    fn nonzero_exit_is_reported_not_ok() {
        let t = TempRoot::new("runexit");
        let r = run(
            &t.0,
            &RunArgs {
                argv: vec!["python3".into(), "-c".into(), "import sys; sys.exit(3)".into()],
                cwd: None,
                timeout_s: None,
            },
        );
        assert!(!r.ok);
        assert_eq!(r.exit_code, Some(3));
    }
}
