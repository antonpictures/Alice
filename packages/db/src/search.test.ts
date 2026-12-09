import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ol-search-"));
  process.env.OPENLIVE_HOME = dir;
  vi.resetModules();
});
afterEach(async () => {
  const { closeDbForTests } = await import("./sqlite");
  closeDbForTests();
  delete process.env.OPENLIVE_HOME;
  rmSync(dir, { recursive: true, force: true });
});

describe("disk search + readable memory files", () => {
  it("finds a word from an OLD chat and writes a grep-able transcript", async () => {
    const q = await import("./queries");
    const s = await import("./search");
    const files = await import("./memory-files");
    const old = await q.createChat("old-chat", "The bikini chat");
    const current = await q.createChat("new-chat", "Now");
    await q.addMessage(old.id, "assistant", [{ type: "text", text: "boutinelaunderwear and chixit.swim on the screen" }]);
    await q.addMessage(current.id, "user", [{ type: "text", text: "Did I ever mention Instagram?" }]);

    expect(s.searchMessages("boutinelaunderwear").map((h) => h.chatId)).toEqual([old.id]);
    expect(s.searchMessages("Instagram", { chatId: current.id })).toHaveLength(1);
    expect(s.searchMessages("nonsenseword")).toEqual([]);
    expect(s.recentTurns(old.id, 0).map((t) => t.text)).toEqual(["boutinelaunderwear and chixit.swim on the screen"]);

    const transcript = readFileSync(files.transcriptPath(old.id) ?? "none", "utf8");
    expect(transcript).toContain("boutinelaunderwear");
  });

  it("appends durable facts once and finds them by word", async () => {
    const files = await import("./memory-files");
    expect(files.appendFacts([{ kind: "person", text: "The user's name is George." }])).toBe(1);
    expect(files.appendFacts([{ kind: "person", text: "The user's name is George." }])).toBe(0);
    expect(files.searchFacts("George").map((f) => f.text)).toEqual(["The user's name is George."]);
    expect(files.ownerFaceRemembered()).toBe(false);
    files.rememberOwnerFace("glasses, short hair", "camera");
    expect(files.ownerFaceRemembered()).toBe(true);
  });

  it("deleting a conversation purges everything it contributed, and nothing it did not", async () => {
    const q = await import("./queries");
    const s = await import("./search");
    const files = await import("./memory-files");
    const doomed = await q.createChat("doomed-chat", "Private browsing");
    const keep = await q.createChat("keep-chat", "Harmless");
    await q.addMessage(doomed.id, "user", [{ type: "text", text: "zarquon mumblefrot on Instagram, remember jade.syret" }]);
    await q.addMessage(keep.id, "user", [{ type: "text", text: "mumblefrot-free conversation about tea" }]);
    files.appendFacts([
      { kind: "fact", text: "The owner has a mumblefrot zarquon profile.", chatId: doomed.id },
      { kind: "fact", text: "The owner likes tea.", chatId: keep.id },
    ]);
    files.rememberPerson("Jade", "jade.syret", "remember Jade", doomed.id);
    // A consolidated watermark for this chat.
    const { writeFileSync, readFileSync, mkdirSync, existsSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    mkdirSync(files.MEMORY_DIR, { recursive: true });
    const consolidated = resolve(files.MEMORY_DIR, "consolidated.json"); // watermarks live beside facts
    writeFileSync(consolidated, JSON.stringify({ [doomed.id]: 99, [keep.id]: 3 }), "utf8");

    const transcript = files.transcriptPath(doomed.id);
    expect(existsSync(transcript)).toBe(true);

    await q.deleteChat(doomed.id);

    // Nothing from that chat, anywhere.
    expect(existsSync(transcript)).toBe(false);
    expect(s.searchMessages("mumblefrot").every((h) => h.chatId === keep.id)).toBe(true);
    expect(s.searchMessages("zarquon")).toEqual([]);
    expect(files.searchFacts("mumblefrot").every((f) => f.chatId === keep.id)).toBe(true);
    expect(files.readFacts().some((f) => f.chatId === doomed.id)).toBe(false);
    expect(files.findPerson("jade.syret")).toBeNull();
    expect(readFileSync(consolidated, "utf8")).not.toContain(doomed.id);
    // The other conversation is untouched.
    expect(files.readFacts().some((f) => f.chatId === keep.id)).toBe(true);
    expect(s.searchMessages("tea").some((h) => h.chatId === keep.id)).toBe(true);
  });

  it("keeps another human, with the handle that was on screen, and drops junk facts", async () => {
    const files = await import("./memory-files");
    files.rememberPerson("Jade", "jade.syret", "store this human in your memory");
    expect(files.findPerson("jade.syret")).toContain("Jade is jade.syret on Instagram.");
    expect(files.searchFacts("jade.syret").length).toBeGreaterThan(0);
    // A fragment and a clock reading are not memories.
    files.appendFacts([{ kind: "fact", text: "the facts from the memory." }, { kind: "fact", text: "1:58 PM on Tuesday, December 8, 2026" }]);
    expect(files.readFacts().some((f) => f.text.startsWith("the facts"))).toBe(false);
    expect(files.compactFacts()).toBe(0);
  });
});
