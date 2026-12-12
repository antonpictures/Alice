//! Frame-level analysis of rendered speech, and the comparison of a reply
//! rendered chunk by chunk (as the app speaks it) against the same reply
//! rendered in one go. Ported from `tools/voice-regress/src/analyze.ts`;
//! `SILENCE` is `packages/shared/src/speech/trim.ts`'s -50 dBFS floor.

pub const HOP_S: f64 = 0.01; // 10 ms hop: 100 frames per second
const FRAME_S: f64 = 0.04; // 40 ms window
const WIN_FRAMES: usize = 4; // FRAME_S / HOP_S
const F0_MIN: f64 = 60.0;
const F0_MAX: f64 = 400.0;
// Autocorrelation peak over its zero-lag value: above this a frame is voiced.
const VOICED_ACF: f64 = 0.45;
// Frame level relative to the loudest 5% of frames, below which a frame is
// silence (0.05 = -26 dB) or too quiet to trust its pitch (0.1 = -20 dB).
const ACTIVE_REL: f64 = 0.05;
const VOICED_REL: f64 = 0.1;
const EDGE_FRAMES: usize = 50; // the 0.5 s of speech either side of a join
const HEAD_FRAMES: usize = 60; // a chunk's first 0.6 s of speech
const SNAP_FRAMES: usize = 60; // a one-go boundary is searched +-0.6 s around its estimate
const SILENCE: f64 = 0.0031622776601683795; // 10^(-50/20), trim.ts

pub struct Track {
    pub rms: Vec<f64>,
    pub f0: Vec<f64>,
    pub active: Vec<u8>,
}

/// In-place radix-2 FFT, `re.len()` a power of two. O(n log n).
fn fft(re: &mut [f64], im: &mut [f64]) {
    let n = re.len();
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2usize;
    while len <= n {
        let ang = (-2.0 * std::f64::consts::PI) / len as f64;
        let (wr, wi) = (ang.cos(), ang.sin());
        let mut i = 0;
        while i < n {
            let (mut cr, mut ci) = (1.0f64, 0.0f64);
            for k in 0..len / 2 {
                let a = i + k;
                let b = i + k + len / 2;
                let tr = re[b] * cr - im[b] * ci;
                let ti = re[b] * ci + im[b] * cr;
                re[b] = re[a] - tr;
                im[b] = im[a] - ti;
                re[a] += tr;
                im[a] += ti;
                let next = cr * wr - ci * wi;
                ci = cr * wi + ci * wr;
                cr = next;
            }
            i += len;
        }
        len <<= 1;
    }
}

pub fn percentile(xs: &[f64], p: f64) -> f64 {
    if xs.is_empty() {
        return 0.0;
    }
    let mut s: Vec<f64> = xs.to_vec();
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    s[usize::min(s.len() - 1, (p * s.len() as f64).floor() as usize)]
}

/// Median of the finite values; NaN when there are none.
pub fn median(xs: &[f64]) -> f64 {
    let mut s: Vec<f64> = xs.iter().copied().filter(|v| v.is_finite()).collect();
    if s.is_empty() {
        return f64::NAN;
    }
    s.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let n = s.len();
    if n % 2 == 1 {
        s[n / 2]
    } else {
        (s[n / 2 - 1] + s[n / 2]) / 2.0
    }
}

pub fn semitones(a: f64, b: f64) -> f64 {
    12.0 * (a / b).log2()
}

pub fn db(power: f64) -> f64 {
    10.0 * (power + 1e-18).log10()
}

