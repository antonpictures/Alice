import { createHash } from "node:crypto";

/** A strong validator over the exact bytes the endpoint would send. */
export const historyETag = (body: string): string => `W/"${createHash("sha256").update(body).digest("hex")}"`;

/**
 * The history list is metadata only, but the 5s poll asks for it all the time.
 * Answer an unchanged list with a 304 so the client reuses the array it already
 * has; never let a shared cache keep one visitor's history for another.
 */
export function historyHeaders(workspaces: unknown, ifNoneMatch: string | null) {
  const etag = historyETag(JSON.stringify(workspaces));
  return {
    notModified: ifNoneMatch === etag,
    headers: { ETag: etag, "Cache-Control": "no-store", Vary: "Cookie" },
  };
}
