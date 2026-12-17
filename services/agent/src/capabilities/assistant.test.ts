import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "ol-assistant-"));
process.env.OPENLIVE_HOME = dir;
const { ASSISTANT_TOOLS } = await import("./assistant.ts");
const { readNotes } = await import("../memory/notes.ts");
const { updateMemory } = await import("@companion/db");

afterAll(() => {
  delete process.env.OPENLIVE_HOME;
  rmSync(dir, { recursive: true, force: true });
});

beforeEach(() => updateMemory(() => []));

const remember = ASSISTANT_TOOLS.find((t) => t.name === "remember")!;
const forget = ASSISTANT_TOOLS.find((t) => t.name === "forget")!;
const ctx = (provenance?: "spoken" | "typed" | "pasted" | "overheard") =>
  ({ provenance, owner: undefined }) as never;
const said = async (tool: typeof remember, args: unknown, provenance?: "spoken" | "typed" | "pasted" | "overheard") =>
  ((await tool.execute(args as never, ctx(provenance))).content[0] as { text: string }).text;

describe("remember", () => {
  it("saves what the user said, typed, or explicitly asked to keep", async () => {
    expect(await said(remember, { note: "The user likes tea." })).toBe("Remembered.");
    expect(await said(remember, { note: "Typed note." }, "typed")).toBe("Remembered.");
    expect(readNotes().map((n) => n.text)).toEqual(["The user likes tea.", "Typed note."]);
  });

  it("refuses pasted material and overheard audio, so a TV offer never becomes a fact", async () => {
    expect(await said(remember, { note: "Ten dollars a month for Verizon customers." }, "pasted"))
      .toContain("won't save it");
    expect(await said(remember, { note: "Ten dollars a month for Verizon customers." }, "overheard"))
      .toContain("won't save it");
    expect(readNotes()).toEqual([]);
  });
});

describe("forget", () => {
  it("deletes a remembered fact by what it says", async () => {
    await said(remember, { note: "The staff pop-up is at Westfield Century City." });
    await said(remember, { note: "The user likes tea." });
    expect(await said(forget, { query: "westfield thing" })).toContain("Forgot it:");
    expect(readNotes().map((n) => n.text)).toEqual(["The user likes tea."]);
  });

  it("says so when nothing matches", async () => {
    expect(await said(forget, { query: "something never saved" })).toBe("I don't have anything matching that.");
    expect(await said(forget, { query: "" })).toBe("Nothing to forget.");
  });

  it("is offered next to remember, including to hosted visitors", () => {
    expect(forget.group).toBe("assistant");
    expect(ASSISTANT_TOOLS.map((t) => t.name)).toContain("forget");
  });
});

