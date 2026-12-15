import { describe, expect, it } from "vitest";
import { borderSurround, keyStudioBackground, ladderLevel, portraitFramesFor, smileFrame } from "./portraitFrames";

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

describe("borderSurround", () => {
  it("spots opaque black surround on the border of a half-cut frame (Maria's)", () => {
    const d = buf(11, 11, () => "face");
    for (const [x, y] of [[0, 0], [10, 0], [0, 10], [10, 10]] as const) d[(y * 11 + x) * 4 + 3] = 0; // transparent corners
    for (let y = 3; y <= 8; y++) { const p = (y * 11 + 0) * 4; d[p] = 0; d[p + 1] = 0; d[p + 2] = 0; } // backdrop run down the left edge
    expect(borderSurround(d, 11, 11)).toBe(true);
  });

  it("ignores a short stray of dark hair on the border (Kiro's warm frame)", () => {
    const d = buf(11, 11, () => "face");
    for (let y = 3; y <= 7; y++) { const p = (y * 11 + 0) * 4; d[p] = 0; d[p + 1] = 0; d[p + 2] = 0; } // 5px run
    expect(borderSurround(d, 11, 11)).toBe(false);
  });

  it("is silent on a clean cut-out (transparent border) and a plain face", () => {
    const clean = buf(11, 11, () => "face");
    for (let x = 0; x < 11; x++) { clean[x * 4 + 3] = 0; clean[(10 * 11 + x) * 4 + 3] = 0; }
    for (let y = 0; y < 11; y++) { clean[(y * 11) * 4 + 3] = 0; clean[(y * 11 + 10) * 4 + 3] = 0; }
    expect(borderSurround(clean, 11, 11)).toBe(false);
    expect(borderSurround(buf(6, 6, () => "face"), 6, 6)).toBe(false);
  });
});

describe("portraitFramesFor", () => {
  it("a kept copy with no live photo is a fade-out, never a target", () => {
    // The stuck-face bug: his face stayed up under Alice's voice because the
    // copy kept for the fade-out counted as the target forever.
    expect(portraitFramesFor([], null, "carlton")).toEqual({ frames: ["carlton"], target: 0 });
    expect(portraitFramesFor([], null, null)).toEqual({ frames: [], target: 0 });
  });

  it("a live photo or the ladder is the target", () => {
    expect(portraitFramesFor([], "carlton", null)).toEqual({ frames: ["carlton"], target: 1 });
    expect(portraitFramesFor(["1", "2"], null, "old")).toEqual({ frames: ["1", "2"], target: 1 });
  });
});

describe("ladderLevel", () => {
  it("maps the drawn face's smile range onto all four frames", () => {
    expect(ladderLevel(-0.1)).toBe(0);          // serious/tired: softest frame
    expect(ladderLevel(0.14)).toBeCloseTo(0.2333, 4); // neutral: mostly frame 1
    expect(ladderLevel(0.45)).toBeCloseTo(0.75, 6); // warm listening: frames 3-4
    expect(ladderLevel(0.75)).toBe(1);          // excited: brightest frame
    expect(ladderLevel(2)).toBe(1);
    // The mapping actually reaches frames 3 and 4 (index 2 and 3 of 4).
    expect(smileFrame(4, ladderLevel(0.45)).b).toBe(3);
    expect(smileFrame(4, ladderLevel(0.75)).a).toBe(3);
  });
});
