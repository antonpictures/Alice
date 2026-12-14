import { NextResponse } from "next/server";
import { createReadStream, existsSync, statSync } from "node:fs";
import { fileByToken } from "@companion/db";
import { sessionOwner } from "@/lib/sessionOwner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A published file, for its owner only: unguessable token + session check, so
// one visitor's link never opens another visitor's file. Streams from disk,
// never a redirect (no path in the URL to traverse).
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[0-9a-f]{32}$/.test(token)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const { id: owner } = sessionOwner(req);
  const file = fileByToken(token);
  if (!file || file.owner !== owner) return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    if (!existsSync(file.path) || !statSync(file.path).isFile()) return NextResponse.json({ error: "not found" }, { status: 404 });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const stream = createReadStream(file.path);
  // @ts-expect-error Node Readable streams as a web body
  return new Response(stream, {
    headers: {
      "content-type": file.mime || "application/octet-stream",
      "content-length": String(file.bytes),
      "content-disposition": `attachment; filename="${file.name.replace(/["\r\n]/g, "_")}"`,
      "cache-control": "private, max-age=0",
    },
  });
}