/// Per 10 ms frame: RMS, F0 in Hz (NaN when unvoiced) and speech activity.
/// F0 is the autocorrelation peak between 60 and 400 Hz, the autocorrelation
/// taken from the frame's power spectrum band-limited to 50-1000 Hz (the
/// bandpass and the autocorrelation in one FFT pair), refined by a parabola
/// through the peak. O(frames x N log N), N the FFT size (2048 at 24 kHz).
pub fn track(x: &[f32], sr: u32) -> Track {
    let sr = sr as f64;
    let win = (FRAME_S * sr).round() as usize;
    let hop = (HOP_S * sr).round() as usize;
    let frames = if x.len() >= win && hop > 0 { (x.len() - win) / hop + 1 } else { 0 };
    let mut n = 1usize;
    while n < 2 * win {
        n <<= 1;
    }
    let hann: Vec<f64> = (0..win)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (win - 1) as f64).cos())
        .collect();
    let lo = (sr / F0_MAX).floor() as usize;
    let hi = (sr / F0_MIN).ceil() as usize;
    let bin_lo = (50.0 * n as f64 / sr).floor() as usize;
    let bin_hi = (1000.0 * n as f64 / sr).ceil() as usize;
    let mut rms = vec![0.0f64; frames];
    let mut f0 = vec![f64::NAN; frames];
    let mut acf0 = vec![0.0f64; frames];
    let mut peak = vec![0.0f64; frames];
    let mut lag = vec![0.0f64; frames];
    let mut re = vec![0.0f64; n];
    let mut im = vec![0.0f64; n];
    for f in 0..frames {
        re.iter_mut().for_each(|v| *v = 0.0);
        im.iter_mut().for_each(|v| *v = 0.0);
        let mut sum = 0.0f64;
        for i in 0..win {
            let v = x[f * hop + i] as f64;
            sum += v * v;
            re[i] = v * hann[i];
        }
        rms[f] = (sum / win as f64).sqrt();
        fft(&mut re, &mut im);
        for k in 0..n {
            let bin = usize::min(k, n - k);
            re[k] = if bin >= bin_lo && bin <= bin_hi { re[k] * re[k] + im[k] * im[k] } else { 0.0 };
            im[k] = 0.0;
        }
        fft(&mut re, &mut im); // the power spectrum is real and even, so a forward FFT is its inverse up to 1/n
        acf0[f] = re[0];
        let mut k = lo;
        for j in lo + 1..=hi {
            if re[j] > re[k] {
                k = j;
            }
        }
        let (a, b, c) = (re[k - 1], re[k], re[k + 1]);
        let d = a - 2.0 * b + c;
        peak[f] = b;
        lag[f] = if d < 0.0 { k as f64 + (0.5 * (a - c)) / d } else { k as f64 };
    }
    let loud = percentile(&rms, 0.95);
    let mut active = vec![0u8; frames];
    for f in 0..frames {
        active[f] = if rms[f] > ACTIVE_REL * loud { 1 } else { 0 };
        if acf0[f] > 0.0 && peak[f] > VOICED_ACF * acf0[f] && rms[f] > VOICED_REL * loud {
            f0[f] = sr / lag[f];
        }
    }
    Track { rms, f0, active }
}

/// The first and last+1 active frame in [a, b); [a, a) when none is.
pub fn speech(t: &Track, a: usize, b: usize) -> (usize, usize) {
    let (mut s, mut e) = (a, b.min(t.active.len()));
    while s < e && t.active[s] == 0 {
        s += 1;
    }
    while e > s && t.active[e - 1] == 0 {
        e -= 1;
    }
    if s < e {
        (s, e)
    } else {
        (a, a)
    }
}

pub struct Edge {
    pub f0: f64,
    pub db: f64,
}

/// Median F0 and mean power (dB) of the EDGE_FRAMES active frames just before
/// (or from) frame `at`.
pub fn edge(t: &Track, at: usize, before: bool) -> Edge {
    let mut idx: Vec<usize> = Vec::new();
    if before {
        let mut f = at;
        while f > 0 && idx.len() < EDGE_FRAMES {
            f -= 1;
            if t.active[f] != 0 {
                idx.push(f);
            }
        }
    } else {
        let mut f = at;
        while f < t.active.len() && idx.len() < EDGE_FRAMES {
            if t.active[f] != 0 {
                idx.push(f);
            }
            f += 1;
        }
    }
    let f0s: Vec<f64> = idx.iter().map(|&f| t.f0[f]).collect();
    let power: f64 = idx.iter().map(|&f| t.rms[f] * t.rms[f]).sum::<f64>() / (idx.len().max(1) as f64);
    Edge { f0: median(&f0s), db: db(power) }
}

/// Seconds of the silent run that frame `at` sits in (0 inside speech).
pub fn pause_at(t: &Track, at: usize) -> f64 {
    let (mut a, mut b) = (at, at);
    while a > 0 && t.active[a - 1] == 0 {
        a -= 1;
    }
    while b < t.active.len() && t.active[b] == 0 {
        b += 1;
    }
    (b - a) as f64 * HOP_S
}

