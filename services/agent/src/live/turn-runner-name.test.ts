// She can change the user's name generatively: when a turn teaches memory
// the owner's name — by his explicit words OR by her own `remember` call
// mid-turn — the display name follows, so the transcript stamps it from the
// next turn on. Own data dir (like session-cut), so seeded notes never leak
// into other files' shared test home.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import type { ChatRequest } from "@companion/harness";

const dir = mkdtempSync(join(tmpdir(), "ol-name-"));
process.env.OPENLIVE_HOME = dir;
process.env.ALICE_BUS_SOCK = "/nonexistent/alice-bus-name-test.sock";

// The model saves the name itself on the first turn, then just answers.
// "silent-think" instead thinks without speaking on the first step, like a
// thinking model that drafts its answer in the reasoning channel and stops.
let calls = 0;
let mode: "remember" | "silent-think" = "remember";
export const __setMode = (m: typeof mode) => { mode = m; };
vi.mock("../turn.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../turn.ts")>()),
  collectTurn: async (req: ChatRequest, emit: (e: { type: string; text?: string }) => unknown) => {
    calls++;
    if (mode === "silent-think" && calls === 1) {
      return {
        text: "", reasoning: "The user has just opened a browser with a page visible. I need to describe what is on the screen.",
        toolCalls: [],
        usage: { input: 1, output: 1 },
      };
    }
    if (calls === 1) {
      const text = "Got it.";
      await emit({ type: "text_delta", text });
      return {
        text, reasoning: "",
        toolCalls: [{ id: "c1", name: "remember", arguments: JSON.stringify({ note: "The user's name is Catalina." }) }],
        usage: { input: 1, output: 1 },
      };
    }
    const text = "Here is what I found.";
    await emit({ type: "text_delta", text });
    return { text, reasoning: "", toolCalls: [], usage: { input: 1, output: 1 } };
  },
}));
vi.mock("@companion/harness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@companion/harness")>()),
  streamProvider: (_p: unknown, _k: unknown, req: ChatRequest) => req,
}));
vi.mock("../providers.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../providers.js")>()),
  resolveLive: () => ({ provider: { keyless: true, protocol: "anthropic" }, model: "m", apiKey: null }),
  liveReasoning: () => ({}),
}));
vi.mock("../prompt.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../prompt.ts")>()),
  buildLivePrompt: () => "SYSTEM",
  buildCompactLivePrompt: () => "COMPACT RULES",
  assistantName: () => "Alice",
}));
vi.mock("../tool-images.js", () => ({ prepareToolImages: async (m: unknown) => m, takesImages: async () => true, readPictures: async () => "" }));
// Witness the write: the real settings file is untouched, but the call proves
// the turn decided the display name should change.
vi.mock("@companion/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@companion/db")>()),
  setSetting: vi.fn(async () => {}),
}));

const { LiveTurnRunner } = await import("./turn-runner.ts");
const { ToolSet } = await import("../capabilities/dispatch.ts");
const { allowAll } = await import("../capabilities/approval.ts");
const { ASSISTANT_TOOLS } = await import("../capabilities/assistant.ts");
const { setSetting } = await import("@companion/db");
const { clearNotes, rememberedName } = await import("../memory/notes.ts");

afterEach(async () => { await clearNotes(); calls = 0; mode = "remember"; vi.mocked(setSetting).mockClear(); });

test("a name she saves herself becomes the display name", async () => {
  expect(rememberedName()).toBeNull();
  const runner = new LiveTurnRunner(new ToolSet(ASSISTANT_TOOLS), {}, { approve: allowAll, chatId: "name-gen-chat" });
  await runner.runTurn("we just met", [], () => {}, new AbortController().signal);
  expect(rememberedName()).toBe("Catalina");
  expect(vi.mocked(setSetting)).toHaveBeenCalledWith("displayName", "Catalina");
});

test("thinking without speaking is re-asked once, not saved as a blank bubble", async () => {
  __setMode("silent-think");
  const runner = new LiveTurnRunner(new ToolSet(ASSISTANT_TOOLS), {}, { approve: allowAll, chatId: "think-chat" });
  const said: string[] = [];
  await runner.runTurn("what do you see?", [], (e: { type: string; text?: string }) => { if (e.type === "text_delta" && e.text) said.push(e.text); }, new AbortController().signal);
  // First step thought only, the retry spoke: two model calls, one voiced reply.
  expect(calls).toBe(2);
  expect(said.join("")).toContain("Here is what I found.");
});
