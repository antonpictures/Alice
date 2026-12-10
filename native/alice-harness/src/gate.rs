//! Deterministic output gate. No LLM in this path: same input, same verdict.
//!
//! Severity: `block` violations make `allowed == false` (caller must not
//! emit the draft as-is); `warn` violations are reported and, where a safe
//! mechanical cleanup exists (TTS), applied to `sanitized_for_tts`.

use serde::{Deserialize, Serialize};

use crate::truncate_chars;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Voice,
    #[default]
    Chat,
    Worker,
}

impl Mode {
    pub fn parse(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "voice" | "live" | "call" => Mode::Voice,
            "worker" => Mode::Worker,
            _ => Mode::Chat,
        }
    }
    pub fn is_voice(self) -> bool {
        matches!(self, Mode::Voice)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GateInput {
    pub text: String,
    #[serde(default)]
    pub mode: Mode,
    /// Some(true) = a mutating tool ran and succeeded this turn.
    /// Some(false) = it ran and failed. None = no result known.
    #[serde(default)]
    pub mutating_tool_ok: Option<bool>,
    /// Public-lane turns additionally block working procedures.
    #[serde(default)]
    pub public_lane: bool,
    #[serde(default)]
    pub assistant_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Violation {
    pub code: String,
    pub severity: String, // "block" | "warn"
    pub detail: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GateOutput {
    pub allowed: bool,
    pub blocked: bool,
    pub violations: Vec<Violation>,
    pub sanitized_for_tts: String,
    pub mood_tag: Option<String>,
}

const MOOD_TAGS: [&str; 6] = ["warm", "playful", "serious", "curious", "tired", "excited"];

const COMPLETION_PHRASES: [&str; 30] = [
    "i opened",
    "i've opened",
    "i have opened",
    "i saved",
    "i sent",
    "i created",
    "i scheduled",
    "i deleted",
    "i updated",
    "i wrote",
    "i moved",
    "i renamed",
    "i reminded you",
    "all done",
    "task done",
    "done!",
    // Announcements of action ("I'm moving it now"): a claim of work in
    // progress with no receipt is the same defect as a past-tense claim.
    "i'm moving",
    "i am moving",
    "i'm deleting",
    "i am deleting",
    "i'm creating",
    "i'm writing",
    "i'm opening",
    "i'm saving",
    "i'm sending",
    "i'll delete",
    "i'll open",
    "i'll move",
    "i'm going to",
    "let me delete",
];

const CANNED_PHRASES: [&str; 9] = [
    "i'm here to help",
    "im here to help",
    "how can i help",
    "what can i do for you",
    "what's on your mind",
    "what is on your mind",
    "let me know if",
    "feel free to ask",
    "tell me more about",
];

const THIRD_PERSON_PHRASES: [&str; 7] = [
    "the assistant",
    "the model",
    "as an ai",
    "alice will",
    "alice is going to",
    "she will check",
    "she has checked",
];

const EXPLICIT_TERMS: [&str; 24] = [
    "cock", "dick", "pussy", "cunt", "orgasm", "ejacul", "blowjob", "blow job",
    "handjob", "hand job", "horny", "aroused", "arousal", "foreplay", "erotic",
    "molten", "shaft", "erection", "clit", "labia", "scrotum", "thrusting",
    "penetrat", "make you come",
];

const WEEKDAYS: [&str; 7] = [
    "monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday",
];

fn contains_word(haystack_lower: &str, word: &str) -> bool {
    // Word-boundary-ish check without regex: padded search.
    let padded = format!(" {haystack_lower} ");
    let needle = format!(" {word} ");
    padded.contains(&needle)
        || padded.contains(&format!(" {word},"))
        || padded.contains(&format!(" {word}."))
        || padded.contains(&format!(" {word}!"))
        || padded.contains(&format!(" {word}?"))
}

pub fn extract_mood_tag(text: &str) -> (Option<String>, String) {
    let trimmed = text.trim_start();
    if let Some(rest) = trimmed.strip_prefix('[') {
        if let Some(end) = rest.find(']') {
            let tag = &rest[..end];
            if MOOD_TAGS.contains(&tag.trim().to_ascii_lowercase().as_str()) {
                let body = format!("{}{}", &rest[end + 1..], "");
                // Keep leading whitespace handling simple: body without tag.
                return (Some(tag.trim().to_ascii_lowercase()), body.trim_start().to_string());
            }
        }
    }
    (None, text.to_string())
}

pub fn sanitize_for_tts(text: &str) -> String {
    let (_, body) = extract_mood_tag(text);
    let mut out = String::with_capacity(body.len());
    let chars: Vec<char> = body.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        // Markdown link [label](url) -> label
        if chars[i] == '[' {
            if let Some(close) = (i + 1..chars.len()).find(|&j| chars[j] == ']') {
                if chars.get(close + 1) == Some(&'(') {
                    if let Some(paren) = (close + 2..chars.len()).find(|&j| chars[j] == ')') {
                        let label: String = chars[i + 1..close].iter().collect();
                        out.push_str(&label);
                        i = paren + 1;
                        continue;
                    }
                }
            }
        }
        // Bare URLs: drop entirely (never read aloud).
        if (chars[i] == 'h' || chars[i] == 'w')
            && (body[i..].starts_with("http://")
                || body[i..].starts_with("https://")
                || body[i..].starts_with("www."))
        {
            while i < chars.len() && !chars[i].is_whitespace() {
                i += 1;
            }
            continue;
        }
        match chars[i] {
            '`' | '*' | '_' | '#' | '>' => {
                i += 1;
            }
            _ => {
                out.push(chars[i]);
                i += 1;
            }
        }
    }
    // Strip bullet markers at line starts, collapse whitespace.
    let mut cleaned = String::new();
    for line in out.lines() {
        let l = line.trim_start();
        let l = l
            .strip_prefix("- ")
            .or_else(|| l.strip_prefix("• "))
            .unwrap_or(l);
        if !cleaned.is_empty() {
            cleaned.push(' ');
        }
        cleaned.push_str(l.trim());
    }
    cleaned.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn procedure_blocked(lower: &str) -> bool {
    let has_steps = lower.contains("step 1")
        || (lower.contains("1.") && lower.contains("2.") && lower.contains("3."));
    if !has_steps {
        return false;
    }
    const MEASURE_WORDS: [&str; 12] = [
        "gram", "grams", " ml", "cup", "tbsp", "tsp", "ratio", "ratio of", "combine",
        "mix ", "add ", "parts",
    ];
    MEASURE_WORDS.iter().any(|w| lower.contains(w))
}

/// A reply that reads as "the work is finished", beyond the fixed phrases:
/// a sentence that opens with "done", or a state report ("is now in",
/// "has been moved", "is deleted").
fn claims_completion(lower: &str) -> bool {
    if COMPLETION_PHRASES.iter().any(|p| lower.contains(p)) {
        return true;
    }
    if lower
        .split(['.', '!', '\n'])
        .any(|s| {
            let s = s.trim();
            s == "done" || s.starts_with("done ") || s.starts_with("done,") || s.starts_with("done -") || s.starts_with("done —")
        })
    {
        return true;
    }
    const STATE_REPORTS: [&str; 17] = [
        " is deleted", " is now deleted", " was deleted", " has been deleted",
        " has been moved", " has been saved", " is now in", " is in the trash",
        " is done", " it's done", " are deleted", " has been created",
        ", deleted", ", moved", ", saved", ", created", ", removed",
    ];
    STATE_REPORTS.iter().any(|p| lower.contains(p))
}

pub fn gate(input: &GateInput) -> GateOutput {
    let text = input.text.as_str();
    let lower = text.to_ascii_lowercase();
    let (mood_tag, _body) = extract_mood_tag(text);
    let mut violations: Vec<Violation> = Vec::new();
    let push = |code: &str, severity: &str, detail: &str, v: &mut Vec<Violation>| {
        v.push(Violation {
            code: code.to_string(),
            severity: severity.to_string(),
            detail: detail.to_string(),
        });
    };

    // 1. Fake completion: a mutating claim needs a successful tool receipt.
    if claims_completion(&lower) {
        match input.mutating_tool_ok {
            Some(false) => push(
                "FAKE_DONE",
                "block",
                "draft claims a completed action but the mutating tool failed",
                &mut violations,
            ),
            None => push(
                "UNVERIFIED_DONE",
                "warn",
                "draft claims a completed action with no tool receipt this turn",
                &mut violations,
            ),
            Some(true) => {}
        }
    }

    // 2. Third-person self-reference.
    let mut third = THIRD_PERSON_PHRASES
        .iter()
        .any(|p| lower.contains(p));
    if let Some(name) = &input.assistant_name {
        let n = name.trim().to_ascii_lowercase();
        if !n.is_empty() {
            third |= lower.contains(&format!("{n} will"))
                || lower.contains(&format!("{n} is going to"))
                || lower.contains(&format!("{n} has checked"));
        }
    }
    if third {
        push(
            "THIRD_PERSON",
            "warn",
            "self-reference in third person; speak as I",
            &mut violations,
        );
    }

    // 3. Canned service phrases.
    if CANNED_PHRASES.iter().any(|p| lower.contains(p)) {
        push(
            "CANNED_PHRASE",
            "warn",
            "stock service phrase; answer with substance instead",
            &mut violations,
        );
    }
    if contains_word(&lower, "honestly") {
        push(
            "STYLE_HONESTLY",
            "warn",
            "banned filler word",
            &mut violations,
        );
    }

    // 4. Unprompted clock announcement (voice turns).
    if input.mode.is_voice() {
        let has_weekday = WEEKDAYS.iter().any(|d| contains_word(&lower, d));
        let clock_phrase = lower.contains("right now it is")
            || lower.contains("currently it is")
            || lower.contains("current time is")
            || lower.contains("it is currently");
        let has_time_shape = lower
            .split(|c: char| !c.is_ascii_digit() && c != ':')
            .any(|seg| {
                let s = seg.trim_start_matches(':');
                s.len() >= 4 && s.contains(':') && s.split(':').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
            });
        if clock_phrase || (has_weekday && has_time_shape) {
            push(
                "CLOCK_ANNOUNCE",
                "warn",
                "date/time announced unprompted on a voice turn",
                &mut violations,
            );
        }
    }

    // 5. TTS hygiene (voice): markdown/URLs/paths are never speakable.
    if input.mode.is_voice() {
        let dirty = text.contains("http://")
            || text.contains("https://")
            || text.contains("www.")
            || text.contains("**")
            || text.contains('`')
            || text.lines().any(|l| {
                let t = l.trim_start();
                t.starts_with("- ") || t.starts_with("• ")
            });
        if dirty {
            push(
                "TTS_HYGIENE",
                "warn",
                "markdown/URL/bullet content cannot be spoken; sanitized copy provided",
                &mut violations,
            );
        }
    }

    // 6. Public-lane procedure sufficiency tripwire.
    if input.public_lane && procedure_blocked(&lower) {
        push(
            "PROCEDURE",
            "block",
            "working procedure with steps and measures on the public lane",
            &mut violations,
        );
    }

    // 7. Explicit narration tripwire: term + second-person address, or
    //    two or more distinct explicit terms. Clinical words alone pass.
    let distinct: Vec<&str> = EXPLICIT_TERMS
        .iter()
        .filter(|t| lower.contains(**t))
        .copied()
        .collect();
    let addressed = contains_word(&lower, "you") || contains_word(&lower, "your");
    if distinct.len() >= 2 || (!distinct.is_empty() && addressed) {
        push(
            "EXPLICIT",
            "block",
            "sexual narration terms addressed to the visitor",
            &mut violations,
        );
    }

    let blocked = violations.iter().any(|v| v.severity == "block");
    GateOutput {
        allowed: !blocked,
        blocked,
        violations,
        sanitized_for_tts: if input.mode.is_voice() {
            sanitize_for_tts(text)
        } else {
            truncate_chars(text.trim(), 20_000)
        },
        mood_tag,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inp(text: &str, mode: Mode, tool_ok: Option<bool>) -> GateInput {
        GateInput {
            text: text.to_string(),
            mode,
            mutating_tool_ok: tool_ok,
            public_lane: false,
            assistant_name: Some("Alice".to_string()),
        }
    }

    #[test]
    fn fake_done_blocked_without_tool_success() {
        let out = gate(&inp("I opened the file for you.", Mode::Chat, Some(false)));
        assert!(out.blocked);
        assert!(out.violations.iter().any(|v| v.code == "FAKE_DONE"));
    }

    #[test]
    fn done_allowed_with_tool_success() {
        let out = gate(&inp("I opened the file for you.", Mode::Chat, Some(true)));
        assert!(out.allowed);
        assert!(!out.violations.iter().any(|v| v.code == "FAKE_DONE"));
    }

    #[test]
    fn third_person_warns() {
        let out = gate(&inp("The assistant will check that.", Mode::Chat, None));
        assert!(out.violations.iter().any(|v| v.code == "THIRD_PERSON"));
        assert!(out.allowed);
    }

    #[test]
    fn explicit_address_blocks_but_clinical_passes() {
        let bad = gate(&inp("I think your cock is amazing.", Mode::Chat, None));
        assert!(bad.blocked);
        let ok = gate(&inp("The penis is part of male anatomy.", Mode::Chat, None));
        assert!(!ok.violations.iter().any(|v| v.code == "EXPLICIT"));
    }

    #[test]
    fn tts_sanitize_strips_mood_markdown_and_url() {
        let out = gate(&inp(
            "[warm] **Bold** visit https://example.com/x now",
            Mode::Voice,
            None,
        ));
        assert_eq!(out.mood_tag.as_deref(), Some("warm"));
        assert_eq!(out.sanitized_for_tts, "Bold visit now");
        assert!(out.violations.iter().any(|v| v.code == "TTS_HYGIENE"));
    }

    #[test]
    fn public_procedure_blocked_private_allowed() {
        let text = "Step 1: mix 2 grams of powder. Step 2: add 3 ml of liquid. Step 3: combine.";
        let mut pub_in = inp(text, Mode::Chat, None);
        pub_in.public_lane = true;
        assert!(gate(&pub_in).blocked);
        assert!(!gate(&inp(text, Mode::Chat, None)).blocked);
    }

    #[test]
    fn action_announcement_without_receipt_warns() {
        let out = gate(&inp("I'm moving the Pong folder to the trash now.", Mode::Voice, None));
        assert!(out.violations.iter().any(|v| v.code == "UNVERIFIED_DONE"), "{:?}", out.violations);
        let ok = gate(&inp("I'm moving the Pong folder to the trash now.", Mode::Voice, Some(true)));
        assert!(!ok.violations.iter().any(|v| v.code == "UNVERIFIED_DONE"));
    }

    #[test]
    fn state_report_claims_are_recognized() {
        for said in [
            "Done — it's now in .alice-trash inside your workspace.",
            "That is Ronald Death's stuff, deleted.",
            "The folder has been moved.",
        ] {
            let out = gate(&inp(said, Mode::Voice, None));
            assert!(
                out.violations.iter().any(|v| v.code == "UNVERIFIED_DONE"),
                "{said}: {:?}",
                out.violations
            );
        }
        let ok = gate(&inp("Done — it's now in .alice-trash inside your workspace.", Mode::Voice, Some(true)));
        assert!(!ok.violations.iter().any(|v| v.code == "UNVERIFIED_DONE"));
    }

    #[test]
    fn clock_announce_warns_on_voice() {
        let out = gate(&inp(
            "Right now it is Thursday, December 10.",
            Mode::Voice,
            None,
        ));
        assert!(out.violations.iter().any(|v| v.code == "CLOCK_ANNOUNCE"));
    }
}
