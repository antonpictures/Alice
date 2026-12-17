// One machine, many visitors: chats, notes, files and quotas are namespaced
// by owner, and anonymous data is forgettable on demand.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let dir: string;

async function freshDb() {
  const { closeDbForTests } = await import("./sqlite");
  closeDbForTests();
  return import("./queries");
}

describe("owner namespaces", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "oldb-owner-"));
    process.env.OPENLIVE_HOME = dir;
    vi.resetModules();
  });
  afterEach(async () => {
    const { closeDbForTests } = await import("./sqlite");
    closeDbForTests();
    delete process.env.OPENLIVE_HOME;
    rmSync(dir, { recursive: true, force: true });
  });

  it("creates chats under an owner and lists them separately", async () => {
    const q = await freshDb();
    await q.createChat("a1", "Anon chat", "anon-x");
    await q.createChat("l1", "Local chat");
    expect(q.listChats("anon-x").map((c) => c.id)).toEqual(["a1"]);
    expect(q.listChats("local").map((c) => c.id)).toEqual(["l1"]);
    expect(q.listChats().map((c) => c.id).sort()).toEqual(["a1", "l1"]);
    expect(q.chatOwner("a1")).toBe("anon-x");
    expect(q.chatOwner("missing")).toBeNull();
    expect(() => q.requireChatOwner("a1", "anon-y")).toThrow();
    expect(() => q.requireChatOwner("missing", "anon-x")).toThrow();
    q.requireChatOwner("a1", "anon-x");
  });

  it("keeps anonymous notes out of every other namespace", async () => {
    const q = await freshDb();
    await q.updateMemory(() => [{ id: "n1", text: "My name is Catalina." }], "anon-x");
    await q.updateMemory(() => [{ id: "n2", text: "My name is George." }], "local");
    expect(q.getMemory("anon-x")).toHaveLength(1);
    expect(q.getMemory("local")).toHaveLength(1);
    expect(q.getMemory("anon-y")).toEqual([]);
  });

  it("merges an anon memory into a Google account without duplicates, then forgets the anon", async () => {
    const q = await freshDb();
    await q.updateMemory(() => [{ id: "a1", text: "My name is Catalina." }, { id: "a2", text: "Likes tea." }], "anon-x");
    await q.updateMemory(() => [{ id: "g1", text: "My name is Catalina." }], "g@x.com");
    const gained = await q.linkOwnerMemory("anon-x", "g@x.com");
    expect(gained).toBe(1); // the name was already there; only the tea moved
    expect((q.getMemory("g@x.com") as unknown[]).map((n: any) => n.text).sort()).toEqual(["Likes tea.", "My name is Catalina."]);
    await q.createChat("a9", "Anon", "anon-x");
    expect(q.reownChats("anon-x", "g@x.com")).toBe(1);
    expect(q.chatOwner("a9")).toBe("g@x.com");
    const gone = await q.forgetVisitor("anon-x");
    expect(gone.chats).toBe(0);
    expect(existsSync(q.memoryPathFor("anon-x"))).toBe(false);
  });

  it("registers published files and resolves them by token", async () => {
    const q = await freshDb();
    const f = { token: "ab".repeat(16), owner: "anon-x", path: "/tmp/x.txt", name: "x.txt", mime: "text/plain", bytes: 3 };
    q.registerFile(f);
    expect(q.fileByToken(f.token)).toMatchObject({ name: "x.txt", owner: "anon-x" });
    expect(q.fileByToken("00".repeat(16))).toBeNull();
    const paths = q.deleteOwnerFiles("anon-x");
    expect(paths).toEqual(["/tmp/x.txt"]);
    expect(q.fileByToken(f.token)).toBeNull();
  });

  it("lists one owner's files newest first, and deletes only that owner's by token", async () => {
    const q = await freshDb();
    for (const [token, owner] of [["a".repeat(32), "anon-a"], ["b".repeat(32), "anon-a"], ["c".repeat(32), "anon-b"]] as const) {
      q.registerFile({ token, owner, path: `/tmp/${token}.txt`, name: `${token}.txt`, mime: "text/plain", bytes: 3 });
    }
    // created_at is the store's clock; pin it so "newest first" is a fact, not a race.
    const { getDb } = await import("./sqlite");
    const stamp = (token: string, at: string) => getDb().prepare("UPDATE files SET created_at = ? WHERE token = ?").run(at, token);
    stamp("a".repeat(32), "2026-01-01T00:00:00.000Z");
    stamp("b".repeat(32), "2026-01-02T00:00:00.000Z");
    stamp("c".repeat(32), "2026-01-03T00:00:00.000Z");

    expect(q.listFilesForOwner("anon-a").map((f) => f.token)).toEqual(["b".repeat(32), "a".repeat(32)]);
    expect(q.listFilesForOwner("anon-b").map((f) => f.token)).toEqual(["c".repeat(32)]);

    // Another owner's token is not theirs to delete, and does not say it exists.
    expect(q.deleteFileForOwner("anon-a", "c".repeat(32))).toBeNull();
    expect(q.fileByToken("c".repeat(32))).not.toBeNull();
    expect(q.deleteFileForOwner("anon-a", "a".repeat(32))).toBe(`/tmp/${"a".repeat(32)}.txt`);
    expect(q.fileByToken("a".repeat(32))).toBeNull();
    expect(q.deleteFileForOwner("anon-a", "a".repeat(32))).toBeNull();
  });

  it("finds idle anonymous owners and forgets them, keeping everyone else", async () => {
    const q = await freshDb();
    const old = new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString().slice(0, 10);
    const { getDb } = await import("./sqlite");
    q.createChat("old-chat", "Old");
    getDb().prepare("UPDATE chats SET owner = 'anon-old', updated_at = ? WHERE id = 'old-chat'").run("2020-01-01T00:00:00.000Z");
    await q.createChat("new-chat", "New", "anon-new");
    await q.createChat("local-chat", "Local", "local");
    expect(q.idleAnonOwners(old)).toEqual(["anon-old"]);
    const gone = await q.forgetVisitor("anon-old");
    expect(gone.chats).toBe(1);
    expect(q.chatOwner("old-chat")).toBeNull();
    expect(q.chatOwner("new-chat")).toBe("anon-new");
  });

  it("counts a daily free allowance per owner, unbounded for the machine owner", async () => {
    const q = await freshDb();
    expect(q.turnsLeft("anon-x", "anon")).toBe(20);
    expect(q.turnsLeft("g@x.com", "google")).toBe(200);
    expect(q.turnsLeft("local", "local")).toBeNull();
    expect(await q.spendTurn("anon-x")).toBe(1);
    expect(await q.spendTurn("anon-x")).toBe(2);
    expect(q.turnsLeft("anon-x", "anon")).toBe(18);
    // Launch period: the unlimitedTurns switch removes the cap for everyone.
    await q.setSetting("unlimitedTurns", "1");
    expect(q.turnsLeft("anon-x", "anon")).toBeNull();
    expect(q.turnsLeft("g@x.com", "google")).toBeNull();
    await q.setSetting("unlimitedTurns", "");
  });

  it("prunes only the given owner's old chats", async () => {
    const q = await freshDb();
    await q.createChat("keep-a", "Keep", "anon-a");
    await q.createChat("gone-a", "Gone", "anon-a");
    await q.createChat("gone-b", "Gone", "anon-b");
    const { getDb } = await import("./sqlite");
    getDb().prepare("UPDATE chats SET updated_at = '2020-01-01T00:00:00.000Z' WHERE id IN ('gone-a','gone-b')").run();
    expect(await q.deleteChatsBefore("2021-01-01T00:00:00.000Z", "", "anon-a")).toBe(1);
    expect(q.chatOwner("gone-a")).toBeNull();
    expect(q.chatOwner("gone-b")).toBe("anon-b");
  });
});

