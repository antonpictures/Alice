import { describe, expect, it } from "vitest";
import { hashFileKey, keyMatches, newFileKey, parseFileKey } from "./fileKey";

describe("a key that reopens a folder", () => {
  it("is a public lookup and a secret, and round-trips through what a person types", () => {
    const { lookup, code, hash } = newFileKey();
    expect(lookup).toMatch(/^[0-9a-f]{8}$/);
    expect(code).toMatch(/^[0-9a-f]{8}-[0-9a-f]{32}$/);
    expect(parseFileKey(code)).toEqual({ lookup, secret: code.split("-")[1] });
    // Spaces and case are forgiven; the secret is not.
    expect(parseFileKey(` ${code.toUpperCase()} `)?.lookup).toBe(lookup);
    expect(hash).toBe(hashFileKey(code.split("-")[1]!));
  });

  it("matches only its own secret, in constant-time comparison", () => {
    const { code, hash } = newFileKey();
    const secret = code.split("-")[1]!;
    expect(keyMatches(secret, hash)).toBe(true);
    expect(keyMatches(secret.replace(/.$/, (c) => (c === "0" ? "1" : "0")), hash)).toBe(false);
    expect(keyMatches(secret, "not a hash")).toBe(false);
  });

  it("refuses anything not shaped like a key", () => {
    for (const bad of ["", "Imperial Daily #2661", "2661", "deadbeef", "deadbeef-xyz", "deadbeef-00112233445566778899aabbccddeefz", null, undefined]) {
      expect(parseFileKey(bad as string), String(bad)).toBeNull();
    }
  });
});
