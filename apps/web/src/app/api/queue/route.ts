import { NextResponse } from "next/server";
import { turnsLeft } from "@companion/db";
import { sessionOwner } from "@/lib/sessionOwner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const AGENT = `http://127.0.0.1:${process.env.AGENT_PORT || 8787}`;
const SECRET = process.env.OPENLIVE_AGENT_SECRET?.trim() || "";

/** Waiting line tickets: owner -> joined-at, first-come order. In-memory is
 *  right for a line: a restart drops the line, it does not drop anyone's
 *  data, and everyone re-checks on load. Stale tickets age out on read. */
const line = new Map<string, number>();
const TICKET_MS = 10 * 60 * 1000;

function tidy(now = Date.now()): [string, number][] {
  for (const [id, at] of line) if (now - at > TICKET_MS) line.delete(id);
  return [...line.entries()].sort((a, b) => a[1] - b[1]);
}

async function presence(): Promise<{ active: number; cap: number }> {
  try {
    const res = await fetch(`${AGENT}/presence`, {
      headers: SECRET ? { "x-openlive-secret": SECRET } : {},
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`presence ${res.status}`);
    const p = (await res.json()) as { active?: number; cap?: number };
    return { active: p.active ?? 0, cap: p.cap ?? 5 };
  } catch {
    return { active: 0, cap: 5 }; // agent unreachable: the call will say so; never fake a full house
  }
}

/** Line status: how full the paper is, your place in it, your free turns left. */
export async function GET(req: Request) {
  const { id: owner, kind } = sessionOwner(req);
  const [{ active, cap }, left] = await Promise.all([presence(), Promise.resolve(turnsLeft(owner, kind))]);
  const ordered = tidy();
  const at = ordered.findIndex(([id]) => id === owner);
  const position = active < cap ? 0 : at < 0 ? ordered.length + 1 : at + 1;
  return NextResponse.json({ active, cap, position, turnsLeft: left, kind });
}

/** Join the line (PUT) or leave it (DELETE). The socket connect itself is the
 *  real check-in: a ticket only orders the waiting display. */
export async function PUT(req: Request) {
  const { id: owner, kind } = sessionOwner(req);
  if (kind === "local") return NextResponse.json({ ok: true, local: true });
  line.set(owner, Date.now());
  tidy();
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  line.delete(sessionOwner(req).id);
  return NextResponse.json({ ok: true });
}
