import { beforeEach, describe, expect, it } from "vitest";
import { allow, resetRateLimit } from "./rateLimit";

beforeEach(resetRateLimit);

describe("attempt limits", () => {
  it("takes max tries in a window, then refuses until the oldest ages out", () => {
    expect([allow("k", 2, 1000, 0), allow("k", 2, 1000, 100), allow("k", 2, 1000, 200)]).toEqual([true, true, false]);
    // The try at 0 is a full window old, so one new one fits.
    expect(allow("k", 2, 1000, 1_001)).toBe(true);
    expect(allow("k", 2, 1000, 1_002)).toBe(false);
  });

  it("counts each key on its own", () => {
    expect(allow("a", 1, 1000, 0)).toBe(true);
    expect(allow("b", 1, 1000, 0)).toBe(true);
    expect(allow("a", 1, 1000, 0)).toBe(false);
  });
});
