import { afterEach, describe, expect, it, vi } from "vitest";
import { voiceGapMessage, voiceGaps } from "./capabilities";

afterEach(() => vi.unstubAllGlobals());

describe("what the call needs from the browser", () => {
  it("says nothing on the server, where no browser exists yet", () => {
    expect(voiceGaps()).toEqual([]);
  });

  it("names an old browser's gaps in plain words", () => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { mediaDevices: undefined });
    vi.stubGlobal("structuredClone", undefined);
    vi.stubGlobal("AudioContext", undefined);
    const ids = voiceGaps().map((g) => g.id);
    expect(ids).toContain("worker");
    expect(ids).toContain("clone");
    expect(ids).toContain("mic");
    expect(ids).toContain("audio");
    expect(voiceGapMessage(voiceGaps())).toMatch(/^This browser can't run the voice call: it lacks .+\. Update your browser, then try again\.$/);
  });
});
