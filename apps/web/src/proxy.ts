// Every /api route spends the user's keys, drives their coding agent or writes
// their files, and a loopback port is reachable from any page open in a browser:
// a cross-site form or text/plain POST needs no CORS preflight, and a page that
// rebinds its DNS to this machine reaches the server under its own site's name.
// Callers with no Origin, Referer or Sec-Fetch-Site are not browsers (Electron
// main, scripts, tests); a browser always sends one of them on a write.
//
// Local and desktop runs keep that loopback rule exactly. Hosted mode (the
// public website: ALICE_PROFILE=hosted, a non-loopback Host) replaces "must be
// loopback" with "must hold a verified session" — Google sign-in puts the
// cookie there — and keeps the same write checks against the public host.
import { NextResponse } from "next/server";
import { SESSION_COOKIE, mintAnon, sessionMaxAgeS, sessionFromCookieHeader, signSession, verifySession } from "./lib/authSession";

/** The public paper Mint: anonymous visitors get a signed id on first sight
 *  (ALICE_ALLOW_ANON=1) instead of a sign-in wall — their queue ticket, their
 *  memory namespace, their free allowance. Google stays optional: sign in to
 *  keep everything across devices. Off everywhere else. */
const allowAnon = (): boolean => process.env.ALICE_ALLOW_ANON?.trim() === "1";

/** API paths an anonymous visitor may touch: their chats, the cast, the
 *  models list, voice setup, auth itself. Everything else (settings, memory
 *  inspector, providers/keys, skills) needs a Google session. */
const ANON_API = ["/api/chats", "/api/history", "/api/characters", "/api/models", "/api/agents", "/api/voice", "/api/auth/", "/api/ui-state", "/api/queue", "/api/files"];
// "/" is allowed too: an anonymous visitor lands on the home, and the branch
// that redirects an anon session to "/" must not send it to a path that then
// redirects back — that was Safari's "too many redirects".
const anonAllowed = (path: string): boolean => path === "/" || path === "/api" || ANON_API.some((p) => path === p || path.startsWith(p));

const LOOPBACK = ["localhost", "127.0.0.1", "[::1]"];
const READS = ["GET", "HEAD", "OPTIONS"];
// The body types a page on any site may send with no preflight.
const SIMPLE_TYPES = ["text/plain", "application/x-www-form-urlencoded", "multipart/form-data"];

const parse = (url: string) => { try { return new URL(url); } catch { return null; } };

/** Hosted runs (mirrors isHosted() in lib/auth.ts, kept dep-free for the proxy). */
const hostedRun = (): boolean =>
  process.env.ALICE_PROFILE?.trim() === "hosted" || process.env.NEXT_PUBLIC_PROFILE?.trim() === "hosted";

/** The write checks every browser write owes, whoever hosts: same-site, typed body. */
function writeRefusal({ method, headers }: { method: string; headers: Headers }): { status: number; error: string } | null {
  if (READS.includes(method)) return null;
  const forbidden = { status: 403, error: "This request did not come from Imperial Daily." };
  const host = headers.get("host") ?? "";
  const site = headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return forbidden;
  const from = headers.get("origin") ?? headers.get("referer");
  if (from !== null && parse(from)?.host !== host) return forbidden;
  const type = (headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  const body = headers.has("transfer-encoding") || Number(headers.get("content-length")) > 0;
  if (body && (!type || SIMPLE_TYPES.includes(type))) return { status: 415, error: "Send the body as JSON." };
  return null;
}

/** Why a request to /api is refused, or null to let it through. */
export function refusal({ method, headers }: { method: string; headers: Headers }): { status: number; error: string } | null {
  const host = headers.get("host") ?? "";
  const forbidden = { status: 403, error: "This request did not come from Imperial Daily." };
  if (!LOOPBACK.includes(parse(`http://${host}`)?.hostname ?? "")) return forbidden;
  return writeRefusal({ method, headers });
}

export function proxy(req: Request) {
  const url = new URL(req.url);
  const path = url.pathname;
  const host = parse(`http://${req.headers.get("host") ?? ""}`)?.hostname ?? "";
  const loopback = LOOPBACK.includes(host);

  if (hostedRun() && !loopback) {
    // Public door: sign-in itself, then verified sessions — or, where the
    // deployment allows it, a minted anonymous visitor (no wall, no Google).
    // Public static files (the VAD wasm/js, portraits, sounds, fonts) are not
    // pages: a visitor with no session must fetch them or the voice engine
    // gets the sign-in page as JavaScript ("text/html is not a valid MIME type").
    const asset = !path.startsWith("/api/") && /\.[a-z0-9]{2,5}$/i.test(path);
    const open = path === "/signin" || path.startsWith("/api/auth/") || asset;
    if (!open) {
      const id = verifySession(sessionFromCookieHeader(req.headers.get("cookie")));
      if (id) {
        // Google sessions go everywhere; anonymous ones stay on their paths.
        if (id.kind === "anon" && !anonAllowed(path)) {
          if (path.startsWith("/api/")) return Response.json({ error: "unauthorized" }, { status: 401 });
          return Response.redirect(new URL("/", url), 302);
        }
      } else if (allowAnon() && (path === "/" || anonAllowed(path))) {
        // First sight: mint the visitor and let them straight through in the
        // same pass — the fresh cookie rides the rewritten request headers, so
        // the page or API route below sees a verified session immediately.
        const anon = mintAnon();
        const token = signSession(anon);
        const headers = new Headers(req.headers);
        const prior = headers.get("cookie");
        headers.set("cookie", prior ? `${prior}; ${SESSION_COOKIE}=${token}` : `${SESSION_COOKIE}=${token}`);
        const res = NextResponse.next({ request: { headers } });
        res.cookies.set(SESSION_COOKIE, token, {
          httpOnly: true, sameSite: "lax", path: "/",
          maxAge: sessionMaxAgeS, secure: new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
        });
        return res;
      } else {
        if (path.startsWith("/api/")) return Response.json({ error: "unauthorized" }, { status: 401 });
        const to = new URL("/signin", url);
        to.searchParams.set("next", path + url.search);
        return Response.redirect(to, 302);
      }
      if (id && path === "/signin") return Response.redirect(new URL("/", url), 302);
    }
    if (path.startsWith("/api/")) {
      const no = writeRefusal(req);
      if (no) return Response.json({ error: no.error }, { status: no.status });
    }
    return;
  }

  if (!path.startsWith("/api/")) return;
  const no = refusal(req);
  if (no) return Response.json({ error: no.error }, { status: no.status });
}

export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico|icon.svg).*)" };
