import { NextResponse } from "next/server";
import { filesDirFor, listFilesForOwner } from "@companion/db";
import { folderOf, type FileEntry } from "@companion/shared";
import { sessionOwner } from "@/lib/sessionOwner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// One owner's folder on this server, as the file browser lists it. Metadata
// only, and always the session's own owner: a client never names an owner.
// Folders come from where the files actually sit, so the filesystem is the
// structure: nothing here invents a tree the disk does not have.
export async function GET(req: Request) {
  const { id: owner } = sessionOwner(req);
  const dir = filesDirFor(owner);
  const files: FileEntry[] = listFilesForOwner(owner).map((f) => ({
    token: f.token, name: f.name, mime: f.mime, bytes: f.bytes, createdAt: f.created_at, url: `/api/files/${f.token}`, folder: folderOf(dir, f.path),
  }));
  return NextResponse.json({ files }, { headers: { "cache-control": "private, no-store" } });
}
