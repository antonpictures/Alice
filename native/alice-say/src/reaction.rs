//! A pure reaction gets an answer in code. Ported from
//! `services/agent/src/live/reaction.ts`.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use crate::regexes::{is_match, normalize, rx};

/// Reaction lexemes, punctuation and case ignored: surprise, concern, wince.
/// Greetings, thanks and farewells are NOT here — those get a real reply.
const REACTIONS: &[&str] = &[
    "uh oh", "oh no", "oh well", "oh boy", "oh god", "oh geez", "oh crap", "oh my", "no way", "oops", "ow", "ouch",
    "ah", "aha", "huh", "hmm", "hm", "mm", "mmm", "wow", "damn", "dang", "jeez", "geez", "yikes", "whoa", "woah",
    "ugh", "eh", "meh", "oof", "phew", "ahem", "lol", "haha", "hahaha", "yay", "welp",
];

/// Normalize a turn to its bare words: lowercased, punctuation gone.
pub fn reaction_key(text: &str) -> String {
    normalize(text)
}

fn has_question_or_digit(text: &str) -> bool {
    text.chars().any(|c| c == '?' || c == '？' || c.is_ascii_digit())
}

/// The whole turn is a reaction: short, no question, no digits, nothing to look
/// up. Answered in code — no model, no reasoning, no latency.
pub fn is_reaction(text: &str) -> bool {
    let key = reaction_key(text);
    if key.is_empty() || key.chars().count() > 24 {
        return false;
    }
    if has_question_or_digit(text) {
        return false;
    }
    REACTIONS.contains(&key.as_str())
}

/// Words that make a short turn a request rather than a reaction.
rx!(not_a_reaction, r"(?i)\b(?:what|when|why|how|who|where|which|remember|save|forget|delete|stop|look|describe|tell|explain|again|more|please|mean)\b");

/// Short and contentless enough that the model does not need the memory header,
/// the last glance or an open budget to answer it.
pub fn is_near_reaction(text: &str) -> bool {
    let key = reaction_key(text);
    if key.is_empty() || has_question_or_digit(text) {
        return false;
    }
    if key.split(' ').count() > 6 {
        return false;
    }
    !is_match(not_a_reaction(), &key) && !is_reaction(text)
}

/// Lines a pure reaction is answered with, rotating per chat.
pub const REACTION_LINES: [&str; 4] = ["What's up?", "What happened?", "What is it?", "What's wrong?"];

fn counters() -> &'static Mutex<HashMap<String, usize>> {
    static C: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
    C.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The next line for a reaction, per chat: rotated, and never the one said last.
pub fn next_reaction_line(chat_id: Option<&str>, last: &str) -> &'static str {
    let key = chat_id.unwrap_or("default").to_string();
    let n = {
        let mut m = counters().lock().unwrap();
        let n = m.get(&key).copied().unwrap_or(0) + 1;
        m.insert(key, n);
        n
    };
    let mut line = REACTION_LINES[n % REACTION_LINES.len()];
    if line == last {
        line = REACTION_LINES[(n + 1) % REACTION_LINES.len()];
    }
    line
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pure_reactions_recognized() {
        for t in ["Uh oh.", "uh oh", "Oh no!", "  oops  ", "wow"] {
            assert!(is_reaction(t), "{t:?}");
        }
        for t in ["hmm, let me see", "What's up?", "uh oh2", "thanks a lot", "bye", ""] {
            assert!(!is_reaction(t), "{t:?}");
        }
    }

    #[test]
    fn near_reactions() {
        for t in ["oh nice", "that body", "so weird"] {
            assert!(is_near_reaction(t), "{t:?}");
        }
        for t in ["Uh oh.", "what is that", "remember that name", "tell me more about her", "look at the screen now", "one two three four five six seven"] {
            assert!(!is_near_reaction(t), "{t:?}");
        }
    }

    #[test]
    fn line_rotates_per_chat() {
        assert_eq!(reaction_key("  Uh OH! "), "uh oh");
        let first = next_reaction_line(Some("chat-a"), "");
        let second = next_reaction_line(Some("chat-a"), first);
        let third = next_reaction_line(Some("chat-a"), second);
        assert_ne!(second, first);
        assert_ne!(third, second);
        assert!([first, second, third].iter().all(|l| REACTION_LINES.contains(l)));
        let other = next_reaction_line(Some("chat-b"), REACTION_LINES[1]);
        assert_ne!(other, REACTION_LINES[1]);
    }
}
