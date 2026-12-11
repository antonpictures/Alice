// Bridge to the Rust alice-vision binary (native/alice-vision).
//
// Contract: every call fails open to `null`. A broken binary, timeout,
// or unreadable picture returns null so the caller falls back to the
// honest blind note — never to an invented description.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export interface VisionOutput {
  ok: boolean;
  fingerprint?: string;
  text: string;
  model?: string;
  ocr: boolean;
  truncated: boolean;
  width?: number;
  height?: number;
  error?: string;
}

export function visionBinPath(): string {
  const fromEnv = process.env.ALICE_VISION_BIN?.trim();
  if (fromEnv) return fromEnv;
  const release = fileURLToPath(new URL("../../../native/alice-vision/target/release/alice-vision", import.meta.url));
  if (existsSync(release)) return release;
  return fileURLToPath(new URL("../../../native/alice-vision/target/debug/alice-vision", import.meta.url));
}

export interface VisionReadOpts {
  ocr?: boolean;
  model?: string;
  host?: string;
  timeoutS?: number;
  /** Milliseconds before giving up entirely (in addition to the model timeout). */
  processTimeoutMs?: number;
}

/** Feed one image (raw bytes) to alice-vision; JSON back or null. */
export function aliceVisionRead(image: Buffer, opts: VisionReadOpts = {}): Promise<VisionOutput | null> {
  const bin = visionBinPath();
  const args = ["read"];
  if (opts.ocr) args.push("--ocr");
  if (opts.model) args.push("--model", opts.model);
  if (opts.host) args.push("--host", opts.host);
  if (opts.timeoutS) args.push("--timeout", String(opts.timeoutS));
  return new Promise((resolve) => {
    let done = false;
    const child = execFile(bin, args, { timeout: opts.processTimeoutMs ?? 45_000, maxBuffer: 4 * 1_048_576 }, (_err, stdout) => {
      if (done) return;
      done = true;
      const text = String(stdout ?? "").trim();
      if (!text) { resolve(null); return; }
      try {
        const parsed = JSON.parse(text) as VisionOutput;
        resolve(typeof parsed.text === "string" ? parsed : null);
      } catch {
        resolve(null);
      }
    });
    try {
      child.stdin?.end(image);
    } catch {
      if (!done) { done = true; resolve(null); }
    }
  });
}
