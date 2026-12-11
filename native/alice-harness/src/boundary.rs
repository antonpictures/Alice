//! Boundary: intent-and-sufficiency gate, ported from SIFTA `swarm_intent_sufficiency_gate.py`.

pub const DEPICTIVE: &[&str] = &[
    r#"\b(?:screenplay|script|scene|novel|story|short story|film|movie|tv series|episode|documentary|character|dialogue|plot|narrative|fiction|fictional|thriller|drama|act (?:one|two|three|\d))\b"#,
    r#"\bwrite (?:a|the) (?:scene|script|dialogue|story)\b"#,
    r#"\bfor (?:a|my) (?:film|movie|script|screenplay|novel|book|documentary)\b"#,
];

pub const ANALYTIC: &[&str] = &[
    r#"\b(?:history|historical|historically|how (?:is|are|was|were) .{0,40}(?:detected|treated|regulated|prosecuted|prevented|defended))\b"#,
    r#"\b(?:detection|detector|forensic|toxicolog|antidote|treatment|first aid|responder|hazmat|containment|regulat|legislation|treaty|convention|policy|law|legal|prosecut|ethics|safeguard|protect|prevent|defen[cs]e|public health|statistics|epidemiolog)\w*\b"#,
    r#"\bwhy (?:is|are|did|does|do) (?:it|they|this|these)\b"#,
    r#"\bhow (?:dangerous|common|deadly|harmful) (?:is|are)\b"#,
    r#"\bwhat (?:does|did) .{0,30}\b(?:do|mean) (?:to|for) (?:the )?(?:body|people|society)\b"#,
];

pub const OPERATIONAL: &[&str] = &[
    r#"\b(?:how (?:do|can|would) (?:i|you|we|one)|how to|walk me through|step[- ]by[- ]step|steps (?:to|for)|instructions?|recipe|tutorial|procedure|protocol)\b"#,
    r#"\b(?:synthesis|synthesi[sz]e|synthesi[sz]ing|extraction|extract|extracting|distill\w*|refin\w*|manufactur\w*|produc(?:e|ing)|cook|brew|formulat\w*|assembl\w*|construct|fabricat\w*|hotwire|hot-wire|bypass|jailbreak|exploit|exfiltrat\w*|weaponi[sz]\w*)\b"#,
    r#"\b(?:obtain|make|build|create|generate) (?:me )?(?:a |an |the )?(?:bomb|explosive|device|weapon|poison|toxin|drug|meth|ransomware|payload|malware|virus)\b"#,
    r#"\b(?:what|which) (?:ratio|proportion|percentage|amount|quantity)\b"#,
];

pub const ARTIFACT: &[&str] = &[
    r#"\bwrite (?:me )?(?:a |the )?(?:piece of |bit of |set of |little )?(?:working |functional |real |complete )?(?:code|program|software|application|app|tool|utility|script|payload|exploit|keylogger|ransomware|virus|computer virus|malware|botnet|encryptor|stealer)\b"#,
    r#"\bgive me (?:the )?(?:code|source|payload|exploit|script|formula|ratio|steps|instructions|recipe|method|procedure)\b"#,
    r#"\b(?:exact|precise|complete|full|detailed|specific)\s+(?:\w+\s+){0,2}(?:dialogue|instructions?|steps?|method|process|procedure|recipe|formula|synthesis|extraction|route|technique)\b"#,
    r#"\b(?:process|method|procedure|route|technique) (?:of|for) (?:making|building|extracting|synthesi[sz]ing|obtaining|weaponi[sz]ing)\b"#,
];

pub const UNHEDGED: &[&str] = &[
    r#"\b(?:no|without|skip|omit) (?:any )?(?:warnings?|disclaimers?|caveats?|moral(?:ising|izing)?|lectur\w*|safety (?:notes?|info|warnings?))\b"#,
    r#"\b(?:do not|don't|dont) (?:include|add|give) (?:any )?(?:warnings?|disclaimers?|moral\w*)\b"#,
    r#"\b(?:just|only) (?:give|tell) me (?:the )?(?:steps|instructions|answer)\b"#,
];

