// Tempo coupling: partners subconsciously match each other's rate and pause
// patience. These pure functions turn the owner's last few turns into two
// small nudges — voice speed within ±8%, and VAD redemption within ±25% —
// clamped so they can never sound wrong, only attuned.

export interface TempoSample { words: number; voicedMs: number }

/** Words/sec over the recent turns, or null with too little signal. */
export function wordsPerSecond(samples: readonly TempoSample[]): number | null {
  let words = 0, voiced = 0;
  for (const s of samples.slice(-5)) {
    if (s.voicedMs < 400 || s.words < 1) continue;
    words += s.words;
    voiced += s.voicedMs;
  }
  return voiced > 0 ? words / (voiced / 1000) : null;
}

/** Speed factor in [0.92, 1.08]: a brisk owner gets a brisker voice, a slow
 *  breathy one a calmer voice. Casual speech sits near 2.5 w/s. */
export function tempoFactor(samples: readonly TempoSample[]): number {
  const wps = wordsPerSecond(samples);
  if (wps === null) return 1;
  const f = 1 + (wps - 2.5) * 0.045;
  return Math.max(0.92, Math.min(1.08, f));
}

/** Redemption (trailing-silence) scale in [0.8, 1.25]: fast talkers get
 *  snappier turn ends, slow talkers more room to breathe mid-thought. */
export function redemptionScale(samples: readonly TempoSample[]): number {
  const wps = wordsPerSecond(samples);
  if (wps === null) return 1;
  const f = 1 - (wps - 2.5) * 0.07;
  return Math.max(0.8, Math.min(1.25, f));
}
