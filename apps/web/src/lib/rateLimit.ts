// A small in-memory attempt counter for the routes a stranger can hammer
// (guessing a file key). One process serves the site, so a Map is enough; it is
// bounded and prunes itself so a long uptime cannot grow it without end.

const hits = new Map<string, number[]>();

/** Take one try for `key` if fewer than `max` happened in the last `windowMs`.
 *  `now` is injectable so a test never waits. */
export function allow(key: string, max: number, windowMs: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) { hits.set(key, recent); return false; }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5_000) for (const [k, v] of hits) if (!v.some((t) => now - t < windowMs)) hits.delete(k);
  return true;
}

/** Tests only: forget every count. */
export function resetRateLimit(): void { hits.clear(); }
