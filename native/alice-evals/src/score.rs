//! The bake-off's text-side scores: word error rate over pre-normalized word
//! lists, and which AudioSet classes stand for each paralinguistic tag.
//! Ported from `tools/voice-regress/src/score.ts` minus `words()` — the
//! normalization (`toSpeech` from the web app) stays in the TS runner, which
//! passes word lists in.

/// Word-level Levenshtein distance over the reference's length. O(n x m) time, O(m) space.
pub fn wer_words(r: &[String], h: &[String]) -> f64 {
    if r.is_empty() {
        return if h.is_empty() { 0.0 } else { 1.0 };
    }
    let mut prev: Vec<usize> = (0..=h.len()).collect();
    for i in 1..=r.len() {
        let mut cur = vec![i];
        for j in 1..=h.len() {
            let cost = if r[i - 1] == h[j - 1] { 0 } else { 1 };
            cur.push((prev[j] + 1).min(cur[j - 1] + 1).min(prev[j - 1] + cost));
        }
        prev = cur;
    }
    *prev.last().unwrap() as f64 / r.len() as f64
}

/// The AudioSet (CED) classes whose probability says a tag was performed.
pub fn tag_classes(tag: &str) -> Option<&'static [&'static str]> {
    Some(match tag {
        "laugh" => &["Laughter", "Giggle", "Chuckle, chortle", "Belly laugh", "Snicker"],
        "chuckle" => &["Laughter", "Giggle", "Chuckle, chortle", "Snicker"],
        "sigh" => &["Sigh", "Breathing"],
        "gasp" => &["Gasp", "Breathing"],
        "cough" => &["Cough", "Throat clearing"],
        _ => return None,
    })
}

/// The best probability among `tag`'s classes in a tagger's output. O(events).
pub fn tag_prob(tag: &str, events: &[(String, f64)]) -> f64 {
    let Some(classes) = tag_classes(tag) else {
        return 0.0;
    };
    let mut best = 0.0f64;
    for (name, prob) in events {
        if classes.contains(&name.as_str()) && *prob > best {
            best = *prob;
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ws(s: &str) -> Vec<String> {
        s.split_whitespace().map(String::from).collect()
    }

    #[test]
    fn wer_counts_edits_over_reference_length() {
        // The TS `wer` normalizes both sides with toSpeech first; here the word
        // lists arrive normalized, so the same edit counts apply.
        assert_eq!(wer_words(&ws("one two three four"), &ws("one too three four")), 0.25);
        assert_eq!(wer_words(&ws("one two"), &ws("one two three")), 0.5);
        assert_eq!(wer_words(&ws("one two three four"), &ws("one three four")), 0.25);
        assert_eq!(wer_words(&[], &[]), 0.0);
        assert_eq!(wer_words(&[], &ws("hi")), 1.0);
        assert_eq!(wer_words(&ws("hi there"), &[]), 1.0);
    }

    #[test]
    fn tag_prob_takes_the_best_of_the_tag_classes() {
        let events: Vec<(String, f64)> = vec![
            ("Speech".into(), 0.9),
            ("Giggle".into(), 0.2),
            ("Laughter".into(), 0.6),
        ];
        assert_eq!(tag_prob("laugh", &events), 0.6);
        assert_eq!(tag_prob("cough", &events), 0.0);
        assert_eq!(tag_prob("unknown", &events), 0.0);
    }
}
