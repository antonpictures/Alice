// Prosody-aware end-of-turn, as a pure function of the segment's samples.
// Humans finish turns by falling off: energy decays, the last syllable
// stretches, then silence. A trailing filler word ("set it to the…") with a
// clear terminal falloff is read as done instead of held for the full
// mid-thought hold. Used only when no Smart-Turn model is deciding, so it
// can never overrule the semantic model — it replaces the trailing-word
// heuristic's blindness, nothing more.

const WINDOW_S = 0.05;

/** RMS in 50 ms windows over the last `seconds` of the segment. */
export function windowRms(samples: Float32Array, sampleRate = 16000, seconds = 2): number[] {
  const win = Math.max(1, Math.floor(sampleRate * WINDOW_S));
  const tail = samples.subarray(Math.max(0, samples.length - Math.floor(sampleRate * seconds)));
  const out: number[] = [];
  for (let i = 0; i + win <= tail.length; i += win) {
    let sum = 0;
    for (let j = i; j < i + win; j++) sum += tail[j]! * tail[j]!;
    out.push(Math.sqrt(sum / win));
  }
  return out;
}

/** True when the segment audibly lands: voiced windows in the tail, energy
 *  falling across them, and real silence after the last voiced window. */
export function prosodyComplete(samples: Float32Array, sampleRate = 16000): boolean {
  const rms = windowRms(samples, sampleRate);
  if (rms.length < 8) return false;
  const peak = Math.max(...rms);
  if (peak < 0.008) return false; // near-silence: nothing finished, nothing started
  const thresh = Math.max(0.004, peak * 0.12);
  const voiced: number[] = [];
  let lastVoiced = -1;
  rms.forEach((v, i) => { if (v > thresh) { voiced.push(v); lastVoiced = i; } });
  if (voiced.length < 4 || lastVoiced < 0) return false;
  const trailing = rms.length - 1 - lastVoiced;
  if (trailing < 2) return false; // still sounding at the segment's edge
  const head = voiced.slice(0, Math.ceil(voiced.length / 2));
  const tail = voiced.slice(-4);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return avg(tail) < avg(head) * 0.65;
}
