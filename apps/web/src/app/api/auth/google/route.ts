import { NextResponse } from "next/server";
import { claimOrAllow, isHosted, verifyGoogleCredential } from "@/lib/auth";
import { SESSION_COOKIE, sessionMaxAgeS, signSession } from "@/lib/authSession";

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
  if (!claimOrAllow(id.email)) {
    return NextResponse.json({ error: "This Google account is not invited yet." }, { status: 403 });
  }
  const secure =
    new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
  const res = NextResponse.json({ email: id.email, name: id.name });
  res.cookies.set(SESSION_COOKIE, signSession(id), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: sessionMaxAgeS,
    secure,
  });
  return res;
}
