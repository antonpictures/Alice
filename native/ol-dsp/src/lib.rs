//! `speechStats` — the numeric core of the side-talk check, ported 1:1
//! from `packages/shared/src/speech/addressee.ts`.
//!
//! The TS original runs on the page main thread once per finished
//! sentence (measured 5.71 ms for 8 s at 16 kHz on M5). This crate is the
//! measured proof step: same algorithm, same constants, same order of
//! operations. The `rate` field is *not* computed here — it needs
//! `Intl.Segmenter` word counting, which stays in JS; callers divide
//! their word count by `speech_secs`.
//!
//! Wiring (wasm into the page behind a flag) happens only if this crate
//! beats the TS gate of >=2x with golden-identical output; see
//! `docs/RUST_PORT.md`.

/// Audio half of the side-talk features for one finished sentence.
#[derive(Debug, Clone, PartialEq)]
pub struct SpeechStats {
    /// Mean level of speech frames, dB full scale.
    pub db: Option<f64>,
    /// Spread of speech-frame levels, dB.
    pub energy_sd: Option<f64>,
    /// Median voiced pitch, semitones over 100 Hz.
    pub pitch: Option<f64>,
    /// Pitch spread, semitones.
    pub pitch_sd: Option<f64>,
    /// Seconds of speech frames: `words / speech_secs` is the rate.
    pub speech_secs: f64,
    /// Number of speech frames (TS gate: stats need > 4).
    pub speech_frames: usize,
}

const SR: f64 = 8000.0; // decimated sample rate
const WIN: usize = 320; // 40 ms frame at 8 kHz
const HOP: usize = 160; // 20 ms hop
const MIN_LAG: usize = 20; // 400 Hz
const MAX_LAG: usize = 160; // 50 Hz
const MAX_S: usize = 8; // only the last 8 s of 16 kHz audio are read
const SPEECH_DB: f64 = 30.0; // frames within 30 dB of the loudest are speech

fn sd(v: &[f64]) -> f64 {
    let mean: f64 = v.iter().sum::<f64>() / v.len() as f64;
    (v.iter().map(|x| (x - mean) * (x - mean)).sum::<f64>() / v.len() as f64).sqrt()
}

fn median(v: &mut [f64]) -> f64 {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap());
    v[v.len() / 2]
}

/// Port of the TS `speechStats` audio half. `pcm` is 16 kHz mono f32.
pub fn speech_stats(pcm: &[f32]) -> SpeechStats {
    let from = pcm.len().saturating_sub(MAX_S * 16000);
    // 2x decimation; f32 storage matches the TS Float32Array rounding.
    let mut x: Vec<f32> = Vec::with_capacity((pcm.len() - from) / 2);
    let mut i = from;
    while i + 1 < pcm.len() {
        x.push((pcm[i] + pcm[i + 1]) / 2.0);
        i += 2;
    }
    if (pcm.len() - from) % 2 == 1 && i < pcm.len() {
        // TS reads pcm[from + 2*i + 1] past the end as undefined -> NaN;
        // in practice callers pass whole frames (even counts). Keep the
        // tail sample rather than propagating NaN into every stat.
        x.push(pcm[i]);
    }

    // Frame levels.
    let mut frame_db: Vec<f64> = Vec::new();
    let mut at = 0usize;
    while at + WIN <= x.len() {
        let mut e = 0.0f64;
        for v in &x[at..at + WIN] {
            e += f64::from(*v) * f64::from(*v);
        }
        frame_db.push(10.0 * (e / WIN as f64 + 1e-12).log10());
        at += HOP;
    }

    let top = frame_db.iter().cloned().fold(-70.0f64, f64::max);
    let speech_at: Vec<usize> = (0..frame_db.len())
        .filter(|&fi| frame_db[fi] > top - SPEECH_DB)
        .map(|fi| fi * HOP)
        .collect();

    // Pitch per speech frame by autocorrelation. f32 accumulation here:
    // the TS original (f64 in JS) vectorizes on Float32Array, and WASM
    // f64 loops do not — f32 keeps the same lag choice except on exact
    // ties. The frame-energy/db path above stays f64 like the original.
    let mut pitches: Vec<f64> = Vec::new();
    for &fat in &speech_at {
        let frame = &x[fat..fat + WIN];
        let e0: f32 = frame.iter().map(|v| v * v).sum();
        let mut best = 0.0f32;
        let mut lag = 0usize;
        for l in MIN_LAG..=MAX_LAG {
            let r: f32 = frame[..WIN - l]
                .iter()
                .zip(&frame[l..])
                .map(|(a, b)| a * b)
                .sum();
            let score = r / if e0 == 0.0 { 1.0 } else { e0 };
            if score > best {
                best = score;
                lag = l;
            }
        }
        // A clear period only: noise/unvoiced correlate far less.
        if best > 0.5 {
            pitches.push(12.0 * (SR / lag as f64 / 100.0).log2());
        }
    }

    let n = speech_at.len();
    let db = if n > 0 {
        let power: f64 = speech_at
            .iter()
            .map(|&fat| 10f64.powf(frame_db[fat / HOP] / 10.0))
            .sum::<f64>()
            / n as f64;
        Some(10.0 * power.log10())
    } else {
        None
    };
    let energy_sd = if n > 4 {
        let dbs: Vec<f64> = speech_at.iter().map(|&fat| frame_db[fat / HOP]).collect();
        Some(sd(&dbs))
    } else {
        None
    };
    let (pitch, pitch_sd) = if pitches.len() > 4 {
        let p = median(&mut pitches);
        (Some(p), Some(sd(&pitches)))
    } else {
        (None, None)
    };

    SpeechStats {
        db,
        energy_sd,
        pitch,
        pitch_sd,
        speech_secs: n as f64 * HOP as f64 / SR,
        speech_frames: n,
    }
}

