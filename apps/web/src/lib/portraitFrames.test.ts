import { describe, expect, it } from "vitest";
import { keyStudioBackground, smileFrame } from "./portraitFrames";

describe("smileFrame", () => {
  it("one frame is always frame zero", () => {
    expect(smileFrame(1, 0.8)).toEqual({ a: 0, b: 0, mix: 0 });
    expect(smileFrame(0, 0.5)).toEqual({ a: 0, b: 0, mix: 0 });
  });

  it("walks the ladder from soft at 0 to brightest at 1", () => {
    expect(smileFrame(4, 0)).toEqual({ a: 0, b: 1, mix: 0 });
    expect(smileFrame(4, 1)).toEqual({ a: 3, b: 3, mix: 0 });
    // A third of the way up: between frames 0 and 1.
    expect(smileFrame(4, 1 / 3)).toEqual({ a: 1, b: 2, mix: 0 });
  });

  it("sits between neighbours with a blend, and clamps a wild value", () => {
    const mid = smileFrame(4, 0.5);
    expect(mid.a).toBe(1);
    expect(mid.b).toBe(2);
    expect(mid.mix).toBeCloseTo(0.5, 6);
    expect(smileFrame(4, 5)).toEqual({ a: 3, b: 3, mix: 0 });
    expect(smileFrame(4, -1)).toEqual({ a: 0, b: 1, mix: 0 });
  });
});

/** A tiny RGBA buffer: `kind` decides each pixel's colour. */
const buf = (w: number, h: number, kind: (x: number, y: number) => "card" | "backdrop" | "face") => {
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = (y * w + x) * 4;
    const k = kind(x, y);
    const rgb: [number, number, number] = k === "card" ? [0, 0, 0] : k === "backdrop" ? [241, 236, 233] : [207, 125, 103];
    d[p] = rgb[0]; d[p + 1] = rgb[1]; d[p + 2] = rgb[2]; d[p + 3] = 255;
  }
  return d;
};

describe("keyStudioBackground", () => {
  it("clears both the black card and the light backdrop, and keeps an interior black spot", () => {
    // 11x11: black card on the border, a cream ring inside it, a face disc with a black pupil.
    const d = buf(11, 11, (x, y) => {
      if (x === 0 || y === 0 || x === 10 || y === 10) return "card";
      const cx = x - 5, cy = y - 5;
      const r = Math.hypot(cx, cy);
      if (r <= 1) return "face"; // pupil drawn black below
      return r <= 3 ? "face" : "backdrop";
    });
    // Make the pupil black (same luma as the card, but enclosed by the face).
    const pp = (5 * 11 + 5) * 4;
    d[pp] = 0; d[pp + 1] = 0; d[pp + 2] = 0;
    const cleared = keyStudioBackground(d, 11, 11);
    expect(cleared).toBeGreaterThan(0);
    expect(d[(0 * 11 + 0) * 4 + 3]).toBe(0);      // card gone
    expect(d[(1 * 11 + 5) * 4 + 3]).toBe(0);      // backdrop gone
    expect(d[(5 * 11 + 5) * 4 + 3]).toBe(255);    // enclosed pupil kept
    expect(d[(5 * 11 + 7) * 4 + 3]).toBe(255);    // face kept
  });

  it("feathers the boundary so the cut edge is soft", () => {
    const d = buf(7, 7, (x) => (x < 3 ? "card" : "face"));
    keyStudioBackground(d, 7, 7);
    expect(d[(3 * 7 + 3) * 4 + 3]).toBeGreaterThan(0);
    expect(d[(3 * 7 + 3) * 4 + 3]).toBeLessThan(255); // edge pixel softened
    expect(d[(3 * 7 + 5) * 4 + 3]).toBe(255);         // deep face untouched
  });

  it("leaves an image with no surround alone", () => {
    const d = buf(6, 6, () => "face");
    expect(keyStudioBackground(d, 6, 6)).toBe(0);
    expect(d.every((v, i) => i % 4 !== 3 || v === 255)).toBe(true);
  });
});
