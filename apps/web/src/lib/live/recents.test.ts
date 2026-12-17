import { describe, expect, it } from "vitest";
import type { HistoryChat } from "@companion/shared";
import type { HistoryRow } from "@/lib/historyList";
import { matchesRecents, orderRecents, recentsWhere } from "./recents";

const chat = (id: string, title: string, updatedAt: string): HistoryChat => ({
  id, title, updatedAt, createdAt: updatedAt, source: "openlive",
} as HistoryChat);
const row = (id: string, title: string, updatedAt: string, cwd = "/a"): HistoryRow => ({ chat: chat(id, title, updatedAt), cwd });

describe("orderRecents", () => {
  const rows = [row("1", "Zebra", "2026-01-03"), row("2", "apple", "2026-01-01"), row("3", "Mango", "2026-01-02")];

  it("leaves date order to the list, which arrives newest first", () => {
    expect(orderRecents(rows, "date")).toBe(rows);
  });

  it("sorts by name case-insensitively, A to Z", () => {
    expect(orderRecents(rows, "name").map((r) => r.chat.title)).toEqual(["apple", "Mango", "Zebra"]);
  });

  it("reads the override a CLI session was renamed to", () => {
    // Zebra (id 1) was renamed to "Aardvark", so it now leads.
    expect(orderRecents(rows, "name", { "1": "Aardvark" }).map((r) => r.chat.id)).toEqual(["1", "2", "3"]);
  });

  it("breaks an exact tie newest first", () => {
    const tie = [row("a", "Same", "2026-01-01"), row("b", "Same", "2026-01-05")];
    expect(orderRecents(tie, "name").map((r) => r.chat.id)).toEqual(["b", "a"]);
  });
});

describe("matchesRecents", () => {
  const r = row("1", "Fix the pause loop", "2026-01-01", "/Users/me/Documents/Alice");

  it("keeps everything with an empty search", () => {
    expect(matchesRecents(r, "   ")).toBe(true);
  });

  it("matches a title without case", () => {
    expect(matchesRecents(r, "PAUSE")).toBe(true);
  });

  it("matches the folder path", () => {
    expect(matchesRecents(r, "documents/alice")).toBe(true);
  });

  it("drops what matches neither", () => {
    expect(matchesRecents(r, "kubernetes")).toBe(false);
  });
});

describe("recentsWhere", () => {
  it("names the last folder, the agent, and CLI when it is one", () => {
    expect(recentsWhere("/Users/me/Documents/Alice", "Claude Code", true)).toBe("Alice · Claude Code · CLI");
  });

  it("says so when a conversation has no folder", () => {
    expect(recentsWhere("", "Imperial Daily", false)).toBe("No folder · Imperial Daily");
  });
});
