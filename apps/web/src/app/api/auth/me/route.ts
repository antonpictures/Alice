import { NextResponse } from "next/server";
import { isHosted } from "@/lib/auth";
import { sessionFromCookieHeader, verifySession } from "@/lib/authSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is signed in on this browser, or 401. Local/desktop runs have no accounts. */
export async function GET(req: Request) {
  if (!isHosted()) return NextResponse.json({ error: "no accounts here" }, { status: 404 });
  const id = verifySession(sessionFromCookieHeader(req.headers.get("cookie")));
  if (!id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ email: id.email, name: id.name });
}
