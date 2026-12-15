import {
  listProviders, createProvider, updateProvider,
  getProviderApiKey, getSetting, getAllSettings,
} from "@companion/db";
import {
  BUILTIN_PROVIDERS, envKeyFor, isReasoningModel, resolveApiMode, withSettings,
  type ChatRequest, type ProviderInfo, type Effort,
} from "@companion/harness";
import { lineById, parseCallLines, type CallLine } from "@companion/shared";

// Provider-neutral resolution. Keys live in the DB `providers` table (kind =
// harness provider id) or fall back to the provider's declared env vars.

export function providerInfo(id: string): ProviderInfo | undefined {
  const p = BUILTIN_PROVIDERS.find((b) => b.id === id);
  return p && withSettings(p, { ollamaBaseUrl: getSetting("ollamaBaseUrl") });
}

// Seed a DB provider row for every builtin whose env key is present, so a host
// that DID set an env key is usable without opening Settings. Keys are normally
// entered in the UI; this is just a convenience fallback. First one becomes default.
export async function ensureSeedProviders(): Promise<void> {
  const existing = listProviders();
  let seededDefault = existing.some((p) => p.isDefault);
  for (const p of BUILTIN_PROVIDERS) {
    const envKey = p.envKeys?.map((k) => process.env[k]?.trim()).find(Boolean) || null;
    if (!envKey) continue;
    const row = existing.find((e) => e.kind === p.id);
    if (!row) {
      await createProvider({ name: p.name, kind: p.id, apiKey: envKey, isDefault: !seededDefault });
      seededDefault = true;
    } else if (!row.hasKey) {
      await updateProvider(row.id, { apiKey: envKey });
    }
  }
}

// Decrypted key for a provider id: DB row first, then the provider's env vars.
function getProviderKey(providerId: string): string | null {
  const row = listProviders().find((p) => p.kind === providerId);
  const dbKey = row ? getProviderApiKey(row.id) : null;
  if (dbKey) return dbKey;
  const info = providerInfo(providerId);
  return info?.envKeys?.map((k) => process.env[k]?.trim()).find(Boolean) || null;
}

export interface ResolvedLive {
  provider: ProviderInfo;
  model: string;
  apiKey: string | null;
  /** User's effort override, or undefined = auto (lowest, for smoothest voice). */
  effort?: Effort;
  /** The effort picker said "none": this spoken turn sends no thinking. */
  reasoningOff?: boolean;
}

/**
 * How hard a spoken turn thinks, in the form its provider accepts. Auto lets
 * each model's own default stand: OpenAI gets "minimal" (it cannot switch
 * thinking off), Anthropic gets no thinking block, and Ollama gets nothing at
 * all, so a thinking model thinks. A model with no reasoning channel gets
 * nothing, because OpenAI and Ollama both reject a reasoning setting on one.
 */
export function liveReasoning({ provider, model, effort, reasoningOff }: ResolvedLive): Pick<ChatRequest, "effort" | "reasoningEffort"> {
  // Ollama thinking models default ON in their Modelfile (Bonsai, Qwen3.5,
  // Qwen4, Gemma4, AliceG4U all ship thinking=true). Auto sends nothing and
  // the model's own thinking stands — the owner chooses, up top, when a
  // spoken turn should think less or not at all ("none" in the effort picker
  // arrives as reasoningOff). A chosen effort still needs a reasoning model
  // to land on; a model with no thinking channel gets nothing. Verified
  // against Ollama 0.40.22: reasoning effort "none" yields message-only
  // output, reasoning_tokens 0.
  if (provider.id === "ollama" || provider.id === "ollama-cloud") {
    if (reasoningOff) return isReasoningModel(model) ? { reasoningEffort: "none" } : {};
    if (effort) return isReasoningModel(model) ? { reasoningEffort: effort } : {};
    return {};
  }
  if (!isReasoningModel(model)) return {};
  if (provider.protocol === "openai") return { reasoningEffort: reasoningOff ? "none" : effort ?? "minimal" };
  return reasoningOff ? {} : effort ? { effort } : {};
}

/** API mode as the whole app resolves it: the provider the person chose, even
 *  one that cannot run yet, so the turn fails naming the fix instead of quietly
 *  answering from a provider they never picked. */
export function resolveLive(): ResolvedLive {
  const { provider, model, effort, reasoningOff } = resolveApiMode(getAllSettings(), listProviders(), (p) => !!envKeyFor(p));
  return { provider, model, apiKey: getProviderKey(provider.id), effort, reasoningOff };
}

/** One named provider + model, resolved the same way `resolveLive` resolves
 *  the configured pair: a character's own brain. Null when the provider is
 *  not a known builtin or no model was named. */
export function resolveLiveFor(providerId: string, model: string): ResolvedLive | null {
  const provider = providerInfo(providerId.trim());
  const m = model.trim();
  if (!provider || !m) return null;
  return { provider, model: m, apiKey: getProviderKey(provider.id) };
}

/** Whether a resolved brain can actually take a turn: a model is named, and
 *  it is keyless or a key is at hand. */
/** Whether a resolved brain can actually take a turn: a model is named, and
 *  it is keyless or a key is at hand. */
export function liveReady(live: ResolvedLive | null): boolean {
  return !!live?.model && (!!live.apiKey || !!live.provider.keyless);
}

/** The website's own cast → brain map (Settings → Website, hosted profile
 *  only): what each character answers on for visitors, and the name the site
 *  shows for that model. Owner-set, never a visitor's. */
export interface HostedBrain {
  provider: string; model: string; label?: string;
  /** The site's face and voice for this character, overriding the card's:
   *  a portrait URL (e.g. /portraits/x.png) and a cloned voice profile id. */
  portrait?: string; ttsVoice?: string; ttsMode?: "browser" | "server";
}

/** The call lines the website offers (Settings → Website), seeds included. */
export function callLines(): CallLine[] {
  return parseCallLines(getSetting("callLines"));
}

/** The line a call runs on when none was picked for it. */
export function defaultLineId(): string {
  const lines = callLines();
  const saved = getSetting("callLine")?.trim();
  return lineById(lines, saved).id;
}

export function hostedBrains(): Record<string, HostedBrain> {
  let raw: unknown;
  try { raw = JSON.parse(getSetting("hostedBrains") || "{}"); } catch { return {}; }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, HostedBrain> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object") continue;
    const { provider, model, label, portrait, ttsVoice } = v as Record<string, unknown>;
    const p = typeof provider === "string" ? provider.trim() : "";
    const m = typeof model === "string" ? model.trim() : "";
    const img = typeof portrait === "string" ? portrait.trim() : "";
    const voice = typeof ttsVoice === "string" ? ttsVoice.trim() : "";
    if (!p && !m && !img && !voice) continue;
    out[id] = {
      provider: p, model: m,
      ...(typeof label === "string" && label.trim() ? { label: label.trim() } : {}),
      ...(typeof portrait === "string" && portrait.trim() ? { portrait: portrait.trim() } : {}),
      ...(typeof ttsVoice === "string" && ttsVoice.trim() ? { ttsVoice: ttsVoice.trim() } : {}),
    };
  }
  return out;
}

/** The brain the website gave this character, if any: resolved like any other
 *  brain, so a missing key fails by name instead of quietly borrowing one. */
export function hostedBrainFor(characterId: string): ResolvedLive | null {
  const b = hostedBrains()[characterId];
  return b && b.provider && b.model ? resolveLiveFor(b.provider, b.model) : null;
}
