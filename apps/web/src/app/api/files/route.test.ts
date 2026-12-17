import { describe, expect, it, vi } from "vitest";

// Who is asking comes from the session, never from the request body. The list
// route is checked for that: one owner's files, no server paths.
const h = vi.hoisted(() => ({
  owner: "anon-a",
  rows: [] as { token: string; owner: string; path: string; name: string; mime: string; bytes: number; created_at: string }[],
}));

vi.mock("@/lib/sessionOwner", () => ({ sessionOwner: () => ({ id: h.owner, kind: "anon" }) }));
vi.mock("@companion/db", () => ({
  filesDirFor: () => "/secret",
  listFilesForOwner: (owner: string) => h.rows.filter((r) => r.owner === owner),
}));

const { GET } = await import("./route");

const entry = (token: string, owner: string, path = `/secret/${token}`) => ({ token, owner, path, name: `${token.slice(0, 4)}.pdf`, mime: "application/pdf", bytes: 3, created_at: "2026-01-01T00:00:00.000Z" });

describe("GET /api/files", () => {
  it("lists only the session owner's files, as metadata with the owner-checked url", async () => {
    h.rows = [entry("a".repeat(32), "anon-a"), entry("b".repeat(32), "anon-b")];
    const r = await GET(new Request("http://x/api/files"));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const body = (await r.json()) as { files: Record<string, unknown>[] };
    expect(body.files).toEqual([{
      token: "a".repeat(32), name: "aaaa.pdf", mime: "application/pdf", bytes: 3,
      createdAt: "2026-01-01T00:00:00.000Z", url: `/api/files/${"a".repeat(32)}`, folder: "",
    }]);
    // The stored path never leaves the server.
    expect(JSON.stringify(body)).not.toContain("/secret/");
  });

  it("says which folder a file sits in, from its real path", async () => {
    h.rows = [entry("a".repeat(32), "anon-a", `/secret/january/reports/${"a".repeat(32)}.pdf`)];
    const body = (await (await GET(new Request("http://x/api/files"))).json()) as { files: { folder: string }[] };
    expect(body.files[0]!.folder).toBe("january/reports");
  });

  it("says nothing about an owner with no files", async () => {
    h.rows = [entry("b".repeat(32), "anon-b")];
    const body = (await (await GET(new Request("http://x/api/files"))).json()) as { files: unknown[] };
    expect(body.files).toEqual([]);
  });
});
