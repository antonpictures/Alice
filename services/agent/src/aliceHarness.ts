// Bridge to the Rust alice-harness binary (native/alice-harness).
//
// Contract: every call fails open to `null`. The live TypeScript path is
// never blocked, delayed beyond a short timeout, or broken by a missing
// binary — the harness starts in shadow mode (log violations, change
// nothing) and earns enforcement only after trace review. Enable with
// ALICE_HARNESS_GATE=shadow (or =1); binary via ALICE_HARNESS_BIN or the
// default release/debug locations under native/alice-harness/target.
import { execFile } from "node:child_process";
import { appendFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { log } from "./log.js";

export interface HarnessViolation {
  code: string;
  severity: string;
  detail: string;
}

export interface HarnessGateResult {
  allowed: boolean;
  blocked: boolean;
  violations: HarnessViolation[];
  sanitized_for_tts: string;
  mood_tag: string | null;
}

export interface GateDraftOptions {
  mode?: "voice" | "chat";
  /** true/false when a mutating tool already reported this turn; omit = unknown. */
  toolOk?: boolean;
  publicLane?: boolean;
  /** Test/ops override for the binary path. */
  bin?: string;
}

const here = fileURLToPath(new URL(".", import.meta.url));

export function harnessBinPath(): string {
  const fromEnv = process.env.ALICE_HARNESS_BIN?.trim();
  if (fromEnv) return fromEnv;
  const release = fileURLToPath(new URL(`../../../native/alice-harness/target/release/alice-harness${process.platform === "win32" ? ".exe" : ""}`, import.meta.url));
  if (existsSync(release)) return release;
  return fileURLToPath(new URL(`../../../native/alice-harness/target/debug/alice-harness${process.platform === "win32" ? ".exe" : ""}`, import.meta.url));
}

export function harnessGateEnabled(): boolean {
  const v = process.env.ALICE_HARNESS_GATE?.trim().toLowerCase();
  return v === "shadow" || v === "1" || v === "enforce";
}

/**
 * Grade one finished draft with the Rust gate. Returns null on any failure
 * (binary missing, timeout, bad JSON) so callers fall back to today's path.
 * Exit code 2 from the binary means "blocked" — that is data, not an error.
 */
export function gateDraft(text: string, opts: GateDraftOptions = {}): Promise<HarnessGateResult | null> {
  const bin = opts.bin ?? harnessBinPath();
  const args = ["gate", "--mode", opts.mode ?? "chat"];
  if (opts.toolOk != null) args.push("--tool-ok", opts.toolOk ? "true" : "false");
  if (opts.publicLane) args.push("--public");
  return new Promise((resolve) => {
    execFile(bin, args, { timeout: 500, maxBuffer: 1_048_576 }, (err, stdout) => {
      void here;
      if (!stdout) {
        void err;
        resolve(null);
        return;
      }
      try {
        const parsed = JSON.parse(stdout) as HarnessGateResult;
        resolve(parsed && typeof parsed.allowed === "boolean" ? parsed : null);
      } catch {
        resolve(null);
      }
    }).stdin?.end(text);
  });
}

/**
 * Shadow-mode helper: grade a finished draft, log its codes, change
 * nothing. When ALICE_HARNESS_TRACE points at a file, also append one
 * scientist-compatible JSONL case per graded draft (local file only —
 * point it under data/, which is gitignored) so
 * `alice-harness scientist <trace>` can review agreement before anyone
 * flips enforcement on.
 */
export async function gateShadow(text: string, opts: GateDraftOptions = {}): Promise<HarnessGateResult | null> {
  const result = await gateDraft(text, opts);
  if (result && result.violations.length > 0) {
    log.warn("alice-harness", `${result.blocked ? "BLOCK" : "warn"} ${result.violations.map((v) => v.code).join(",")}`);
  }
  const tracePath = process.env.ALICE_HARNESS_TRACE?.trim();
  if (tracePath && result) {
    try {
      const line = JSON.stringify({
        id: `shadow-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        text,
        mode: opts.mode ?? "chat",
        ...(opts.toolOk != null ? { mutating_tool_ok: opts.toolOk } : {}),
        public_lane: Boolean(opts.publicLane),
      });
      appendFileSync(tracePath, `${line}\n`, { mode: 0o600 });
    } catch { /* trace capture never breaks a turn */ }
  }
  return result;
}
