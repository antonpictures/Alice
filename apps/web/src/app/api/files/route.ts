import { NextResponse } from "next/server";
import { listFilesForOwner } from "@companion/db";
import type { FileEntry } from "@companion/shared";
import { sessionOwner } from "@/lib/sessionOwner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// One owner's folder on this server, as the file browser lists it. Metadata
// only, and always the session's own owner: a client never names an owner.
// Contents come from /api/files/<token>, which checks the owner again, and a
// delete goes back through the same route.
export async function GET(req: Request) {
  const { id: owner } = sessionOwner(req);
  const files: FileEntry[] = listFilesForOwner(owner).map((f) => ({
    token: f.token, name: f.name, mime: f.mime, bytes: f.bytes, createdAt: f.created_at, url: `/api/files/${f.token}`,
  }));
  return NextResponse.json({ files }, { headers: { "cache-control": "private, no-store" } });
}