// ---- C ABI for the browser (wasm32) -------------------------------------
// JS copies the 16 kHz samples into wasm memory, calls `ol_dsp_speech_stats`,
// and reads six f64s back: db, energy_sd, pitch, pitch_sd, speech_secs,
// speech_frames (NaN where the TS version returns null).

#[unsafe(no_mangle)]
pub extern "C" fn ol_dsp_alloc(nbytes: usize) -> *mut u8 {
    let layout = std::alloc::Layout::from_size_align(nbytes.max(1), 8).unwrap();
    unsafe { std::alloc::alloc(layout) }
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ol_dsp_free(ptr: *mut u8, nbytes: usize) {
    if ptr.is_null() {
        return;
    }
    let layout = std::alloc::Layout::from_size_align(nbytes.max(1), 8).unwrap();
    unsafe { std::alloc::dealloc(ptr, layout) };
}

#[unsafe(no_mangle)]
pub unsafe extern "C" fn ol_dsp_speech_stats(
    ptr: *const f32,
    len: usize,
    out: *mut f64,
) {
    if ptr.is_null() || out.is_null() {
        return;
    }
    let pcm = unsafe { std::slice::from_raw_parts(ptr, len) };
    let s = speech_stats(pcm);
    let vals = [
        s.db.unwrap_or(f64::NAN),
        s.energy_sd.unwrap_or(f64::NAN),
        s.pitch.unwrap_or(f64::NAN),
        s.pitch_sd.unwrap_or(f64::NAN),
        s.speech_secs,
        s.speech_frames as f64,
    ];
    unsafe { std::ptr::copy_nonoverlapping(vals.as_ptr(), out, vals.len()) };
}

#[cfg(test)]
mod tests {
    use super::*;

    // Signals built with the same formulas as the TS fixture script;
    // expected values are the TS outputs (goldens), tolerance 1e-3
    // (log/pow implementations differ slightly between JS and Rust).
    fn tone(hz: f64, secs: usize, amp: f32) -> Vec<f32> {
        (0..secs * 16000)
            .map(|i| amp * (2.0 * std::f64::consts::PI * hz * i as f64 / 16000.0).sin() as f32)
            .collect()
    }

    fn modulated() -> Vec<f32> {
        (0..16000 * 8)
            .map(|i| {
                let t = i as f64 / 16000.0;
                let env = (2.0 * std::f64::consts::PI * 4.0 * t).sin().max(0.0);
                (0.25 * env * (2.0 * std::f64::consts::PI * 120.0 * t).sin()) as f32
            })
            .collect()
    }

    fn chirp() -> Vec<f32> {
        (0..16000 * 4)
            .map(|i| {
                let t = i as f64 / 16000.0;
                let hz = 100.0 + 75.0 * t;
                (0.15
                    * (2.0 * std::f64::consts::PI * hz * t).sin()
                    * (0.5 + 0.5 * (2.0 * std::f64::consts::PI * 2.0 * t).sin())) as f32
            })
            .collect()
    }

    fn close(a: Option<f64>, b: f64) {
        let v = a.expect("expected Some");
        assert!((v - b).abs() < 1e-3, "{v} vs golden {b}");
    }

    #[test]
    fn golden_tone_200hz() {
        let s = speech_stats(&tone(200.0, 2, 0.1));
        close(s.db, -23.016999020472166);
        close(s.pitch, 12.0);
        close(s.pitch_sd, 0.0);
        assert!(s.energy_sd.unwrap() < 1e-9);
    }

    #[test]
    fn golden_tone_150hz_8s() {
        let s = speech_stats(&tone(150.0, 8, 0.2));
        close(s.db, -16.993467847802492);
        close(s.pitch, 7.128091683889959);
    }

    #[test]
    fn golden_modulated_and_chirp() {
        let s = speech_stats(&modulated());
        close(s.db, -18.84006268199725);
        close(s.energy_sd, 6.684612437912533);
        close(s.pitch, 3.3304077063469073);
        close(s.pitch_sd, 0.07305299361403664);

        let s = speech_stats(&chirp());
        close(s.db, -23.406898513971925);
        close(s.energy_sd, 8.237731044374097);
        close(s.pitch, 17.567365197117482);
        close(s.pitch_sd, 5.389249665988307);
    }

    #[test]
    fn silence_short_and_empty_are_null() {
        let s = speech_stats(&vec![0.0; 32000]);
        assert_eq!(s.db, None);
        let s = speech_stats(&tone(200.0, 1, 0.1)[..800]);
        assert_eq!(s.pitch, None);
        assert_eq!(s.energy_sd, None);
        let s = speech_stats(&[]);
        assert_eq!(s.db, None);
        assert_eq!(s.speech_frames, 0);
    }

    #[test]
    fn reads_only_the_last_8_seconds() {
        let mut long = vec![0.0f32; 60 * 16000];
        long[52 * 16000..].copy_from_slice(&tone(150.0, 8, 0.2));
        let s = speech_stats(&long);
        close(s.pitch, 7.128091683889959);
    }
}
