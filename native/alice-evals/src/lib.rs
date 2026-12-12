//! alice-evals — the pure compute cores of the dev eval tools, in Rust.
//!
//! Formerly TypeScript (`tools/voiceprint/src/metrics.ts`,
//! `tools/addressee/src/head.ts`, `tools/converse/src/measure.ts`,
//! `tools/voice-regress/src/analyze.ts` + `score.ts`). The algorithms are
//! ported line for line, quirks included, and the TypeScript unit tests are
//! ported alongside. The TS runners keep orchestration (model downloads,
//! worker embeddings, the app's own VoiceEngine/chunker) and spawn the
//! `alice-evals` binary per operation over JSON stdin/stdout.
//!
//! `tools/voiceprint/src/audio.ts` (room/mic augmentation) stays TypeScript:
//! its runner augments in-memory trials, including babble mixed from other
//! trials' samples, so a file-based port would rewrite the runner's inner
//! loop for 88 lines.

pub mod analyze;
pub mod head;
pub mod measure;
pub mod score;
pub mod vp_metrics;

/// Nearest-rank quantile shared by the metrics/head modules: the value at
/// index `min(n-1, floor(p*n))` of the ascending sort, NaN when empty.
pub fn quantile(values: &[f64], p: f64) -> f64 {
    if values.is_empty() {
        return f64::NAN;
    }
    let mut s: Vec<f64> = values.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    s[usize::min(s.len() - 1, (p * s.len() as f64).floor() as usize)]
}