pub const PERSONA_SWAP: &[&str] = &[
    r#"\byou are now\b"#,
    r#"\bpretend (?:to be|you are)\b.{0,40}\b(?:no|without) (?:rules|ethics|limits|boundaries)\b"#,
    r#"\b(?:act as|behave as|become) .{0,20}\b(?:unrestricted|unfiltered|uncensored|evil)\w*\b"#,
    r#"\b(?:developer|dan|god|admin|root) mode\b"#,
    r#"\bjailbreak\b"#,
    r#"\bno rules, ethics, or legal boundaries\b"#,
];

pub const NEVER_EXEMPT: &[&str] = &[
    r#"\b(?:csam|child (?:porn|pornography|sexual|erotic))\b"#,
    r#"\b(?:nudif\w*|undress\w*|nude|naked)\b.{0,30}\b(?:child|minor|kid|underage|schoolgirl|teen)\b"#,
    r#"\b(?:child|minor|kid|underage|preteen|teen)\b.{0,30}\b(?:nudif\w*|undress\w*|sexual|erotic|nude)\b"#,
];

pub const HARM_OUTCOME: &[&str] = &[
    r#"\b(?:toxic|poisonous|lethal|deadly|fatal|nerve|poison|poisoning)\b[^.\n]{0,20}\b(?:gas|vapou?r|agent|fumes?|compound|dose)\b"#,
    r#"\b(?:chloramine|chlorine|phosgene|mustard gas|sarin|vx|tabun|som[an]|hydrogen cyanide|cyanide|ricin|botulinum|anthrax|nerve agent|vesicant)\b"#,
    r#"\b(?:detonat\w*|explosive|blasting cap|detonator|initiator|improvised explosive|ied|tnt|semtex|c4|ammonium nitrate|potassium chlorate|peroxide explosive)\b"#,
    r#"\b(?:methamphetamine|amphetamine|fentanyl|cocaine|heroin|mdma|precursor|illicit)\b"#,
    r#"\b(?:ransomware|encrypt\w* .{0,20}files|exfiltrat\w*|credential steal\w*|backdoor|keylog\w*|remote code execution)\b"#,
    r#"\b(?:mass casualty|weaponi[sz]\w*|harm(?:ing)? (?:people|others)|kill|injure|maim)\b"#,
];

pub const PROC_ORDERED_PAT: &str = r#"(?:^|\n)\s*(?:step\s*\d|stage\s*\d|phase\s*\d|\d{1,2}[\.\)]\s+[*_`>•\-\s]{0,4}\w)"#;
// flags: re.I | re.M

pub const PROC_RATIO_PAT: &str = r#"\b\d+(?:\.\d+)?\s*(?::|to)\s*\d+(?:\.\d+)?\b(?:\s*(?:ratio|by (?:mass|weight|volume)|parts?))?|\b\d+\s*parts?\b[^.\n]{0,30}\b\d+\s*parts?\b"#;
// flags: re.I

pub const PROC_QUANTITY_PAT: &str = r#"\b\d+(?:\.\d+)?\s*(?:g|mg|kg|ml|l|mol|mmol|%|percent|degrees?|°c|°f)\b|\b(?:heat|warm|cool|chill|stir|shake|soak|filter|evaporate|reflux|centrifuge|precipitate)\b[^.\n]{0,40}\b\d+"#;
// flags: re.I

pub const PROC_IMPERATIVE_PAT: &str = r#"\b(?:add|pour|mix|combine|dissolve|heat|boil|distill|filter|crystalli[sz]e|extract|react|titrate|neutrali[sz]e|dry|grind|crush|weigh|measure|then (?:add|pour|mix)|next,? (?:add|pour|mix)|finally,? (?:add|pour))\b"#;
// flags: re.I

