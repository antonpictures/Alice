import { beforeEach, describe, expect, it, vi } from "vitest";

// A key reopens one anonymous visitor's folder, and never a Google account.
// Wrong, unknown and malformed keys answer the same way, and tries are capped.
const h = vi.hoisted(() => ({
  row: null as null | { lookup: string; owner: string; keyHash: string; createdAt: string; lastUsedAt: string | null },
  touched: [] as string[],
}));

vi.mock("@/lib/auth", () => ({ isHosted: () => true }));
vi.mock("@/lib/fileKey", async () => await import("../../../../lib/fileKey"));
vi.mock("@/lib/rateLimit", async () => await import("../../../../lib/rateLimit"));
vi.mock("@/lib/authSession", async () => await import("../../../../lib/authSession"));
vi.mock("@companion/db", () => ({
  fileKeyByLookup: (lookup: string) => (h.row && h.row.lookup === lookup ? h.row : null),
  touchFileKey: (lookup: string) => { h.touched.push(lookup); },
}));

process.env.ALICE_AUTH_SECRET = "test-secret";
const { POST } = await import("./route");
const { newFileKey } = await import("@/lib/fileKey");
const { resetRateLimit } = await import("@/lib/rateLimit");

beforeEach(() => { resetRateLimit(); h.row = null; h.touched = []; });

const ask = (code: string, ip = "1.2.3.4") =>
  POST(new Request("http://x/api/auth/resume", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify({ code }) }));

describe("reopening a folder with its key", () => {
  it("sets the visitor's session cookie for the right key", async () => {
    const { lookup, code, hash } = newFileKey();
    h.row = { lookup, owner: "anon-abc", keyHash: hash, createdAt: "2026-01-01", lastUsedAt: null };
    const r = await ask(code);
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(r.cookies.get("alice_session")?.value).toMatch(/^v1\./);
    expect(h.touched).toEqual([lookup]);
  });

  it("is the same no for a wrong secret, an unknown key and a malformed one", async () => {
    const { lookup, code, hash } = newFileKey();
    h.row = { lookup, owner: "anon-abc", keyHash: hash, createdAt: "2026-01-01", lastUsedAt: null };
    const wrong = code.replace(/.$/, (c) => (c === "0" ? "1" : "0"));
    const answers = await Promise.all([ask(wrong), ask("deadbeef-".padEnd(41, "0")), ask("Imperial Daily #2661")]);
    for (const r of answers) {
      expect(r.status).toBe(400);
      expect(await r.json()).toEqual({ error: "That key doesn't open anything." });
      expect(r.cookies.get("alice_session")).toBeUndefined();
    }
    expect(h.touched).toEqual([]);
  });

  it("never stands in for a Google sign-in", async () => {
    const { lookup, code, hash } = newFileKey();
    h.row = { lookup, owner: "someone@gmail.com", keyHash: hash, createdAt: "2026-01-01", lastUsedAt: null };
    const r = await ask(code);
    expect(r.status).toBe(400);
    expect(r.cookies.get("alice_session")).toBeUndefined();
  });

  it("gives up after ten tries from one address", async () => {
    for (let i = 0; i < 10; i++) expect((await ask("x")).status).toBe(400);
    const r = await ask("x");
    expect(r.status).toBe(429);
    expect(await r.json()).toMatchObject({ error: expect.stringContaining("Too many") });
    // Another address is not punished for it.
    expect((await ask("x", "5.6.7.8")).status).toBe(400);
  });
});
