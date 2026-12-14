import { NextResponse } from "next/server";
import { reownChats, linkOwnerMemory, LOCAL_OWNER } from "@companion/db";
import { claimOrAllow, isHosted, verifyGoogleCredential } from "@/lib/auth";
import { SESSION_COOKIE, sessionFromCookieHeader, sessionMaxAgeS, signSession, verifySession } from "@/lib/authSession";

/** The machine owner's Google address: signs in as "local", so desktop calls,
 *  dev calls and the website share one owner, one memory, one history. */
const ownerEmail = (): string => process.env.ALICE_OWNER_EMAIL?.trim().toLowerCase() || "";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Google sign-in: {credential} is the ID token Google Identity Services minted
// in the browser. Verified here against Google's keys and our audience; the
// allow-list (env list, else the claimed owner) decides who gets a session.
export async function POST(req: Request) {
  if (!isHosted()) return NextResponse.json({ error: "Sign-in is only for the hosted site." }, { status: 404 });
  const body = (await req.json().catch(() => ({}))) as { credential?: unknown };
  const credential = typeof body.credential === "string" ? body.credential : "";
  if (!credential) return NextResponse.json({ error: "Missing credential." }, { status: 400 });
  let id;
  try {
    id = await verifyGoogleCredential(credential);
  } catch {
    return NextResponse.json({ error: "That sign-in did not verify. Try again." }, { status: 401 });
  }
  if (!id.email || !claimOrAllow(id.email)) {
    return NextResponse.json({ error: "This Google account is not invited yet." }, { status: 403 });
  }
  // The visitor they were a minute ago comes with them: their chats are
  // re-owned and their notes merge into the account, so nothing is lost.
  // The machine owner keeps the "local" namespace everywhere instead.
  const prev = verifySession(sessionFromCookieHeader(req.headers.get("cookie")));
  const ownerId = ownerEmail() && id.email.toLowerCase() === ownerEmail() ? LOCAL_OWNER : id.email;
  if (prev && prev.kind === "anon") {
    try {
      reownChats(prev.id, ownerId);
      await linkOwnerMemory(prev.id, ownerId);
    } catch { /* linking is best-effort; the new session stands regardless */ }
  }
  const secure =
    new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const res = NextResponse.json({ email: id.email, name: id.name });
  res.cookies.set(SESSION_COOKIE, signSession({ id: ownerId, email: id.email, name: id.name, kind: "google" }), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: sessionMaxAgeS,
    secure,
  });
  return res;
}
