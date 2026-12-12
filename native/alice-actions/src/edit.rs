//! The fuzzy edit matcher — ported from opencode's current TS edit tool
//! (`packages/core/src/tool/plugin/edit.ts`, anomalyco/opencode), which is
//! strictly more forgiving than the archived Go edit (exact-match only) and
//! much more forgiving than a small local model deserves to need.
//!
//! Strategy ladder, first tier that matches wins:
//!   1. `exact`       — byte-exact substring, must be unique (or replace_all)
//!   2. `normalized`  — smart quotes / dashes / exotic spaces folded to ASCII
//!   3. `lines`       — per-line trimEnd + folding comparison; the matched
//!                      region keeps its own line endings (CRLF/LF) via an
//!                      LCS alignment of region vs replacement lines.
//!
//! Pure functions over strings: confinement, checkpoints and approval stay
//! in the caller, exactly as in `run.rs`/`fsops.rs`.

use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize)]
pub struct EditArgs {
    pub content: String,
    pub find: String,
    pub replace: String,
    #[serde(default)]
    pub replace_all: bool,
}

#[derive(Debug, Serialize)]
pub struct EditResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    /// Which ladder tier matched: "exact" | "normalized" | "lines".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub strategy: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matches: Option<usize>,
    pub added: usize,
    pub removed: usize,
}

fn err(msg: &str) -> EditResult {
    EditResult { ok: false, error: Some(msg.into()), content: None, strategy: None, matches: None, added: 0, removed: 0 }
}

/// Lines added/removed between two texts, counted as multisets — the same
/// ruler `checkpoints.ts` uses, so the approval line and the journal agree.
pub fn line_delta(a: &str, b: &str) -> (usize, usize) {
    fn lines<'a>(s: &'a str) -> Vec<&'a str> {
        let t = s.strip_suffix('\n').unwrap_or(s);
        if t.is_empty() && s.is_empty() { vec![] } else { t.split('\n').collect() }
    };
    let mut left: std::collections::HashMap<&str, usize> = Default::default();
    for l in lines(a) { *left.entry(l).or_default() += 1; }
    let mut added = 0;
    for l in lines(b) {
        match left.get_mut(l) {
            Some(n) if *n > 0 => *n -= 1,
            _ => added += 1,
        }
    }
    (added, left.values().sum())
}

#[derive(Clone, Copy)]
struct Span { start: usize, end: usize }

fn find_all(hay: &str, needle: &str) -> Vec<Span> {
    if needle.is_empty() { return vec![]; }
    let mut out = vec![];
    let mut from = 0;
    while let Some(rel) = hay[from..].find(needle) {
        let s = from + rel;
        out.push(Span { start: s, end: s + needle.len() });
        from = s + needle.len();
    }
    out
}

/// Fold lookalike punctuation to ASCII, one char for one char, so byte
/// offsets in the folded string map back to the original by char index.
/// Mirrors opencode's `normalizeForMatch`.
fn fold_char(c: char) -> char {
    match c {
        '‘' | '’' | '‚' | '‛' => '\'',
        '“' | '”' | '„' | '‟' => '"',
        '‐' | '‑' | '‒' | '–' | '—' | '―' | '−' => '-',
        '\u{a0}' | '\u{2002}'..='\u{200a}' | '\u{202f}' | '\u{205f}' | '\u{3000}' => ' ',
        _ => c,
    }
}
fn fold(s: &str) -> String { s.chars().map(fold_char).collect() }

/// Tier 2: search in the folded text, translate spans back by char index.
/// Folding is char-for-char, so char indices are identical in both strings;
/// byte offsets differ only where a folded char shrinks (curly quotes).
fn normalized_spans(content: &str, find: &str) -> Vec<Span> {
    let folded = fold(content);
    let needle = fold(find);
    // char index -> byte offset maps for both strings.
    let offsets = |s: &str| -> Vec<usize> {
        let mut v: Vec<usize> = s.char_indices().map(|(b, _)| b).collect();
        v.push(s.len());
        v
    };
    let (fo, oo) = (offsets(&folded), offsets(content));
    let char_at = |offs: &[usize], byte: usize| offs.binary_search(&byte).unwrap_or(offs.len() - 1);
    find_all(&folded, &needle)
        .iter()
        .map(|sp| Span {
            start: oo[char_at(&fo, sp.start)],
            end: oo[char_at(&fo, sp.end)],
        })
        .collect()
}

struct LineInfo { start: usize, end: usize, text: String, content_end: usize, newline: bool }

fn split_lines(content: &str) -> Vec<LineInfo> {
    let mut out = vec![];
    let mut start = 0;
    for chunk in content.split_inclusive('\n') {
        if chunk.is_empty() { continue; }
        let newline = chunk.ends_with('\n');
        let text = if newline { &chunk[..chunk.len() - 1] } else { chunk };
        let content_end = start + text.len().saturating_sub(usize::from(text.ends_with('\r')));
        out.push(LineInfo { start, end: start + chunk.len(), text: text.to_string(), content_end, newline });
        start += chunk.len();
    }
    out
}

