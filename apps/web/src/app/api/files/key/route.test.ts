import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  owner: "anon-a",
  kind: "anon" as "local" | "anon" | "google",
  saved: null as null | { lookup: string; owner: string; keyHash: string },
  deleted: false,
}));

vi.mock("@/lib/sessionOwner", () => ({ sessionOwner: () => ({ id: h.owner, kind: h.kind }) }));
vi.mock("@/lib/fileKey", async () => await import("../../../../lib/fileKey"));
vi.mock("@companion/db", () => ({
  fileKeyForOwner: (owner: string) => (h.saved && h.saved.owner === owner ? { createdAt: "2026-01-01T00:00:00.000Z", lastUsedAt: null } : null),
  saveFileKey: (owner: string, lookup: string, keyHash: string) => { h.saved = { lookup, owner, keyHash }; },
  deleteFileKeyForOwner: () => { const had = !!h.saved; h.saved = null; h.deleted = had; return had; },
}));

const { GET, POST, DELETE } = await import("./route");
const req = () => new Request("http://x/api/files/key");

describe("the key that reopens a folder", () => {
  it("is made once, shown once, and stored only as a hash", async () => {
    h.owner = "anon-a"; h.kind = "anon"; h.saved = null;
    expect(await (await GET(req())).json()).toEqual({ saved: false });
    const made = (await (await POST(req())).json()) as { code: string };
    expect(made.code).toMatch(/^[0-9a-f]{8}-[0-9a-f]{32}$/);
    // The row holds the hash of the secret, never the code.
    expect(h.saved!.keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(h.saved)).not.toContain(made.code.split("-")[1]);
    expect(await (await GET(req())).json()).toMatchObject({ saved: true });
  });

  it("can be forgotten, and the folder stays", async () => {
    h.owner = "anon-a"; h.kind = "anon"; h.saved = { lookup: "aaaaaaaa", owner: "anon-a", keyHash: "x" };
    expect(await (await DELETE(req())).json()).toEqual({ deleted: true });
    expect(h.saved).toBeNull();
  });

  it("is not offered to the machine owner, whose folder is already theirs", async () => {
    h.kind = "local";
    expect(await (await POST(req())).json()).toMatchObject({ error: expect.stringContaining("needs no key") });
    expect(await (await GET(req())).json()).toEqual({ saved: false });
  });
});
