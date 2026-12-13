import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "ol-memory-routes-"));
const realHome = process.env.HOME;
process.env.OPENLIVE_HOME = dir;
process.env.HOME = dir;
const { DATA_DIR, appendFacts, closeDbForTests, getMemory, readFacts, readPeopleIndex, updateMemory, upsertPerson } = await import("@companion/db");
const { memoryRoutes } = await import("./routes.ts");

afterAll(() => {
  // Windows cannot unlink a database another handle holds open.
  try { closeDbForTests(); } catch { /* never opened */ }
  delete process.env.OPENLIVE_HOME;
  if (realHome === undefined) delete process.env.HOME; else process.env.HOME = realHome;
  rmSync(dir, { recursive: true, force: true });
});

const call = async (method: string, path: string, body?: unknown) => {
  const r = await memoryRoutes.request(path, { method, headers: { "content-type": "application/json" }, ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }) });
  return { status: r.status, json: (await r.json()) as any };
};

describe("the /memory API", () => {
  it("lists nothing, with the budget", async () => {
    expect(await call("GET", "/")).toEqual({ status: 200, json: { notes: [], used: 0, budget: 2000, max: 300 } });
  });

  it("lists the old array of strings as notes, newest first, without rewriting it", async () => {
    await updateMemory(() => ["Their name is Ada.", "They drink tea."]);
    const { json } = await call("GET", "/");
    expect(json.notes.map((n: any) => [n.text, n.inUse])).toEqual([["They drink tea.", true], ["Their name is Ada.", true]]);
    expect(json.used).toBe("Their name is Ada.".length + "They drink tea.".length + 6);
    expect(getMemory()).toEqual(["Their name is Ada.", "They drink tea."]);
  });

  it("adds a note and answers with the list, refusing an empty one, a duplicate and a bad body", async () => {
    const r = await call("POST", "/", { text: "  They live in Oslo. " });
    expect(r.status).toBe(201);
    expect(r.json.notes[0]).toMatchObject({ text: "They live in Oslo.", inUse: true, at: expect.any(Number), id: expect.any(String) });
    expect(r.json.notes).toHaveLength(3);
    expect((await call("POST", "/", { text: "they live in OSLO." })).status).toBe(409);
    expect((await call("POST", "/", { text: " " })).status).toBe(400);
    expect((await call("POST", "/", { nope: 1 })).status).toBe(400);
    expect((await call("POST", "/", "not json")).status).toBe(400);
  });

  it("edits a note, refusing a duplicate, an empty text and an unknown id", async () => {
    const [newest, , oldest] = (await call("GET", "/")).json.notes;
    expect((await call("PUT", `/note/${newest.id}`, { text: "They live in Bergen." })).json.notes[0].text).toBe("They live in Bergen.");
    expect((await call("PUT", `/note/${newest.id}`, { text: "their name is ADA." })).status).toBe(409);
    expect((await call("PUT", `/note/${newest.id}`, { text: "" })).status).toBe(400);
    expect((await call("PUT", "/note/nope", { text: "x" })).status).toBe(404);
    expect(oldest.text).toBe("Their name is Ada.");
  });

  it("deletes one note, then all", async () => {
    const [newest] = (await call("GET", "/")).json.notes;
    expect((await call("DELETE", `/note/${newest.id}`)).json.notes).toHaveLength(2);
    expect((await call("DELETE", `/note/${newest.id}`)).status).toBe(404);
    expect((await call("DELETE", "/")).json).toEqual({ notes: [], used: 0, budget: 2000, max: 300 });
    expect(getMemory()).toEqual([]);
  });

  it("marks what is past the prompt budget as not in use", async () => {
    for (let i = 0; i < 10; i++) await call("POST", "/", { text: `${i} ${"x".repeat(230)}` });
    const { json } = await call("GET", "/");
    expect(json.notes.map((n: any) => n.inUse)).toEqual([...Array(8).fill(true), false, false]);
    expect(json.used).toBeLessThanOrEqual(json.budget);
  });

  it("resets everything in one action: notes, facts and people, with the consolidator sealed", async () => {
    await call("POST", "/", { text: "Alva is 22 years old" });
    appendFacts([{ kind: "person", text: "Alva is 22 years old." }]);
    upsertPerson({ name: "Alva" }, { chatId: "c1" });
    expect(readFacts().length).toBeGreaterThan(0);
    expect(readPeopleIndex().length).toBeGreaterThan(0);
    const r = await call("DELETE", "/all");
    expect(r.status).toBe(200);
    expect(r.json.notes).toEqual([]);
    expect(getMemory()).toEqual([]);
    expect(readFacts()).toEqual([]);
    expect(readPeopleIndex()).toEqual([]);
    // Sealed, not deleted: the next idle pass must not re-learn the chats.
    expect(existsSync(resolve(DATA_DIR, "memory", "consolidated.json"))).toBe(true);
  });
});
