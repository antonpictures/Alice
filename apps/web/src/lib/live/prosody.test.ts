// A finished turn falls off; a held thought does not. Synthetic envelopes:
// loud steady speech that stops dead is not complete, speech decaying into
// silence is, and near-silence is neither.
import assert from "node:assert";
import { test } from "vitest";
import { prosodyComplete, windowRms } from "./prosody.ts";

const SR = 16000;
/** `secs` of audio at a steady amplitude, with a linear decay over its last part. */
const seg = (secs: number, decayLast = 0): Float32Array => {
  const n = Math.floor(secs * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const amp = decayLast > 0 && t >= secs - decayLast
      ? 0.2 * (1 - (t - (secs - decayLast)) / decayLast) + 0.02
      : 0.2;
    out[i] = amp * Math.sin(2 * Math.PI * 200 * t);
  }
  return out;
};

test("windowRms reads steady loud windows and silence", () => {
  const rms = windowRms(seg(1));
  assert.ok(rms.length >= 18);
  assert.ok(rms.every((v) => v > 0.1));
  assert.ok(windowRms(new Float32Array(SR)).every((v) => v === 0));
});

test("decaying into silence reads complete", () => {
  // 1.2 s steady, 0.6 s decaying, 0.2 s silence.
  const body = seg(1.8, 0.6);
  const all = new Float32Array(body.length + Math.floor(0.2 * SR));
  all.set(body);
  assert.equal(prosodyComplete(all), true);
});

test("loud speech stopping dead is not complete", () => {
  const body = seg(1.8);
  const all = new Float32Array(body.length + Math.floor(0.2 * SR));
  all.set(body);
  assert.equal(prosodyComplete(all), false);
});

test("still sounding at the edge is not complete, silence is not either", () => {
  assert.equal(prosodyComplete(seg(1.8, 0.6)), false); // decays but never goes quiet
  assert.equal(prosodyComplete(new Float32Array(SR * 2)), false);
  assert.equal(prosodyComplete(seg(0.2, 0.1)), false); // too short to judge
});
