import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILTIN_PROVIDERS, withSettings, type Message } from "@companion/harness";

process.env.OPENLIVE_HOME = mkdtempSync(join(tmpdir(), "openlive-toolimg-"));

// The Rust organ is the only reader: OCR or nothing. Stub it so the tests never
// spawn a binary, and so "read nothing" is testable.
const read = vi.fn<(bytes: Buffer, opts?: unknown) => Promise<{ ok: boolean; text: string; ocr: boolean; truncated: boolean } | null>>();
vi.mock("./aliceVision.js", () => ({ aliceVisionRead: (b: Buffer, o?: unknown) => read(b, o) }));
const mirage = vi.fn<(bytes: Buffer, compact?: boolean) => Promise<{ text: string; quality?: string } | null>>();
vi.mock("./mirage.js", () => ({ mirageRead: (b: Buffer, c?: boolean) => mirage(b, c) }));

const { prepareToolImages, takesImages, readPictures } = await import("./tool-images");

const ollama = withSettings(BUILTIN_PROVIDERS.find((p) => p.id === "ollama")!, { ollamaBaseUrl: "http://ollama.test:11434" });
const groq = BUILTIN_PROVIDERS.find((p) => p.id === "groq")!;

const shot: Message[] = [
  { role: "user", text: "what is on screen" },
  { role: "assistant", toolCalls: [{ id: "c1", name: "screenshot", arguments: "{}" }] },
  { role: "tool", callId: "c1", name: "screenshot", result: "The screen, 800 by 600.", images: [{ data: "AAA", mime: "image/png" }] },
];

/** Ollama's /api/show answers what the model can do. */
function serve(capabilities: string[]) {
  const calls: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(String(url));
    if (String(url).endsWith("/api/show")) return Response.json({ capabilities });
    return new Response("nope", { status: 400 });
  }));
  return calls;
}

const reads = (text: string) => {
  read.mockResolvedValue({ ok: text.length > 0, text, ocr: text.length > 0, truncated: false });
};

afterEach(() => {
  vi.unstubAllGlobals();
  read.mockReset();
  mirage.mockReset();
});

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

describe("readPictures", () => {
  it("keeps a frame's source label on its reading, per picture", async () => {
    mirage.mockResolvedValue({ text: "A dark room." });
    const out = await readPictures([
      { data: "AAA", mime: "image/png", label: "This picture is the live webcam: the owner, in person, right now." },
      { data: "BBB", mime: "image/png", label: "This picture is the shared screen: what you and the owner are watching together." },
    ]);
    expect(out).toContain("live webcam");
    expect(out).toContain("shared screen");
    expect(out).toContain("Vision reader read:");
    // Unlabelled pictures read exactly as before (no prefix invented).
    const plain = await readPictures([{ data: "AAA", mime: "image/png" }]);
    expect(plain).not.toContain("Vision reader read:");
  });

  it("carries Mirage's measurement line even when Mirage reads the picture", async () => {
    mirage.mockResolvedValue({ text: "A dark room.", quality: "very dark, little detail" });
    const out = await readPictures([{ data: "AAA", mime: "image/png" }]);
    expect(out).toContain("A dark room.");
    expect(out).toContain("[Picture measurement: very dark, little detail]");
    expect(read).not.toHaveBeenCalled(); // OCR fallback not needed
  });

  it("hedges when Mirage's brand reading and OCR share no brand token", async () => {
    mirage.mockResolvedValue({
      text: JSON.stringify({ text: [{ string: "RUIHAO" }, { string: "knit hat" }] }),
      quality: "normal brightness, good detail",
    });
    (read as any).mockResolvedValue({ ok: true, text: "CK KLEIN", ocr: true, truncated: false });
    const out = await readPictures([{ data: "AAA", mime: "image/png" }]);
    expect(out).toContain("RUIHAO");
    expect(out).toContain("Text reading uncertain");
    expect(out).toContain("CK KLEIN");
    expect(out).toContain("say it is unclear rather than naming one");
  });

  it("does not hedge when both readers agree on the brand token", async () => {
    mirage.mockResolvedValue({
      text: JSON.stringify({ text: [{ string: "CK KLEIN" }] }),
      quality: "normal brightness, good detail",
    });
    (read as any).mockResolvedValue({ ok: true, text: "CK KLEIN JEANS", ocr: true, truncated: false });
    const out = await readPictures([{ data: "AAA", mime: "image/png" }]);
    expect(out).not.toContain("Text reading uncertain");
  });

  it("returns the words the organ read, and nothing when it read none", async () => {
    reads("Save  Cancel");
    expect(await readPictures([{ data: "AAA", mime: "image/png" }])).toBe("Save  Cancel");
    reads("");
    expect(await readPictures([{ data: "AAA", mime: "image/png" }])).toBe("");
  });

  it("fails open when the organ is missing", async () => {
    read.mockRejectedValue(new Error("ENOENT"));
    expect(await readPictures([{ data: "AAA", mime: "image/png" }])).toBe("");
  });
});

