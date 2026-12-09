import { expect, it } from "vitest";
import { speechStats } from "./addressee";
import goldens from "./speechStats-goldens.json";

// Drift guard: the TS speechStats and the Rust port (native/ol-dsp) must
// both keep producing these numbers. The Rust crate carries the same
// values in its golden tests; if a change here is intentional, update
// both sides and the bench gate in docs/RUST_PORT.md.

const tone = (hz: number, s: number, amp: number) =>
  Float32Array.from({ length: s * 16000 }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / 16000));
const modulated = () => {
  const p = new Float32Array(16000 * 8);
  for (let i = 0; i < p.length; i++) {
    const t = i / 16000;
    p[i] = 0.25 * Math.max(0, Math.sin(2 * Math.PI * 4 * t)) * Math.sin(2 * Math.PI * 120 * t);
  }
  return p;
};
const chirp = () => {
  const p = new Float32Array(16000 * 4);
  for (let i = 0; i < p.length; i++) {
    const t = i / 16000;
    p[i] = 0.15 * Math.sin(2 * Math.PI * (100 + 75 * t) * t) * (0.5 + 0.5 * Math.sin(2 * Math.PI * 2 * t));
  }
  return p;
};
const long = () => {
  const p = new Float32Array(60 * 16000);
  p.set(tone(150, 8, 0.2), 52 * 16000);
  return p;
};

const CASES: Record<string, Float32Array> = {
  tone200_2s: tone(200, 2, 0.1),
  tone150_8s: tone(150, 8, 0.2),
  modulated120_8s: modulated(),
  chirp_4s: chirp(),
  silence_2s: new Float32Array(32000),
  short_50ms: tone(200, 0.05, 0.1),
  empty: new Float32Array(0),
  long60_last8: long(),
};

type Golden = { db: number | null; energySd: number | null; pitch: number | null; pitchSd: number | null; rate: number | null };

it("speechStats matches the shared golden set (the ol-dsp drift guard)", () => {
  for (const [name, pcm] of Object.entries(CASES)) {
    const want = (goldens as Record<string, Golden>)[name];
    if (!want) throw new Error(`missing golden ${name}`);
    const got = speechStats(pcm, "x");
    for (const k of ["db", "energySd", "pitch", "pitchSd", "rate"] as const) {
      if (want[k] == null) expect(got[k], `${name}.${k}`).toBeNull();
      else expect(got[k], `${name}.${k}`).toBeCloseTo(want[k]!, 3);
    }
  }
});