describe("file keys", () => {
  it("keeps one hashed key per owner, rotates it, and forgets it with the visitor", async () => {
    const q = await freshDb();
    q.saveFileKey("anon-x", "aaaaaaaa", "hash1");
    expect(q.fileKeyForOwner("anon-x")).toMatchObject({ lastUsedAt: null });
    expect(q.fileKeyByLookup("aaaaaaaa")).toMatchObject({ owner: "anon-x", keyHash: "hash1" });

    // A new key is the only key: the old one stops working.
    q.saveFileKey("anon-x", "bbbbbbbb", "hash2");
    expect(q.fileKeyByLookup("aaaaaaaa")).toBeNull();
    expect(q.fileKeyByLookup("bbbbbbbb")).toMatchObject({ owner: "anon-x", keyHash: "hash2" });
    q.touchFileKey("bbbbbbbb");
    expect(q.fileKeyByLookup("bbbbbbbb")!.lastUsedAt).toBeTruthy();

    expect(q.deleteFileKeyForOwner("anon-x")).toBe(true);
    expect(q.deleteFileKeyForOwner("anon-x")).toBe(false);
    expect(q.fileKeyForOwner("anon-x")).toBeNull();

    // Retention takes the key too: a forgotten visitor cannot be reopened.
    q.saveFileKey("anon-y", "cccccccc", "hash3");
    await q.forgetVisitor("anon-y");
    expect(q.fileKeyByLookup("cccccccc")).toBeNull();
  });
});
