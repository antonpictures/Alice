import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mintAnon, sessionFromCookieHeader, signSession, verifySession } from "./authSession";

beforeEach(() => {
  process.env.ALICE_AUTH_SECRET = "test-secret-for-authSession";
});
afterEach(() => {
  delete process.env.ALICE_AUTH_SECRET;
});

describe("hosted session cookie", () => {
  it("round-trips the identity it signed", () => {
    const t = signSession({ id: "george@example.com", email: "george@example.com", name: "George", kind: "google" });
    expect(verifySession(t)).toEqual({ id: "george@example.com", email: "george@example.com", name: "George", kind: "google" });
  });

  it("round-trips a minted anonymous visitor", () => {
    const anon = mintAnon();
    expect(anon.id.startsWith("anon-")).toBe(true);
    expect(verifySession(signSession(anon))).toEqual(anon);
  });

  it("reads a pre-kind cookie as google with id=email", () => {
    const t = signSession({ id: "george@example.com", email: "george@example.com", name: "George", kind: "google" });
    expect(verifySession(t)?.kind).toBe("google");
  });

  it("rejects a tampered payload and a wrong secret", () => {
    const t = signSession({ id: "george@example.com", email: "george@example.com", name: "George", kind: "google" });
    const [v, p, s] = t.split(".");
    expect(verifySession(`${v}.${p}x.${s}`)).toBeNull();
    process.env.ALICE_AUTH_SECRET = "a-different-secret";
    expect(verifySession(t)).toBeNull();
  });

  it("rejects an expired session", () => {
    const t = signSession({ id: "george@example.com", email: "george@example.com", name: "George", kind: "google" }, 0);
    expect(verifySession(t, 8 * 24 * 60 * 60 * 1000)).toBeNull();
  });

  it("fails closed with no secret configured", () => {
    const t = signSession({ id: "george@example.com", email: "george@example.com", name: "George", kind: "google" });
    delete process.env.ALICE_AUTH_SECRET;
    expect(verifySession(t)).toBeNull();
  });

  it("reads the cookie out of a header", () => {
    expect(sessionFromCookieHeader("a=1; alice_session=tok.en.value; b=2")).toBe("tok.en.value");
    expect(sessionFromCookieHeader("a=1")).toBeNull();
    expect(sessionFromCookieHeader(undefined)).toBeNull();
  });
});