/// Tier 3: line-by-line comparison, trailing whitespace and lookalike
/// punctuation ignored — the tier that saves a model whose indentation
/// drifted between reading and editing.
fn line_spans(content: &str, find: &str) -> Vec<Span> {
    let trailing_nl = find.ends_with('\n');
    let expected: Vec<&str> = {
        let mut v: Vec<&str> = find.split('\n').collect();
        if trailing_nl { v.pop(); }
        v
    };
    if expected.is_empty() { return vec![]; }
    let lines = split_lines(content);
    let mut out: Vec<Span> = vec![];
    if lines.len() >= expected.len() {
        for i in 0..=(lines.len() - expected.len()) {
            let window = &lines[i..i + expected.len()];
            // Trim BOTH ends (opencode trims only the end): a small model's
            // indentation drift between reading and editing is the common
            // failure, and uniqueness is still enforced on the result.
            let hit = window.iter().zip(&expected).all(|(l, e)| {
                fold(l.text.trim()) == fold(e.trim())
            });
            if !hit { continue; }
            let last = window.last().unwrap();
            if trailing_nl && !last.newline { continue; }
            let span = Span {
                start: window[0].start,
                end: if trailing_nl { last.end } else { last.content_end },
            };
            // Drop overlaps, as opencode does.
            if out.iter().any(|s: &Span| span.start < s.end && s.start < span.end) { continue; }
            out.push(span);
        }
    }
    out
}

const CRLF: &str = "\r\n";
fn has_bare_lf(text: &str) -> bool {
    text.match_indices('\n').any(|(i, _)| i == 0 || !text.as_bytes()[i - 1..].starts_with(b"\r"))
}
fn dominant_ending(text: &str, fallback: &str) -> &'static str {
    let crlf = text.matches(CRLF).count();
    let lf = text.matches('\n').count() - crlf;
    if crlf == 0 && lf == 0 { return if fallback == CRLF { CRLF } else { "\n" }; }
    if crlf == lf { return if fallback == CRLF { CRLF } else { "\n" }; }
    if crlf > lf { CRLF } else { "\n" }
}

/// For each replacement line, the region line it corresponds to: LCS-kept
/// lines map to themselves; lines between kept lines map positionally.
/// Ported from opencode's `alignLines`.
fn align_lines(before: &[String], after: &[String]) -> Vec<Option<usize>> {
    let (n, m) = (before.len(), after.len());
    // DP table of LCS lengths from (i, j) to the end.
    let mut dp = vec![vec![0usize; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            dp[i][j] = if before[i] == after[j] {
                dp[i + 1][j + 1] + 1
            } else {
                dp[i + 1][j].max(dp[i][j + 1])
            };
        }
    }
    let mut out: Vec<Option<usize>> = vec![None; m];
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if before[i] == after[j] {
            out[j] = Some(i);
            i += 1;
            j += 1;
        } else if dp[i + 1][j] >= dp[i][j + 1] {
            // before[i] was dropped; after[j] (if it lands between kept
            // lines) takes the place of the next kept line — handled below
            // by the positional fill.
            i += 1;
        } else {
            j += 1;
        }
    }
    // Positional fill: an unmapped after-line between two mapped ones takes
    // the next before-index still in play; a trailing run takes the last.
    let mut next_src: Option<usize> = None;
    for idx in (0..m).rev() {
        if let Some(s) = out[idx] { next_src = Some(s); }
        else if let Some(s) = next_src { out[idx] = Some(s); }
    }
    out
}

/// Join the replacement with the matched region's own line endings, so
/// unchanged context keeps its bytes in a mixed-ending file. Ported from
/// opencode's `withRegionEndings`.
fn with_region_endings(region: &str, replacement: &str, fallback: &str) -> String {
    if !replacement.contains('\n') { return replacement.to_string(); }
    if !region.contains('\n') {
        return if fallback == "\n" { replacement.to_string() } else { replacement.replace('\n', fallback) };
    }
    if fallback == "\n" && !region.contains(CRLF) { return replacement.to_string(); }
    if fallback == CRLF && !has_bare_lf(region) { return replacement.replace('\n', CRLF); }
    let before: Vec<String> = region.split("\r\n").flat_map(|p| p.split('\n')).map(|s| s.trim_end().to_string()).collect();
    let endings: Vec<&str> = region.match_indices('\n').map(|(i, _)| {
        if i > 0 && region.as_bytes()[i - 1] == b'\r' { CRLF } else { "\n" }
    }).collect();
    let after: Vec<&str> = replacement.split('\n').collect();
    let fb: &'static str = if fallback == CRLF { CRLF } else { "\n" };
    let src = align_lines(
        &before.iter().map(|l| fold(l.trim_end())).collect::<Vec<_>>(),
        &after.iter().map(|l| fold(l.trim_end())).collect::<Vec<_>>(),
    );
    let mut out = String::new();
    for (idx, line) in after.iter().enumerate() {
        out.push_str(line);
        if idx + 1 < after.len() {
            out.push_str(src[idx].and_then(|s| endings.get(s)).copied().unwrap_or(fb));
        }
    }
    out
}

