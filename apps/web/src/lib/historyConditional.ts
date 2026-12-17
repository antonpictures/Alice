import type { HistoryWorkspace } from "@companion/shared";

// History's 5s poll usually asks for the very same metadata list. Keep the
// validator and the parsed array per URL: a 304 costs a few hundred bytes and
// reuses the identical array, so React Query sees no change and does not rerender.
const historyVersions = new Map<string, { etag: string; data: HistoryWorkspace[] }>();

const errorOf = async (res: Response) => (await res.json().catch(() => ({})))?.error ?? res.statusText;

/** GET history with If-None-Match; a current validator returns the exact prior array. */
export async function getHistory(open = ""): Promise<HistoryWorkspace[]> {
  const url = `/api/history${open ? `?open=${encodeURIComponent(open)}` : ""}`;
  const cached = historyVersions.get(url);
  const res = await fetch(url, cached ? { headers: { "If-None-Match": cached.etag } } : undefined);
  if (res.status === 304) {
    // A 304 without a copy of our own is impossible unless a proxy dropped the
    // conditional header; fetch plainly rather than dropping the list.
    if (cached) return cached.data;
    return fetch(url).then(async (fresh) => {
      if (!fresh.ok) throw new Error(await errorOf(fresh));
      return fresh.json() as Promise<HistoryWorkspace[]>;
    });
  }
  if (!res.ok) throw new Error(await errorOf(res));
  const data = await res.json() as HistoryWorkspace[];
  const etag = res.headers.get("etag");
  if (etag) historyVersions.set(url, { etag, data });
  else historyVersions.delete(url);
  return data;
}
