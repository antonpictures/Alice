import { describe, expect, it } from "vitest";
import { MediaHub } from "./media";
import type { StreamFrame } from "../capabilities/types.js";

const frame = (at: number, size = 10): StreamFrame => ({
  at, data: "x".repeat(size), mime: "image/png",
  shot: { originX: 0, originY: 0, scale: 1, width: 100, height: 80 },
});

describe("the streamed screen held in memory", () => {
  it("answers with the newest frame, and only while it is fresh", () => {
    const hub = new MediaHub();
    hub.push(frame(1_000), 1_000);
    hub.push(frame(2_000), 2_000);
    expect(hub.latest(2_000, undefined, 2_500)?.at).toBe(2_000);
    expect(hub.latest(400, undefined, 2_500)).toBeNull();
  });

  it("never shows a frame taken before the action that asked for the next look", () => {
    const hub = new MediaHub();
    hub.push(frame(1_000), 1_000);
    expect(hub.latest(60_000, 1_500, 1_600)).toBeNull();
    hub.push(frame(1_700), 1_700);
    expect(hub.latest(60_000, 1_500, 1_700)?.at).toBe(1_700);
  });

  it("drops what is older than its window", () => {
    const hub = new MediaHub({ windowMs: 5_000 });
    hub.push(frame(0), 0);
    hub.push(frame(4_000), 4_000);
    hub.push(frame(9_000), 9_000);
    expect(hub.latest(60_000, undefined, 9_000)?.at).toBe(9_000);
    // The frame exactly a window old is still in it; the first one is long gone.
    expect(hub.bytes).toBe(20);
  });

  it("stays under its byte cap, oldest first, whatever the window", () => {
    const hub = new MediaHub({ windowMs: 60_000, maxBytes: 25 });
    for (let i = 0; i < 4; i++) hub.push(frame(i * 100, 10), i * 100);
    expect(hub.bytes).toBeLessThanOrEqual(25);
    expect(hub.latest(60_000, undefined, 300)?.at).toBe(300);
  });

  it("forgets everything when the stream ends", () => {
    const hub = new MediaHub();
    hub.push(frame(1_000), 1_000);
    hub.clear();
    expect(hub.bytes).toBe(0);
    expect(hub.latest(60_000, undefined, 1_000)).toBeNull();
  });
});
