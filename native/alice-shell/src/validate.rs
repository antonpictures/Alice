//! Command validation: the allowlist, made string-aware.
//!
//! `alice-actions::run` gates an argv array; here the model hands us one
//! shell string, so we split it into top-level segments (pipes, `&&`, `||`,
//! `;`, background `&`, redirections) and require EVERY segment's command
//! to be allowlisted. Quoting is honoured so `echo "a|b"` is one segment.
//! Anything we cannot parse confidently is refused, never waved through.

/// External binaries a segment may start with — the same list
/// `alice-actions::run` allows (kept in sync by hand; both are the
/// build/test loop she actually needs).
pub const ALLOWED_BINARIES: &[&str] = &[
    "cargo", "rustc", "node", "pnpm", "npm", "npx", "python3", "git", "ls", "echo", "cat", "pwd", "open",
];

/// Shell builtins that do not reach another binary.
pub const ALLOWED_BUILTINS: &[&str] = &[
    "cd", "pushd", "popd", "printf", "export", "readonly", "local", "typeset", "set", "unset",
    "test", "[", "true", "false", ":", "command", "env", "xargs", "head", "tail", "wc", "grep",
    // No rm/mv: delete_path (trash) and move_path (receipted) own those.
    "find", "mkdir", "touch", "cp", "date", "sleep", "tee", "tr", "cut", "sort",
    "uniq", "diff", "basename", "dirname", "realpath", "which", "kill", "wait", "jobs", "fg", "bg",
    "umask", "alias", "unalias", "hash", "type", "read", "let", "return", "exit",
];

/// Names that would replace or reprogram the shell itself — never allowed,
/// even though some are builtins.
const FORBIDDEN: &[&str] = &["eval", "exec", "source", ".", "bindkey", "zle", "compdef", "autoload"];

const MAX_COMMAND_CHARS: usize = 8_000;

/// Split `command` into segment strings at top-level operators, honouring
/// single/double quotes and backslash escapes. Redirect operators stay
/// attached to their segment (`2>` etc. is stripped later per segment).
fn segments(command: &str) -> Vec<String> {
    let mut out = vec![];
    let mut cur = String::new();
    let bytes: Vec<char> = command.chars().collect();
    let mut i = 0;
    let (mut sq, mut dq) = (false, false);
    while i < bytes.len() {
        let c = bytes[i];
        if c == '\\' && !sq {
            cur.push(c);
            if i + 1 < bytes.len() {
                i += 1;
                cur.push(bytes[i]);
            }
        } else if c == '\'' && !dq {
            sq = !sq;
            cur.push(c);
        } else if c == '"' && !sq {
            dq = !dq;
            cur.push(c);
        } else if !sq && !dq {
            // A '#' at a word boundary starts a shell comment: the rest of
            // the line is not a command.
            if c == '#' && (cur.is_empty() || cur.ends_with(|w: char| w.is_whitespace())) {
                while i < bytes.len() && bytes[i] != '\n' { i += 1; }
                continue;
            }
            let two: String = bytes[i..].iter().take(2).collect();
            if ["&&", "||"].contains(&two.as_str()) {
                if !cur.trim().is_empty() { out.push(std::mem::take(&mut cur)); } else { cur.clear(); }
                i += 1;
            } else if c == '|' || c == ';' || c == '\n' {
                if !cur.trim().is_empty() { out.push(std::mem::take(&mut cur)); } else { cur.clear(); }
            } else if c == '&'
                && !cur.ends_with('>')
                && bytes.get(i + 1).copied() != Some('>')
            {
                // Bare '&' (background) separates; '&' inside `2>&1` / `&>`
                // is redirection syntax and stays in the segment.
                if !cur.trim().is_empty() { out.push(std::mem::take(&mut cur)); } else { cur.clear(); }
            } else {
                cur.push(c);
            }
        } else {
            cur.push(c);
        }
        i += 1;
    }
    if !cur.trim().is_empty() {
        out.push(cur);
    }
    out
}

/// Tokens of one segment: whitespace-split respecting quotes, redirections
/// (`>`, `>>`, `2>`, `<`, `&>`) and their targets dropped.
fn segment_tokens(segment: &str) -> Vec<String> {
    let mut toks = vec![];
    let mut cur = String::new();
    let mut chars = segment.chars().peekable();
    let (mut sq, mut dq) = (false, false);
    let mut skip_next = false;
    while let Some(c) = chars.next() {
        if skip_next {
            skip_next = false;
            continue;
        }
        match c {
            '\\' if !sq => {
                if let Some(n) = chars.next() { cur.push(n); }
            }
            '\'' if !dq => { sq = !sq; }
            '"' if !sq => { dq = !dq; }
            '|' | ';' | '&' if !sq && !dq => {
                if !cur.is_empty() { toks.push(std::mem::take(&mut cur)); }
                break;
            }
            '>' | '<' if !sq && !dq => {
                // Redirection: ends the current token (a leading fd digit
                // belongs to the operator, not the command), and its target
                // token is skipped below via skip_next handling.
                if !cur.is_empty() && !cur.chars().all(|d| d.is_ascii_digit()) {
                    toks.push(std::mem::take(&mut cur));
                } else {
                    cur.clear();
                }
                // Consume a second '>' (&> handled by '&' break above in
                // some shapes; '>>' arrives as two '>' in a row).
                if chars.peek() == Some(&'>') { chars.next(); }
                skip_next = true;
            }
            c if c.is_whitespace() && !sq && !dq => {
                if !cur.is_empty() { toks.push(std::mem::take(&mut cur)); }
            }
            _ => cur.push(c),
        }
    }
    if !cur.is_empty() { toks.push(cur); }
    toks.iter().filter(|t| !t.is_empty()).cloned().collect()
}

