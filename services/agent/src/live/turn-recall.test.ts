// Recall is a code path: past questions read disk, never the camera, and an
// empty result is an honest "I don't have it" — not a guess.
import { expect, test, vi } from "vitest";
import type { ChatRequest, Message } from "@companion/harness";
import type { SseEvent } from "@companion/shared";

const h = vi.hoisted(() => ({ hits: [] as { seq: number; chatId: string; role: "user" | "assistant"; createdAt: string; text: string }[], next: "I found it on my saved screen." }));

vi.mock("@companion/harness", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@companion/harness")>()),
  streamProvider: (_p: unknown, _k: unknown, req: ChatRequest) => { asked.push(req); return req; },
}));
const asked: ChatRequest[] = [];
vi.mock("../providers.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../providers.js")>()),
  resolveLive: () => ({ provider: { keyless: true, protocol: "anthropic" }, model: "m", apiKey: null }),
  liveReasoning: () => ({}),
}));
vi.mock("../turn.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../turn.ts")>()),
  collectTurn: async (_req: ChatRequest, emit: (e: SseEvent) => unknown) => {
    await emit({ type: "text_delta", text: h.next });
    return { text: h.next, reasoning: "", toolCalls: [], usage: { input: 1, output: 1 } };
  },
}));
vi.mock("../tool-images.js", () => ({ prepareToolImages: async (m: Message[]) => m, takesImages: async () => true, readPictures: async () => "" }));
vi.mock("@companion/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@companion/db")>()),
  listChats: () => [{ id: "c1", title: "Old chat" }],
  searchMessages: () => h.hits,
  searchFacts: () => [],
  rememberOwnerFace: () => {},
}));

import { LiveTurnRunner } from "./turn-runner.ts";
import { NO_RECALL } from "../memory/recall.ts";
import { ToolSet } from "../capabilities/dispatch.ts";
import { allowAll } from "../capabilities/approval.ts";
const noTools = new ToolSet([]);
const run = async (text: string, frames: { data: string; mime: string; source?: "camera" }[] = []) => {
  asked.length = 0;
  const events: SseEvent[] = [];
  await new LiveTurnRunner(noTools, {}, { approve: allowAll }).runTurn(text, frames as never, (e) => { events.push(e); }, new AbortController().signal);
  return { events, text: events.flatMap((e) => (e.type === "text_delta" ? [e.text] : [])).join("") };
};

test("a past question reads saved words and never attaches the camera", async () => {
  h.hits = [{ seq: 55, chatId: "c1", role: "assistant", createdAt: "2026-12-08T16:00:00.000Z", text: "boutinelaunderwear on the screen" }];
  const { events, text } = await run("What brand was on my screen?", [{ data: "aGVsbG8=", mime: "image/jpeg", source: "camera" }]);
  expect(text).toBe("I found it on my saved screen.");
  const sent = JSON.stringify(asked[0]!.messages);
  expect(sent).toContain("FROM OPENLIVE'S SAVED FILES");
  expect(sent).toContain("boutinelaunderwear");
  expect(sent).not.toContain("aGVsbG8=");
});

test("no saved hit is spoken honestly, with no model call", async () => {
  h.hits = [];
  const { text } = await run("Did I ever mention Instagram?");
  expect(text).toBe(NO_RECALL);
  expect(asked).toHaveLength(0);
});

test("chain-of-thought is never spoken", async () => {
  h.hits = [{ seq: 1, chatId: "c1", role: "assistant", createdAt: "2026-12-08T16:00:00.000Z", text: "some saved words" }];
  h.next = "The user wants to know if I have this. I need to check my memory files before answering.";
  const { text } = await run("What did I say about that?");
  expect(text).toBe("");
});

test("a marked final answer after leaked thinking is spoken without the thinking", async () => {
  h.hits = [{ seq: 1, chatId: "c1", role: "assistant", createdAt: "2026-12-08T16:00:00.000Z", text: "some saved words" }];
  h.next = "Thinking Process:\n\nAnalyze the Request: answer from the view.\nCamera View: a guessed person.\nFinal answer: She is the woman on the shared screen.";
  const { text } = await run("What did I say about that?");
  expect(text).toBe("She is the woman on the shared screen.");
  expect(text).not.toContain("Thinking Process");
  expect(text).not.toContain("Camera View");
});
