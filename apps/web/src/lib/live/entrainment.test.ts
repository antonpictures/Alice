// Tempo coupling is clamped nudges: a brisk owner gets a brisker voice, a
// slow breathy one a calmer voice and more pause room — never extremes.
import assert from "node:assert";
import { test } from "vitest";
import { redemptionScale, tempoFactor, wordsPerSecond } from "./entrainment.ts";

test("no signal, no nudge", () => {
  assert.equal(wordsPerSecond([]), null);
  assert.equal(tempoFactor([]), 1);
  assert.equal(redemptionScale([]), 1);
  assert.equal(tempoFactor([{ words: 20, voicedMs: 100 }]), 1); // too short to judge
});

test("slow speech calms the voice and lengthens pauses", () => {
  const slow = [{ words: 2, voicedMs: 2000 }]; // 1 w/s
  assert.equal(wordsPerSecond(slow), 1);
  assert.ok(Math.abs(tempoFactor(slow) - 0.9325) < 1e-9);
  assert.ok(Math.abs(redemptionScale(slow) - 1.105) < 1e-9);
});

test("fast speech snaps the voice up and shortens pauses, clamped", () => {
  const fast = [{ words: 12, voicedMs: 2000 }]; // 6 w/s
  assert.equal(tempoFactor(fast), 1.08);
  assert.equal(redemptionScale(fast), 0.8);
});

test("casual pace stays at unity", () => {
  const casual = [{ words: 5, voicedMs: 2000 }]; // 2.5 w/s
  assert.equal(tempoFactor(casual), 1);
  assert.equal(redemptionScale(casual), 1);
});
