// Total Recall, in code: two signals name a person, one only suggests.
// Prints enrol only on the owner's confirmation, sightings are journalled
// with timestamps (kept, never read out), and deleting a thread purges its
// journal lines, its prints and its sighting counts.
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ol-people-")); process.env.OPENLIVE_HOME = dir; vi.resetModules(); });
afterEach(async () => {
  // Windows cannot unlink a database another handle holds open.
  try { const { closeDbForTests } = await import("@companion/db"); closeDbForTests(); } catch { /* never opened */ }
  delete process.env.OPENLIVE_HOME;
  rmSync(dir, { recursive: true, force: true });
});

const face = (feature: number[]) => ({ x: 0, y: 0, width: 10, height: 10, confidence: 0.9, feature });

test("the day-one public roster exists, print-free", async () => {
  const { ensureSeedPeople } = await import("./people.js");
  const entries = ensureSeedPeople();
  // Roster order is the owner's: Tom Cruise first, Taylor Swift and Maisie
  // Williams moved down to the end of the seeded list.
  expect(entries[0]!.name).toBe("Tom Cruise");
  expect(entries.slice(-2).map((e) => e.name)).toEqual(["Taylor Swift", "Maisie Williams"]);
  expect(entries.map((e) => e.name)).toContain("Taylor Swift");
  expect(entries.map((e) => e.name)).toContain("Maisie Williams");
  expect(entries.find((e) => e.name === "Taylor Swift")?.prints).toEqual([]);
  expect(entries.find((e) => e.name === "Maisie Williams")?.handles).toContain("maisiewilliams");
  // The testing roster: the biggest name and a less-known working actor,
  // both print-free. Handles only where an official account is established.
  expect(entries.length).toBeGreaterThanOrEqual(30);
  expect(entries.find((e) => e.name === "Tom Cruise")?.prints).toEqual([]);
  expect(entries.find((e) => e.name === "Tom Cruise")?.handles).toEqual([]);
  expect(entries.find((e) => e.name === "Paul Mescal")?.handles).toContain("paulmescal");
  expect(entries.find((e) => e.name === "Chris Evans")).toBeTruthy(); // not merged into Chris Hemsworth
  expect(entries.find((e) => e.name === "Chris Hemsworth")?.aliases).not.toContain("Chris Evans");
  // Idempotent: a second pass adds nobody twice.
  expect(ensureSeedPeople().length).toBe(entries.length);
});

test("a bad Chris merge in the index is split back into two people", async () => {
  const db = await import("@companion/db");
  const { ensureSeedPeople } = await import("./people.js");
  db.writePeopleIndex([{
    slug: "chris-evans", name: "Chris Hemsworth", kind: "public", aliases: ["Chris Evans"],
    handles: ["chrisevans", "chrishemsworth"], works: [], prints: [], sightings: 0, admiredByOwner: 0, sourceChatIds: [],
  }]);
  const entries = ensureSeedPeople();
  const evans = entries.find((e) => e.name === "Chris Evans");
  const hemsworth = entries.find((e) => e.name === "Chris Hemsworth");
  expect(evans?.handles).toEqual(["chrisevans"]);
  expect(hemsworth?.handles).toEqual(["chrishemsworth"]);
  expect(evans?.aliases).not.toContain("Chris Hemsworth");
  expect(hemsworth?.aliases).not.toContain("Chris Evans");
});

test("words alone suggest; words plus a print name", async () => {
  const db = await import("@companion/db");
  const { identify, verdictOf } = await import("./people.js");
  const print = Array.from({ length: 16 }, (_, i) => (i % 5) / 7);
  db.upsertPerson({ name: "Taylor Swift", kind: "public", handles: ["taylorswift"], prints: [{ feature: print, at: "2026-12-08T00:00:00.000Z" }] });

  const wordsOnly = identify({ texts: ["@taylorswift new post"] });
  expect(wordsOnly[0]?.entry.name).toBe("Taylor Swift");
  expect(verdictOf(wordsOnly[0]!)).toBe("likely");

  const both = identify({ faces: [face(print)], texts: ["@taylorswift"] });
  expect(both[0]?.score).toBeGreaterThanOrEqual(4);
  expect(verdictOf(both[0]!)).toBe("named");

  const stranger = identify({ faces: [face(print.map((n) => n + 5))], texts: ["hello there"] });
  expect(stranger).toEqual([]);
});

test("print distance refuses mismatched prints", async () => {
  const { printDistance } = await import("./people.js");
  expect(printDistance([1, 2], [1, 2])).toBe(0);
  expect(printDistance([0, 0], [3, 4])).toBe(5);
  expect(printDistance([1], [1, 2])).toBeNull();
  expect(printDistance([], [])).toBeNull();
});

test("confirmation and admiration are read from the owner's own words", async () => {
  const { confirmationName, admirationCue } = await import("./people.js");
  expect(confirmationName("that's Taylor Swift")).toBe("Taylor Swift");
  expect(confirmationName("That's Taylor Swift on the screen")).toBe("Taylor Swift");
  expect(confirmationName("this is taylor swift")).toBeNull(); // STT lowercases unknowns; only confirmed capital names enrol
  expect(admirationCue("she's gorgeous, I love her")).toBe(true);
  expect(admirationCue("who is that?")).toBe(false);
});

test("sightings journal with timestamps, and a deleted thread takes its lines", async () => {
  const db = await import("@companion/db");
  const q = await import("@companion/db");
  const c1 = await q.createChat("chat-a", "A");
  const c2 = await q.createChat("chat-b", "B");
  db.upsertPerson({ name: "Taylor Swift", kind: "public" });
  db.recordSighting({ who: "Taylor Swift", slug: "taylor-swift", evidence: "words on screen + face print", chatId: c1.id, at: "2026-12-08T20:00:00.000Z" });
  db.recordSighting({ who: "Taylor Swift", slug: "taylor-swift", evidence: "words on screen", chatId: c2.id, at: "2026-12-08T21:00:00.000Z" });
  db.recordSighting({ who: "Someone unknown", evidence: "1 face(s), not enrolled", chatId: c1.id, at: "2026-12-08T20:05:00.000Z" });
  db.bumpAdmiration("taylor-swift");

  const journal = readFileSync(db.journalPath(), "utf8");
  expect(journal).toContain("person:taylor-swift");
  expect(journal).toContain("person:unknown");
  expect(db.readPeopleIndex().find((p) => p.slug === "taylor-swift")?.sightings).toBe(2);
  expect(db.readPeopleIndex().find((p) => p.slug === "taylor-swift")?.admiredByOwner).toBe(1);

  await q.deleteChat(c1.id);
  const after = readFileSync(db.journalPath(), "utf8");
  expect(after).not.toContain(`chat:${c1.id}`);
  expect(after).toContain("person:taylor-swift");
  const entry = db.readPeopleIndex().find((p) => p.slug === "taylor-swift");
  expect(entry?.sightings).toBe(1);
  expect(entry?.lastSeen).toBe("2026-12-08T21:00:00.000Z");
  expect(existsSync(db.journalPath())).toBe(true);
});
