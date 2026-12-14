import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

// The hosted session cookie: `v1.<base64url(payload)>.<base64url(hmac)>` with
// payload {id, name, email?, kind, exp}. Signed with ALICE_AUTH_SECRET (set by
// the hosted launcher; a long random value that never reaches the browser).
// No secret -> no session verifies: hosted mode fails closed instead of open.
//
// Two kinds of holder: `google` (verified email, may own data across devices)
// and `anon` (a minted visitor id — the queue ticket, the memory namespace,
// the free allowance; Google later links to it instead of replacing it).
// Pre-kind cookies (payload {email, name, exp}) verify as google with id=email.
//
// server.mjs carries a copy of this format for the /live upgrade check; keep
// the two in step (v1, same payload fields, same base64url + HMAC-SHA256).

export const SESSION_COOKIE = "alice_session";
const MAX_AGE_S = 7 * 24 * 60 * 60;
/** Anonymous sessions live shorter: a device that never returns needs no week. */
const ANON_MAX_AGE_S = 30 * 24 * 60 * 60;

export interface SessionIdentity {
  /** Owner key for chats + memory. Email for google, `anon-<uuid>` for anon. */
  id: string;
  name: string;
  email?: string;
  kind: "google" | "anon";
}

const secret = (): string => process.env.ALICE_AUTH_SECRET?.trim() ?? "";

const b64 = (s: string | Buffer): string => Buffer.from(s).toString("base64url");
const mac = (data: string): string => createHmac("sha256", secret()).update(data).digest("base64url");

export function signSession(id: SessionIdentity, now = Date.now()): string {
  const ttl = id.kind === "anon" ? ANON_MAX_AGE_S : MAX_AGE_S;
  const payload = b64(JSON.stringify({ id: id.id, name: id.name, ...(id.email ? { email: id.email } : {}), kind: id.kind, exp: Math.floor(now / 1000) + ttl }));
  const body = `v1.${payload}`;
  return `${body}.${mac(body)}`;
}

/** Mint a first-visit identity: a queue ticket, a memory namespace, a name
 *  the call loop replaces the moment the visitor says theirs (Loop 0). */
export function mintAnon(name?: string): SessionIdentity {
  const id = `anon-${randomUUID()}`;
  return { id, name: name ?? "Guest", kind: "anon" };
}

export function verifySession(token: string | undefined | null, now = Date.now()): SessionIdentity | null {
  if (!token || !secret()) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const body = `${parts[0]}.${parts[1]}`;
  const want = Buffer.from(mac(body));
  const got = Buffer.from(parts[2]!);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as { id?: unknown; email?: unknown; name?: unknown; kind?: unknown; exp?: unknown };
    if (typeof p.exp !== "number" || p.exp * 1000 <= now) return null;
    if (typeof p.email === "string" && (p.kind === undefined || p.kind === "google")) {
      return { id: typeof p.id === "string" && p.id ? p.id : p.email, name: typeof p.name === "string" && p.name ? p.name : p.email, email: p.email, kind: "google" };
    }
    if (p.kind === "anon" && typeof p.id === "string" && p.id.startsWith("anon-")) {
      return { id: p.id, name: typeof p.name === "string" && p.name ? p.name : "Guest", kind: "anon" };
    }
    return null;
  } catch {
    return null;
  }
}

/** The alice_session value from a Cookie header, or null. */
export function sessionFromCookieHeader(cookie: string | null | undefined): string | null {
  if (!cookie) return null;
  for (const part of cookie.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === SESSION_COOKIE) return rest.join("=") || null;
  }
  return null;
}

export const sessionMaxAgeS = MAX_AGE_S;