describe("prepareToolImages", () => {
  const live = (model: string) => ({ provider: ollama, model, apiKey: null });

  it("leaves pictures in place for a model that sees — no second model, no read", async () => {
    serve(["completion", "vision"]);
    expect(await prepareToolImages(shot, live("see:1"), new Map())).toBe(shot);
    expect(read).not.toHaveBeenCalled();
  });

  it("a seeing model keeps its pixels and gains the OCR witness on an attached image", async () => {
    serve(["completion", "vision"]);
    reads("CK KLEIN");
    const described = new Map<string, string>();
    const attached: Message[] = [{ role: "user", text: "look at this", images: [{ data: "AAA", mime: "image/png" }] }];
    const out = await prepareToolImages(attached, live("see:9"), described);
    const msg = out[0] as Extract<Message, { role: "user" }>;
    expect(msg.images).toEqual([{ data: "AAA", mime: "image/png" }]); // pixels stay
    expect(msg.text).toContain("Text read from this picture by OCR");
    expect(msg.text).toContain("CK KLEIN");
    expect(msg.text).toContain("say the label is unclear");
    await prepareToolImages(attached, live("see:9"), described);
    expect(read).toHaveBeenCalledTimes(1); // cached per picture
  });

  it("a seeing model gets the OCR witness on a tool picture when the turn asks about a brand", async () => {
    serve(["completion", "vision"]);
    reads("CK KLEIN");
    const brandShot: Message[] = [
      { role: "user", text: "what brand is on the hat?" },
      { role: "assistant", toolCalls: [{ id: "c9", name: "screenshot", arguments: "{}" }] },
      { role: "tool", callId: "c9", name: "screenshot", result: "The screen.", images: [{ data: "AAA", mime: "image/png" }] },
    ];
    const out = await prepareToolImages(brandShot, live("see:10"), new Map());
    const tool = out[2] as Extract<Message, { role: "tool" }>;
    expect(tool.images).toBeDefined();
    expect(tool.result).toContain("CK KLEIN");
  });

  it("a seeing model is told when OCR found no text, instead of guessing a brand", async () => {
    serve(["completion", "vision"]);
    reads("");
    const attached: Message[] = [{ role: "user", text: "what brand is this?", images: [{ data: "AAA", mime: "image/png" }] }];
    const out = await prepareToolImages(attached, live("see:11"), new Map());
    const msg = out[0] as Extract<Message, { role: "user" }>;
    expect(msg.images).toBeDefined();
    expect(msg.text).toContain("OCR found no readable text");
    expect(msg.text).toContain("say it is unclear rather than guessing");
  });

  it("folds the words read out of the picture into a tool result for a blind model", async () => {
    serve(["completion"]);
    reads("A Safari window showing apple.com.");
    const out = await prepareToolImages(shot, live("blind:1"), new Map());
    const tool = out[2] as Extract<Message, { role: "tool" }>;
    expect(tool.images).toBeUndefined();
    expect(tool.result).toContain("The screen, 800 by 600.");
    expect(tool.result).toContain("text was read out of the picture that came with this result, verbatim: A Safari window showing apple.com.");
    expect(shot[2]).toHaveProperty("images");
  });

  it("reads each picture once, however many turns resend the transcript", async () => {
    serve(["completion"]);
    reads("1 button Save");
    const described = new Map<string, string>();
    await prepareToolImages(shot, live("blind:1"), described);
    await prepareToolImages(shot, live("blind:1"), described);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("says plainly that no picture was sent when nothing readable was found", async () => {
    serve(["completion"]);
    reads("");
    const out = await prepareToolImages(shot, live("blind:2"), new Map());
    const tool = out[2] as Extract<Message, { role: "tool" }>;
    expect(tool.images).toBeUndefined();
    expect(tool.result).toMatch(/cannot take images and nothing readable was extracted, so it was not sent\. Don't describe it or say you can see it/);
  });

  it("reads the newest window state's picture too, once per picture", async () => {
    serve(["completion"]);
    reads("1 button Save");
    const described = new Map<string, string>();
    const state: Message[] = [{ role: "user", text: "press save" }, { role: "user", text: "The newest window state:\n1 button Save", images: [{ data: "JPG", mime: "image/jpeg" }], transient: true }];
    const out = await prepareToolImages(state, live("blind:4"), described);
    expect(out[1]).toEqual({ role: "user", transient: true, images: undefined, text: expect.stringContaining("1 button Save\n\n[blind:4 cannot take images, so the text was read out of the picture that came with this message, verbatim: 1 button Save]") });
    await prepareToolImages(state, live("blind:4"), described);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("a forced blind retry reads instead of resending a rejected picture", async () => {
    serve(["completion", "vision"]);
    reads("Hello");
    const out = await prepareToolImages(shot, live("see:2"), new Map(), true);
    expect((out[2] as { images?: unknown }).images).toBeUndefined();
  });
});

describe("attached images on ordinary turns", () => {
  const live = (model: string) => ({ provider: ollama, model, apiKey: null });

  it("converts a user-attached image for a blind model instead of sending it raw", async () => {
    serve(["completion"]); // model can't take images
    reads("A Safari window showing apple.com.");
    const attached: Message[] = [{ role: "user", text: "look at this", images: [{ data: "AAA", mime: "image/png" }] }];
    const out = await prepareToolImages(attached, live("blind:3"), new Map());
    const msg = out[0] as Extract<Message, { role: "user" }>;
    expect(msg.images).toBeUndefined();
    expect(msg.text).toContain("look at this");
    expect(msg.text).toContain("cannot take images");
    expect(msg.text).toContain("A Safari window showing apple.com.");
    expect(msg.text).toContain("this message");
  });

  it("an attached image with no readable evidence gets an honest note, never invention", async () => {
    serve(["completion"]); // can't take images
    reads("");
    const attached: Message[] = [{ role: "user", text: "look at this", images: [{ data: "AAA", mime: "image/png" }] }];
    const out = await prepareToolImages(attached, live("blind:4"), new Map());
    const msg = out[0] as Extract<Message, { role: "user" }>;
    expect(msg.images).toBeUndefined();
    expect(msg.text).toContain("can't read it");
    expect(msg.text).not.toContain("A Safari window"); // nothing invented
  });
});
