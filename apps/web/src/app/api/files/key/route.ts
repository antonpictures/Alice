import { NextResponse } from "next/server";
import { deleteFileKeyForOwner, fileKeyForOwner, saveFileKey } from "@companion/db";
import { newFileKey } from "@/lib/fileKey";
import { sessionOwner } from "@/lib/sessionOwner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The key that reopens this visitor's folder from another browser. Only the
// session's own owner can make, read the state of, or forget it, and the key
// itself is shown once, at the moment it is made: never stored in plain text,
// never returned again.

const local = () => NextResponse.json({ error: "This folder is the machine's own: it needs no key." }, { status: 400 });

/** Whether there is one, and when it was made. Never the key. */
export async function GET(req: Request) {
  const { id: owner, kind } = sessionOwner(req);
  if (kind === "local") return NextResponse.json({ saved: false });
  const k = fileKeyForOwner(owner);
  return NextResponse.json(k ? { saved: true, createdAt: k.createdAt, lastUsedAt: k.lastUsedAt } : { saved: false }, { headers: { "cache-control": "private, no-store" } });
}

/** Make a new key, rotating out the old one, and show it this once. */
export async function POST(req: Request) {
  const { id: owner, kind } = sessionOwner(req);
  if (kind === "local") return local();
  const { lookup, code, hash } = newFileKey();
  saveFileKey(owner, lookup, hash);
  return NextResponse.json({ code }, { headers: { "cache-control": "private, no-store" } });
}

/** Forget it: it can no longer reopen the folder.
 *  The folder itself and its files stay. */
export async function DELETE(req: Request) {
  const { id: owner, kind } = sessionOwner(req);
  if (kind === "local") return local();
  return NextResponse.json({ deleted: deleteFileKeyForOwner(owner) }, { headers: { "cache-control": "private, no-store" } });
}