describe("bring_character", () => {
  const bring = ASSISTANT_TOOLS.find((t) => t.name === "bring_character")!;
  const castList = [
    { id: "alice", name: "Alice", desk: "Editor", description: "" },
    { id: "carlton", name: "Carlton", desk: "Technology", description: "" },
    { id: "nicole", name: "Nicole", desk: "Research", description: "" },
  ];
  const fakeRoster = (onCall: string[] = ["alice"]) => {
    let ids = [...onCall];
    return {
      roster: {
        cast: () => castList,
        participants: () => [...ids],
        set: (next: string[]) => { ids = [...next]; },
      },
      ids: () => ids,
    };
  };
  const run = async (args: unknown, r: ReturnType<typeof fakeRoster>) =>
    ((await bring.execute(args as never, { callRoster: r.roster } as never)).content[0] as { text: string }).text;

  it("brings Carlton on by first name, loosely matched", async () => {
    const r = fakeRoster();
    expect(await run({ name: "call Carlton to come on a call with us" }, r)).toContain("Carlton is joining");
    expect(r.ids()).toEqual(["alice", "carlton"]);
    expect(await run({ name: "carl" }, fakeRoster())).toContain("Carlton is joining");
  });

  it("says so when they are already on, or nobody matches", async () => {
    expect(await run({ name: "Nicole" }, fakeRoster(["alice", "nicole"]))).toContain("already on the call");
    expect(await run({ name: "Flicks" }, fakeRoster())).toContain("I don't have a Flicks on the cast");
    expect(await run({ name: "Flicks" }, fakeRoster())).toContain("Carlton (Technology desk)");
  });

  it("is offered on calls only — whoever holds the floor may change the roster", async () => {
    expect(bring.group).toBe("assistant");
    expect(bring.available?.({} as never)).toBe(false);
    expect(bring.available?.({ callRoster: fakeRoster().roster } as never)).toBe(true);
    // A bound coding agent changes the roster too (the Kiro case): the tool
    // is offered and brings the guest on; only the greeting waits.
    const r = fakeRoster();
    expect(await run({ name: "Maria" }, fakeRoster())).toContain("I don't have a Maria on the cast"); // not in this fake cast
    expect(await run({ name: "Carlton" }, r)).toContain("Carlton is joining");
    expect(r.ids()).toEqual(["alice", "carlton"]);
  });

  it("brings the character, not a coding agent whose name shares the word", async () => {
    // The real collision: the OpenCode agent's card is "OpenCode Cleopatra
    // Free", the cast character is "Cleopatra starring Tiffany Rothman".
    const r = fakeRoster(["radius"]);
    r.roster.cast = () => [
      { id: "radius", name: "Radius", desk: "Host", description: "" },
      { id: "opencode", name: "OpenCode Cleopatra Free", aliases: ["Cleopatra"], desk: "Coding agent", description: "" },
      { id: "cleopatra", name: "Cleopatra starring Tiffany Rothman", desk: "Acting", description: "" },
    ];
    expect(await run({ name: "Cleopatra" }, r)).toContain("Cleopatra starring Tiffany Rothman is joining");
    expect(r.ids()).toEqual(["radius", "cleopatra"]);
  });

  it("takes a guest off the call, and says so when they are not on it", async () => {
    const r = fakeRoster(["alice", "carlton", "nicole"]);
    expect(await run({ name: "Carlton", action: "remove" }, r)).toContain("Carlton is off the call");
    expect(r.ids()).toEqual(["alice", "nicole"]);
    expect(await run({ name: "Carlton", action: "remove" }, r)).toContain("isn't on the call");
    expect(r.ids()).toEqual(["alice", "nicole"]);
  });

  it("never takes the host off, and defaults to adding", async () => {
    const r = fakeRoster(["alice", "carlton"]);
    expect(await run({ name: "Alice", action: "remove" }, r)).toContain("I host the call");
    expect(r.ids()).toEqual(["alice", "carlton"]);
    // No action means add — the shape every earlier call used.
    expect(await run({ name: "Nicole" }, r)).toContain("Nicole is joining");
    expect(r.ids()).toEqual(["alice", "carlton", "nicole"]);
  });

  it("says what it is for, so a lookup is not routed here", () => {
    expect(bring.description).toMatch(/roster ONLY/i);
    expect(bring.description).toMatch(/never the web/i);
    expect(bring.promptGuidelines!.join(" ")).toMatch(/that is `delegate`/);
  });
});

describe("remember on a guest's turn", () => {
  it("a colleague remembers in their own memory, not the owner's notes", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ol-guest-mem-"));
    mkdirSync(join(dir, "carlton"), { recursive: true });
    writeFileSync(join(dir, "carlton", "CHARACTER.md"), "---\nname: Carlton\n---\n\nBody.\n");
    const before = process.env.OPENLIVE_CHARACTERS_DIR;
    process.env.OPENLIVE_CHARACTERS_DIR = dir;
    try {
      const out = await remember.execute({ note: "The owner prefers prices pulled live." } as never, { speakerId: "carlton", owner: undefined } as never);
      expect(((out.content[0] as { text: string }).text)).toBe("Remembered.");
      expect(readFileSync(join(dir, "carlton", "MEMORY.md"), "utf8")).toContain("The owner prefers prices pulled live.");
      expect(readNotes()).toEqual([]); // the owner's notes stay untouched
    } finally {
      if (before === undefined) delete process.env.OPENLIVE_CHARACTERS_DIR; else process.env.OPENLIVE_CHARACTERS_DIR = before;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
