import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HistoryChat } from "@companion/shared";

const ui = vi.hoisted(() => ({
  activeChatId: "initial",
  autoStart: false,
  liveOpen: false,
  newConversation() { this.activeChatId = "fresh"; },
  resumeChat(id: string) { this.activeChatId = id; },
  setAutoStart(v: boolean) { this.autoStart = v; },
  setLiveOpen(v: boolean) { this.liveOpen = v; },
}));
vi.mock("@/lib/uiStore", () => ({ useUi: { getState: () => ui } }));
vi.mock("@/lib/featureUse", () => ({ featureUsed: () => {} }));

const calls = vi.hoisted(() => ({
  bind: [] as [string, unknown][],
  folder: [] as [string, string][],
  resume: [] as [string, string][],
}));
vi.mock("./useLiveSession", () => ({
  setConversationBind: (id: string, agentId: unknown) => { calls.bind.push([id, agentId]); },
  setConversationFolder: (id: string, cwd: string) => { calls.folder.push([id, cwd]); },
  setConversationResume: (id: string, sessionId: string) => { calls.resume.push([id, sessionId]); },
}));

import { dialHistoryChat, resumeHistoryChat } from "./resumeHistory";

const chat = (over: Partial<HistoryChat>): HistoryChat => ({
  id: "c1", title: "t", updatedAt: "2026-12-13T00:00:00Z", agentId: null, source: "openlive", ...over,
});

beforeEach(() => {
  ui.activeChatId = "initial";
  ui.autoStart = false;
  ui.liveOpen = false;
  calls.bind.length = 0;
  calls.folder.length = 0;
  calls.resume.length = 0;
});

describe("dialHistoryChat", () => {
  it("reopens an Imperial Daily chat and dials it in one move", () => {
    const id = dialHistoryChat(chat({}), "/work");
    expect(id).toBe("c1");
    expect(ui.activeChatId).toBe("c1");
    expect(ui.autoStart).toBe(true);
    expect(ui.liveOpen).toBe(true);
    expect(calls.bind).toEqual([["c1", null]]);
    expect(calls.folder).toEqual([["c1", "/work"]]);
    expect(calls.resume).toEqual([]);
  });

  it("loads an external CLI session into a fresh chat and dials that in", () => {
    const id = dialHistoryChat(chat({ id: "sess1", source: "external", agentId: "opencode", resumeSessionId: "sess1" }), "/repo");
    expect(id).toBe("fresh");
    expect(ui.activeChatId).toBe("fresh");
    expect(ui.autoStart).toBe(true);
    expect(ui.liveOpen).toBe(true);
    expect(calls.resume).toEqual([["fresh", "sess1"]]);
    expect(calls.bind).toEqual([["fresh", "opencode"]]);
  });

  it("skips the folder when the chat has none", () => {
    dialHistoryChat(chat({}), "");
    expect(calls.folder).toEqual([]);
    expect(ui.autoStart).toBe(true);
  });
});

describe("resumeHistoryChat alone does not dial", () => {
  it("leaves the stage closed, so the dial is dialHistoryChat's alone", () => {
    resumeHistoryChat(chat({}), "/work");
    expect(ui.activeChatId).toBe("c1");
    expect(ui.autoStart).toBe(false);
    expect(ui.liveOpen).toBe(false);
  });
});