fn apply_spans(content: &str, spans: &[Span], replace: &str, fallback: &str) -> String {
    let mut out = String::with_capacity(content.len());
    let mut pos = 0;
    for sp in spans {
        out.push_str(&content[pos..sp.start]);
        let region = &content[sp.start..sp.end];
        out.push_str(&with_region_endings(region, replace, fallback));
        pos = sp.end;
    }
    out.push_str(&content[pos..]);
    out
}

/// Apply one fuzzy edit. Tier order: exact → normalized → lines.
pub fn apply_edit(args: &EditArgs) -> EditResult {
    if args.find.is_empty() {
        return err("No 'find' text given.");
    }
    if args.find == args.replace {
        return err("The replacement is identical to the text to replace, so nothing would change.");
    }
    let fallback = dominant_ending(&args.content, "\n");
    let tiers: [(&str, Vec<Span>); 3] = [
        ("exact", find_all(&args.content, &args.find)),
        ("normalized", normalized_spans(&args.content, &args.find)),
        ("lines", line_spans(&args.content, &args.find)),
    ];
    for (name, spans) in &tiers {
        if spans.is_empty() { continue; }
        if !args.replace_all && spans.len() > 1 {
            return err(&format!(
                "That snippet appears {} times (matched by the {} tier). Make it more specific so it matches exactly once, or ask for replace-all.",
                spans.len(), name
            ));
        }
        let new_content = apply_spans(&args.content, spans, &args.replace, fallback);
        if new_content == args.content {
            return err("The edit would change nothing (the replacement matches the file's own format).");
        }
        let (added, removed) = line_delta(&args.content, &new_content);
        return EditResult {
            ok: true,
            error: None,
            content: Some(new_content),
            strategy: Some(name.to_string()),
            matches: Some(spans.len()),
            added,
            removed,
        };
    }
    err("Couldn't find that text in the file by any matching tier (exact, punctuation-folded, or per-line). Read the file first and copy the snippet exactly.")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn edit(content: &str, find: &str, replace: &str) -> EditResult {
        apply_edit(&EditArgs { content: content.into(), find: find.into(), replace: replace.into(), replace_all: false })
    }

    #[test]
    fn exact_unique_match() {
        let r = edit("one\ntwo\nthree\n", "two", "TWO");
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.strategy.as_deref(), Some("exact"));
        assert_eq!(r.content.as_deref(), Some("one\nTWO\nthree\n"));
        assert_eq!((r.added, r.removed), (1, 1));
    }

    #[test]
    fn exact_ambiguous_refused() {
        let r = edit("x\nx\n", "x", "y");
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("exactly once"), "refusal must be readable");
    }

    #[test]
    fn smarter_quotes_still_match() {
        // Model typed straight quotes; the file has curly ones.
        let r = edit("say \"hi\" now\n", "say “hi” now", "say “bye” now");
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.strategy.as_deref(), Some("normalized"));
        assert_eq!(r.content.as_deref(), Some("say “bye” now\n"));
    }

    #[test]
    fn indentation_drift_matches_by_lines() {
        let content = "fn f() {\n    let x = 1;\n    return x;\n}\n";
        let r = edit(content, "  let x = 1;\n  return x;", "  return x;\n  let x = 1;");
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.strategy.as_deref(), Some("lines"));
        assert_eq!(r.content.as_deref(), Some("fn f() {\n  return x;\n  let x = 1;\n}\n"));
    }

    #[test]
    fn trailing_spaces_match_by_lines() {
        let r = edit("a   \nb\n", "a\nb", "A\nb");
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.strategy.as_deref(), Some("lines"));
    }

    #[test]
    fn crlf_region_keeps_crlf() {
        let content = "one\r\ntwo\r\nthree\r\n";
        let r = edit(content, "two", "TWO\n2");
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.content.as_deref(), Some("one\r\nTWO\r\n2\r\nthree\r\n"));
    }

    #[test]
    fn replace_all_applies_everywhere() {
        let r = apply_edit(&EditArgs {
            content: "go go go\n".into(), find: "go".into(), replace: "stop".into(), replace_all: true,
        });
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.content.as_deref(), Some("stop stop stop\n"));
        assert_eq!(r.matches, Some(3));
    }

    #[test]
    fn not_found_is_a_readable_refusal() {
        let r = edit("hello\n", "goodbye", "bye");
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("Read the file first"));
    }

    #[test]
    fn identical_replacement_refused() {
        assert!(!edit("a\n", "a", "a").ok);
    }

    #[test]
    fn line_tier_ambiguity_refused() {
        // Two identical lines: the lines tier sees both, refuses.
        let r = edit("  x\n  x\n", "x", "y");
        assert!(!r.ok, "must refuse, got {:?}", r.content);
    }
}
