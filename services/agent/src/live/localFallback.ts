// Local-model fallback discovery: when a bound agent (or the configured
// provider) fails the same way three times in a row, the call drops to a
// local Ollama model — whatever is installed — instead of leaving the
// owner repeating themselves into a dead brain. Session-scoped: it sets
// a runner override, never rewrites the person's provider settings.

import { providerInfo } from "../providers.js";
import type { ResolvedLive } from "../providers.js";

export interface LocalCandidate {
  name: string;
  size?: number;
}

/** Pick the fallback model from an Ollama /api/tags listing: the smallest
 *  non-cloud model (fastest to load and answer on a voice call), else the
 *  smallest anything, else null. Pure, so the choice is testable. */
export function pickLocalModel(models: readonly LocalCandidate[]): string | null {
  const usable = models.filter((m) => m.name && !m.name.endsWith(":cloud"));
  const pool = usable.length ? usable : models;
  if (!pool.length) return null;
  return [...pool].sort((a, b) => (a.size ?? Infinity) - (b.size ?? Infinity))[0]!.name;
}

/** The first local model Ollama reports, as a runner-ready override, or
 *  null when Ollama isn't reachable / has nothing. Short timeout: this
 *  runs on an error path, never blocking a turn that could still work. */
export async function discoverLocalModel(timeoutMs = 3000): Promise<ResolvedLive | null> {
  const info = providerInfo("ollama");
  if (!info) return null;
  const base = info.baseURL.replace(/\/v1\/?$/, "");
  try {
    const res = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = (await res.json()) as { models?: LocalCandidate[] };
    const model = pickLocalModel(data.models ?? []);
    return model ? { provider: info, model, apiKey: null, effort: undefined } : null;
  } catch {
    return null;
  }
}