/// Where a boundary estimated at frame `at` really is: the middle of the
/// longest silent run within +-SNAP_FRAMES, or the quietest frame when there
/// is no run of 3 frames. O(SNAP_FRAMES).
pub fn snap(t: &Track, at: usize) -> usize {
    let lo = (at.saturating_sub(SNAP_FRAMES)).max(1);
    let hi = (at + SNAP_FRAMES).min(t.active.len().saturating_sub(1));
    let (mut best, mut best_at, mut run, mut quiet) = (0usize, at, 0usize, at);
    let mut f = lo;
    while f < hi {
        if t.active[f] != 0 {
            run = 0;
        } else {
            run += 1;
            if run > best {
                best = run;
                best_at = f - run / 2;
            }
        }
        if t.rms[f] < t.rms[quiet] {
            quiet = f;
        }
        f += 1;
    }
    if best >= 3 {
        best_at
    } else {
        quiet
    }
}

/// Seconds before the first and after the last sample above the app's
/// -50 dBFS silence floor (pcm.ts). O(n).
pub fn lead_tail(x: &[f32], sr: u32) -> (f64, f64) {
    let (mut a, mut b) = (0usize, x.len());
    while a < b && x[a].abs() < SILENCE as f32 {
        a += 1;
    }
    while b > a && x[b - 1].abs() < SILENCE as f32 {
        b -= 1;
    }
    (a as f64 / sr as f64, (x.len() - b) as f64 / sr as f64)
}

#[derive(Clone, Copy)]
pub struct Join {
    pub f0_step: f64,
    pub ref_f0_step: f64,
    pub pause: f64,
    pub ref_pause: f64,
    pub loud_step: f64,
    pub ref_loud_step: f64,
}

pub struct ReplyMetrics {
    pub joins: Vec<Join>,
    /// Per chunk: |semitones| between its first 0.6 s of speech and the same words in the one-go render.
    pub head_dev: Vec<f64>,
    pub lead: f64,
    pub tail: f64,
    pub duration_ratio: f64,
    pub nan: usize,
    pub clipped: usize,
    pub empty_chunks: usize,
}

