import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sessionFromCookieHeader, signSession, verifySession } from "./authSession";

beforeEach(() => {
  process.env.ALICE_AUTH_SECRET = "test-secret-for-authSession";
});
afterEach(() => {
  delete process.env.ALICE_AUTH_SECRET;
});

describe("hosted session cookie", () => {
  it("round-trips the identity it signed", () => {
    const t = signSession({ email: "george@example.com", name: "George" });
    expect(verifySession(t)).toEqual({ email: "george@example.com", name: "George" });
  });

  it("rejects a tampered payload and a wrong secret", () => {
    const t = signSession({ email: "george@example.com", name: "George" });
    const [v, p, s] = t.split(".");
    expect(verifySession(`${v}.${p}x.${s}`)).toBeNull();
    process.env.ALICE_AUTH_SECRET = "a-different-secret";
    expect(verifySession(t)).toBeNull();
  });

  it("rejects an expired session", () => {
    const t = signSession({ email: "george@example.com", name: "George" }, 0);
    expect(verifySession(t, 8 * 24 * 60 * 60 * 1000)).toBeNull();
  });

  it("fails closed with no secret configured", () => {
    const t = signSession({ email: "george@example.com", name: "George" });
    delete process.env.ALICE_AUTH_SECRET;
    expect(verifySession(t)).toBeNull();
  });

  it("reads the cookie out of a header", () => {
    expect(sessionFromCookieHeader("a=1; alice_session=tok.en.value; b=2")).toBe("tok.en.value");
    expect(sessionFromCookieHeader("a=1")).toBeNull();
    expect(sessionFromCookieHeader(undefined)).toBeNull();
  });
});
