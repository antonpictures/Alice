import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILTIN_PROVIDERS, withSettings, type Message } from "@companion/harness";

process.env.OPENLIVE_HOME = mkdtempSync(join(tmpdir(), "openlive-toolimg-"));
const { prepareToolImages, takesImages } = await import("./tool-images");

const ollama = withSettings(BUILTIN_PROVIDERS.find((p) => p.id === "ollama")!, { ollamaBaseUrl: "http://ollama.test:11434" });
const groq = BUILTIN_PROVIDERS.find((p) => p.id === "groq")!;
const signal = new AbortController().signal;

const shot: Message[] = [
  { role: "user", text: "what is on screen" },
  { role: "assistant", toolCalls: [{ id: "c1", name: "screenshot", arguments: "{}" }] },
  { role: "tool", callId: "c1", name: "screenshot", result: "The screen, 800 by 600.", images: [{ data: "AAA", mime: "image/png" }] },
];

/** Ollama's /api/show for capabilities, and a Chat Completions stream for the vision model's description. */
function serve(capabilities: string[], description = "A Safari window showing apple.com.") {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(String(url));
    if (String(url).endsWith("/api/show")) return Response.json({ capabilities });
    const chunk = { choices: [{ delta: { content: description } }] };
    return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { status: 200 });
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("takesImages", () => {
  it("asks Ollama at the configured address, and remembers the answer", async () => {
    const calls = serve(["completion", "vision"]);
    expect(await takesImages(ollama, "llava:7b")).toBe(true);
    expect(await takesImages(ollama, "llava:7b")).toBe(true);
    expect(calls).toEqual(["http://ollama.test:11434/api/show"]);
  });

  it("falls back to the picker's heuristic when nothing can say", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }));
    expect(await takesImages(ollama, "text-embedding-thing")).toBe(false);
    expect(await takesImages({ ...groq, catalogId: undefined } as typeof groq, "some-chat-model")).toBe(true);
  });
});

describe("prepareToolImages", () => {
  const live = (model: string) => ({ provider: ollama, model, apiKey: null });

  it("leaves pictures in place for a model that sees", async () => {
    serve(["completion", "vision"]);
    expect(await prepareToolImages(shot, live("see:1"), signal, new Map(), () => null)).toBe(shot);
  });

  it("has the vision model describe the picture once, for a model that cannot see", async () => {
    const calls = serve(["completion"]);
    const eyes = { provider: groq, model: "llama-4-scout", apiKey: "k" };
    const described = new Map<string, string>();
    const first = await prepareToolImages(shot, live("blind:1"), signal, described, () => eyes);
    const tool = first[2] as Extract<Message, { role: "tool" }>;
    expect(tool.images).toBeUndefined();
    expect(tool.result).toContain("The screen, 800 by 600.");
    expect(tool.result).toContain("llama-4-scout looked at the picture");
    expect(tool.result).toContain("A Safari window showing apple.com.");
    expect(shot[2]).toHaveProperty("images");
    await prepareToolImages(shot, live("blind:1"), signal, described, () => eyes);
    expect(calls.filter((u) => u.endsWith("/chat/completions"))).toHaveLength(1);
  });

  it("says plainly that no picture was sent when there is nothing to see with", async () => {
    serve(["completion"]);
    const out = await prepareToolImages(shot, live("blind:2"), signal, new Map(), () => null);
    const tool = out[2] as Extract<Message, { role: "tool" }>;
    expect(tool.images).toBeUndefined();
    expect(tool.result).toMatch(/cannot take images and nothing readable was extracted, so it was not sent\. Do not describe it or say you can see it/);
  });

  it("describes the newest window state's picture too, once per picture", async () => {
    const calls = serve(["completion"]);
    const eyes = { provider: groq, model: "llama-4-scout", apiKey: "k" };
    const described = new Map<string, string>();
    const state: Message[] = [{ role: "user", text: "press save" }, { role: "user", text: "The newest window state:\n1 button Save", images: [{ data: "JPG", mime: "image/jpeg" }], transient: true }];
    const out = await prepareToolImages(state, live("blind:4"), signal, described, () => eyes);
    expect(out[1]).toEqual({ role: "user", transient: true, images: undefined, text: expect.stringContaining("1 button Save\n\n[blind:4 cannot take images, so llama-4-scout looked at the picture") });
    await prepareToolImages(state, live("blind:4"), signal, described, () => eyes);
    expect(calls.filter((u) => u.endsWith("/chat/completions"))).toHaveLength(1);
  });

  it("falls back to the note when the vision model fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).endsWith("/api/show") ? Response.json({ capabilities: ["completion"] }) : new Response("nope", { status: 400 })));
    const out = await prepareToolImages(shot, live("blind:3"), signal, new Map(), () => ({ provider: groq, model: "v", apiKey: "k" }));
    expect((out[2] as { result: string }).result).toContain("was not sent");
  });
});

describe("attached images on ordinary turns", () => {
  const live = (model: string) => ({ provider: ollama, model, apiKey: null });

  it("converts a user-attached image for a blind model instead of sending it raw", async () => {
    serve(["completion"]); // model can't take images
    const attached: Message[] = [{ role: "user", text: "look at this", images: [{ data: "AAA", mime: "image/png" }] }];
    const eyes = { provider: groq, model: "llama-4-scout", apiKey: "k" };
    const out = await prepareToolImages(attached, live("blind:3"), signal, new Map(), () => eyes);
    const msg = out[0] as Extract<Message, { role: "user" }>;
    expect(msg.images).toBeUndefined();
    expect(msg.text).toContain("look at this");
    expect(msg.text).toContain("cannot take images");
    expect(msg.text).toContain("A Safari window showing apple.com.");
    expect(msg.text).toContain("this message");
  });

  it("an attached image with no readable evidence gets an honest note, never invention", async () => {
    serve(["completion"]); // can't take images
    const attached: Message[] = [{ role: "user", text: "look at this", images: [{ data: "AAA", mime: "image/png" }] }];
    const out = await prepareToolImages(attached, live("blind:4"), signal, new Map(), () => null);
    const msg = out[0] as Extract<Message, { role: "user" }>;
    expect(msg.images).toBeUndefined();
    expect(msg.text).toContain("can't read the image");
    expect(msg.text).not.toContain("A Safari window"); // nothing invented
  });
});
