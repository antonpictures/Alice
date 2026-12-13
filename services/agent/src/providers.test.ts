import { describe, expect, it, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.OPENLIVE_HOME = mkdtempSync(join(tmpdir(), "openlive-prov-"));

const { setSetting } = await import("@companion/db");
const { liveReasoning, providerInfo, resolveLive } = await import("./providers");

// A local provider is keyless — picking it must not fall through to a keyed
// default the user never chose (issue #13: Ollama → "No API key for Anthropic").
describe("resolveLive", () => {
  beforeAll(async () => { await setSetting("liveProviderId", "ollama"); await setSetting("liveModel", "qwen3:8b"); });

  it("honours a keyless provider with no API keys configured", () => {
    const { provider, model, apiKey } = resolveLive();
    expect(provider.id).toBe("ollama");
    expect(provider.keyless).toBe(true);
    expect(model).toBe("qwen3:8b");
    expect(apiKey).toBeNull();
  });

  it("reaches Ollama at the configured address", async () => {
    await setSetting("ollamaBaseUrl", "http://nas.local:11434");
    expect(resolveLive().provider.baseURL).toBe("http://nas.local:11434/v1");
    await setSetting("ollamaBaseUrl", "");
    expect(resolveLive().provider.baseURL).toBe("http://localhost:11434/v1");
  });

  it("keeps the chosen provider when it has no key, rather than answering from another", async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = "test-not-a-real-key";
    await setSetting("liveProviderId", "openai");
    try {
      const { provider, apiKey } = resolveLive();
      expect(provider.id).toBe("openai");
      expect(apiKey).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = saved;
      await setSetting("liveProviderId", "ollama");
    }
  });
});

describe("liveReasoning", () => {
  const live = (id: string, model: string, effort?: "low" | "high") => ({ provider: providerInfo(id)!, model, apiKey: null, effort });

  it("sends no reasoning setting to a model without a reasoning channel", () => {
    expect(liveReasoning(live("ollama", "llama3.2", "high"))).toEqual({});
    expect(liveReasoning(live("openai", "gpt-4o", "high"))).toEqual({});
  });

  it("leaves Ollama thinking at the model's own default on auto, whatever the family", () => {
    expect(liveReasoning(live("ollama", "frob/ternary-bonsai-2.5:27b"))).toEqual({});
    expect(liveReasoning(live("ollama", "qwen3.5:0.8b"))).toEqual({});
    expect(liveReasoning(live("ollama", "AliceG4U:latest"))).toEqual({});
    expect(liveReasoning(live("ollama", "llama3.2"))).toEqual({}); // no thinking channel: nothing to send
    expect(liveReasoning(live("ollama", "frob/ternary-bonsai-2.5:27b", "high"))).toEqual({ reasoningEffort: "high" });
  });

  it("leaves Qwen4 reasoning to the picker: auto thinks, a chosen effort lands, only None forces none", () => {
    const qwen4 = "Qwen4-35B-A3B-GGUF:UD-IQ3_XXS";
    // Auto: nothing sent, the model's own thinking stands.
    expect(liveReasoning(live("ollama", qwen4))).toEqual({});
    // A chosen effort (incl. the "low" a lean turn passes) lands as-is.
    expect(liveReasoning(live("ollama", qwen4, "low"))).toEqual({ reasoningEffort: "low" });
    expect(liveReasoning(live("ollama", qwen4, "high"))).toEqual({ reasoningEffort: "high" });
    // Picker = None: off, whatever else was passed.
    expect(liveReasoning({ ...live("ollama", qwen4), reasoningOff: true })).toEqual({ reasoningEffort: "none" });
    expect(liveReasoning({ ...live("ollama", qwen4, "low"), reasoningOff: true })).toEqual({ reasoningEffort: "none" });
    expect(liveReasoning({ ...live("ollama-cloud", qwen4), reasoningOff: true })).toEqual({ reasoningEffort: "none" });
    // No thinking channel: nothing to send, None included.
    expect(liveReasoning({ ...live("ollama", "llama3.2"), reasoningOff: true })).toEqual({});
  });

  it("keeps auto minimal for OpenAI and thinking-free for Anthropic", () => {
    expect(liveReasoning(live("openai", "gpt-5"))).toEqual({ reasoningEffort: "minimal" });
    expect(liveReasoning(live("anthropic", "claude-sonnet-4-6"))).toEqual({});
  });

  it("passes a chosen effort through", () => {
    expect(liveReasoning(live("openai", "gpt-5", "high"))).toEqual({ reasoningEffort: "high" });
    expect(liveReasoning(live("anthropic", "claude-sonnet-4-6", "low"))).toEqual({ effort: "low" });
  });
});
