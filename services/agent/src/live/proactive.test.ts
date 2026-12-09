// Presence has rails: off by default, only while sharing, never over a turn
// or an ask, never twice in the cooldown, never about an unchanged view.
import { expect, test } from "vitest";
import { frameKeyOf, proactiveEnabled, shouldSpeakProactively, type ProactiveGate } from "./proactive.ts";

const open: ProactiveGate = {
  enabled: true, sharing: true, turnActive: false, queued: false,
  pendingAsk: false, cooldownLeftMs: 0, frameChanged: true,
};

test("off by default; only an explicit on counts", () => {
  expect(proactiveEnabled(undefined)).toBe(false);
  expect(proactiveEnabled("")).toBe(false);
  expect(proactiveEnabled("0")).toBe(false);
  expect(proactiveEnabled("1")).toBe(true);
});

test("every rail must pass", () => {
  expect(shouldSpeakProactively(open)).toBe(true);
  expect(shouldSpeakProactively({ ...open, enabled: false })).toBe(false);
  expect(shouldSpeakProactively({ ...open, sharing: false })).toBe(false);
  expect(shouldSpeakProactively({ ...open, turnActive: true })).toBe(false);
  expect(shouldSpeakProactively({ ...open, queued: true })).toBe(false);
  expect(shouldSpeakProactively({ ...open, pendingAsk: true })).toBe(false);
  expect(shouldSpeakProactively({ ...open, cooldownLeftMs: 1000 })).toBe(false);
  expect(shouldSpeakProactively({ ...open, frameChanged: false })).toBe(false);
});

test("a frame fingerprint tells same view from new view", () => {
  const a = [{ data: "abcdefghijklmnop", source: "screen" }];
  expect(frameKeyOf(a)).toBe(frameKeyOf([{ data: "abcdefghijklmnop", source: "screen" }]));
  expect(frameKeyOf(a)).not.toBe(frameKeyOf([{ data: "abcdefghijklmnop-CHANGED", source: "screen" }]));
  expect(frameKeyOf([])).toBe("");
});
