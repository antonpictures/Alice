import assert from "node:assert";
import { test } from "vitest";
import type { Message } from "@companion/harness";
import { applyCompactionNote, localContextWindow, summaryCut, transcript } from "./contextBudget.ts";

const msg = (role: Message["role"], text = "x"): Message =>
  role === "tool"
    ? ({ role, callId: "c", name: "t", result: text } as Message)
    : ({ role, text } as Message);

test("summaryCut lands on a user boundary and keeps the tail", () => {
  const msgs: Message[] = [
    msg("system"),
    msg("user", "first ask"),
    msg("assistant"),
    msg("tool"),
    msg("user", "second"),
    msg("assistant"),
    msg("tool"),
    msg("user", "third"),
  ];
  // keepTail 3 would cut at the tool (index 6); it must advance to the user.
  assert.strictEqual(summaryCut(msgs, 3), 7);
  // Short histories are never cut.
  assert.strictEqual(summaryCut(msgs.slice(0, 4), 12), 4);
  // Default tail keeps 12.
  const long: Message[] = [msg("system")];
  for (let i = 0; i < 20; i++) long.push(msg(i % 2 ? "assistant" : "user", `m${i}`));
  const cut = summaryCut(long);
  assert.ok(cut > 1 && cut < long.length);
  assert.strictEqual(long[cut]!.role, "user");
});

test("applyCompactionNote replaces the dropped span with one continuation note", () => {
  const msgs: Message[] = [
    msg("system", "SYS"),
    msg("user", "make the invaders game playable"),
    msg("assistant", "reading it"),
    msg("tool", "file contents…"),
    msg("user", "continue please"),
  ];
  applyCompactionNote(msgs, 4, "She was asked to make the game playable; she read Desktop/invaders.html. Left: rewrite loop, verify, open.");
  assert.strictEqual(msgs.length, 3);
  assert.strictEqual((msgs[0] as { text: string }).text, "SYS");
  const note = (msgs[1] as { text: string }).text;
  assert.match(note, /Continuation note/);
  assert.match(note, /invaders\.html/);
  assert.strictEqual((msgs[2] as { text: string }).text, "continue please");
});

test("applyCompactionNote without a summary keeps the original ask", () => {
  const msgs: Message[] = [msg("system"), msg("user", "the original ask"), msg("assistant"), msg("user", "next")];
  applyCompactionNote(msgs, 2, null);
  assert.strictEqual(msgs.length, 4); // [system, note, assistant, user]
  const note = (msgs[1] as { text: string }).text;
  assert.match(note, /What they asked for:/);
  assert.match(note, /original ask/);
});

test("transcript flattens roles and caps the whole thing head+tail", () => {
  const msgs: Message[] = [msg("user", "START"), msg("tool", "y".repeat(5000)), msg("assistant", "END")];
  const t = transcript(msgs);
  assert.match(t, /\[user\] START/);
  assert.match(t, /\[assistant\] END/);
  assert.ok(t.length <= 12_100, `capped, got ${t.length}`);
});

test("localContextWindow honours the env override, else conservative defaults", () => {
  const prev = process.env.ALICE_CONTEXT_WINDOW;
  try {
    delete process.env.ALICE_CONTEXT_WINDOW;
    assert.strictEqual(localContextWindow(true), 8192);
    assert.strictEqual(localContextWindow(false), 32768);
    process.env.ALICE_CONTEXT_WINDOW = "4000";
    assert.strictEqual(localContextWindow(true), 4000);
    process.env.ALICE_CONTEXT_WINDOW = "junk";
    assert.strictEqual(localContextWindow(true), 8192);
  } finally {
    if (prev === undefined) delete process.env.ALICE_CONTEXT_WINDOW;
    else process.env.ALICE_CONTEXT_WINDOW = prev;
  }
});
