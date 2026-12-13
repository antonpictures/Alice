import { describe, expect, it } from "vitest";
import type { AgentStatus } from "../api";
import { readyAgent } from "./agentReady";

describe("a brain that needs no key", () => {
  const row = (over: Partial<AgentStatus>) => ({ id: "codex", label: "Codex", installed: true, credState: "ready", hidden: false, ...over }) as AgentStatus;

  it("is the first coding agent that is installed, signed in and shown", () => {
    const rows = [row({ id: "cursor", installed: false }), row({ id: "gemini", credState: "login_required" }), row({ id: "pi", hidden: true }), row({ id: "kiro" }), row({ id: "claude-code" })];
    expect(readyAgent(rows)?.id).toBe("kiro");
  });

  it("is none before the probe answers, or when no agent is ready", () => {
    expect(readyAgent(undefined)).toBeUndefined();
    expect(readyAgent([row({ installed: false })])).toBeUndefined();
    expect(readyAgent([row({ credState: "unknown" }), row({ id: "nope" })])).toBeUndefined();
  });
});
