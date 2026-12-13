import type { HistoryChat } from "@companion/shared";
import type { HistoryRow } from "@/lib/historyList";

// Chat's home is a phone, and this is its recents: the same rows the History
// drawer reads, ordered the one way the person asked for — newest first, or A
// to Z by the title the row actually shows. Pure, so the ordering is testable
// without a browser and the list reads one clock and one title map.

export type RecentsSort = "date" | "name";

export const RECENTS_SORT: { id: RecentsSort; label: string; title: string }[] = [
  { id: "date", label: "Date", title: "Newest call first" },
  { id: "name", label: "Name", title: "By name, A to Z" },
];

/** The title the row shows: an OpenLive-side override (CLI sessions), else the real one. */
export const recentsTitle = (c: HistoryChat, titles: Record<string, string>): string => titles[c.id] ?? c.title;

/** Date leaves the list as it arrives (flattenHistory is newest first); Name is A to Z,
 *  then newest first to break ties. O(n log n), and Date is O(1). */
export function orderRecents(rows: HistoryRow[], sort: RecentsSort, titles: Record<string, string> = {}): HistoryRow[] {
  if (sort === "date") return rows;
  return [...rows].sort((a, b) => {
    const byName = recentsTitle(a.chat, titles).localeCompare(recentsTitle(b.chat, titles), undefined, { sensitivity: "base" });
    if (byName) return byName;
    return a.chat.updatedAt < b.chat.updatedAt ? 1 : a.chat.updatedAt > b.chat.updatedAt ? -1 : 0;
  });
}

/** Search matches the title or the folder, as the History drawer's does. */
export function matchesRecents(r: HistoryRow, query: string, titles: Record<string, string> = {}): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return recentsTitle(r.chat, titles).toLowerCase().includes(q) || r.cwd.toLowerCase().includes(q);
}

/** The folder a row names, without the path: "Documents/Alice" reads better than the whole path. */
export function recentsWhere(cwd: string, agent: string, external: boolean): string {
  const folder = cwd ? cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd : "No folder";
  return `${folder} · ${agent}${external ? " · CLI" : ""}`;
}
