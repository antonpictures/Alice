//! Shared regex plumbing. Patterns are compiled once (OnceLock) — the guard
//! tests them per streamed chunk. `fancy-regex` because the TS originals use
//! backreferences JS allows and the `regex` crate does not (collapseRepeat).

use std::sync::OnceLock;

pub type Rx = fancy_regex::Regex;

pub(crate) fn compile(pat: &str) -> Rx {
    Rx::new(pat).expect("static pattern must compile")
}

/// Define a function returning a cached compiled pattern. Fully qualified so
/// the expansion works in any module that imports the macro.
macro_rules! rx {
    ($name:ident, $pat:expr) => {
        pub fn $name() -> &'static crate::regexes::Rx {
            static R: std::sync::OnceLock<crate::regexes::Rx> = std::sync::OnceLock::new();
            R.get_or_init(|| crate::regexes::compile($pat))
        }
    };
}
pub(crate) use rx;

pub fn is_match(re: &Rx, text: &str) -> bool {
    re.is_match(text).unwrap_or(false)
}

/// JS `s.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").replace(/\s+/g, " ").trim()`:
/// lowercase, anything that is not a letter, number, whitespace or apostrophe
/// becomes a separator, whitespace runs collapse to one space.
pub fn normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut last_sep = true;
    for ch in s.to_lowercase().chars() {
        if ch.is_alphabetic() || ch.is_numeric() || ch == '\'' {
            out.push(ch);
            last_sep = false;
        } else if !last_sep {
            out.push(' ');
            last_sep = true;
        }
    }
    out.trim_end().to_string()
}

/// First whitespace-delimited word of the normalized string, "" when none.
pub fn first_word(s: &str) -> String {
    normalize(s).split(' ').next().filter(|w| !w.is_empty()).unwrap_or("").to_string()
}
