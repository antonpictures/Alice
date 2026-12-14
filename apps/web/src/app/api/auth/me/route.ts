import { NextResponse } from "next/server";
import { getMemory } from "@companion/db";
import { isHosted } from "@/lib/auth";
import { sessionFromCookieHeader, verifySession } from "@/lib/authSession";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Who is on this browser: a Google account, an anonymous visitor id, or —
 *  off hosted — the machine owner. `name` is the remembered name when the
 *  visitor has given one, else the session's display name. Never 401s on
 *  hosted: the proxy mints anonymous sessions, so there is always someone. */
export async function GET(req: Request) {
  if (!isHosted()) return NextResponse.json({ error: "no accounts here" }, { status: 404 });
  const id = verifySession(sessionFromCookieHeader(req.headers.get("cookie")));
  if (!id) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let name = id.name || "Guest";
  {
    try {
      const notes = getMemory(id.id);
      const arr = Array.isArray(notes) ? notes : [];
      for (let i = arr.length - 1; i >= 0; i--) {
        const n = arr[i];
        const t = typeof n === "string" ? n : (n as { text?: unknown })?.text;
        if (typeof t !== "string") continue;
        const m = t.match(/\b(?:my|their|the user'?s?)\s+name\s+is\s+([A-Z][\w'-]+)/i);
        if (m?.[1]) { name = m[1]; break; }
      }
    } catch { /* memory read failures keep the session name */ }
  }
  return NextResponse.json({ id: id.id, name, kind: id.kind, ...(id.email ? { email: id.email } : {}) });
}
