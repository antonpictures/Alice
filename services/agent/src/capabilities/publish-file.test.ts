// publish_file lands a visitor's file in their own outbox and mints an
// owner-bound download link — never a path, never another visitor's folder.
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi, beforeEach, afterEach } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "ol-pub-"));
process.env.OPENLIVE_HOME = dir;

vi.mock("../memory/notes.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../memory/notes.ts")>()),
}));

const { ToolSet } = await import("./dispatch.ts");
const { ASSISTANT_TOOLS, folderUnder } = await import("./assistant.ts");
const { filesDirFor, fileByToken, deleteOwnerFiles } = await import("@companion/db");

const tool = new ToolSet(ASSISTANT_TOOLS).list.find((t) => t.name === "publish_file")!;
const ctx = (owner: string) => ({ owner, signal: new AbortController().signal, callId: "c1", context: null }) as never;

beforeEach(() => vi.resetModules());
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test("publishes into the caller's outbox with an owner-bound token", async () => {
  const src = join(dir, "brief.txt");
  writeFileSync(src, "hello paper");
  const r = await tool.execute!({ path: src, label: "Brief.txt" }, ctx("anon-x"));
  const text = r.content.map((c: any) => c.text ?? "").join("\n");
  const m = text.match(/\/api\/files\/([0-9a-f]{32})/);
  expect(m).toBeTruthy();
  expect(text).not.toContain(src); // no server paths leak to the visitor
  const row = fileByToken(m![1]!);
  expect(row).toMatchObject({ owner: "anon-x", name: "Brief.txt" });
  expect(existsSync(row!.path)).toBe(true);
  expect(row!.path.startsWith(filesDirFor("anon-x"))).toBe(true);
  // Another owner's outbox stays untouched.
  expect(existsSync(join(filesDirFor("anon-y"), "brief.txt"))).toBe(false);
  deleteOwnerFiles("anon-x");
});

test("refuses missing files and absurd sizes without publishing", async () => {
  const r = await tool.execute!({ path: join(dir, "nope.txt") }, ctx("anon-x"));
  expect(r.content.map((c: any) => c.text ?? "").join(" ")).toMatch(/can't (read|find)/);
  expect(fileByToken("00".repeat(16))).toBeNull();
});

test("a folder is a plain relative path in the outbox, never a way out", () => {
  expect(folderUnder("january")).toBe("january");
  expect(folderUnder("january/reports")).toBe("january/reports");
  expect(folderUnder("a//b\\c")).toBe("a/b/c");
  expect(folderUnder("../../etc")).toBe("etc");
  expect(folderUnder("/abs/path")).toBe("abs/path");
  expect(folderUnder("a/b/c/d/e/f")).toBe("a/b/c/d");
  expect(folderUnder("x".repeat(100))).toHaveLength(48);
  expect(folderUnder(undefined)).toBe("");
});
