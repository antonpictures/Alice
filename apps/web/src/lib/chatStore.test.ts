import { expect, it } from "vitest";
import { chatStore, isRepeatTurn, turnKey, useChatState } from "./chatStore";

const msgs = (chatId: string) => useChatState.getState().byChat[chatId] ?? [];
let n = 0;
const chat = () => `c${++n}`;

it("files dropped side talk as an aside, above a reply still coming in", () => {
  const c = chat();
  chatStore.aside(c, "did you feed the dog", "you", "j1");
  expect(msgs(c)).toMatchObject([{ role: "user", text: "did you feed the dog", aside: true, speaker: "you", judged: "j1" }]);
  chatStore.liveUserTurn(c, "what time is it");
  chatStore.aside(c, "hang on");
  const m = msgs(c);
  expect(m.map((x) => x.aside ? `aside:${x.text}` : x.role)).toEqual(["aside:did you feed the dog", "user", "aside:hang on", "assistant"]);
});

it("opens a server turn with no user turn before it, so proactive speech prints", () => {
  const c = chat();
  const a = chatStore.liveServerTurn(c);
  chatStore.liveText(c, a, "still running the probe");
  chatStore.liveFinish(c, a);
  expect(msgs(c)).toMatchObject([{ role: "assistant", text: "", done: true }]);
  expect(msgs(c)[0]!.parts).toMatchObject([{ kind: "text", text: "still running the probe" }]);
});

it("files an aside last once the reply is done", () => {
  const c = chat();
  const a = chatStore.liveUserTurn(c, "hi");
  chatStore.liveFinish(c, a);
  chatStore.aside(c, "one sec");
  expect(msgs(c).at(-1)).toMatchObject({ text: "one sec", aside: true });
});

it("takes an aside back out, once, and only an aside", () => {
  const c = chat();
  chatStore.liveUserTurn(c, "hi");
  chatStore.aside(c, "one sec");
  const user = msgs(c)[0]!, aside = msgs(c).find((x) => x.aside)!;
  expect(chatStore.takeAside(c, user.id)).toBeUndefined();
  expect(chatStore.takeAside(c, aside.id)).toMatchObject({ text: "one sec" });
  expect(chatStore.takeAside(c, aside.id)).toBeUndefined();
  expect(msgs(c).some((x) => x.aside)).toBe(false);
  expect(chatStore.takeAside("nowhere", aside.id)).toBeUndefined();
});

it("marks a spoken turn not for you, saying whether the reply under way answers it", () => {
  const c = chat();
  chatStore.liveUserTurn(c, "first", [], "you", "j1");
  chatStore.liveUserTurn(c, "second", [], "you", "j2");
  chatStore.aside(c, "an aside after");
  const [first, , second] = msgs(c);
  expect(chatStore.notForYou(c, first!.id)).toEqual({ judged: "j1", last: false });
  expect(chatStore.notForYou(c, second!.id)).toEqual({ judged: "j2", last: true });
  expect(msgs(c).filter((x) => x.notForYou).map((x) => x.text)).toEqual(["first", "second"]);
  const aside = msgs(c).find((x) => x.aside)!;
  expect(chatStore.notForYou(c, aside.id)).toBeUndefined();
  expect(chatStore.notForYou(c, msgs(c)[1]!.id)).toBeUndefined(); // an assistant turn
});

it("keys a turn by kind and its normalised words", () => {
  expect(turnKey("  Hello   Alice ", false)).toBe("s:hello alice");
  expect(turnKey("hello alice", 0)).toBe("t0:hello alice");
  expect(turnKey("hello alice", 2)).toBe("t2:hello alice");
  expect(turnKey("Hello Alice", false)).not.toBe(turnKey("hello alice", 0)); // spoken ≠ typed
});

it("calls the same words inside the window a repeat, and a later repeat a new turn", () => {
  const key = turnKey("Anything?", false);
  const prev = { key, at: 10_000 };
  expect(isRepeatTurn(prev, key, 10_001)).toBe(true);
  expect(isRepeatTurn(prev, key, 11_999)).toBe(true);
  expect(isRepeatTurn(prev, key, 12_000)).toBe(false); // the window has passed: a person repeating themselves
  expect(isRepeatTurn(prev, turnKey("something else", false), 10_500)).toBe(false);
  expect(isRepeatTurn(null, key, 10_500)).toBe(false);
});

it("calls STT interim-vs-final wobble the same utterance, and new sentences new turns", () => {
  const first = { key: turnKey("It's so time now. They offer seat.", false), at: 10_000 };
  expect(isRepeatTurn(first, turnKey("So time now they offer seat.", false), 10_500)).toBe(true);
  const news = { key: turnKey("That's a little bit all news. This has 192 gigabytes of RAM memory.", false), at: 10_000 };
  expect(isRepeatTurn(news, turnKey("That's a little bit old news. This has 192 gigabytes of RAM memory.", false), 10_500)).toBe(true);
  // A same-breath refinement ("turn left" -> "turn left now") is the same utterance.
  expect(isRepeatTurn({ key: turnKey("turn left", false), at: 10_000 }, turnKey("turn left now", false), 10_500)).toBe(true);
  expect(isRepeatTurn({ key: turnKey("yes", false), at: 10_000 }, turnKey("yes, I agree to that", false), 10_500)).toBe(false);
});

it("stamps speaker names live and carries them through preload", () => {
  const c = chat();
  const a = chatStore.liveUserTurn(c, "hi Alice", undefined, undefined, undefined, undefined, "Imperial Daily #34");
  chatStore.setSpeakerName(c, a, "Ledger");
  chatStore.liveText(c, a, "Mind the tape.");
  expect(msgs(c)[0]).toMatchObject({ speakerName: "Imperial Daily #34" });
  expect(msgs(c)[1]).toMatchObject({ speakerName: "Ledger" });

  const c2 = chat();
  chatStore.preload(c2, [
    { id: "u1", role: "user", content: [{ type: "text", text: "hello", speakerName: "Imperial Daily #34" }] },
    { id: "a1", role: "assistant", content: [{ type: "text", text: "hi there", speakerName: "Nicole" }] },
  ]);
  expect(msgs(c2)[0]).toMatchObject({ speakerName: "Imperial Daily #34" });
  expect(msgs(c2)[1]).toMatchObject({ speakerName: "Nicole" });
});

it("marks a pasted turn as material, so the transcript shows why it is not their words", () => {
  const c = chat();
  chatStore.liveUserTurn(c, "ten dollars a month", [], undefined, undefined, { images: [] }, undefined, true);
  expect(msgs(c)[0]).toMatchObject({ role: "user", typed: true, pasted: true });
});