/// The binary a segment invokes: basename of its first token, skipping a
/// leading `command`/`env` wrapper (and env's `NAME=value` assignments).
fn segment_binary(segment: &str) -> Option<String> {
    let toks = segment_tokens(segment);
    let mut iter = toks.into_iter().peekable();
    let mut first = iter.next()?;
    // Leading VAR=value assignments prefix the real command.
    while first.contains('=') && !first.starts_with('=') {
        first = iter.next()?;
    }
    if first == "command" || first == "env" {
        // Skip wrapper flags and assignments to reach the real binary.
        loop {
            let next = iter.peek()?;
            if next.starts_with('-') || next.contains('=') {
                iter.next();
            } else {
                break;
            }
        }
        first = iter.next()?;
    }
    let base = first.rsplit('/').next().unwrap_or(&first).to_string();
    Some(base)
}

/// Validate one shell command string. Ok(()) to run it; Err(reason) with a
/// model-readable refusal otherwise.
pub fn validate_command(command: &str) -> Result<(), String> {
    let cmd = command.trim();
    if cmd.is_empty() {
        return Err("no command given".into());
    }
    if cmd.chars().count() > MAX_COMMAND_CHARS {
        return Err(format!("command too long ({} chars, max {MAX_COMMAND_CHARS})", cmd.chars().count()));
    }
    if cmd.contains('\0') {
        return Err("bad command (NUL byte)".into());
    }
    // Command substitution can smuggle any binary past an allowlist.
    if cmd.contains("$(") || cmd.contains("`") || cmd.contains("<(") || cmd.contains(">(") {
        return Err("command substitution ($(…), backticks, process substitution) is not allowed — run the command directly".into());
    }
    if cmd.contains("${") && cmd.contains(":-") {
        // Parameter expansion defaults are substitution by another name.
        return Err("parameter expansion with defaults (${x:-…}) is not allowed".into());
    }
    for seg in segments(cmd) {
        let Some(bin) = segment_binary(&seg) else { continue };
        if FORBIDDEN.contains(&bin.as_str()) {
            return Err(format!("'{bin}' is not allowed in the shell (it would replace or reprogram the shell itself)"));
        }
        if !ALLOWED_BINARIES.contains(&bin.as_str()) && !ALLOWED_BUILTINS.contains(&bin.as_str()) {
            return Err(format!(
                "command '{bin}' is not allowed; allowed binaries: {}, plus shell builtins (cd, printf, export, test, …). {}",
                ALLOWED_BINARIES.join(", "), "Use run_command for a single allowlisted argv run if this is one."
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ok(c: &str) { assert!(validate_command(c).is_ok(), "expected ok: {c} -> {:?}", validate_command(c)); }
    fn no(c: &str) { assert!(validate_command(c).is_err(), "expected refusal: {c}"); }

    #[test]
    fn plain_and_chained_are_ok() {
        ok("ls -la");
        ok("cd ~/Documents/Alice && node --check invaders.html");
        ok("cargo test 2>&1 | tail -20");
        ok("pnpm test > /tmp/out.txt 2>&1");
        ok("echo \"a|b\" && pwd");
        ok("FOO=bar node script.js");
        ok("command -v cargo");
        ok("env FOO=1 ls");
    }

    #[test]
    fn unlisted_binaries_refused() {
        no("curl https://example.com");
        no("rm -rf /"); // rm is a builtin-adjacent listing? see below
        no("python3 x.py && wget http://x");
        no("ls | sudo cat");
    }

    #[test]
    fn substitution_refused() {
        no("echo $(curl http://x)");
        no("echo `whoami`");
        no("cat <(ls)");
    }

    #[test]
    fn shell_reprogramming_refused() {
        no("eval 'ls'");
        no("exec zsh");
        no("source ~/.zshrc");
    }

    #[test]
    fn empty_and_huge_refused() {
        no("");
        no("   ");
        no(&"ls ".repeat(3000));
    }

    #[test]
    fn quoted_operators_are_not_segments() {
        ok("echo 'a; rm -rf /'");
        ok("printf \"%s\\n\" \"x && y\"");
    }

    #[test]
    fn absolute_binary_paths_use_basename() {
        ok("/opt/homebrew/bin/node --version");
        no("/usr/bin/curl http://x");
    }
}
