import { describe, expect, it } from "vitest";
import { timeStretch } from "./stretch.js";

const RATE = 24000;
const sine = (hz: number, sec: number) => {
  const x = new Float32Array(Math.round(RATE * sec));
  for (let i = 0; i < x.length; i++) x[i] = Math.sin((2 * Math.PI * hz * i) / RATE) * 0.5;
  return x;
};
const rms = (x: Float32Array) => { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); };
// Frequency from zero crossings over the middle of the clip, clear of the edges.
const hzOf = (x: Float32Array) => {
  const a = Math.floor(x.length * 0.25), b = Math.floor(x.length * 0.75);
  let crossings = 0;
  for (let i = a + 1; i < b; i++) if ((x[i - 1]! < 0) !== (x[i]! < 0)) crossings++;
  return crossings / 2 / ((b - a) / RATE);
};

describe("timeStretch", () => {
  it("is a no-op at 1", () => {
    const x = sine(440, 0.2);
    expect(timeStretch(x, 1, RATE)).toBe(x);
  });

  it("shortens by the speed and keeps the pitch", () => {
    const x = sine(440, 1);
    const fast = timeStretch(x, 1.3, RATE);
    // 1/1.3 of the length, within a frame's worth of tolerance.
    expect(fast.length / x.length).toBeCloseTo(1 / 1.3, 1);
    expect(hzOf(fast)).toBeGreaterThan(420);
    expect(hzOf(fast)).toBeLessThan(460);
  });

  it("lengthens when slowed", () => {
    const x = sine(300, 0.5);
    const slow = timeStretch(x, 0.7, RATE);
    expect(slow.length).toBeGreaterThan(x.length * 1.3);
    expect(hzOf(slow)).toBeGreaterThan(285);
    expect(hzOf(slow)).toBeLessThan(315);
  });

  it("keeps the voice's energy across the splice", () => {
    const x = sine(440, 1);
    const fast = timeStretch(x, 1.13, RATE);
    // No silent gap or doubled blast at a frame boundary.
    expect(rms(fast)).toBeGreaterThan(rms(x) * 0.7);
    expect(rms(fast)).toBeLessThan(rms(x) * 1.4);
  });
});
