//! Pure measures over one eval run's timeline (ms, one clock).
//! Ported from `tools/converse/src/measure.ts`.

pub type Span = (f64, f64);

/// Nearest-rank percentile, as perf.ts. O(n log n).
pub fn pct(values: &[f64], p: f64) -> f64 {
    if values.is_empty() {
        return f64::NAN;
    }
    let mut a: Vec<f64> = values.to_vec();
    a.sort_by(|x, y| x.partial_cmp(y).unwrap_or(std::cmp::Ordering::Equal));
    let idx = ((p / 100.0) * a.len() as f64).floor() as usize;
    a[usize::min(a.len() - 1, idx)]
}

/// How long `a` sounds over any of `b`. Both sorted by start and each
/// non-overlapping within itself: one merge pass, O(|a| + |b|).
pub fn overlap_ms(a: &[Span], b: &[Span]) -> f64 {
    let (mut ms, mut i, mut j) = (0.0f64, 0usize, 0usize);
    while i < a.len() && j < b.len() {
        ms += (a[i].1.min(b[j].1) - a[i].0.max(b[j].0)).max(0.0);
        if a[i].1 < b[j].1 {
            i += 1;
        } else {
            j += 1;
        }
    }
    ms
}

/// The voiced spans of 16 kHz `pcm` starting at `t0`: 32 ms frames over
/// `floor` RMS, joined across gaps under `bridge_ms` (a word's own stops). O(n).
pub fn voiced_spans(pcm: &[f32], t0: f64, floor: f64, bridge_ms: f64) -> Vec<Span> {
    let mut out: Vec<Span> = Vec::new();
    let mut at = 0usize;
    while at + 512 <= pcm.len() {
        let mut s = 0.0f64;
        for k in at..at + 512 {
            let v = pcm[k] as f64;
            s += v * v;
        }
        at += 512;
        if (s / 512.0).sqrt() < floor {
            continue;
        }
        let start = t0 + (at - 512) as f64 / 16.0;
        let end = start + 32.0;
        match out.last_mut() {
            Some(last) if start - last.1 <= bridge_ms => last.1 = end,
            _ => out.push((start, end)),
        }
    }
    out
}

// The TS loop advances `at` before computing the span start from the frame's
// first sample: `a = t0 + at/16` with `at` the frame start. The Rust above
// subtracts the hop after advancing — same frame start.

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlap_in_one_pass() {
        assert_eq!(overlap_ms(&[(0.0, 100.0), (300.0, 400.0)], &[(50.0, 350.0)]), 100.0);
        assert_eq!(overlap_ms(&[(0.0, 10.0)], &[(10.0, 20.0)]), 0.0);
        assert_eq!(overlap_ms(&[], &[(0.0, 1.0)]), 0.0);
    }

    #[test]
    fn voiced_spans_bridge_short_stops() {
        let mut pcm = vec![0.0f32; 16000];
        for i in 0..3200 {
            pcm[i] = 0.2;
        }
        for i in 4800..6400 {
            pcm[i] = 0.2;
        }
        for i in 12800..14336 {
            pcm[i] = 0.2;
        }
        assert_eq!(voiced_spans(&pcm, 1000.0, 0.01, 150.0), vec![(1000.0, 1416.0), (1800.0, 1896.0)]);
    }

    #[test]
    fn nearest_rank_percentile() {
        assert_eq!(pct(&[5.0, 1.0, 3.0], 50.0), 3.0);
        assert_eq!(pct(&[1.0, 2.0, 3.0, 4.0], 95.0), 4.0);
    }
}
