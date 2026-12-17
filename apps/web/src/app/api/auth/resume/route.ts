import { NextResponse } from "next/server";
import { fileKeyByLookup, touchFileKey } from "@companion/db";
import { isHosted } from "@/lib/auth";
import { SESSION_COOKIE, sessionMaxAgeS, signSession } from "@/lib/authSession";
import { keyMatches, parseFileKey } from "@/lib/fileKey";
import { allow } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Reopening a visitor's folder with the key they saved. The key names a public
// lookup and a secret; the secret must match the stored hash. A wrong key, an
// unknown one and a malformed one all get the SAME answer, so this cannot be
// used to find out which keys exist. Only an anonymous owner can be reopened:
// a key never stands in for a Google sign-in.

const WRONG = () => NextResponse.json({ error: "That key doesn't open anything." }, { status: 400 });
const SLOW = () => NextResponse.json({ error: "Too many tries. Wait a few minutes." }, { status: 429 });

export async function POST(req: Request) {
  if (!isHosted()) return NextResponse.json({ error: "no accounts here" }, { status: 404 });
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0]!.trim() || "local";
  if (!allow(`resume:${ip}`, 10, 10 * 60_000)) return SLOW();
  const body = (await req.json().catch(() => ({}))) as { code?: unknown };
  const parsed = parseFileKey(typeof body.code === "string" ? body.code : "");
  if (!parsed) return WRONG();
  if (!allow(`resume-key:${parsed.lookup}`, 10, 10 * 60_000)) return SLOW();
  const row = fileKeyByLookup(parsed.lookup);
  if (!row || !row.owner.startsWith("anon-") || !keyMatches(parsed.secret, row.keyHash)) return WRONG();
  touchFileKey(parsed.lookup);
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, signSession({ id: row.owner, name: "Guest", kind: "anon" }), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: sessionMaxAgeS,
    secure: new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
  });
  return res;
}
