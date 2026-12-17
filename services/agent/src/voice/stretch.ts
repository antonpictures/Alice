// Pitch-preserving time-scaling for the clone engine, which has no speed
// control of its own: WSOLA (waveform-similarity overlap-add) finds, for each
// frame, the nearby segment that best continues the sound already written, so
// the voice keeps its pitch while it speaks faster (or slower).

const hann = (n: number): Float32Array => {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
};

/** `x` spoken `speed` times faster (0.5–2), at the same pitch. A no-op at 1. */
export function timeStretch(x: Float32Array, speed: number, sampleRate = 24000): Float32Array {
  if (!(speed > 0) || Math.abs(speed - 1) < 0.005 || x.length < 64) return x;
  const frame = Math.max(64, Math.round(sampleRate * 0.04)) & ~1; // ~40 ms
  const hop = frame >> 1;
  const synHop = Math.max(1, Math.round(hop / speed));
  const search = Math.max(2, Math.round(sampleRate * 0.005)); // ±5 ms of tolerance
  const win = hann(frame);
  // Only the overlap with what is already written is compared: enough to lock
  // phase, short enough that a stretch stays far cheaper than the synthesis.
  const corrLen = Math.max(0, Math.min(frame - synHop, 256));
  const out = new Float32Array(Math.ceil((x.length / hop) * synHop) + frame * 2);
  const norm = new Float32Array(out.length);
  let pos = 0, outPos = 0, ref = 0;
  while (pos + frame <= x.length) {
    // The nearest continuation: among candidate frames around this analysis
    // position, the one most similar to where the last frame naturally goes on.
    let best = 0, bestScore = -Infinity;
    for (let d = -search; corrLen && pos > 0 && d <= search; d += 2) {
      const p = pos + d;
      if (p < 0 || p + frame > x.length) continue;
      let score = 0;
      for (let i = 0; i < corrLen; i++) score += x[p + i]! * x[ref + i]!;
      if (score > bestScore) { bestScore = score; best = d; }
    }
    const at = pos + best;
    for (let i = 0; i < frame; i++) {
      out[outPos + i] = out[outPos + i]! + x[at + i]! * win[i]!;
      norm[outPos + i] = norm[outPos + i]! + win[i]!;
    }
    ref = at + synHop;
    pos += hop;
    outPos += synHop;
  }
  const end = Math.min(out.length, outPos + frame);
  for (let i = 0; i < end; i++) if (norm[i]! > 1e-3) out[i] = out[i]! / norm[i]!;
  return out.subarray(0, end);
}
