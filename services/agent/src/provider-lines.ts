import { getSetting, listProviders } from "@companion/db";
import { BUILTIN_PROVIDERS, providerLineModel } from "@companion/harness/registry";
import { isProviderLine, parseCallLines, withProviderLines, type CallLine } from "@companion/shared";

// A Cast line is normally hand-curated. A provider whose API key is saved but
// has no line of its own also gets one automatically: the key IS the character
// on this install. The line is derived on every read (never written into the
// Cast list), so clearing the key hides it and re-adding the key restores the
// same id, name and voice assignment.

function displayNames(): Record<string, string> {
  try {
    const v: unknown = JSON.parse(getSetting("providerDisplayNames") || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, string> : {};
  } catch { return {}; }
}

const registryName = (id: string): string => BUILTIN_PROVIDERS.find((p) => p.id === id)?.name ?? id;

/** Saved Cast lines, without the automatic ones. This is the list the owner edits. */
export function explicitCallLines(): CallLine[] {
  return parseCallLines(getSetting("callLines"));
}

/** The roster every call surface uses: saved lines + one per active API key. */
export function effectiveCallLines(): CallLine[] {
  const names = displayNames();
  const active = listProviders()
    .filter((p) => p.hasKey)
    .map((p) => ({ id: p.kind, name: names[p.kind]?.trim() || registryName(p.kind) }));
  return withProviderLines(explicitCallLines(), active, providerLineModel);
}

/** Just the key-backed lines, for the host characters synthesized in the catalog. */
export function providerHostLines(): CallLine[] {
  return effectiveCallLines().filter(isProviderLine);
}
