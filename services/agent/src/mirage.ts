// Bridge to the Rust alice-mirage binary (native/alice-mirage), which dlopens
// the Cactus engine directly — no Python, no sidecar server.
//
// Contract: every call fails open to `null`. A missing binary/engine/weights,
// a timeout, or an unreadable picture returns null so the caller falls back
// to the Rust OCR organ — never to an invented description.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const VITEST = !!process.env.VITEST;
const DISABLED = process.env.MIRAGE === "0" || process.env.ALICE_MIRAGE === "0";

export function mirageBinPath(): string {
  const fromEnv = process.env.ALICE_MIRAGE_BIN?.trim();
  if (fromEnv) return fromEnv;
  const release = fileURLToPath(new URL(`../../../native/alice-mirage/target/release/alice-mirage${process.platform === "win32" ? ".exe" : ""}`, import.meta.url));
  if (existsSync(release)) return release;
  return fileURLToPath(new URL(`../../../native/alice-mirage/target/debug/alice-mirage${process.platform === "win32" ? ".exe" : ""}`, import.meta.url));
}

interface MirageOutput {
  ok: boolean;
  text: string;
  mirage?: boolean;
  error?: string;
  quality?: string;
}

export interface MirageResult {
  text: string;
  /** Factual frame line from the Rust measurement ("very dark, little detail"). */
  quality?: string;
}

/** Describe one image with Mirage (compact = scene/text/reasoning only).
 *  Null when the organ is unavailable or read nothing. */
export function mirageRead(image: Buffer, compact = false): Promise<MirageResult | null> {
  if (VITEST || DISABLED) return Promise.resolve(null);
  const bin = mirageBinPath();
  const args = ["read", ...(compact ? ["--compact"] : [])];
  return new Promise((resolve) => {
    let done = false;
    const child = execFile(bin, args, { timeout: 30_000, maxBuffer: 4 * 1_048_576 }, (_err, stdout) => {
      if (done) return;
      done = true;
      const text = String(stdout ?? "").trim();
      if (!text) { resolve(null); return; }
      try {
        const parsed = JSON.parse(text) as MirageOutput;
        resolve(parsed.ok && typeof parsed.text === "string" && parsed.text.trim()
          ? { text: parsed.text, quality: parsed.quality }
          : null);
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
