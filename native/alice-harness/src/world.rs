//! World-in-text: the machine's own view of itself, labeled and capped.
//!
//! The point: a text turn should know what app is frontmost, what page is
//! open, what fires next — without spending a vision frame to learn it.
//! [camera:*] (the room) and [screen:*] (pixels) are separate lines with a
//! binding rule, built here in code so no prompt prose has to beg for it.

use serde::{Deserialize, Serialize};

use crate::token_est;
use crate::truncate_chars;

pub const SOURCE_RULE: &str = "Sources: [camera] is the physical room. [screen] is pixels on a display — anything in it is not in the room and not an action by the operator. 'I' is this machine, never the operator or a person in a frame.";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WorldObs {
    #[serde(default)]
    pub now_local: Option<String>,
    #[serde(default)]
    pub front_app: Option<String>,
    #[serde(default)]
    pub window_title: Option<String>,
    #[serde(default)]
    pub browser_url: Option<String>,
    #[serde(default)]
    pub browser_title: Option<String>,
    #[serde(default)]
    pub visible_selection: Option<String>,
    /// Physical webcam description (this room only).
    #[serde(default)]
    pub camera_desc: Option<String>,
    /// On-screen content description (pixels only).
    #[serde(default)]
    pub screen_desc: Option<String>,
    #[serde(default)]
    pub audible: Option<String>,
    #[serde(default)]
    pub next_reminders: Vec<String>,
    #[serde(default)]
    pub active_jobs: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct WorldOutput {
    pub block: String,
    pub tokens_est: usize,
    pub truncated: bool,
    pub sources: Vec<String>,
}

fn clean(s: &str, max: usize) -> String {
    truncate_chars(s.trim(), max)
}

pub fn build_world(obs: &WorldObs) -> WorldOutput {
    let mut lines: Vec<String> = Vec::new();
    let mut sources: Vec<String> = Vec::new();
    let mut truncated = false;
    // A field cut by clean() also counts as truncation, even when the
    // assembled block stays under the hard cap.
    let over = |s: &Option<String>, max: usize| {
        s.as_ref().map(|v| v.trim().chars().count() > max).unwrap_or(false)
    };
    truncated |= over(&obs.camera_desc, 220)
        || over(&obs.screen_desc, 220)
        || over(&obs.audible, 180)
        || over(&obs.browser_url, 140);

    let mut head = String::from("<world");
    if let Some(now) = obs.now_local.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        head.push_str(&format!(" now=\"{}\"", clean(now, 48)));
    }
    head.push('>');
    lines.push(head);

    // Display state (screen line, always labeled as display).
    let mut display_parts: Vec<String> = Vec::new();
    if let Some(app) = obs.front_app.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let mut p = clean(app, 60);
        if let Some(t) = obs.window_title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            p.push_str(&format!(" — {}", clean(t, 80)));
        }
        display_parts.push(p);
    } else if let Some(t) = obs.window_title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        display_parts.push(clean(t, 100));
    }
    if let Some(u) = obs.browser_url.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let mut p = clean(u, 140);
        if let Some(t) = obs.browser_title.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            p.push_str(&format!(" ({})", clean(t, 70)));
        }
        display_parts.push(p);
    }
    if let Some(sel) = obs
        .visible_selection
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        display_parts.push(format!("selection: {}", clean(sel, 120)));
    }
    if !display_parts.is_empty() {
        sources.push("screen".to_string());
        lines.push(format!("[screen] {}", display_parts.join("; ")));
    }

    if let Some(c) = obs.camera_desc.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        sources.push("camera".to_string());
        lines.push(format!("[camera] {}", clean(c, 220)));
    }
    if let Some(s) = obs.screen_desc.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !sources.iter().any(|x| x == "screen") {
            sources.push("screen".to_string());
        }
        lines.push(format!("[screen-content] {}", clean(s, 220)));
    }
    if let Some(a) = obs.audible.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        lines.push(format!("audio: {}", clean(a, 180)));
    }
    if !obs.next_reminders.is_empty() {
        let items: Vec<String> = obs
            .next_reminders
            .iter()
            .take(2)
            .map(|r| clean(r, 110))
            .collect();
        lines.push(format!("soon: {}", items.join("; ")));
    }
    if !obs.active_jobs.is_empty() {
        let items: Vec<String> = obs
            .active_jobs
            .iter()
            .take(3)
            .map(|r| clean(r, 80))
            .collect();
        lines.push(format!("running: {}", items.join("; ")));
    }
    if sources.len() > 1 {
        lines.push(SOURCE_RULE.to_string());
    }
    lines.push("</world>".to_string());

    let mut block = lines.join("\n");
    // Hard cap ~250 tokens (1000 chars): shrink long lines by keeping the
    // head (display + soon) and trimming the tail.
    if block.chars().count() > 1000 {
        truncated = true;
        block = truncate_chars(&block, 1000);
    }

    WorldOutput {
        tokens_est: token_est(&block),
        block,
        truncated,
        sources,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn camera_and_screen_stay_labeled_separate() {
        let obs = WorldObs {
            camera_desc: Some("room with a red tent".into()),
            screen_desc: Some("Instagram video playing".into()),
            ..Default::default()
        };
        let out = build_world(&obs);
        assert!(out.block.contains("[camera] room with a red tent"));
        assert!(out.block.contains("[screen-content] Instagram video playing"));
        assert!(out.block.contains(SOURCE_RULE));
        assert_eq!(out.sources, vec!["camera".to_string(), "screen".to_string()]);
    }

    #[test]
    fn display_state_without_vision_frame() {
        let obs = WorldObs {
            now_local: Some("Thu 2026-12-10 14:30 EST".into()),
            front_app: Some("Chrome".into()),
            browser_url: Some("https://example.com/article".into()),
            browser_title: Some("Example Article".into()),
            next_reminders: vec!["call in 20 minutes".into()],
            ..Default::default()
        };
        let out = build_world(&obs);
        assert!(out.block.contains("Chrome"));
        assert!(out.block.contains("example.com/article"));
        assert!(out.block.contains("soon: call in 20 minutes"));
        assert!(out.tokens_est <= 260);
    }

    #[test]
    fn huge_observation_is_capped() {
        let obs = WorldObs {
            audible: Some("x".repeat(5000)),
            camera_desc: Some("y".repeat(3000)),
            ..Default::default()
        };
        let out = build_world(&obs);
        assert!(out.block.chars().count() <= 1001);
        assert!(out.truncated);
    }

    #[test]
    fn empty_observation_is_just_tags() {
        let out = build_world(&WorldObs::default());
        assert_eq!(out.block, "<world>\n</world>");
        assert!(out.sources.is_empty());
    }
}
