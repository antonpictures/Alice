// The loop-until-done budget and history compaction, against a counting
// fake provider: (1) a turn may run MORE than the old 6 tool steps and
// still ends in words with every call answered; (2) when the last
// request's usage crosses the context policy line, the old history is
// replaced by the model's own continuation note before the next request.
import { expect, test, vi } from "vitest";
import type { ChatRequest, Message } from "@companion/harness";
import type { SseEvent } from "@companion/shared";
import { ToolSet } from "../capabilities/dispatch.ts";
import { allowAll } from "../capabilities/approval.ts";
import { LiveTurnRunner } from "./turn-runner.ts";

const asked: ChatRequest[] = [];
let toolLimit = 0;      // calls to make before answering in words
let callsMade = 0;
let usage = { input: 50, output: 10 };

vi.mock("@companion/harness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@companion/harness")>()),
  streamProvider: (_p: unknown, _k: unknown, req: ChatRequest) => { asked.push(structuredClone(req)); return req; },
}));
vi.mock("../turn.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../turn.ts")>()),
  collectTurn: async (req: ChatRequest, emit: (e: SseEvent) => unknown) => {
    const sys = (req.messages[0] as { text?: string })?.text ?? "";
    if (sys.startsWith("Write a concise continuation note")) {
      return { text: "She was asked to make the invaders game playable; she read Desktop/invaders.html. Left: finish the loop and open it.", reasoning: "", toolCalls: [] as never[], usage: { input: 10, output: 10 } };
    }
    if (callsMade < toolLimit && req.toolChoice !== "none" && req.tools.length) {
      callsMade++;
      await emit({ type: "text_delta", text: "On it." });
      return { text: "On it.", reasoning: "", toolCalls: [{ id: `c${callsMade}`, name: "look", arguments: "{}" }], usage };
    }
    await emit({ type: "text_delta", text: "Done now." });
    return { text: "Done now.", reasoning: "", toolCalls: [] as never[], usage };
  },
}));
vi.mock("../providers.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../providers.js")>()),
  resolveLive: () => ({ provider: { keyless: true, protocol: "anthropic" }, model: "m", apiKey: null }),
  liveReasoning: () => ({}),
}));
vi.mock("../prompt.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("../prompt.ts")>()), buildLivePrompt: () => "SYSTEM" }));
vi.mock("../tool-images.js", () => ({ prepareToolImages: async (m: Message[]) => m, takesImages: async () => true, readPictures: async () => "" }));
vi.mock("../memory/notes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../memory/notes.js")>()),
  rememberedName: () => "George",
}));

const look = new ToolSet([{ name: "look", description: "", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [{ type: "text", text: "seen" }], details: null }) }]);

const speak = (events: SseEvent[]) => (e: SseEvent) => { events.push(e); };

test("a turn runs past the old six-step ceiling and ends in words, every call answered", async () => {
  const prevSteps = process.env.ALICE_MAX_STEPS;
  const prevWindow = process.env.ALICE_CONTEXT_WINDOW;
  delete process.env.ALICE_MAX_STEPS; // production default: 40 tool steps
  delete process.env.ALICE_CONTEXT_WINDOW;
  try {
    asked.length = 0;
    toolLimit = 8; // two more steps than the old cap allowed
    callsMade = 0;
    usage = { input: 50, output: 10 };
    const events: SseEvent[] = [];
    const runner = new LiveTurnRunner(look, {}, { approve: allowAll });
    await runner.runTurn("dig into it thoroughly", [], speak(events), new AbortController().signal);
    const messages = (runner as unknown as { messages: Message[] }).messages;
    const called = messages.flatMap((m) => (m.role === "assistant" ? m.toolCalls ?? [] : []).map((c) => c.id));
    const answered = messages.flatMap((m) => (m.role === "tool" ? [m.callId] : []));
    expect(called).toHaveLength(8);
    expect(answered).toEqual(called);
    expect(messages.at(-1)).toMatchObject({ role: "assistant", text: "Done now." });
    expect(events.some((e) => e.type === "error")).toBe(false);
  } finally {
    if (prevSteps === undefined) delete process.env.ALICE_MAX_STEPS; else process.env.ALICE_MAX_STEPS = prevSteps;
    if (prevWindow === undefined) delete process.env.ALICE_CONTEXT_WINDOW; else process.env.ALICE_CONTEXT_WINDOW = prevWindow;
  }
});

test("usage over the policy line compacts history into the model's continuation note", async () => {
  const prevWindow = process.env.ALICE_CONTEXT_WINDOW;
  process.env.ALICE_CONTEXT_WINDOW = "1024"; // tiny window: 1000 used tokens is over 85%
  try {
    asked.length = 0;
    toolLimit = 0;
    callsMade = 0;
    usage = { input: 50, output: 10 };
    const runner = new LiveTurnRunner(look, {}, { approve: allowAll });
    const history: Message[] = [{ role: "user", text: "EARLY-ASK make the invaders game playable" }];
    for (let i = 0; i < 7; i++) {
      history.push({ role: "assistant", text: `step ${i} done` });
      history.push({ role: "user", text: `more ${i}` });
    }
    runner.seed(history);
    (runner as unknown as { lastInputTokens: number }).lastInputTokens = 1000;
    const events: SseEvent[] = [];
    await runner.runTurn("keep going", [], speak(events), new AbortController().signal);
    // The summary call happened (system prompt asks for the note)…
    const summaryCall = asked.find((r) => ((r.messages[0] as { text?: string })?.text ?? "").startsWith("Write a concise continuation note"));
    expect(summaryCall).toBeDefined();
    expect(summaryCall!.messages.some((m) => "text" in m && typeof m.text === "string" && m.text.includes("EARLY-ASK"))).toBe(true);
    // …and the first real request after it carries the note, not the early ask text.
    const firstReal = asked.find((r) => !((r.messages[0] as { text?: string })?.text ?? "").startsWith("Write a concise continuation note"))!;
    const flat = firstReal.messages.map((m) => ("text" in m ? m.text : "")).join("\n");
    expect(flat).toContain("compacted");
    expect(flat).toContain("invaders game playable");
    expect(flat).not.toContain("EARLY-ASK");
    expect(events.some((e) => e.type === "error")).toBe(false);
  } finally {
    if (prevWindow === undefined) delete process.env.ALICE_CONTEXT_WINDOW; else process.env.ALICE_CONTEXT_WINDOW = prevWindow;
  }
});
