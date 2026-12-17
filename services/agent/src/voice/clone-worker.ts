// The clone worker: Chatterbox-Turbo synthesis off the agent's event loop.
// One worker, one synthesis at a time (the ONNX sessions are single handles).
// The TypeScript loader (chatterbox.ts, onnxruntime-node) is the default path:
// measured on this Mac 2026-12-15 it loads in ~2.6 s and synthesizes at
// ~1.0x realtime, where the Rust addon (native/ol-tts, chatterbox-rs over ORT)
// loads in ~14 s and matches warm (~0.93x). OL_TTS=1 switches to the addon —
// same graphs, same manifest — until a Rust step measurably wins cold too
// (docs/RUST_PORT.md). Both are slower than the ZipVoice they replace
// (~0.22x): that is the price of open weights, recorded honestly.
import { statSync } from "node:fs";
import { createRequire } from "node:module";
import { parentPort } from "node:worker_threads";
import { CHATTERBOX_RATE, loadChatterbox, type Chatterbox } from "./chatterbox.js";
import { currentDevice } from "./accel.js";

export type CloneRequest =
  | { id: number; op: "synth"; text: string; refPath: string; modelDir: string }
  | { id: number; op: "close" };
export type CloneEvent =
  | { id: number; ok: true; buf: ArrayBuffer; rate: number; engine: "rust" | "ts" }
  | { id: number; ok: false; error: string };

interface RustChatterbox {
  synthesize(text: string, refPath: string): Uint8Array;
  readonly sampleRate: number;
}
interface RustAddon { Chatterbox: new (modelDir: string) => RustChatterbox }

// sherpa-onnx only reads the reference WAV (and resamples it) for the TS path.
type Sherpa = {
  readWave(path: string, enableExternalBuffer?: boolean): { samples: Float32Array; sampleRate: number };
  LinearResampler: new (fromRate: number, toRate: number) => { flush(samples: Float32Array): Float32Array };
};

let rust: RustAddon | null | undefined;
let rustByDir = new Map<string, RustChatterbox>();
let ts: Chatterbox | null = null;
let tsDir = "";
let sherpa: Sherpa | null = null;
const tsVoices = new Map<string, Awaited<ReturnType<Chatterbox["voice"]>>>();

function loadRust(): RustAddon | null {
  if (rust !== undefined) return rust;
  if (process.env.OL_TTS !== "1") { rust = null; return rust; }
  try {
    const req = createRequire(import.meta.url);
    const url = new URL("../../../../native/ol-tts/index.js", import.meta.url);
    rust = req(url.pathname) as RustAddon;
  } catch { rust = null; }
  return rust;
}

function sherpaOf(): Sherpa {
  sherpa ??= createRequire(import.meta.url)("sherpa-onnx-node") as Sherpa;
  return sherpa;
}

function voiceKey(path: string): string {
  try { const s = statSync(path); return `${path}:${s.size}:${s.mtimeMs}`; }
  catch { return path; }
}

async function synthTs(text: string, refPath: string, modelDir: string): Promise<Float32Array> {
  if (!ts || tsDir !== modelDir) {
    await ts?.close().catch(() => {});
    // The clone LM is a token-by-token loop and the only heavy user of this
    // worker, so it takes the performance cores rather than the half-share the
    // ASR and TTS workers split: measured on an M5 2026-12-16, a sentence
    // synthesized at 1.17x realtime on 2 threads, 0.81x on 4, no faster on 6.
    const d = currentDevice();
    ts = await loadChatterbox(modelDir, { lm: "q4", decoder: "" }, "cpu", Math.min(4, Math.max(1, d.performanceCores ?? Math.ceil(d.cores / 2))));
    tsDir = modelDir;
    tsVoices.clear();
  }
  const key = voiceKey(refPath);
  let v = tsVoices.get(key);
  if (!v) {
    const s = sherpaOf();
    const ref = s.readWave(refPath, false);
    const wav = ref.sampleRate === CHATTERBOX_RATE ? ref.samples : new s.LinearResampler(ref.sampleRate, CHATTERBOX_RATE).flush(ref.samples);
    v = await ts.voice(wav);
    tsVoices.set(key, v);
  }
  return ts.synth(text, v);
}

async function handle(req: CloneRequest): Promise<void> {
  const port = parentPort!;
  if (req.op === "close") {
    rustByDir.clear();
    await ts?.close().catch(() => {});
    ts = null; tsDir = "";
    tsVoices.clear();
    port.postMessage({ id: req.id, ok: true, buf: new ArrayBuffer(0), rate: CHATTERBOX_RATE, engine: "ts" } satisfies CloneEvent);
    return;
  }
  try {
    const addon = loadRust();
    if (addon) {
      let cb = rustByDir.get(req.modelDir);
      if (!cb) { cb = new addon.Chatterbox(req.modelDir); rustByDir.set(req.modelDir, cb); }
      const bytes = cb.synthesize(req.text, req.refPath);
      const samples = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4));
      const copy = samples.slice();
      port.postMessage({ id: req.id, ok: true, buf: copy.buffer, rate: CHATTERBOX_RATE, engine: "rust" } satisfies CloneEvent, [copy.buffer]);
      return;
    }
    const samples = await synthTs(req.text, req.refPath, req.modelDir);
    const copy = samples.slice();
    port.postMessage({ id: req.id, ok: true, buf: copy.buffer, rate: CHATTERBOX_RATE, engine: "ts" } satisfies CloneEvent, [copy.buffer]);
  } catch (e) {
    port.postMessage({ id: req.id, ok: false, error: e instanceof Error ? e.message : String(e) } satisfies CloneEvent);
  }
}

parentPort?.on("message", (req: CloneRequest) => { void handle(req); });
