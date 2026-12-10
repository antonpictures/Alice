import { describe, expect, it } from "vitest";
import { InlineThinkFilter } from "./inline-think";

// Tags are built from escapes so angle brackets survive any transport.
const O = "\u003cthink\u003e";
const C = "\u003c/think\u003e";

const run = (chunks: string[]): string => {
  const f = new InlineThinkFilter();
  return chunks.map((c) => f.push(c)).join("") + f.flush();
};

describe("InlineThinkFilter", () => {
  it("passes plain text through", () => {
    expect(run(["Hello there.", " How are you?"])).toBe("Hello there. How are you?");
  });

  it("drops a complete think block inside one chunk", () => {
    expect(run([`I will ${O}hidden part${C}"say hello.`])).toBe('I will "say hello.');
  });

  it("drops a think block split across chunks", () => {
    expect(run(["I will \u003cthi", `nk\u003ehidden `, `part\u003c/thi`, `nk\u003esay hi.`])).toBe("I will say hi.");
  });

  it("keeps a trailing partial tag until it is decided", () => {
    const f = new InlineThinkFilter();
    expect(f.push("done \u003c")).toBe("done ");
    expect(f.push("not a tag")).toBe("\u003cnot a tag");
    expect(f.flush()).toBe("");
  });

  it("never speaks text cut off inside reasoning", () => {
    expect(run([`answer ${O}still thinking`])).toBe("answer ");
  });

  it("handles uppercase tags", () => {
    expect(run([`a \u003cTHINK\u003eb\u003c/THINK\u003ec`])).toBe("a c");
  });
});
