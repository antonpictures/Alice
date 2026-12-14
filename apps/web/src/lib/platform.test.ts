import { afterEach, describe, expect, it, vi } from "vitest";
import { chooseScreenSource, listScreenSources } from "./platform";

afterEach(() => {
  vi.unstubAllGlobals();
});

const stub = (screen?: unknown) => {
  vi.stubGlobal("window", { openlive: screen === undefined ? undefined : { screen } });
};

describe("listScreenSources", () => {
  it("returns null in the browser, where the native picker does the job", async () => {
    stub(undefined);
    expect(await listScreenSources()).toBeNull();
  });

  it("passes main's list through, and an empty list when denied", async () => {
    const sources = [{ id: "screen:1", name: "Main", kind: "screen", thumbnail: "" }];
    stub({ sources: async () => sources });
    expect(await listScreenSources()).toBe(sources);
    stub({ sources: async () => [] });
    expect(await listScreenSources()).toEqual([]);
  });

  it("fails closed to an empty list, never a throw", async () => {
    stub({ sources: async () => { throw new Error("denied"); } });
    expect(await listScreenSources()).toEqual([]);
    stub({ sources: async () => null });
    expect(await listScreenSources()).toEqual([]);
  });
});

describe("chooseScreenSource", () => {
  it("remembers the pick for the next share, and is a no-op in the browser", async () => {
    const choose = vi.fn(async () => true);
    stub({ choose });
    await chooseScreenSource("window:42");
    expect(choose).toHaveBeenCalledWith("window:42");
    stub(undefined);
    await expect(chooseScreenSource("screen:1")).resolves.toBeUndefined();
  });
});
