import { NextResponse } from "next/server";
import { updateMemory } from "@companion/db";
import { cleanDisplayName } from "@companion/shared";
import { isHosted } from "@/lib/auth";
import { sessionOwner } from "@/lib/sessionOwner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Rename yourself for the transcript. Writes one "My name is X." note in
 *  YOUR memory namespace (replacing the old one), never the shared
 *  displayName setting — on a public site that setting is one value for
 *  everybody. The call stamps your lines from this from the next turn on. */
export async function POST(req: Request) {
  if (!isHosted()) return NextResponse.json({ error: "no accounts here" }, { status: 404 });
  const { id: owner, kind } = sessionOwner(req);
  if (kind === "local") return NextResponse.json({ error: "rename in Settings instead" }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as { name?: unknown };
  const name = cleanDisplayName(typeof body.name === "string" ? body.name : "");
  if (!name) return NextResponse.json({ error: "Give a name to go by." }, { status: 400 });
  const text = `My name is ${name}.`;
  await updateMemory((raw) => {
    const notes = (Array.isArray(raw) ? raw : []).slice() as { id?: string; text?: string; at?: number }[];
    const i = notes.findIndex((n) => typeof n?.text === "string" && /\b(?:my|the user'?s?) name is\b/i.test(n.text!));
    const note = { id: `name-${owner}`, text, at: Date.now() };
    if (i >= 0) notes[i] = { ...notes[i], ...note };
    else notes.push(note);
    return notes;
  }, owner);
  return NextResponse.json({ ok: true, name });
}