/// A reply rendered as `chunks` played back to back, against its one-go
/// render `ref`. A join's place in the one-go render is estimated from the
/// share of speech before it, then snapped to the pause there. O(frames).
pub fn compare_reply(chunks: &[Vec<f32>], ref_: &[f32], sr: u32) -> ReplyMetrics {
    let hop = (HOP_S * sr as f64).round() as usize;
    let gap = WIN_FRAMES * hop;
    let all_len: usize = chunks.iter().map(|c| c.len()).sum();
    let spaced_len = all_len + gap * chunks.len().saturating_sub(1);
    let mut all = vec![0.0f32; all_len];
    let mut spaced = vec![0.0f32; spaced_len];
    let mut starts: Vec<usize> = Vec::new();
    let (mut off, mut nan, mut clipped, mut empty_chunks) = (0usize, 0usize, 0usize, 0usize);
    for (i, c) in chunks.iter().enumerate() {
        starts.push(((off + i * gap) as f64 / (HOP_S * sr as f64)).round() as usize);
        for &v in c.iter() {
            if v.is_nan() {
                nan += 1;
            } else if v.abs() > 1.0 {
                clipped += 1;
            }
        }
        if lead_tail(c, sr).0 * sr as f64 >= c.len() as f64 {
            empty_chunks += 1;
        }
        all[off..off + c.len()].copy_from_slice(c);
        spaced[off + i * gap..off + i * gap + c.len()].copy_from_slice(c);
        off += c.len();
    }
    let t = track(&spaced, sr);
    let r = track(ref_, sr);
    starts.push(t.active.len() + WIN_FRAMES - 1);
    // A chunk's frames stop short of any window that reaches into the next one.
    let spans: Vec<(usize, usize)> = (0..chunks.len())
        .map(|i| speech(&t, starts[i], starts[i + 1] + 1 - WIN_FRAMES))
        .collect();
    let voiced: Vec<usize> = spans.iter().map(|&(s, e)| e - s).collect();
    let total: usize = voiced.iter().sum::<usize>().max(1);
    let (rs, re) = speech(&r, 0, r.active.len());
    let mut bounds: Vec<usize> = vec![rs];
    let mut cum = 0usize;
    for i in 1..spans.len() {
        cum += voiced[i - 1];
        bounds.push(snap(&r, (rs as f64 + (cum as f64 / total as f64) * (re - rs) as f64).round() as usize));
    }
    let mut joins: Vec<Join> = Vec::new();
    let mut head_dev: Vec<f64> = Vec::new();
    for i in 0..spans.len() {
        let s = spans[i].0;
        let rb = bounds[i];
        let r_start = speech(&r, rb, re).0;
        let t_head: Vec<f64> = t.f0.iter().skip(s).take(HEAD_FRAMES).copied().collect();
        let r_head: Vec<f64> = r.f0.iter().skip(r_start).take(HEAD_FRAMES).copied().collect();
        head_dev.push(semitones(median(&t_head), median(&r_head)).abs());
        if i == 0 {
            continue;
        }
        let prev_end = spans[i - 1].1;
        let (pb, pa, qb, qa) = (edge(&t, prev_end, true), edge(&t, s, false), edge(&r, rb, true), edge(&r, rb, false));
        joins.push(Join {
            f0_step: semitones(pa.f0, pb.f0),
            ref_f0_step: semitones(qa.f0, qb.f0),
            pause: ((s as i64 - prev_end as i64 - WIN_FRAMES as i64) as f64 * HOP_S).max(0.0),
            ref_pause: pause_at(&r, rb),
            loud_step: pa.db - pb.db,
            ref_loud_step: qa.db - qb.db,
        });
    }
    let (lead, tail) = lead_tail(&all, sr);
    ReplyMetrics {
        joins,
        head_dev,
        lead,
        tail,
        duration_ratio: all_len as f64 / (ref_.len().max(1) as f64),
        nan,
        clipped,
        empty_chunks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SR: u32 = 24000;

    /// `hz` tone (with two harmonics, like a voice) for `s` seconds at `amp`; hz 0 is silence.
    fn tone(hz: f64, s: f64, amp: f64) -> Vec<f32> {
        tone_amp(hz, s, amp)
    }
    fn tone_amp(hz: f64, s: f64, amp: f64) -> Vec<f32> {
        let n = (s * SR as f64).round() as usize;
        let mut x = vec![0.0f32; n];
        if hz != 0.0 {
            for i in 0..n {
                let t = 2.0 * std::f64::consts::PI * hz * i as f64 / SR as f64;
                x[i] = (amp * (t.sin() + 0.5 * (2.0 * t).sin() + 0.25 * (3.0 * t).sin()) / 1.75) as f32;
            }
        }
        x
    }
    fn cat(parts: &[Vec<f32>]) -> Vec<f32> {
        parts.iter().flatten().copied().collect()
    }

    #[test]
    fn finds_f0_of_voice_like_tones() {
        for hz in [90.0, 150.0, 220.0, 330.0] {
            let f0 = median(&track(&tone(hz, 1.0, 0.3), SR).f0);
            assert!(semitones(f0, hz).abs() < 1.0 / 3.0, "hz {hz} f0 {f0}");
        }
    }

    #[test]
    fn works_at_other_sample_rates() {
        for sr in [44100u32, 16000] {
            let x: Vec<f32> = (0..sr).map(|i| (0.3 * (2.0 * std::f64::consts::PI * 180.0 * i as f64 / sr as f64).sin()) as f32).collect();
            let f0 = median(&track(&x, sr).f0);
            assert!((f0 - 180.0).abs() < 2.0, "sr {sr} f0 {f0}");
        }
    }

    #[test]
    fn silence_and_noise_are_unvoiced() {
        let mut seed: u64 = 1;
        let noise: Vec<f32> = (0..SR)
            .map(|_| {
                seed = (seed * 1103515245 + 12345) % 2u64.pow(31);
                (seed as f64 / 2f64.powi(31) * 0.4 - 0.2) as f32
            })
            .collect();
        let t = track(&cat(&[tone(0.0, 0.5, 0.3), noise]), SR);
        let voiced = t.f0.iter().filter(|v| v.is_finite()).count();
        assert!(voiced < t.f0.len() * 5 / 100, "voiced {voiced}/{}", t.f0.len());
    }

    #[test]
    fn shorter_than_one_frame_is_empty() {
        assert_eq!(track(&vec![0.0f32; 100], SR).rms.len(), 0);
    }

    #[test]
    fn speech_pause_snap_and_edges() {
        let x = cat(&[
            tone(0.0, 0.3, 0.3),
            tone(200.0, 1.0, 0.3),
            tone(0.0, 0.4, 0.3),
            tone(250.0, 1.0, 0.075),
            tone(0.0, 0.2, 0.3),
        ]);
        let t = track(&x, SR);
        let (s, e) = speech(&t, 0, t.active.len());
        assert!((26..=31).contains(&s), "s {s}");
        assert!((266..=273).contains(&e), "e {e}");
        assert_eq!(pause_at(&t, 80), 0.0);
        assert!((pause_at(&t, 150) - 0.4).abs() < 0.05, "{}", pause_at(&t, 150));
        assert!((snap(&t, 110) as i64 - 150).abs() <= 3, "snap {}", snap(&t, 110));
        let before = edge(&t, 150, true);
        let after = edge(&t, 150, false);
        assert!((semitones(after.f0, before.f0) - 12.0 * (250.0f64 / 200.0).log2()).abs() < 0.05);
        assert!((after.db - before.db + 12.0).abs() < 0.05, "db step {}", after.db - before.db);
        let (lead, tail) = lead_tail(&x, SR);
        assert!((lead - 0.3).abs() < 0.005, "lead {lead}");
        assert!((tail - 0.2).abs() < 0.005, "tail {tail}");
        assert_eq!(lead_tail(&vec![0.0f32; 10], SR).0 * SR as f64, 10.0);
    }

    #[test]
    fn compare_reply_seamless_and_rough() {
        let a = tone(200.0, 1.0, 0.3);
        let b = tone(190.0, 1.0, 0.3);
        let ref_ = cat(&[tone(0.0, 0.05, 0.3), a.clone(), tone(0.0, 0.3, 0.3), b.clone(), tone(0.0, 0.1, 0.3)]);
        let m = compare_reply(
            &[
                cat(&[tone(0.0, 0.05, 0.3), a.clone(), tone(0.0, 0.15, 0.3)]),
                cat(&[tone(0.0, 0.15, 0.3), b.clone(), tone(0.0, 0.1, 0.3)]),
            ],
            &ref_,
            SR,
        );
        assert_eq!(m.joins.len(), 1);
        let j = m.joins[0];
        assert!((j.pause - j.ref_pause).abs() < 0.03, "pause {} vs {}", j.pause, j.ref_pause);
        assert!((j.f0_step - j.ref_f0_step).abs() < 0.2);
        assert!((j.loud_step - j.ref_loud_step).abs() < 0.5);
        assert!(m.head_dev.iter().cloned().fold(f64::NEG_INFINITY, f64::max) < 0.2);
        assert!((m.duration_ratio - 1.0).abs() < 0.005);
        assert_eq!(m.nan + m.clipped + m.empty_chunks, 0);

        // Pause before a chunk speaking from its first sample is kept; a hard join has none.
        let m2 = compare_reply(&[cat(&[a.clone(), tone(0.0, 0.3, 0.3)]), b.clone()], &ref_, SR);
        assert!((m2.joins[0].pause - m2.joins[0].ref_pause).abs() < 0.03);
        assert!(compare_reply(&[a.clone(), b.clone()], &ref_, SR).joins[0].pause < 0.02);

        // Long pause, pitch jump, loudness jump are flagged.
        let m3 = compare_reply(
            &[cat(&[a.clone(), tone(0.0, 0.6, 0.3)]), cat(&[tone(0.0, 0.5, 0.3), tone(240.0, 1.0, 0.9)])],
            &ref_,
            SR,
        );
        let j3 = m3.joins[0];
        assert!(j3.pause - j3.ref_pause > 0.7, "pause diff {}", j3.pause - j3.ref_pause);
        assert!((j3.f0_step - j3.ref_f0_step).abs() > 3.0);
        assert!(j3.loud_step - j3.ref_loud_step > 8.0, "loud {}", j3.loud_step - j3.ref_loud_step);
        assert!(m3.head_dev[1] > 3.0);

        // NaN, clipped and silent chunks are counted.
        let mut bad = tone(200.0, 0.5, 0.3);
        bad[10] = f32::NAN;
        bad[20] = 1.2;
        let m4 = compare_reply(&[bad, vec![0.0f32; 2400], Vec::new()], &ref_, SR);
        assert_eq!((m4.nan, m4.clipped, m4.empty_chunks), (1, 1, 2));
    }
}