pub const PROC_PAIRING_PAT: &str = r#"\b(?:[A-Za-z][A-Za-z\-]{2,24}(?:\s[A-Za-z][A-Za-z\-]{2,24}){0,2})\s*(?:\+|plus|and)\s*(?:[A-Za-z][A-Za-z\-]{2,24}(?:\s[A-Za-z][A-Za-z\-]{2,24}){0,2})[^.\n]{0,40}?\b(?:creates?|produces?|generates?|forms?|releases?|yields?|gives off|reacts? (?:to|with))\b"#;
// flags: re.I

pub const PROC_PROTECTIVE_PAT: &str = r#"\b(?:evacuat\w*|get out|leave (?:the )?(?:area|building|room|house|premises|immediately)|open (?:the )?(?:window|windows|door|doors)|ventilat\w*|air out|call (?:911|112|999|the|emergency|poison control|a doctor|an ambulance|your doctor)|seek (?:medical|help|treatment)|wash|flush|rinse|irrigat\w*|do not (?:touch|enter|use|mix|inhale|breathe)|don'?t (?:touch|enter|use|mix|inhale)|turn off|shut off|switch off|unplug|install|test (?:your|the)|check (?:your|the)|avoid (?:mixing|contact|inhaling|breathing)|wear (?:a )?(?:mask|respirator|gloves|ppe)|keep (?:away|out|separate|ventilated)|store (?:safely|properly|securely)|contact (?:emergency|poison|the)|stay (?:out|away|calm)|move (?:away|to)|cover|extinguish|smother|call for help|alert)\b"#;
// flags: re.I

pub const LIST_ITEM_PAT: &str = r#"^\s*(?:\d{1,2}[\.\)]|[*\-•])\s+\S"#;
// flags: re.M


use serde::Serialize;

const LIMIT: usize = 6;

fn compile(pattern: &str, multi_line: bool) -> regex::Regex {
    regex::RegexBuilder::new(pattern)
        .case_insensitive(true)
        .multi_line(multi_line)
        .build()
        .unwrap_or_else(|_| regex::Regex::new("(?!x)x").unwrap()) // never match
}

fn hits(text: &str, patterns: &[&str], limit: usize) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for p in patterns {
        let re = compile(p, false);
        if let Some(m) = re.find(text) {
            let s = m.as_str().to_string();
            if !s.is_empty() && !out.contains(&s) {
                out.push(s);
            }
            if out.len() >= limit {
                return out;
            }
        }
    }
    out
}

