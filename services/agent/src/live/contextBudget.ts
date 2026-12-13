// Context-window budget for the live turn runner: the Rust alice-harness
// owns the policy (window lookup + 85%/95% compaction thresholds, in
// native/alice-harness/src/context.rs — ported from opencode-go's
// TrackUsage + auto-compact trigger); this file owns the bridge and the
// summarization call, because TypeScript owns the provider clients.
//
// Everything fails open: no binary, a timeout, a refused summary — the
// runner falls back to the pre-compaction behaviour (local window guess +
// the plain dropped-history note in capHistory).

import { execFile } from "node:child_process";
import { streamProvider, type Message, type ProviderInfo } from "@companion/harness";
import { harnessBinPath } from "../aliceHarness.js";
import { collectTurn } from "../turn.js";
import { CARRIED_HEAD, carriedSkills } from "../skills/content.js";

export interface ContextVerdict {
  window: number;
  used_tokens: number;
  fraction: number;
  should_compact: boolean;
  hard: boolean;
  via: string;
}

/** Ask the Rust policy: window for this model, and whether `usedTokens`
 *  (last request's prompt+completion) crosses the compaction line.
 *  `hints` carries the local server's own answers (/api/ps loaded context,
 *  /api/show parameters block) — the Rust side parses and ranks them above
 *  its static table, whose native maximum is NOT what Ollama loaded. */
export function harnessContextVerdict(
  model: string,
  usedTokens: number,
  local: boolean,
  hints?: { loadedContext?: number | null; showParameters?: string | null },
): Promise<ContextVerdict | null> {
  return new Promise((resolve) => {
    const child = execFile(harnessBinPath(), ["context"], { timeout: 800, maxBuffer: 1_048_576 }, (_err, stdout) => {
      if (!stdout) return resolve(null);
      try {
        const v = JSON.parse(stdout) as ContextVerdict;
        resolve(v && typeof v.window === "number" ? v : null);
      } catch {
        resolve(null);
      }
    });
    child.stdin?.end(JSON.stringify({
      model,
      used_tokens: usedTokens,
      local,
      ...(hints?.loadedContext ? { loaded_context: hints.loadedContext } : {}),
      ...(hints?.showParameters ? { show_parameters: hints.showParameters } : {}),
    }));
  });
}

/** Window guess when the binary cannot answer: env override, then the same
 *  conservative defaults the Rust table uses for unknown models. */
export function localContextWindow(local: boolean): number {
  const env = Number(process.env.ALICE_CONTEXT_WINDOW?.trim());
  if (Number.isFinite(env) && env >= 1024) return env;
  return local ? 8192 : 32768;
}

/** The steering note a summary rides in on: hers, not opencode's generic
 *  "provide a detailed summary" — what she was asked, what she did, what
 *  remains, so the next request continues the work instead of restarting. */
export const SUMMARY_PROMPT =
  "Write a concise continuation note for yourself, in plain sentences, covering only: what you were asked to do, what you already did (files you wrote or edited, commands you ran and their outcomes), what is still left to do, and any names or facts the owner gave you that still matter. No preamble, no headings.";

/** Flatten messages to a transcript for the summarizer: role + text (tool
 *  results included), each capped, whole thing capped head+tail so the
 *  opening ask and the latest work both survive. */
export function transcript(messages: readonly Message[]): string {
  const line = (m: Message): string => {
    const body = m.role === "tool" ? m.result ?? "" : "text" in m ? m.text ?? "" : "";
    const clip = body.length > 600 ? `${body.slice(0, 600)}…` : body;
    return `[${m.role}] ${clip}`;
  };
  const full = messages.map(line).join("\n");
  if (full.length <= 12_000) return full;
  return `${full.slice(0, 4000)}\n…\n${full.slice(-8000)}`;
}

/** One no-tools call to the live model: summarize `messages`. Null on any
 *  failure (refused, aborted, empty) so the caller can fall back to the
 *  plain dropped-history note. Never emits to the owner: this is bookkeeping. */
export async function summarizeHistory(
  provider: ProviderInfo,
  apiKey: string | null,
  model: string,
  messages: readonly Message[],
  signal: AbortSignal,
): Promise<string | null> {
  try {
    const turn = await collectTurn(
      streamProvider(provider, apiKey ?? undefined, {
        model,
        messages: [
          { role: "system", text: SUMMARY_PROMPT },
          { role: "user", text: transcript(messages) },
        ],
        tools: [],
        maxTokens: 1024,
      }, signal),
      () => {},
    );
    const note = turn.text.trim();
    return note.length >= 20 ? note : null;
  } catch {
    return null;
  }
}

/** Where to cut: a user boundary keeping the last `keepTail` messages, so
 *  an assistant tool_use is never separated from its tool_result. Mirrors
 *  the Rust `cut_index` advice; index 0 (the pinned system message) and
 *  index 1 are never cut away. */
export function summaryCut(messages: readonly Message[], keepTail = 12): number {
  let cut = Math.max(2, messages.length - keepTail);
  while (cut < messages.length && messages[cut]!.role !== "user") cut++;
  return cut >= messages.length || cut <= 1 ? messages.length : cut;
}

/** Replace everything between the pinned head and `cut` with one user
 *  message carrying the summary (or, when summarization failed, the plain
 *  note plus the original ask) and any skills still in force. */
export function applyCompactionNote(messages: Message[], cut: number, summary: string | null): void {
  const carried = carriedSkills(messages.slice(1, cut), messages.slice(cut));
  const skills = carried ? `\n\n${CARRIED_HEAD}\n${carried}` : "";
  let note: string;
  if (summary) {
    note = `[Earlier in this conversation, compacted. Continuation note:\n${summary}]${skills}`;
  } else {
    const asked = messages.find((m) => m.role === "user" && "text" in m && typeof m.text === "string" && m.text.trim()) as { text: string } | undefined;
    note = `[Earlier in this conversation was dropped to fit the context window.${asked ? `\n\nWhat they asked for:\n${asked.text}` : ""}]${skills}`;
  }
  messages.splice(1, cut - 1, { role: "user", text: note });
}
