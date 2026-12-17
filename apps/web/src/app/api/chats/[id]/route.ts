import { NextResponse } from "next/server";
import { listMessages, deleteChat, renameChat, requireChatOwner } from "@companion/db";
import { sessionOwner } from "@/lib/sessionOwner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// One conversation's messages (to preload the transcript when resuming).
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    requireChatOwner(id, sessionOwner(req).id);
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  return NextResponse.json(listMessages(id));
}

// Rename an Imperial Daily conversation (History → session → Rename).
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    requireChatOwner(id, sessionOwner(req).id);
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const { title } = (await req.json().catch(() => ({}))) as { title?: string };
  const t = title?.trim();
  if (!t) return NextResponse.json({ error: "Title required." }, { status: 400 });
  await renameChat(id, t);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    requireChatOwner(id, sessionOwner(req).id);
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  await deleteChat(id);
  return NextResponse.json({ ok: true });
}
