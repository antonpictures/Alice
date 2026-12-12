import { expect, test } from "vitest";
import { mergeAlwaysAllowed, parseAlwaysAllowed, parseDefaultAllow } from "./always-allow.js";

test("parseAlwaysAllowed: stored array, and junk reads as nothing remembered", () => {
  expect(parseAlwaysAllowed(undefined)).toEqual([]);
  expect(parseAlwaysAllowed("")).toEqual([]);
  expect(parseAlwaysAllowed('["click","keypress"]')).toEqual(["click", "keypress"]);
  expect(parseAlwaysAllowed("not json")).toEqual([]);
  expect(parseAlwaysAllowed('{"click":true}')).toEqual([]);
  expect(parseAlwaysAllowed('[1,"click",null,""]')).toEqual(["click"]);
});

test("mergeAlwaysAllowed: remembers once, keeps order, survives a round trip", () => {
  const once = mergeAlwaysAllowed(undefined, "click");
  expect(parseAlwaysAllowed(once)).toEqual(["click"]);
  const twice = mergeAlwaysAllowed(once, "click");
  expect(parseAlwaysAllowed(twice)).toEqual(["click"]); // no duplicate
  const more = mergeAlwaysAllowed(twice, "screenshot");
  expect(parseAlwaysAllowed(more)).toEqual(["click", "screenshot"]);
  // A corrupted store heals to just the new entry, never throws.
  expect(parseAlwaysAllowed(mergeAlwaysAllowed("garbage", "click"))).toEqual(["click"]);
});

test("parseDefaultAllow: only an explicit \"1\" turns the standing default on", () => {
  expect(parseDefaultAllow("1")).toBe(true);
  expect(parseDefaultAllow("0")).toBe(false);
  expect(parseDefaultAllow(undefined)).toBe(false);
  expect(parseDefaultAllow("")).toBe(false);
  expect(parseDefaultAllow("true")).toBe(false);
  expect(parseDefaultAllow(" 1")).toBe(false);
});
