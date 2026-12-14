// A character's own memory: the calls they have had, kept in a Markdown file
// beside their card. That is what makes them continuous rather than a voice
// the person re-meets every time.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendCharacterMemory, MEMORY_CHARS, MEMORY_LINES, readCharacterMemory } from "./memory.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "ol-charmem-"));
  process.env.OPENLIVE_CHARACTERS_DIR = dir;
  mkdirSync(join(dir, "carlton"), { recursive: true });
  writeFileSync(join(dir, "carlton", "CHARACTER.md"), "---\nname: Carlton\n---\n\nBody.\n");
});
afterEach(() => {
  delete process.env.OPENLIVE_CHARACTERS_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("character memory", () => {
  it("is empty until they remember something, then reads back newest last", () => {
    expect(readCharacterMemory("carlton")).toBe("");
    expect(appendCharacterMemory("carlton", "The owner is building Imperial Daily.")).toBe(true);
    expect(appendCharacterMemory("carlton", "He wants the Bitcoin price checked live.")).toBe(true);
    expect(readCharacterMemory("carlton")).toBe("- The owner is building Imperial Daily.\n- He wants the Bitcoin price checked live.");
    expect(readFileSync(join(dir, "carlton", "MEMORY.md"), "utf8")).toContain("# carlton — memory");
  });

  it("never writes into a character that has no card", () => {
    expect(appendCharacterMemory("nobody", "hello")).toBe(false);
    expect(readCharacterMemory("nobody")).toBe("");
  });

  it("refuses blank and a repeat of the newest line", () => {
    expect(appendCharacterMemory("carlton", "   ")).toBe(false);
    expect(appendCharacterMemory("carlton", "Same line.")).toBe(true);
    expect(appendCharacterMemory("carlton", "Same line.")).toBe(false);
    expect(readCharacterMemory("carlton").match(/Same line/g)).toHaveLength(1);
  });

  it("caps the lines kept and the characters read, dropping the oldest", () => {
    for (let i = 0; i < MEMORY_LINES + 5; i++) appendCharacterMemory("carlton", `fact ${i}`);
    const onDisk = readFileSync(join(dir, "carlton", "MEMORY.md"), "utf8").split("\n").filter((l) => l.startsWith("- "));
    expect(onDisk).toHaveLength(MEMORY_LINES);
    expect(onDisk[0]).toBe("- fact 5");
    const read = readCharacterMemory("carlton");
    expect(read.length).toBeLessThanOrEqual(MEMORY_CHARS);
    expect(read).toContain(`- fact ${MEMORY_LINES + 4}`);
  });
});
