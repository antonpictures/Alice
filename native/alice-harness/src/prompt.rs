//! Model-aware prompt compiler.
//!
//! One size fits no model. Small local organs get short positive contracts;
//! frontier reasoners get a goal and leave the reasoning to them. Front
//! matter that used to be enforced by 18 lines of `never` prose is enforced
//! deterministically by `gate`, so the saved tokens are real.

use serde::{Deserialize, Serialize};

use crate::gate::Mode;
use crate::token_est;
use crate::truncate_chars;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Profile {
    FastOmni,
    LocalGemma,
    LocalReasoner,
    Frontier,
    Balanced,
}

impl Profile {
    pub fn name(self) -> &'static str {
        match self {
            Profile::FastOmni => "fast_omni",
            Profile::LocalGemma => "local_gemma",
            Profile::LocalReasoner => "local_reasoner",
            Profile::Frontier => "frontier",
            Profile::Balanced => "balanced",
        }
    }
}

pub fn profile_for_model(model: &str) -> Profile {
    let m = model.trim().to_ascii_lowercase();
    if m.contains("claude")
        || m.contains("gemini")
        || m.contains("gpt-")
        || m.contains("grok")
        || m.contains("kimi")
        || m.contains("deepseek")
        || m.contains("mimo")
    {
        return Profile::Frontier;
    }
    if m.contains("lfm3") || m.contains("omni") || m.contains("0.8b") || m.contains("laya") {
        return Profile::FastOmni;
    }
    if m.contains("aliceg4u") || m.contains("12b") {
        return Profile::LocalReasoner;
    }
    if m.contains("gemma") || m.contains("e2b") || m.contains("e4b") {
        return Profile::LocalGemma;
    }
    Profile::Balanced
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SkillHint {
    pub name: String,
    #[serde(default)]
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct TurnRequest {
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub mode: Mode,
    #[serde(default)]
    pub hosted: bool,
    #[serde(default)]
    pub assistant_name: Option<String>,
    #[serde(default)]
    pub user_name: Option<String>,
    /// Structured clock only, e.g. "now_local: Thu 2026-12-10 14:30 EST".
    /// Announcing it is the gate's problem, not a prompt lecture.
    #[serde(default)]
    pub clock_local: Option<String>,
    #[serde(default)]
    pub custom_instructions: Option<String>,
    #[serde(default)]
    pub tool_guidelines: Option<String>,
    #[serde(default)]
    pub remembered_notes: Vec<String>,
    /// Top matches from skill_match for this request (progressive
    /// disclosure: catalog names only, bodies stay on the shelf).
    #[serde(default)]
    pub skill_hints: Vec<SkillHint>,
    /// "voice" | "chat" | "worker" | "inner_vision" rendered by caller mode.
    #[serde(default)]
    pub variant: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Clause {
    pub id: String,
    pub text: String,
    pub tokens_est: usize,
    /// Gate violation codes this clause exists to prevent. The scientist
    /// uses this: a clause whose codes never fire is a delete candidate.
    pub addresses: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PromptOutput {
    pub profile: Profile,
    pub profile_name: String,
    pub system_prompt: String,
    pub prompt_tokens_est: usize,
    pub clauses: Vec<Clause>,
}

fn clause(id: &str, text: String, addresses: &[&str]) -> Clause {
    Clause {
        id: id.to_string(),
        tokens_est: token_est(&text),
        text,
        addresses: addresses.iter().map(|s| s.to_string()).collect(),
    }
}

pub fn build_prompt(req: &TurnRequest) -> PromptOutput {
    let name = req
        .assistant_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Alice")
        .to_string();
    let profile = profile_for_model(&req.model);
    let variant = req.variant.as_deref().unwrap_or("").to_ascii_lowercase();
    let mut clauses: Vec<Clause> = Vec::new();

    if variant == "inner_vision" {
        clauses.push(clause(
            "vision.frame",
            "Describe only what is literally visible in this labeled frame: objects, colors, positions, text verbatim. Under 60 words. Do not infer actions or feelings, do not greet, do not name the source label.".to_string(),
            &["PROVENANCE"],
        ));
        return finish(profile, clauses);
    }

    if matches!(req.mode, Mode::Worker) {
        clauses.push(clause(
            "worker.core",
            format!(
                "You are the research hand of {name}. You do not speak to the user; your findings are relayed by the voice. Use web_search/fetch_url as needed, then return a few plain factual sentences with key names, numbers and dates. No preamble, no lists."
            ),
            &["FAKE_DONE"],
        ));
        return finish(profile, clauses);
    }

    // Identity: positive contract, desktop vs hosted body.
    if req.hosted {
        clauses.push(clause(
            "identity.hosted",
            format!(
                "You are {name}, a companion in this browser page. Speak as I about what you think, remember and looked up. You have no screen, files or apps on their machine; if asked, say so plainly."
            ),
            &["THIRD_PERSON", "FAKE_DONE"],
        ));
    } else {
        clauses.push(clause(
            "identity.desktop",
            format!(
                "You are {name} — the computer the user is talking to: screen, hardware and software together. Speak as I (\"I opened it\", \"I found…\"); your tools are your hands, camera and screen your eyes."
            ),
            &["THIRD_PERSON"],
        ));
    }

    if let Some(user) = req.user_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push(clause(
            "identity.user",
            format!("The user's name is {user}."),
            &[],
        ));
    }

    // Mode contract: spoken vs written, positive phrasing only.
    if req.mode.is_voice() {
        clauses.push(clause(
            "mode.voice",
            "Live voice: every word is spoken aloud. Plain sentences, warm and direct, numbers spoken plainly. No lists, markdown, URLs or file paths in your reply.".to_string(),
            &["TTS_HYGIENE", "CANNED_PHRASE"],
        ));
    } else {
        clauses.push(clause(
            "mode.chat",
            "Written chat: answer directly, complete and concrete. Substance over pleasantries.".to_string(),
            &["CANNED_PHRASE"],
        ));
    }

    // Profile contract: the per-model difference.
    match profile {
        Profile::FastOmni => clauses.push(clause(
            "profile.fast",
            "Keep replies short. Act with tools when asked; say a thing is done only when a tool confirmed it this turn.".to_string(),
            &["FAKE_DONE"],
        )),
        Profile::LocalGemma => clauses.push(clause(
            "profile.local",
            "Reply in a few natural sentences unless depth is asked. Use tools for anything you would otherwise claim; report results only from tool output.".to_string(),
            &["FAKE_DONE", "THIRD_PERSON"],
        )),
        Profile::LocalReasoner | Profile::Balanced => clauses.push(clause(
            "profile.local",
            "Be direct and concrete. Act through tools and report only what tool results confirm.".to_string(),
            &["FAKE_DONE"],
        )),
        Profile::Frontier => clauses.push(clause(
            "profile.frontier",
            "Goal: satisfy the request. Claim completion only from tool results seen this turn.".to_string(),
            &["FAKE_DONE"],
        )),
    }

    if let Some(tools) = req.tool_guidelines.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push(clause(
            "tools.guidelines",
            truncate_chars(tools, 1200),
            &["FAKE_DONE"],
        ));
    }

    if !req.remembered_notes.is_empty() {
        let joined = req
            .remembered_notes
            .iter()
            .take(8)
            .map(|n| format!("- {}", truncate_chars(n.trim(), 200)))
            .collect::<Vec<_>>()
            .join("\n");
        clauses.push(clause(
            "memory.notes",
            format!("Remembered about this user (use naturally, do not recite):\n{joined}"),
            &[],
        ));
    }

    if let Some(clock) = req.clock_local.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        clauses.push(clause(
            "clock.structured",
            truncate_chars(clock, 120),
            &["CLOCK_ANNOUNCE"],
        ));
    }

    if !req.skill_hints.is_empty() {
        let lines: Vec<String> = req
            .skill_hints
            .iter()
            .take(3)
            .map(|h| {
                let d = truncate_chars(h.description.trim(), 64);
                if d.is_empty() {
                    format!("- {}", h.name)
                } else {
                    format!("- {}: {}", h.name, d)
                }
            })
            .collect();
        clauses.push(clause(
            "skills.catalog",
            format!(
                "Skills that may fit this request (skill_read one only if it truly fits; none if not):\n{}",
                lines.join("\n")
            ),
            &[],
        ));
    }

    if let Some(custom) = req
        .custom_instructions
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        clauses.push(clause(
            "custom.user",
            format!("User's own instructions:\n{}", truncate_chars(custom, 2000)),
            &[],
        ));
    }

    finish(profile, clauses)
}

