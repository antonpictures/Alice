import { afterEach, describe, expect, it, vi } from "vitest";
import type { HistoryWorkspace } from "@companion/shared";
import { getHistory } from "./historyConditional";

const list = (id: string): HistoryWorkspace[] => [
  { cwd: "", chats: [{ id, title: id, updatedAt: "2026-12-16", agentId: null, source: "openlive" }] },
];
const json = (data: unknown, etag?: string) =>
  new Response(JSON.stringify(data), { headers: etag ? { "content-type": "application/json", etag } : { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("api.history conditional fetch", () => {
  it("sends If-None-Match and reuses the identical array on 304", async () => {
    const first = list("one");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(first, 'W/"v1"'))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    vi.stubGlobal("fetch", fetchMock);

    const received = await getHistory("poll-304");
    expect(received).toEqual(first);
    expect(await getHistory("poll-304")).toBe(received); // no new array, no rerender
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toEqual({ "If-None-Match": 'W/"v1"' });
  });

  it("accepts a fresh body when the validator changes", async () => {
    const from = list("before");
    const to = list("after");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(from, 'W/"v1"'))
      .mockResolvedValueOnce(json(to, 'W/"v2"'));
    vi.stubGlobal("fetch", fetchMock);

    expect(await getHistory("poll-change")).toEqual(from);
    expect(await getHistory("poll-change")).toEqual(to);
    expect(fetchMock.mock.calls[1]?.[1]?.headers).toEqual({ "If-None-Match": 'W/"v1"' });
  });

  it("makes a plain first request and survives a 304 without a cached copy", async () => {
    const fresh = list("plain");
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(json(fresh));
    vi.stubGlobal("fetch", fetchMock);

    expect(await getHistory("poll-uncached")).toEqual(fresh);
    expect(fetchMock.mock.calls[0]?.[1]).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
