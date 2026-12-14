import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { GOOGLE_CLIENT_ID } from "./googleClient";
import type { SessionIdentity } from "./authSession";

// Server-side Google sign-in for hosted mode. The browser receives a Google ID
// token (RS256, audience = our web client id); we verify it against Google's
// JWKS here. No client secret is involved or needed: the signature and the
// audience ARE the proof, and only a token minted for our origin can pass.
//
// Who may hold a session, in order:
//   1. ALICE_ALLOWED_EMAILS (comma list) — if set, only those addresses.
//   2. The owner file (<home>/auth/owner.json) — the first verified Google
//      sign-in claims it, so the first launch is exactly the owner deciding
//      "only me first" by being the first to sign in. Later sign-ins must
//      match the owner (or the env list) until the owner opens the list.

/** Hosted = the public website build/run. Local and desktop runs never gate. */
export const isHosted = (): boolean =>
  process.env.ALICE_PROFILE?.trim() === "hosted" || process.env.NEXT_PUBLIC_PROFILE?.trim() === "hosted";

const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

/** Verify a Google ID token; resolves the signed-in identity or throws. */
export async function verifyGoogleCredential(credential: string): Promise<SessionIdentity> {
  const { payload } = await jwtVerify(credential, JWKS, { audience: GOOGLE_CLIENT_ID, algorithms: ["RS256"] });
  const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  if (!email || payload.email_verified !== true) throw new Error("unverified email");
  const name = typeof payload.name === "string" && payload.name ? payload.name : email;
  return { id: email, email, name, kind: "google" };
}

// ── who is allowed in ────────────────────────────────────────────────────────

const authDir = (): string => process.env.ALICE_AUTH_DIR || join(process.env.OPENLIVE_HOME || join(homedir(), ".openlive"), "auth");
const ownerFile = (): string => join(authDir(), "owner.json");

export function ownerEmail(): string | null {
  try {
    const v = JSON.parse(readFileSync(ownerFile(), "utf8")) as { email?: unknown };
    return typeof v.email === "string" && v.email ? v.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

const envAllowed = (): string[] =>
  (process.env.ALICE_ALLOWED_EMAILS ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

/** May this verified email hold a session? Claims the owner slot on first use. */
export function claimOrAllow(emailRaw: string): boolean {
  const email = emailRaw.toLowerCase();
  const allowed = envAllowed();
  if (allowed.length) return allowed.includes(email);
  const owner = ownerEmail();
  if (owner) return owner === email;
  // First verified sign-in ever: claim the owner slot atomically (wx fails if
  // a racing sign-in got there first; then re-read and compare).
  try {
    mkdirSync(authDir(), { recursive: true });
    writeFileSync(ownerFile(), JSON.stringify({ email, claimedAt: new Date().toISOString() }) + "\n", { flag: "wx", mode: 0o600 });
    return true;
  } catch {
    return ownerEmail() === email;
  }
}
