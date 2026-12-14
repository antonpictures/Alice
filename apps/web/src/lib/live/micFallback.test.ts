import { describe, expect, it, vi } from "vitest";
import { confirmMicGone, micMissing } from "./micFallback";

const devs = (ids: string[]) => ids.map((deviceId) => ({ kind: "audioinput" as const, deviceId }));

describe("micMissing", () => {
  it("stays while the mic is listed, and only for audio inputs", () => {
    expect(micMissing(devs(["a", "b"]), "a")).toBe(false);
    expect(micMissing(devs(["b"]), "a")).toBe(true);
    expect(micMissing([{ kind: "audiooutput", deviceId: "a" }], "a")).toBe(true);
    expect(micMissing([], "a")).toBe(true);
    expect(micMissing([], "")).toBe(false);
  });
});

describe("confirmMicGone", () => {
  it("switches only when the mic is still gone after the beat", async () => {
    expect(await confirmMicGone(async () => devs(["b"]), "a", 1)).toBe(true);
    // Transient re-listing: back on the re-check means no switch.
    expect(await confirmMicGone(async () => devs(["a"]), "a", 1)).toBe(false);
  });

  it("never switches on a missing id or an unavailable enumeration", async () => {
    const enumerate = vi.fn(async () => devs([]));
    expect(await confirmMicGone(enumerate, "", 1)).toBe(false);
    expect(enumerate).not.toHaveBeenCalled();
    expect(await confirmMicGone(async () => { throw new Error("denied"); }, "a", 1)).toBe(false);
  });
});
