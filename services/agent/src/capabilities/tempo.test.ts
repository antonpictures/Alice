import { describe, expect, it } from "vitest";
import { PACE_TOOLS } from "./pace.js";
import { LIVE_TASK_TOOLS } from "./live-task.js";
import type { LiveTaskPort, Pace, Tool, ToolCtx } from "./types.js";

const tool = (tools: readonly { name: string }[], name: string) => tools.find((t) => t.name === name) as Tool;

describe("set_speed", () => {
  it("changes this session's pace, and says which one it is on", async () => {
    let pace: Pace = "default";
    const ctx = { pace: { get: () => pace, set: (p: Pace) => { pace = p; } } } as ToolCtx;
    const r = await tool(PACE_TOOLS, "set_speed").execute({ mode: "fastest" }, ctx);
    expect(pace).toBe("fastest");
    expect(r.content[0]).toMatchObject({ text: expect.stringContaining("fast") });
    await tool(PACE_TOOLS, "set_speed").execute({ mode: "default" }, ctx);
    expect(pace).toBe("default");
  });

  it("is offered only where there is a pace to set", () => {
    expect(tool(PACE_TOOLS, "set_speed").available!({} as never)).toBe(false);
    expect(tool(PACE_TOOLS, "set_speed").available!({ pace: { get: () => "default", set: () => {} } } as never)).toBe(true);
  });
});

describe("live tasks", () => {
  const port = (over: Partial<LiveTaskPort> = {}) => {
    const started: { everyMs: number; instruction: string; minutes?: number }[] = [];
    const p: LiveTaskPort = {
      start: (t) => { started.push(t); return "started"; },
      stop: () => "stopped",
      running: () => null,
      ...over,
    };
    return { p, started };
  };

  it("clamps how often and how long, so a spoken number cannot make it hammer the machine", async () => {
    const { p, started } = port();
    const ctx = { liveTask: p } as ToolCtx;
    await tool(LIVE_TASK_TOOLS, "set_live_task").execute({ every_seconds: 0.1, instruction: "move the seconds hand", minutes: 99 }, ctx);
    expect(started[0]).toMatchObject({ everyMs: 1000, instruction: "move the seconds hand", minutes: 10 });
  });

  it("needs an instruction, and stops on request", async () => {
    const { p, started } = port();
    const ctx = { liveTask: p } as ToolCtx;
    const r = await tool(LIVE_TASK_TOOLS, "set_live_task").execute({ instruction: "  " }, ctx);
    expect(started).toHaveLength(0);
    expect(r.content[0]).toMatchObject({ text: expect.stringContaining("needs an instruction") });
    expect(await tool(LIVE_TASK_TOOLS, "stop_live_task").execute({}, ctx)).toMatchObject({ content: [{ text: "stopped" }] });
  });
});