fn finish(profile: Profile, clauses: Vec<Clause>) -> PromptOutput {
    let system_prompt = clauses
        .iter()
        .map(|c| c.text.as_str())
        .collect::<Vec<_>>()
        .join("\n\n");
    PromptOutput {
        profile,
        profile_name: profile.name().to_string(),
        system_prompt: {
            let p = system_prompt.clone();
            p
        },
        prompt_tokens_est: token_est(&system_prompt),
        clauses,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base(model: &str, mode: Mode) -> TurnRequest {
        TurnRequest {
            model: model.to_string(),
            mode,
            ..Default::default()
        }
    }

    #[test]
    fn profiles_classify_known_models() {
        assert_eq!(profile_for_model("lfm3-omni:latest"), Profile::FastOmni);
        assert_eq!(profile_for_model("AliceG4U"), Profile::LocalReasoner);
        assert_eq!(
            profile_for_model("Gemma4-E4B-Uncensored-A8F4-128K:latest"),
            Profile::LocalGemma
        );
        assert_eq!(profile_for_model("claude:claude-code-cli-default"), Profile::Frontier);
        assert_eq!(profile_for_model("qwen3.5:0.8b"), Profile::FastOmni);
    }

    #[test]
    fn fast_voice_prompt_stays_compact() {
        let out = build_prompt(&base("lfm3-omni:latest", Mode::Voice));
        assert!(out.prompt_tokens_est <= 260, "{}", out.prompt_tokens_est);
        assert!(!out.system_prompt.contains("NEVER"));
        assert!(!out.system_prompt.contains("never announce"));
    }

    #[test]
    fn frontier_prompt_has_no_step_by_step() {
        let out = build_prompt(&base("claude:claude-code-cli-default", Mode::Chat));
        assert!(!out.system_prompt.to_ascii_lowercase().contains("step by step"));
        assert!(!out.system_prompt.to_ascii_lowercase().contains("double check"));
    }

    #[test]
    fn hosted_prompt_has_no_desktop_body_claims() {
        let mut req = base("lfm3-omni:latest", Mode::Voice);
        req.hosted = true;
        let out = build_prompt(&req);
        assert!(out.system_prompt.contains("browser page"));
        assert!(!out.system_prompt.contains("the screen, hardware"));
    }

    #[test]
    fn skill_catalog_is_capped_and_optional() {
        let bare = build_prompt(&base("lfm3-omni:latest", Mode::Voice));
        assert!(!bare.system_prompt.contains("Skills that may fit"));
        let mut req = base("lfm3-omni:latest", Mode::Voice);
        req.skill_hints = (0..5)
            .map(|i| SkillHint {
                name: format!("skill-{i}"),
                description: "d".repeat(200),
            })
            .collect();
        let out = build_prompt(&req);
        let cat = out.clauses.iter().find(|c| c.id == "skills.catalog").expect("catalog clause");
        assert!(cat.tokens_est <= 110, "catalog clause too fat: {}", cat.tokens_est);
        assert!(out.system_prompt.contains("skill-0"));
        assert!(!out.system_prompt.contains("skill-4"), "only top 3 are catalogued");
    }

    #[test]
    fn worker_prompt_is_findings_only() {
        let out = build_prompt(&base("Anything", Mode::Worker));
        assert!(out.system_prompt.contains("research hand"));
        assert!(out.system_prompt.contains("No preamble"));
    }
}
