//! alice-shell — a persistent shell for Alice, supervised in Rust.
//!
//! Modelled on opencode-go's bash tool (`internal/llm/tools/bash.go`): one
//! long-lived shell per session, so `cd` and variables survive between
//! calls, output is capped, and a timeout kills the *command*, not the
//! session. Where opencode takes any binary, Alice keeps the allowlist
//! philosophy of `alice-actions::run` — same 13 binaries, plus shell
//! builtins (`cd`, `printf`, `export`, …) — but a *string* command may now
//! pipe, redirect and chain, because that is what a shell is for.
//!
//! NOT a general shell escape: command substitution (`$(…)`, backticks) is
//! refused so no unlisted binary can hide inside an allowed one's
//! arguments, every top-level pipeline segment's binary is checked, and the
//! session cwd is confined to its root after every command (an escape
//! kills the shell and restarts it at the root). zsh options that would
//! widen the surface (`source`, `eval`, `exec` replacing the shell) are
//! refused by name.
//!
//! Transport: newline-delimited JSON over a Unix socket (0600), the same
//! shape as alice-bus. One request per connection:
//!   {"op":"exec","session":"<id>","root":"/abs","command":"cd X && ls","timeout_s":120}
//!   -> {"ok":true,"exit_code":0,"stdout":"…","cwd":"…","timed_out":false}
//!   {"op":"reset","session":"<id>"}  -> kills that session's shell
//!   {"op":"ping"}                    -> {"ok":true}

pub mod server;
pub mod shell;
pub mod validate;

pub use shell::{ExecReply, ShellSession};
pub use validate::validate_command;
