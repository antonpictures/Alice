import { describe, expect, it } from "vitest";
import { historyETag, historyHeaders } from "./conditional";

const list = [{ cwd: "", chats: [{ id: "a", title: "A", updatedAt: "2026-12-16", agentId: null, source: "openlive" as const }] }];

describe("history conditional responses", () => {
  it("sends a validator and never lets a cache keep one visitor's list", () => {
    const first = historyHeaders(list, null);
    expect(first.notModified).toBe(false);
    expect(first.headers.ETag).toMatch(/^W\/"[0-9a-f]{64}"$/);
    expect(first.headers["Cache-Control"]).toBe("no-store");
    expect(first.headers.Vary).toBe("Cookie");
  });

  it("marks the list unmodified only for the exact current validator", () => {
    const first = historyHeaders(list, null);
    expect(historyHeaders(list, first.headers.ETag).notModified).toBe(true);
    expect(historyHeaders(list, 'W/"stale"').notModified).toBe(false);
    expect(historyHeaders(list, null).notModified).toBe(false);
  });

  it("changes the validator when the list changes", () => {
    const before = historyHeaders(list, null);
    const changed = historyHeaders([...list, { cwd: "/x", chats: [] }], before.headers.ETag);
    expect(changed.notModified).toBe(false);
    expect(changed.headers.ETag).not.toBe(before.headers.ETag);
    expect(historyETag("a")).not.toBe(historyETag("b"));
  });
});
