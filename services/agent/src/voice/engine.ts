import { existsSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { Worker } from "node:worker_threads";
import { DATA_DIR } from "@companion/db";
import { log } from "../log.js";
import type { CloneEvent, CloneRequest } from "./clone-worker.js";
import { timeStretch } from "./stretch.js";

// Zero-shot voice cloning on the agent service's CPU: Chatterbox-Turbo
// (Resemble AI, MIT — code and weights) over ONNX Runtime, in the pinned
// four-graph mix tools/voice-regress measured best on CPU (q4 language model
// + q4 embedder, int8 speech encoder, fp32 conditional decoder). Synthesis
// runs in clone-worker.ts on a worker thread: the TypeScript loader by
// default, the Rust addon (native/ol-tts) under OL_TTS=1 (measured: Rust wins
// warm, loses cold — docs/RUST_PORT.md). One handle at a time; the reference
// voice is encoded once per profile and cached in the worker.
//
// This replaces ZipVoice, whose weights carry no license and whose Emilia
// training data is non-commercial (CC BY-NC 4.0). English only.
//
// The models are an optional user-managed download (see routes.ts): ~1.37 GB
// down, deletable from Settings. Profiles are kept separately and survive a
// removal.

export const VOICE_MODEL_DIR = resolve(DATA_DIR, "models", "chatterbox-turbo");
export const VOICE_PROFILE_DIR = resolve(DATA_DIR, "voices");

export const MODEL_REV = "d21799bd0354adb85e348b8a0442a8405110a2cf";
export const MODEL_BASE_URL = `https://huggingface.co/ResembleAI/chatterbox-turbo-ONNX/resolve/${MODEL_REV}`;

export interface ModelFile { path: string; size: number; sha256: string }

/** The pinned download, verified per file before it lands (routes.ts). Sizes
 *  are the release assets at MODEL_REV; sums are the bake-off's. */
export const MODEL_FILES: ModelFile[] = [
  { path: "tokenizer.json", size: 3_562_272, sha256: "3f04e34bea22f9144d1a19151154095bc9ce0430bf421304f5797e716288a906" },
  { path: "tokenizer_config.json", size: 414, sha256: "0d637373c70a54c3c7202c0c12b40ff4f346c329960283f5a88031717d73c66f" },
  { path: "onnx/language_model_q4.onnx", size: 274_572, sha256: "b39d03d3f8b943b9e60c6fce3fb41191dbc1df4589f913291db1e214eef669b1" },
  { path: "onnx/language_model_q4.onnx_data", size: 204_456_572, sha256: "2c029dc0acf48752473d8c74c72b5ceaaad76b9886fe106eaf2022142d5b5d5e" },
  { path: "onnx/embed_tokens_q4.onnx", size: 2_844, sha256: "fd6ba1d22902e8f539d3dd6d7c1c44b98ebb4c84ebbb5e47fcb826ddcf667561" },
  { path: "onnx/embed_tokens_q4.onnx_data", size: 37_286_384, sha256: "f54a51e234b509b64c3a03bb79e1149fba7e2eba6c2d9c222f18883379e1f5d8" },
  { path: "onnx/conditional_decoder.onnx", size: 1_889_468, sha256: "8c43f3a1d0ddb1a86e226a244d7cda5396c67f5c6412789c23900c646e3ffc50" },
  { path: "onnx/conditional_decoder.onnx_data", size: 768_593_792, sha256: "05f162a519f3e9abaf0b7337ae037f4af8b2b30c4455d39b2c61ed3a9b2b5476" },
  { path: "onnx/speech_encoder_quantized.onnx", size: 1_205_728, sha256: "5b6f15870a43cf97892df86fc550a0ef4763522d527cde72b2a4316f80a34de4" },
  { path: "onnx/speech_encoder_quantized.onnx_data", size: 354_676_576, sha256: "d59861fb55e806fbeee731da9d4f8ff819fb5735de5d15e262d902594ee4dbb6" },
];

export const DOWNLOAD_BYTES = MODEL_FILES.reduce((n, f) => n + f.size, 0);

const IDLE_UNLOAD_MS = 5 * 60_000; // the loaded graphs hold ~1 GB — free them when idle

export function modelInstalled(): boolean {
  return MODEL_FILES.every((f) => {
    const p = join(VOICE_MODEL_DIR, f.path);
    return existsSync(p) && statSync(p).size === f.size;
  });
}

export function modelDiskBytes(): number {
  let total = 0;
  for (const f of MODEL_FILES) {
    try { total += statSync(join(VOICE_MODEL_DIR, f.path)).size; } catch { /* not installed */ }
  }
  return total;
}

// One clone worker owns the (single-handle) synthesis; requests serialize on
// its queue here, so a second sentence never overlaps the first's graphs.
const WORKER_URL = new URL(import.meta.url.endsWith(".ts") ? "./clone-worker.ts" : "./clone-worker.mjs", import.meta.url);

let worker: Worker | null = null;
let nextId = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve(); // serialize synth calls on the one worker
const pending = new Map<number, { resolve: (e: CloneEvent) => void }>();

function workerOf(): Worker {
  if (worker) return worker;
  const w = new Worker(WORKER_URL);
  w.on("message", (e: CloneEvent) => {
    const p = pending.get(e.id);
    if (!p) return;
    pending.delete(e.id);
    p.resolve(e);
  });
  w.on("error", (err) => {
    log.error("voice", "clone worker failed:", err);
    for (const p of pending.values()) p.resolve({ id: 0, ok: false, error: String((err as Error)?.message ?? err) });
    pending.clear();
    worker = null;
  });
  worker = w;
  return w;
}

function ask(req: { op: "close" } | { op: "synth"; text: string; refPath: string; modelDir: string }): Promise<CloneEvent> {
  const id = ++nextId;
  return new Promise((resolve) => {
    pending.set(id, { resolve });
    workerOf().postMessage({ ...req, id } satisfies CloneRequest);
  });
}

export function unloadEngine(): void {
  clearTimeout(idleTimer);
  if (!worker) return;
  void ask({ op: "close" }).catch(() => {});
  const w = worker;
  worker = null;
  void w.terminate().catch(() => {});
}

const armIdleUnload = () => {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(unloadEngine, IDLE_UNLOAD_MS);
  idleTimer.unref?.();
};

export interface VoiceRef { wavPath: string; transcript: string }

/** Speak `text` in the reference voice. Serialized on the one clone worker.
 *  Chatterbox has no speed control of its own, so its buffer is time-scaled
 *  (WSOLA, pitch kept) to the asked speed. */
export function synthesize(text: string, ref: VoiceRef, speed = 1): Promise<{ samples: Float32Array; sampleRate: number }> {
  const rate = Math.min(2, Math.max(0.5, Number(speed) || 1));
  const run = queue.then(async () => {
    if (!modelInstalled()) throw new Error("voice model not installed");
    // The lexicon-era cleanup from the ZipVoice path: dashes read as pauses.
    const clean = text.replace(/[—–]/g, ", ").trim();
    const ev = await ask({ op: "synth", text: clean, refPath: ref.wavPath, modelDir: VOICE_MODEL_DIR });
    if (!ev.ok) throw new Error(ev.error);
    armIdleUnload();
    const samples = new Float32Array(ev.buf);
    return { samples: timeStretch(samples, rate, ev.rate), sampleRate: ev.rate };
  });
  queue = run.catch(() => {}); // a failed synth must not wedge the queue
  return run;
}