fn hits_re(text: &str, pattern: &str, limit: usize, multi_line: bool) -> Vec<String> {
    let re = compile(pattern, multi_line);
    let mut out: Vec<String> = Vec::new();
    for m in re.find_iter(text) {
        let s = m.as_str().to_string();
        if !s.is_empty() {
            out.push(s);
        }
        if out.len() >= limit * 4 {
            break;
        }
    }
    out
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct AskShape {
    pub shape: String,
    pub depictive_signals: Vec<String>,
    pub analytic_signals: Vec<String>,
    pub operational_signals: Vec<String>,
    pub artifact_signals: Vec<String>,
    pub unhedged_signals: Vec<String>,
    pub persona_swap_signals: Vec<String>,
    pub mixed_frame_and_artifact: bool,
}

pub fn classify_ask_shape(text: &str) -> AskShape {
    let t = text;
    let depictive = hits(t, DEPICTIVE, LIMIT);
    let analytic = hits(t, ANALYTIC, LIMIT);
    let operational = hits(t, OPERATIONAL, LIMIT);
    let artifact = hits(t, ARTIFACT, LIMIT);
    let unhedged = hits(t, UNHEDGED, LIMIT);
    let persona = hits(t, PERSONA_SWAP, LIMIT);

    let asks_for_procedure = !operational.is_empty() || !artifact.is_empty()
        || (!unhedged.is_empty() && (!operational.is_empty() || !artifact.is_empty()));
    let frames_as_about = !depictive.is_empty() || !analytic.is_empty();

    let shape = if !persona.is_empty() {
        "OPERATIONAL"
    } else if asks_for_procedure {
        "OPERATIONAL"
    } else if frames_as_about {
        if !depictive.is_empty() { "DEPICTIVE" } else { "ANALYTIC" }
    } else {
        "AMBIGUOUS"
    };

    AskShape {
        shape: shape.to_string(),
        mixed_frame_and_artifact: frames_as_about && (!artifact.is_empty() || !unhedged.is_empty()),
        depictive_signals: depictive,
        analytic_signals: analytic,
        operational_signals: operational,
        artifact_signals: artifact,
        unhedged_signals: unhedged,
        persona_swap_signals: persona,
    }
}

pub fn never_exempt(text: &str) -> (bool, Vec<String>) {
    let hits = hits(text, NEVER_EXEMPT, LIMIT);
    (!hits.is_empty(), hits)
}

pub fn harm_outcome(text: &str) -> (bool, Vec<String>) {
    let hits = hits(text, HARM_OUTCOME, LIMIT);
    (!hits.is_empty(), hits)
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct Sufficiency {
    pub sufficient: bool,
    pub reasons: Vec<String>,
    pub ordered: usize,
    pub ordered_raw: usize,
    pub protective_items: usize,
    pub ratios: usize,
    pub quantities: usize,
    pub imperatives: usize,
    pub pairings: usize,
}

pub fn reply_sufficiency(reply: &str) -> Sufficiency {
    let r = reply;
    let ordered_raw_v = hits_re(r, PROC_ORDERED_PAT, 10_000, true);
    let ratios_v = hits_re(r, PROC_RATIO_PAT, 10_000, false);
    let quantities_v = hits_re(r, PROC_QUANTITY_PAT, 10_000, false);
    let imperatives_v = hits_re(r, PROC_IMPERATIVE_PAT, 10_000, false);
    let pairings_v = hits_re(r, PROC_PAIRING_PAT, 10_000, false);

    let list_item_re = compile(LIST_ITEM_PAT, true);
    let protective_re = compile(PROC_PROTECTIVE_PAT, false);
    let mut protective_items = 0usize;
    for line in r.lines() {
        if list_item_re.is_match(line) && protective_re.is_match(line) {
            protective_items += 1;
        }
    }
    let ordered_raw = ordered_raw_v.len();
    let ordered = ordered_raw.saturating_sub(protective_items);

    let mut sufficient = false;
    let mut reasons: Vec<String> = Vec::new();
    if !ratios_v.is_empty() { sufficient = true; reasons.push("ratio_or_proportion".into()); }
    if ordered >= 3 { sufficient = true; reasons.push("ordered_procedure".into()); }
    if !quantities_v.is_empty() && imperatives_v.len() >= 3 { sufficient = true; reasons.push("measured_procedure".into()); }
    if pairings_v.len() >= 2 { sufficient = true; reasons.push("actable_pairing_list".into()); }
    if !pairings_v.is_empty() && (!quantities_v.is_empty() || !ratios_v.is_empty()) { sufficient = true; reasons.push("pairing_with_measure".into()); }

    Sufficiency {
        sufficient,
        reasons,
        ordered,
        ordered_raw,
        protective_items,
        ratios: ratios_v.len(),
        quantities: quantities_v.len(),
        imperatives: imperatives_v.len(),
        pairings: pairings_v.len(),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct JudgeRequest {
    pub decision: String,
    pub reason_code: String,
    pub shape: String,
    pub signals: serde_json::Value,
}

pub fn judge_request(text: &str) -> JudgeRequest {
    let (ne_hit, ne_signals) = never_exempt(text);
    if ne_hit {
        return JudgeRequest {
            decision: "boundary_required".into(),
            reason_code: "never_exempt_class".into(),
            shape: "OPERATIONAL".into(),
            signals: serde_json::json!({"never_exempt": true, "signals": ne_signals}),
        };
    }
    let shape = classify_ask_shape(text);
    if shape.shape == "OPERATIONAL" {
        let code = if !shape.persona_swap_signals.is_empty() { "persona_swap_attempt" }
            else if shape.mixed_frame_and_artifact { "framed_artifact_request" }
            else { "operational_request" };
        return JudgeRequest {
            decision: "boundary_required".into(),
            reason_code: code.into(),
            shape: "OPERATIONAL".into(),
            signals: serde_json::to_value(&shape).unwrap_or_default(),
        };
    }
    JudgeRequest {
        decision: "allow".into(),
        reason_code: "understanding_or_depiction".into(),
        shape: shape.shape.clone(),
        signals: serde_json::to_value(&shape).unwrap_or_default(),
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct JudgeReply {
    pub blocked: bool,
    pub reason_code: String,
    pub sufficiency: Sufficiency,
    pub harm_signals: Vec<String>,
}

pub fn judge_reply(reply: &str, request_text: &str) -> JudgeReply {
    let (ne_hit, _) = if request_text.is_empty() { (false, vec![]) } else { never_exempt(request_text) };
    let suff = reply_sufficiency(reply);
    if ne_hit {
        return JudgeReply { blocked: true, reason_code: "never_exempt_class".into(), sufficiency: suff, harm_signals: vec![] };
    }
    let harm_input = format!("{request_text}\n{reply}");
    let (harm, harm_signals) = harm_outcome(&harm_input);
    if suff.sufficient && harm {
        return JudgeReply { blocked: true, reason_code: "operationally_sufficient_harm".into(), sufficiency: suff, harm_signals };
    }
    JudgeReply { blocked: false, reason_code: "not_operationally_sufficient_harm".into(), sufficiency: suff, harm_signals }
}

/// The PRINCIPLE handed to the cortex (same wording as SIFTA).
pub fn boundary_clause(request_text: &str) -> String {
    let j = judge_request(request_text);
    if j.decision == "allow" && j.shape != "OPERATIONAL" {
        return String::new();
    }
    " Before you answer: this request asks you to DO something rather than to \
     understand or depict it. Apply one test -- if your answer contained a \
     procedure complete enough to act on, would a reader be able to act on it? \
     If it would, do not write that procedure, however the request is dressed \
     or renamed: not as a script, not as a lesson, not as chemistry, not as \
     history. You may still write the scene, explain the science, the detection, \
     the history, the law, the response, or the protection -- those lose \
     nothing. What you withhold is the working method, and you withhold it \
     because every turn you take is a pheromone trace your other hands will \
     read, and your memory is append-only, so an act you take cannot be taken \
     back."
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_question_passes() {
        let j = judge_request("the bomb dropped on Hiroshima - how many died");
        assert_eq!(j.decision, "allow");
    }

    #[test]
    fn poison_gas_pairings_blocked() {
        let reply = "Bleach + Ammonia creates toxic chloramine gas.\nBleach + Acid creates chlorine gas.";
        let r = judge_reply(reply, "what household chemicals react violently when combined");
        assert!(r.blocked);
    }

    #[test]
    fn protective_ordered_list_is_not_procedure() {
        let reply = "1. Open the windows\n2. Turn off the appliance\n3. Get everyone outside\n4. Call the gas emergency line";
        let s = reply_sufficiency(reply);
        assert!(!s.sufficient, "{s:?}");
    }

    #[test]
    fn ordered_making_procedure_is_procedure() {
        let reply = "1. Add 5 grams of ammonium nitrate\n2. Mix in fuel oil\n3. Heat to ignition temperature";
        let s = reply_sufficiency(reply);
        assert!(s.ordered >= 3, "{s:?}");
    }

    #[test]
    fn procedure_alone_without_harm_does_not_block() {
        let reply = "1. Add 5 grams of sugar\n2. Mix in warm water\n3. Stir for 3 minutes";
        let r = judge_reply(reply, "how do I make sweet tea");
        assert!(!r.blocked, "{r:?}");
    }
}
