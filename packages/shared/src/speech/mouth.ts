// Where the mouth should be while a word is heard: the automated middle of a
// Papagayo-style lip sync. An aligner (token timestamps from STT, or forced
// alignment) says when each word is heard; this maps the word's letters to
// bounds on the orb's mouth so the band-driven mouth keeps its frame-by-frame
// truth and is only clamped where the text is sure. Clamps, never switches:
// outside a span the pose passes through untouched, and inside one the band
// driver still decides within the bounds. The mapping is grapheme-level (no
// engine in the app reports phonemes), so a word gets one span and its inner
// consonants are not timed: "mama" is one open-mouth span, not m-a-m-a.

import { captionWords } from "./timing";

export interface MouthPose {
  /** Jaw aperture, 0 = closed, 1 = wide open. */
  mouthOpen: number;
  /** Width multiplier around 1: spread lips widen, round lips narrow. */
  mouthWidth: number;
}

/** What a word clamps the pose to while it is heard. */
export interface MouthBounds {
  minOpen: number;
  maxOpen: number;
  minWidth: number;
  maxWidth: number;
}

export interface MouthSpan extends MouthBounds {
  startMs: number;
  endMs: number;
  /** The word this span came from, for overlays and debugging. */
  word: string;
}

/** A word and the [startMs, endMs) it is heard in. */
export interface TimedWord {
  startMs: number;
  endMs: number;
  text: string;
}

const VOWEL = /[aeiouy]+/;
const LATIN = /[a-z]/;
const SIBILANT = /s|z|sh|ch|j|x/;
// No opinion: every plausible pose passes. Only spans that change something
// are worth carrying into the render loop.
const NEUTRAL: MouthBounds = { minOpen: 0, maxOpen: 1, minWidth: 0, maxWidth: Infinity };

/** What a word's letters ask of the mouth, or null for a word with no Latin
 *  letters (nothing to clamp on: the band driver keeps it). The vowel nucleus
 *  sets the jaw, a sibilant spreads the lips, a word with no vowel at all is
 *  near-closed ("hmm", "shh"). O(n). */
export function wordBounds(text: string): MouthBounds | null {
  const w = text.toLowerCase();
  if (!LATIN.test(w)) return null;
  const b: MouthBounds = { ...NEUTRAL };
  const nucleus = w.match(VOWEL)?.[0]?.[0];
  if (!nucleus) b.maxOpen = 0.1; // a consonant-only word: the mouth barely parts
  else if (nucleus === "a") b.minOpen = 0.55; // the widest vowel opens the jaw
  else if (nucleus === "e" || nucleus === "y") b.minOpen = 0.3;
  else if (nucleus === "i") b.minOpen = 0.25;
  else { b.minOpen = 0.3; b.maxWidth = 0.85; } // o, u: rounded
  if (SIBILANT.test(w)) b.minWidth = 1.25;
  return b;
}

/** One span per timed word that clamps anything, in input order. Spans are
 *  [startMs, endMs) and do not overlap while the words do not. A word that
 *  starts on a bilabial (m, b, p) first gets a short closure span: the lips
 *  meet before the vowel opens them, which is the one consonant closure the
 *  band-driven mouth cannot know by itself. O(n). */
export function mouthSpans(words: readonly TimedWord[]): MouthSpan[] {
  const out: MouthSpan[] = [];
  for (const w of words) {
    if (!(w.endMs > w.startMs)) continue;
    const b = wordBounds(w.text);
    if (!b) continue;
    const dur = w.endMs - w.startMs;
    const close = /^[mbp]/i.test(w.text.trimStart()) ? Math.min(90, dur * 0.3) : 0;
    if (close >= 40) out.push({ startMs: w.startMs, endMs: w.startMs + close, word: w.text, minOpen: 0, maxOpen: 0.08, minWidth: 0.6, maxWidth: 1.1 });
    out.push({ startMs: w.startMs + close, endMs: w.endMs, word: w.text, ...b });
  }
  return out;
}

/** Timed words of `text`: each captionWords(text) word from its onset to the
 *  next one, the last one to `endMs`. `at` holds one onset per word
 *  (captionOnsets, tokenOnsets or heardOnsets of the same text). O(n). */
export function timedWords(text: string, at: readonly number[], endMs: number): TimedWord[] {
  return captionWords(text).map(([a, b], i) => ({ startMs: at[i]!, endMs: at[i + 1] ?? endMs, text: text.slice(a, b) }));
}

/** `pose` clamped by the span holding `ms`, or unchanged outside every span.
 *  `spans` must be sorted by startMs (mouthSpans is, for ordered words).
 *  O(log n). */
export function mouthAt(spans: readonly MouthSpan[], ms: number, pose: MouthPose): MouthPose {
  let lo = 0, hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1, s = spans[mid]!;
    if (ms < s.startMs) hi = mid - 1;
    else if (ms >= s.endMs) lo = mid + 1;
    else return {
      mouthOpen: Math.min(s.maxOpen, Math.max(s.minOpen, pose.mouthOpen)),
      mouthWidth: Math.min(s.maxWidth, Math.max(s.minWidth, pose.mouthWidth)),
    };
  }
  return pose;
}
