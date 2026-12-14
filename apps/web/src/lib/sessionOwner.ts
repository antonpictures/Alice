import { LOCAL_OWNER } from "@companion/db";
import { sessionFromCookieHeader, verifySession } from "./authSession";

/** Who is asking, for owner-scoped data (chats, memory, files). The proxy
 *  guarantees a verified session on hosted non-loopback; loopback dev and
 *  anything sessionless is the machine owner. */
export function sessionOwner(req: Request): { id: string; kind: "local" | "anon" | "google" } {
  const id = verifySession(sessionFromCookieHeader(req.headers.get("cookie")));
  if (!id) return { id: LOCAL_OWNER, kind: "local" };
  return { id: id.id, kind: id.kind };
}
