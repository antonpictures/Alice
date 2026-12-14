// Production server for the web app: Next.js plus the /live WebSocket door.
//
// Next cannot answer WebSocket upgrades itself, and the agent service must
// never hear a public request. So upgrades to /live are checked here (hosted
// mode: a verified session cookie) and then proxied as a raw TCP pipe to the
// agent on loopback, with the Host rewritten to loopback and the agent secret
// injected — the secret never reaches the browser. Frames after the handshake
// are opaque, so a byte pipe is the whole proxy: no ws dependency, no framing
// bugs of our own.
//
// Session format must match lib/authSession.ts (v1, base64url payload,
// HMAC-SHA256 with ALICE_AUTH_SECRET). Keep the two in step.

import { createServer } from "node:http";
import { connect } from "node:net";
import { createHmac, timingSafeEqual } from "node:crypto";
import next from "next";

const port = Number(process.env.PORT || 3001);
const hostname = process.env.HOST || "127.0.0.1";
const HOSTED = process.env.ALICE_PROFILE?.trim() === "hosted" || process.env.NEXT_PUBLIC_PROFILE?.trim() === "hosted";
const AGENT_HOST = "127.0.0.1";
const AGENT_PORT = Number(process.env.AGENT_PORT || 8787);
const AGENT_SECRET = process.env.OPENLIVE_AGENT_SECRET?.trim() || process.env.ALICE_AGENT_SECRET?.trim() || "";

const ALLOW_ANON = process.env.ALICE_ALLOW_ANON?.trim() === "1";

/** Verify the alice_session cookie. Returns {id, name, kind} or null.
 *  Mirrors apps/web/src/lib/authSession.ts — keep the two in step. */
function verifySession(token, now = Date.now()) {
  const secret = process.env.ALICE_AUTH_SECRET?.trim() ?? "";
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const body = `${parts[0]}.${parts[1]}`;
  const want = Buffer.from(createHmac("sha256", secret).update(body).digest("base64url"));
  const got = Buffer.from(parts[2]);
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const p = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (typeof p.exp !== "number" || p.exp * 1000 <= now) return null;
    if (typeof p.email === "string" && (p.kind === undefined || p.kind === "google")) {
      return { id: typeof p.id === "string" && p.id ? p.id : p.email, name: typeof p.name === "string" && p.name ? p.name : p.email, kind: "google" };
    }
    if (p.kind === "anon" && typeof p.id === "string" && p.id.startsWith("anon-")) {
      return { id: p.id, name: typeof p.name === "string" && p.name ? p.name : "Guest", kind: "anon" };
    }
    return null;
  } catch {
    return null;
  }
}

function sessionIdentity(cookieHeader) {
  let token = null;
  for (const part of (cookieHeader || "").split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "alice_session") token = rest.join("=");
  }
  return verifySession(token);
}

/** The /live gate: hosted mode needs a session; anonymous sessions pass only
 *  where the launcher allows them (ALICE_ALLOW_ANON=1, the public paper). */
function liveAllowed(identity) {
  if (!identity) return false;
  if (identity.kind === "google") return true;
  return identity.kind === "anon" && ALLOW_ANON;
}

const app = next({ dev: false, hostname, port });
const handle = app.getRequestHandler();
await app.prepare();

const server = createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error("[alice-web] request failed:", err);
    if (!res.headersSent) res.writeHead(500).end("internal error");
  });
});

server.on("upgrade", (req, socket, head) => {
  let path;
  try {
    path = new URL(req.url || "/", "http://localhost").pathname;
  } catch {
    socket.destroy();
    return;
  }
  if (path !== "/live") {
    socket.destroy();
    return;
  }
  const identity = HOSTED ? sessionIdentity(req.headers.cookie) : { id: "local", name: "Owner", kind: "local" };
  if (HOSTED && !liveAllowed(identity)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }
  const target = connect(AGENT_PORT, AGENT_HOST, () => {
    const lines = [`${req.method} ${req.url} HTTP/${req.httpVersion}`];
    const raw = req.rawHeaders || [];
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const k = raw[i];
      const lk = k.toLowerCase();
      if (lk === "host" || lk === "origin") continue;
      lines.push(`${k}: ${raw[i + 1]}`);
    }
    lines.push(`Host: ${AGENT_HOST}:${AGENT_PORT}`);
    if (AGENT_SECRET) lines.push(`x-openlive-secret: ${AGENT_SECRET}`);
    // Who is calling: the agent scopes chats + memory to the owner and
    // restricts anon callers to the visitor tool set. Loopback-only, secret-gated.
    if (identity && identity.id) {
      lines.push(`x-openlive-owner: ${identity.id}`);
      lines.push(`x-openlive-kind: ${identity.kind}`);
      if (identity.name) lines.push(`x-openlive-name: ${encodeURIComponent(identity.name)}`);
    }
    target.write(lines.join("\r\n") + "\r\n\r\n");
    if (head && head.length) target.write(head);
    target.pipe(socket);
    socket.pipe(target);
  });
  const die = () => {
    try { target.destroy(); } catch { /* already gone */ }
    try { socket.destroy(); } catch { /* already gone */ }
  };
  target.on("error", die);
  socket.on("error", die);
});

server.on("error", (e) => {
  console.error(`[alice-web] server error: ${e.message}`);
  process.exit(1);
});
server.listen(port, hostname, () => {
  console.log(`▸ Alice web on http://${hostname}:${port} (hosted=${HOSTED}, agent=${AGENT_HOST}:${AGENT_PORT})`);
});
