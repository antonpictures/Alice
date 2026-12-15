// A call LINE: the inference channel a whole call runs on. Every character on
// the call is served by the same line; what changes between lines is who
// operates it (the lead character), whose credits pay, and how fast or good it
// is. The cast does not change with the line.
//
// The list is the owner's (Settings → Website, hosted profile), stored as JSON
// in the `callLines` setting. These seeds are what a fresh install shows.

export interface CallLine {
  /** Stable id, also the operator's character id ("alice", "hermes", …). */
  id: string;
  /** The name visitors see ("Alice of SIFTA Free"). */
  name: string;
  /** The lead character for this line: who greets and chairs on it. */
  operator: string;
  /** Inference, in the app's provider vocabulary. Empty on a CLI-agent line
   *  (the agent binary itself is the channel). */
  provider: string;
  model: string;
  /** Optional second channel when the first is out of credits. */
  fallbackProvider?: string;
  fallbackModel?: string;
}

export const DEFAULT_CALL_LINES: readonly CallLine[] = [
  { id: "alice", name: "Alice of SIFTA Free", operator: "alice", provider: "ollama", model: "" },
  { id: "hermes", name: "Hermes SIFTA Free", operator: "hermes", provider: "openrouter", model: "nvidia/nemotron-3.5-super-vl:free" },
  { id: "opencode", name: "OpenCode Cleopatra Free", operator: "opencode", provider: "", model: "" },
  { id: "kiro", name: "Kiro Carlton Free", operator: "kiro", provider: "", model: "" },
  { id: "codex", name: "Codex Altman Free", operator: "codex", provider: "", model: "" },
  { id: "cursor", name: "Auto Cursor Free", operator: "cursor", provider: "", model: "" },
];

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A saved list, or the seeds. A bad entry is dropped, never guessed at. */
export function parseCallLines(raw: string | undefined): CallLine[] {
  if (!raw || !raw.trim()) return [...DEFAULT_CALL_LINES];
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return [...DEFAULT_CALL_LINES]; }
  if (!Array.isArray(v)) return [...DEFAULT_CALL_LINES];
  const out: CallLine[] = [];
  for (const r of v) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const id = str(o.id), name = str(o.name);
    if (!id || !name) continue;
    out.push({
      id, name,
      operator: str(o.operator) || id,
      provider: str(o.provider),
      model: str(o.model),
      ...(str(o.fallbackProvider) && str(o.fallbackModel) ? { fallbackProvider: str(o.fallbackProvider), fallbackModel: str(o.fallbackModel) } : {}),
    });
  }
  return out.length ? out : [...DEFAULT_CALL_LINES];
}

/** The line by id, or the first one (a stale id never leaves a call brainless). */
export function lineById(lines: readonly CallLine[], id: string | null | undefined): CallLine {
  return lines.find((l) => l.id === id) ?? lines[0]!;
}
