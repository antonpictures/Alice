// What an inference line costs, in the three currencies that actually differ
// between them: where the data goes, how the limit works, and who sees it.
//
// These are labels of fact, never vibes: a local Ollama on loopback really runs
// on this Mac with no quota; anything over the network is sent to its provider
// and we do not invent a remaining-token count or claim its training terms.

import { FREE_SUFFIX, freeModelsFor } from "./live-models";

export interface InferenceLineInput {
  providerId: string;
  model?: string;
  /** The endpoint actually in use (already includes any `ollamaBaseUrl`). */
  baseURL?: string;
  /** Needs no API key (Ollama locally). */
  keyless?: boolean;
  /** A key is saved or the provider needs none. Undefined means unknown. */
  ready?: boolean;
}

export interface InferenceLineFacts {
  local: boolean;
  free: boolean;
  /** `On this Mac` or `Sent to provider`. */
  where: string;
  /** `No quota`, `Free tier · limit not shown`, `Your key · limit not shown`, or `Needs a key`. */
  limit: string;
  /** `Stays on this Mac` or `Provider's terms`. */
  privacy: string;
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

/** True only when `url` is an http(s) endpoint on this computer. */
export function isLoopbackURL(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (u.protocol === "http:" || u.protocol === "https:") && LOOPBACK.has(u.hostname.replace(/^\[|\]$/g, ""));
  } catch { return false; }
}

/** A model whose free status is declared in the provider's own free list or
 *  suffix rule — never guessed from its name. */
function knownFreeModel(providerId: string, model: string): boolean {
  if (!model) return false;
  const suffix = FREE_SUFFIX[providerId];
  if (suffix) return model.endsWith(suffix);
  return !!freeModelsFor(providerId)?.includes(model);
}

/** Facts about one line. Pure and total: anything unknown becomes an honest
 *  label rather than a made-up number. */
export function inferenceLineFacts(input: InferenceLineInput): InferenceLineFacts {
  const local = (input.keyless === true || input.providerId === "ollama") && isLoopbackURL(input.baseURL);
  const free = !local && knownFreeModel(input.providerId, input.model ?? "");
  const ready = input.ready ?? true;
  return {
    local,
    free,
    where: local ? "On this Mac" : "Sent to provider",
    limit: local ? "No quota" : !ready ? "Needs a key" : free ? "Free tier · limit not shown" : "Your key · limit not shown",
    privacy: local ? "Stays on this Mac" : "Provider's terms",
  };
}
