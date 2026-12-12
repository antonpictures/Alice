//! alice-harness — one deterministic brain-gate for every Alice surface.
//!
//! The LLM proposes; this harness verifies. Enforceable invariants live in
//! compiled Rust (not in prompt prose), prompts are compiled per model
//! family, and the world reaches the model as a small labeled text block
//! instead of raw screenshots on every turn.
//!
//! Modules:
//! - `context`   — context-window budget policy (window lookup, 85%/95%
//!                 compaction thresholds, user-boundary cut advice)
//! - `gate`      — deterministic output checks (fake-done, third person,
//!                 canned phrases, clock leaks, TTS hygiene, public-lane
//!                 procedure tripwire, explicit narration tripwire)
//! - `prompt`    — model-aware system-prompt profiles (fast/local/frontier)
//! - `world`     — <250-token labeled world snapshot ([camera] vs [screen])
//! - `scientist` — replay grader + prompt-clause ablation suggestions

pub mod boundary;
pub mod context;
pub mod gate;
pub mod prompt;
pub mod scientist;
pub mod world;

/// Rough token estimate: ~4 chars/token. Only used for budgets/reports.
pub fn token_est(text: &str) -> usize {
    text.chars().count().div_ceil(4)
}

fn truncate_chars(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let mut out: String = text.chars().take(max.saturating_sub(1)).collect();
    out.push('…');
    out
}
