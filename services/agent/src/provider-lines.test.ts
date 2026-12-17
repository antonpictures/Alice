import { describe, expect, it } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENLIVE_HOME = mkdtempSync(join(tmpdir(), "openlive-provider-lines-"));

const { clearProviderKey, listProviders, setSetting, updateProvider, upsertProviderByKind } = await import("@companion/db");
const { DEFAULT_CALL_LINES } = await import("@companion/shared");
const { callLines, characterSpeedFor } = await import("./providers.js");
const { characterCards } = await import("./characters/catalog.js");

const auto = () => callLines().find((l) => l.id === "provider-inception");

describe("a saved API key is a Cast line and a host character", () => {
  it("adds a line and a host character, hides both when the key is cleared, restores them unchanged", async () => {
    await setSetting("callLines", JSON.stringify(DEFAULT_CALL_LINES));
    await setSetting("providerDisplayNames", JSON.stringify({ inception: "My Mercury" }));
    expect(auto()).toBeUndefined();
    expect(characterCards().some((c) => c.id === "provider-inception")).toBe(false);

    const row = await upsertProviderByKind("inception", "Inception", "sk-test");
    await setSetting("characterSpeeds", JSON.stringify({ "provider-inception": 1.13 }));
    expect(characterSpeedFor("provider-inception")).toBe(1.13);
    expect(characterSpeedFor("alice")).toBeUndefined();
    expect(auto()).toMatchObject({
      id: "provider-inception",
      name: "My Mercury",
      operator: "provider-inception",
      provider: "inception",
      model: "mercury-3",
    });
    const card = characterCards().find((c) => c.id === "provider-inception");
    expect(card).toMatchObject({ name: "My Mercury", desk: "Inference", derived: true });

    await clearProviderKey(row.id);
    expect(auto()).toBeUndefined();
    expect(characterCards().some((c) => c.id === "provider-inception")).toBe(false);

    await updateProvider(row.id, { apiKey: "sk-refilled" });
    expect(auto()).toEqual({ id: "provider-inception", name: "My Mercury", operator: "provider-inception", provider: "inception", model: "mercury-3" });
    expect(characterCards().some((c) => c.id === "provider-inception")).toBe(true);
    expect(listProviders().some((p) => p.kind === "inception" && p.hasKey)).toBe(true);
  });

  it("never duplicates a provider that already has a Cast line", async () => {
    await upsertProviderByKind("nvidia", "NVIDIA NIM", "sk-test");
    expect(callLines().filter((l) => l.provider === "nvidia")).toHaveLength(1);
    expect(characterCards().some((c) => c.id === "provider-nvidia")).toBe(false);
  });
});
