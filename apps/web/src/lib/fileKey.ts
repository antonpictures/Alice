import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// A key that reopens an anonymous visitor's folder from another browser.
//
// It is not their display name: "Imperial Daily #2661" is a label anyone can
// type, and four digits would be a password in name only. This is
// `<lookup>-<secret>`: the lookup is public and indexed, the secret is 128
// random bits and only its hash is ever stored. Saving a new key rotates the
// old one out. Nothing here is a session: the resume route checks it and mints
// the same signed cookie the visitor had.

const LOOKUP_HEX = 8;  // 32 bits, only to find the row
const SECRET_HEX = 32; // 128 bits, the part that must stay secret

export const hashFileKey = (secret: string): string => createHash("sha256").update(secret).digest("hex");

/** A fresh key: what to show once, and what to store. */
export function newFileKey(): { lookup: string; code: string; hash: string } {
  const lookup = randomBytes(LOOKUP_HEX / 2).toString("hex");
  const secret = randomBytes(SECRET_HEX / 2).toString("hex");
  return { lookup, code: `${lookup}-${secret}`, hash: hashFileKey(secret) };
}

/** What a typed key means, or null for anything not shaped like one. */
export function parseFileKey(code: string): { lookup: string; secret: string } | null {
  const m = /^([0-9a-f]{8})-([0-9a-f]{32})$/i.exec(String(code ?? "").trim().replace(/\s+/g, ""));
  return m ? { lookup: m[1]!.toLowerCase(), secret: m[2]!.toLowerCase() } : null;
}

/** Constant-time check of a typed secret against the stored hash. */
export function keyMatches(secret: string, hash: string): boolean {
  const a = Buffer.from(hashFileKey(secret), "hex");
  const b = Buffer.from(String(hash ?? ""), "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
