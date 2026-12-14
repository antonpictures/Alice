// Admin: creating a character writes one card folder (frontmatter + behavior
// body), the same shape a bundled character has, and the cast reads it back.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { characterCards, writeCharacter } from "./catalog.ts";

const field = {
  name: "Carlton", desk: "Technology",
  description: "Technology desk — explains AI and gadgets in plain words.",
  voice: "male, low and easygoing", ttsVoice: "profile-1", ttsEngine: "clone",
  greeting: "Carlton, tech desk.", portrait: "/portraits/carlton.png",
  body: "You are Carlton, the technology desk of the Imperial Daily. You explain things in plain words the person can act on.",
};

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ol-cast-")); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("writeCharacter", () => {
  it("writes a card the cast reads back, fields intact", () => {
    const card = writeCharacter("carlton", field, dir);
    expect(card.id).toBe("carlton");
    expect(card.name).toBe("Carlton");
    expect(card.desk).toBe("Technology");
    expect(card.ttsVoice).toBe("profile-1");
    expect(card.ttsEngine).toBe("clone");
    expect(card.portrait).toBe("/portraits/carlton.png");
    expect(card.body).toContain("technology desk");
    expect(characterCards(dir).map((c) => c.id)).toEqual(["carlton"]);
    const raw = readFileSync(join(dir, "carlton", "CHARACTER.md"), "utf8");
    expect(raw.startsWith("---\nid: carlton\n")).toBe(true);
  });

  it("refuses a bad id and a duplicate", () => {
    expect(() => writeCharacter("Carlton Dole!", field, dir)).toThrow(/lowercase/);
    writeCharacter("carlton", field, dir);
    expect(() => writeCharacter("carlton", field, dir)).toThrow(/already exists/);
  });

  it("keeps a name with punctuation as one YAML value, not a broken document", () => {
    const card = writeCharacter("o-neil", { ...field, name: "O'Neil: \"the\" fixer" }, dir);
    expect(card.name).toBe("O'Neil: \"the\" fixer");
  });
});

describe("portrait sets", () => {
  it("reads a smile ladder from the card, and a single portrait still works", () => {
    const dir2 = mkdtempSync(join(tmpdir(), "ol-cast-faces-"));
    try {
      const card = (id: string, extra: string) => {
        const d = join(dir2, id);
        mkdirSync(d, { recursive: true });
        writeFileSync(join(d, "CHARACTER.md"), `---\nid: ${id}\nname: ${id}\ndesk: Desk\ngreeting: Hi.\n${extra}\n---\n\nBody here for the test.\n`, "utf8");
      };
      card("carlton", "portrait: /portraits/carlton.png\nportraits:\n  - /portraits/carlton-1.jpeg\n  - /portraits/carlton-2.jpeg");
      card("alice", "portrait: /portraits/alice.png");
      const cards = characterCards(dir2);
      expect(cards.find((c) => c.id === "carlton")?.portraits).toEqual(["/portraits/carlton-1.jpeg", "/portraits/carlton-2.jpeg"]);
      expect(cards.find((c) => c.id === "alice")?.portraits).toBeUndefined();
    } finally {
      rmSync(dir2, { recursive: true, force: true });
    }
  });
});
