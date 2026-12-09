//! Bench: same 8 s modulated signal as the TS measurement
//! (120 Hz voiced, 4 Hz syllable envelope, 16 kHz mono).
//! TS reference on this machine: 5.71 ms/call (20 runs, warm).

use std::time::Instant;

fn modulated() -> Vec<f32> {
    (0..16000 * 8)
        .map(|i| {
            let t = i as f64 / 16000.0;
            let env = (2.0 * std::f64::consts::PI * 4.0 * t).sin().max(0.0);
            (0.25 * env * (2.0 * std::f64::consts::PI * 120.0 * t).sin()) as f32
        })
        .collect()
}

fn main() {
    let pcm = modulated();
    for _ in 0..3 {
        std::hint::black_box(ol_dsp::speech_stats(&pcm));
    }
    let runs = 20;
    let t0 = Instant::now();
    for _ in 0..runs {
        std::hint::black_box(ol_dsp::speech_stats(&pcm));
    }
    let ms = t0.elapsed().as_secs_f64() * 1000.0 / runs as f64;
    println!("Rust speech_stats 8s: avg ms = {ms:.2}  ({runs} runs, warm)");
}
