import { BUILTIN_PROVIDERS, providerLineModel } from "@companion/harness/registry";
import { isProviderLine, parseCallLines, withProviderLines, type CallLine } from "@companion/shared";

// The browser's copy of the agent's roster: saved Cast lines plus one automatic
// line per provider with a saved key. Both sides call the same shared merge,
// so a key saved or cleared in Settings shows up in every Cast menu at once.

type ProviderRow = { kind: string; hasKey: boolean; name?: string };

const displayNames = (raw: string | undefined): Record<string, string> => {
  try {
    const v: unknown = JSON.parse(raw || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, string> : {};
  } catch { return {}; }
};

const registryName = (id: string): string => BUILTIN_PROVIDERS.find((p) => p.id === id)?.name ?? id;

/** Only the lines the owner edits/saves. A derived line must never land in the
 *  saved Cast JSON, or it would stop being automatic. */
export function explicitCallLines(raw: string | undefined): CallLine[] {
  return parseCallLines(raw).filter((l) => !isProviderLine(l));
}

/** The full roster: explicit lines plus automatic API-key lines. */
export function effectiveCallLines(raw: string | undefined, providers: readonly ProviderRow[], providerNamesRaw?: string): CallLine[] {
  const names = displayNames(providerNamesRaw);
  const active = providers
    .filter((p) => p.hasKey)
    .map((p) => ({ id: p.kind, name: names[p.kind]?.trim() || registryName(p.kind) || p.name?.trim() || p.kind }));
  return withProviderLines(explicitCallLines(raw), active, providerLineModel);
}
