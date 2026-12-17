import { expect, test } from "vitest";
import { mouthAt, mouthSpans, timedWords, wordBounds } from "./mouth";

test("wordBounds: the vowel nucleus sets the jaw, sibilants spread, no vowel is closed", () => {
  expect(wordBounds("ah")!.minOpen).toBeGreaterThan(wordBounds("it")!.minOpen);
  expect(wordBounds("it")!.minOpen).toBeGreaterThan(0);
  expect(wordBounds("ship")!.minWidth).toBeGreaterThanOrEqual(1.25);
  expect(wordBounds("wow")!.maxWidth).toBeLessThan(1);
  expect(wordBounds("hmm")!.maxOpen).toBeLessThan(0.2);
  expect(wordBounds("好")!).toBeNull(); // no Latin letters: nothing to clamp
  expect(wordBounds("the")).toEqual({ minOpen: 0.3, maxOpen: 1, minWidth: 0, maxWidth: Infinity });
});

test("mouthSpans: one span per clampable word, empty spans and other scripts dropped", () => {
  const spans = mouthSpans([
    { startMs: 0, endMs: 200, text: "hello" },
    { startMs: 200, endMs: 200, text: "zero-length" },
    { startMs: 200, endMs: 500, text: "世界" },
    { startMs: 500, endMs: 700, text: "shush" },
  ]);
  expect(spans.map((s) => [s.startMs, s.endMs])).toEqual([[0, 200], [500, 700]]);
  expect(spans[1]!.minWidth).toBeGreaterThanOrEqual(1.25);
});

test("mouthSpans: a bilabial word closes the lips first, then opens on its vowel", () => {
  const spans = mouthSpans([{ startMs: 0, endMs: 400, text: "moon" }]);
  expect(spans.length).toBe(2);
  expect(spans[0]).toMatchObject({ startMs: 0, endMs: 90, maxOpen: 0.08 });
  expect(spans[1]!.startMs).toBe(90);
  expect(spans[1]!.maxWidth).toBeLessThan(1); // the rounded nucleus still clamps
});

test("timedWords: each word runs to the next onset, the last to the end", () => {
  const ws = timedWords("one two three", [100, 400, 700], 1000);
  expect(ws.map((w) => [w.text, w.startMs, w.endMs])).toEqual([["one", 100, 400], ["two", 400, 700], ["three", 700, 1000]]);
});

test("mouthAt: outside every span the pose passes through untouched", () => {
  const spans = mouthSpans([{ startMs: 100, endMs: 200, text: "mm" }]);
  expect(mouthAt(spans, 50, { mouthOpen: 0.7, mouthWidth: 1.1 })).toEqual({ mouthOpen: 0.7, mouthWidth: 1.1 });
  expect(mouthAt(spans, 200, { mouthOpen: 0.7, mouthWidth: 1.1 })).toEqual({ mouthOpen: 0.7, mouthWidth: 1.1 });
});

test("mouthAt: a closure span shuts the jaw, an open vowel floors it, bounds never invert", () => {
  const spans = mouthSpans([
    { startMs: 0, endMs: 100, text: "mmm" },
    { startMs: 100, endMs: 200, text: "aah" },
  ]);
  expect(mouthAt(spans, 50, { mouthOpen: 0.9, mouthWidth: 1 }).mouthOpen).toBeLessThanOrEqual(0.1);
  expect(mouthAt(spans, 150, { mouthOpen: 0.05, mouthWidth: 1 }).mouthOpen).toBeGreaterThanOrEqual(0.55);
  // Already inside the bounds: the band driver's own value survives.
  expect(mouthAt(spans, 150, { mouthOpen: 0.8, mouthWidth: 1 }).mouthOpen).toBe(0.8);
});
