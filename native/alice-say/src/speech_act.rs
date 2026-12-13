//! What kind of move the owner's words are, decided in code before the brain
//! answers. Ported from `services/agent/src/live/speechAct.ts`.

use crate::regexes::{is_match, rx};

rx!(repair_opener, r"(?i)^(no|nope|not that|that's not|that'?s not|i mean|i meant|i said|i'?m asking|i am asking|stop|wait|hold on)\b");
rx!(repair_anywhere, r"(?i)\b(i mean|i meant|i said|not what i|that'?s not what|i'?m asking (?:you|about)|i am asking (?:you|about)|make a correction|correction|wrong name|her name is|his name is)\b");
/// The owner says a description put the webcam and the screen in each other's
/// places ("you mixed me and her"). That is a repair about the view itself,
/// and the runner must remember it for the rest of the call.
rx!(view_correction, r"(?i)\b(?:you mixed|mixing up|mixed up)\b[^.!?]{0,50}\b(?:me|her|him|us|them|camera|screen)\b|\bthat'?s (?:a |the )?(?:screen(?: share)?|picture|photo|image)[^.!?]{0,40}\bnot (?:me|the camera|on camera)\b|\b(?:that|she|he|the woman|the person) is not (?:me|in the camera|on camera)\b|\bwrong (?:picture|image|source|person)\b|\bnot (?:the )?camera, (?:the )?screen\b");
/// The owner saying what he is NOT: "no im not wearing glasses". A small vision
/// model's own wrong claim stays in the history and gets re-read as fact, so the
/// denial has to ride later turns like any other view correction.
rx!(appearance_correction, r"(?i)\bi(?:\s*m| am) not wearing\b|\bi don'?t (?:wear|have)\b[^.!?]{0,40}\b(?:glasses|goggles|sunglasses|hat|beard|watch|earbuds|headphones|makeup|mask)\b|\bi(?:\s*m| am) not (?:a )?(?:man|woman|person)\b|\bno,? (?:my )?(?:glasses|goggles|sunglasses|hat|beard|mask)\b|\bmy (?:glasses|goggles|sunglasses|hat|beard|mask) (?:are|is) (?:not|off)\b");
rx!(question_start, r"(?i)^(what|why|how|when|where|who|whose|which|can|could|would|will|should|do|does|did|is|are|am|was|were|have|has)\b");
rx!(visual, r"(?i)\b(see|seeing|look|looking|camera|screen|view|picture|photo|image|showing|describe|read|there|this|that|in front|post|account|handle|brand)\b");
rx!(bid_cue, r"(?i)\b(love|like|feel|feeling|wow|beautiful|gorgeous|stunning|amazing|hard|yeah|yes|oh|ah|mhm|uh|god|perfect|sexy|hot)\b");
/// A first-person declaration of feeling or rhythm: longer than a bid, and
/// the answer is to stay in the scene with him — one plain sentence — not to
/// summarize him from outside it.
rx!(scene_declaration, r"(?i)\b(?:i (?:feel|felt)|i'?m feeling|i don'?t dare to say|i(?:'?m| am)\s+(?:stroking|pacing|dancing|shaking|bouncing|rocking|moaning|breathing|edging|jerking|wanking|masturbating)\b|stroking (?:hard|slow|fast|again)\b|taking a break (?:and|then)\b|(?:i am|i'm|my)\b[^.]{0,40}\b(?:moaning|aroused|turned on)\b)\b");
/// Tempo words in a scene declaration: the rhythm he stated, to mirror.
rx!(rhythm, r"(?i)\b(?:again|break|pause|pausing|slow\w*|steady|pace|pacing|stroking|rocking)\b");

pub fn is_view_correction(text: &str) -> bool {
    let t = text.trim();
    is_match(view_correction(), t) || is_match(appearance_correction(), t)
}

/// Does this turn state a rhythm to pace with?
pub fn rhythm_cue(text: &str) -> bool {
    is_match(rhythm(), text)
}

pub fn classify_speech_act(text: &str) -> &'static str {
    let t = text.trim();
    if t.is_empty() {
        return "statement";
    }
    let words = t.split_whitespace().count();
    let question = t.ends_with('?') || is_match(question_start(), t);
    if is_view_correction(t) || is_match(repair_anywhere(), t) {
        return "repair";
    }
    if is_match(repair_opener(), t) && (words >= 2 || t.to_lowercase().split(|c: char| !c.is_alphabetic()).any(|w| w == "stop" || w == "wait")) {
        return "repair";
    }
    if question && is_match(visual(), t) {
        return "visual_question";
    }
    if question {
        return "question";
    }
    if is_match(scene_declaration(), t) {
        return "scene";
    }
    if words <= 6 && is_match(bid_cue(), t) {
        return "bid";
    }
    "statement"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repairs_first() {
        assert_eq!(classify_speech_act("I would like to make a correction. Her name is in the first comment"), "repair");
        assert_eq!(classify_speech_act("No, I'm asking you about the other guys"), "repair");
        assert_eq!(classify_speech_act("I mean the account, not the picture"), "repair");
        assert_eq!(classify_speech_act("stop, let me finish"), "repair");
        assert_eq!(classify_speech_act("That's beautiful, you mixed me and her."), "repair");
        assert!(is_view_correction("you mixed me and her"));
        assert!(is_view_correction("no im not wearing glasses"));
        assert!(is_view_correction("I don't have a beard"));
        assert!(is_view_correction("No, my glasses are not on."));
        assert!(!is_view_correction("And I have glasses, yes or no?"));
        assert!(!is_view_correction("what is that?"));
        assert!(!is_view_correction("I am not sure about that"));
    }

    #[test]
    fn questions_split_by_view() {
        assert_eq!(classify_speech_act("what brand is that?"), "visual_question");
        assert_eq!(classify_speech_act("can you see her face?"), "visual_question");
        assert_eq!(classify_speech_act("what time is it?"), "question");
        assert_eq!(classify_speech_act("how does it work?"), "question");
    }

    #[test]
    fn bids_and_statements() {
        assert_eq!(classify_speech_act("just like me"), "bid");
        assert_eq!(classify_speech_act("she looks stunning"), "bid");
        assert_eq!(classify_speech_act("I know you can see the post"), "statement");
        assert_eq!(classify_speech_act("tell me about bitcoin"), "statement");
        assert_eq!(classify_speech_act(""), "statement");
    }

    #[test]
    fn scene_declarations() {
        assert_eq!(classify_speech_act("I feel amazing right now. I'm stroking hard, taking a break, then stroking hard again"), "scene");
        assert_eq!(classify_speech_act("I don't dare to say what I want to say"), "scene");
        assert_eq!(classify_speech_act("I'm pacing and taking a break, then pacing again"), "scene");
        assert_eq!(classify_speech_act("do you feel amazing right now?"), "question");
        assert_eq!(classify_speech_act("I'm working on the report today"), "statement");
        assert!(rhythm_cue("taking a break, then again"));
        assert!(!rhythm_cue("what is the capital of France"));
    }
}
