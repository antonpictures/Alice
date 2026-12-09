import { afterAll, describe, expect, it } from "vitest";
import { setSetting } from "@companion/db";
import { buildFlowAcpPreamble, buildFlowPrompt } from "./flow/prompt.js";
import { buildLivePrompt, clockLine } from "./prompt.js";

describe("clockLine", () => {
  it("states the real local date and time for grounding", () => {
    const line = clockLine(new Date(2026, 11, 9, 17, 6));
    expect(line).toContain("Wednesday, December 9, 2026");
    expect(line).toContain("5:06 PM");
  });

  it("forbids announcing the time unprompted, even to acknowledge a time instruction", () => {
    const line = clockLine(new Date(2026, 11, 9, 17, 6));
    expect(line).toContain("never announce, mention or confirm the date or time out loud");
    expect(line).toContain("not even while acknowledging an instruction about time");
    expect(line).toContain("unless they ask what time or date it is");
  });

  it("rides in both the live (per-turn rebuilt) and Flow prompts", () => {
    for (const said of [buildLivePrompt([]), buildFlowPrompt({ tools: [] })]) {
      expect(said).toMatch(/\d{1,2}:\d{2}\s?(AM|PM)/);
      expect(said).toContain("RIGHT NOW IT IS");
      expect(said).toContain("never announce, mention or confirm");
    }
  });
});

describe("assistantName", () => {
  afterAll(async () => {
    await setSetting("assistantName", "Companion");
  });

  it("defaults to Companion in every prompt, and follows the setting when renamed", async () => {
    for (const said of [buildLivePrompt([]), buildFlowPrompt({ tools: [] })]) {
      expect(said).toContain("Your name is Companion.");
    }
    expect(buildLivePrompt([])).toContain("You are Companion,");
    expect(buildFlowAcpPreamble({ tools: [] })).toContain("through Companion Flow");

    await setSetting("assistantName", "Chad");
    expect(buildLivePrompt([])).toContain("Your name is Chad.");
    expect(buildLivePrompt([])).toContain("You are Chad,");
    expect(buildFlowPrompt({ tools: [] })).toContain("Your name is Chad.");
    expect(buildFlowAcpPreamble({ tools: [] })).toContain("through Chad Flow");
  });
});
