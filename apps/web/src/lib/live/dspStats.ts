// Fast path for speechStats: the ol-dsp Rust/WASM kernel
// (native/ol-dsp) behind NEXT_PUBLIC_ORB_DSP=1, falling back to the
// TypeScript original in @companion/shared until the module is loaded
// or if anything goes wrong. Measured in the Electron page 2026-12-09:
// WASM ~3.0 ms vs TS ~6.5 ms on 8 s of audio (gate: >=2x).
//
// The module is vendored same-origin by scripts/copy-dsp-asset.mjs
// (public/dsp/ol_dsp.wasm); word counting stays in JS (Intl.Segmenter),
// the Rust kernel returns the audio stats plus speech_secs.

import { speechStats } from "@companion/shared/speech/addressee";

type Stats = ReturnType<typeof speechStats>;

/** Opt-in only: the TS path remains the default everywhere. */
const DSP_ON = process.env.NEXT_PUBLIC_ORB_DSP === "1";

interface DspExports {
  memory: WebAssembly.Memory;
  ol_dsp_alloc: (nbytes: number) => number;
  ol_dsp_free: (ptr: number, nbytes: number) => void;
  ol_dsp_speech_stats: (ptr: number, len: number, out: number) => void;
}

let ex: DspExports | null = null;
let starting = false;

/** Kick off the WASM load without blocking; later calls use it. */
export function warmDsp(): void {
  if (!DSP_ON || ex || starting) return;
  starting = true;
  fetch("/dsp/ol_dsp.wasm")
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`dsp ${r.status}`))))
    .then((bytes) => WebAssembly.instantiate(bytes, {}))
    .then(({ instance }) => {
      ex = instance.exports as unknown as DspExports;
    })
    .catch(() => {
      ex = null; // stay on TS; a missing module is not an error state
    });
}

const wordsIn = (text: string) =>
  [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(text)].filter((w) => w.isWordLike).length;

const num = (v: number): number | null => (Number.isFinite(v) ? v : null);

function wasmStats(pcm: Float32Array, text: string): Stats {
  const e = ex!;
  const ptr = e.ol_dsp_alloc(pcm.length * 4);
  const out = e.ol_dsp_alloc(6 * 8);
  try {
    new Float32Array(e.memory.buffer, ptr, pcm.length).set(pcm);
    e.ol_dsp_speech_stats(ptr, pcm.length, out);
    const v = new Float64Array(e.memory.buffer, out, 6);
    const at = (i: number): number => v[i] ?? Number.NaN;
    const speechSecs = at(4);
    const frames = at(5);
    return {
      db: num(at(0)),
      energySd: num(at(1)),
      pitch: num(at(2)),
      pitchSd: num(at(3)),
      rate: frames > 4 && speechSecs > 0 ? wordsIn(text) / speechSecs : null,
    };
  } finally {
    e.ol_dsp_free(ptr, pcm.length * 4);
    e.ol_dsp_free(out, 6 * 8);
  }
}

/** speechStats with the WASM fast path when armed and loaded. */
export function speechStatsFast(pcm: Float32Array, text: string): Stats {
  if (DSP_ON && ex) {
    try {
      return wasmStats(pcm, text);
    } catch {
      ex = null; // fall through to TS below, forever this session
    }
  }
  warmDsp();
  return speechStats(pcm, text);
}
