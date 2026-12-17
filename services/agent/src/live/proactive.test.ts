// Presence has rails: on unless turned off, only while sharing, never over a
// turn or an ask, never twice in the cooldown, never about an unchanged view.
import { expect, test } from "vitest";
import { CAMERA_INVITE_MIN_MS, frameKeyOf, proactiveEnabled, shouldInviteCamera, shouldSpeakProactively, type CameraInviteGate, type ProactiveGate } from "./proactive.ts";

const open: ProactiveGate = {
  enabled: true, sharing: true, turnActive: false, queued: false,
  pendingAsk: false, cooldownLeftMs: 0, frameChanged: true,
};

test("on by default; only an explicit off turns it off", () => {
  expect(proactiveEnabled(undefined)).toBe(true);
  expect(proactiveEnabled("")).toBe(true);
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

// The camera invite: once, after the call is a couple of minutes old, only
// when the person has actually talked, and never over a turn or an ask.
const invite: CameraInviteGate = {
  enabled: true, builtIn: true, visualOn: false, invited: false, warm: true,
  callAgeMs: CAMERA_INVITE_MIN_MS, turnActive: false, queued: false, pendingAsk: false,
};

test("the camera invite has its own rails", () => {
  expect(shouldInviteCamera(invite)).toBe(true);
  expect(shouldInviteCamera({ ...invite, enabled: false })).toBe(false);
  expect(shouldInviteCamera({ ...invite, builtIn: false })).toBe(false);
  expect(shouldInviteCamera({ ...invite, visualOn: true })).toBe(false);
  expect(shouldInviteCamera({ ...invite, invited: true })).toBe(false);
  expect(shouldInviteCamera({ ...invite, warm: false })).toBe(false);
  expect(shouldInviteCamera({ ...invite, callAgeMs: CAMERA_INVITE_MIN_MS - 1 })).toBe(false);
  expect(shouldInviteCamera({ ...invite, turnActive: true })).toBe(false);
  expect(shouldInviteCamera({ ...invite, queued: true })).toBe(false);
  expect(shouldInviteCamera({ ...invite, pendingAsk: true })).toBe(false);
});

test("a frame fingerprint tells same view from new view", () => {
  const a = [{ data: "abcdefghijklmnop", source: "screen" }];
  expect(frameKeyOf(a)).toBe(frameKeyOf([{ data: "abcdefghijklmnop", source: "screen" }]));
  expect(frameKeyOf(a)).not.toBe(frameKeyOf([{ data: "abcdefghijklmnop-CHANGED", source: "screen" }]));
  expect(frameKeyOf([])).toBe("");
});
