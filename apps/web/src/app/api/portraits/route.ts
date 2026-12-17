import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The face files the website can serve, for Settings → Cast faces & voices:
// the picker lists what's actually in public/portraits instead of asking the
// owner to type a path from memory.
export async function GET() {
  const dirs = [join(process.cwd(), "public", "portraits"), join(process.cwd(), "apps", "web", "public", "portraits")];
  for (const dir of dirs) {
    try {
      const files = (await readdir(dir)).filter((f) => /\.(png|jpe?g|webp|avif)$/i.test(f)).sort();
      return NextResponse.json({ portraits: files.map((f) => `/portraits/${f}`) });
    } catch { /* try the next candidate */ }
  }
  return NextResponse.json({ portraits: [] });
}
