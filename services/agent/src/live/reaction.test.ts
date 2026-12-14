// A pure reaction is answered in code — no model, no reasoning, no thirty
// seconds of deliberating about an unchanged post. The line rotates.
import { expect, test } from "vitest";
import { isNearReaction, isReaction, nextReactionLine, reactionKey, REACTION_LINES } from "./reaction.ts";

test("a pure reaction is recognized — short, no question, nothing to weigh", () => {
  expect(isReaction("Uh oh.")).toBe(true);
  expect(isReaction("uh oh")).toBe(true);
  expect(isReaction("Oh no!")).toBe(true);
  expect(isReaction("  oops  ")).toBe(true);
  expect(isReaction("wow")).toBe(true);
  expect(isReaction("hmm, let me see")).toBe(false);   // more than a lexeme
  expect(isReaction("What's up?")).toBe(false);        // a question gets the model
  expect(isReaction("uh oh2")).toBe(false);            // digits are content
  expect(isReaction("thanks a lot")).toBe(false);      // thanks deserve a real reply
  expect(isReaction("bye")).toBe(false);
  expect(isReaction("")).toBe(false);
});

test("a near-reaction still reaches the model, but with nothing to deliberate over", () => {
  expect(isNearReaction("oh nice")).toBe(true);
  expect(isNearReaction("that body")).toBe(true);
  expect(isNearReaction("so weird")).toBe(true);
  expect(isNearReaction("Uh oh.")).toBe(false);        // pure reactions bypass entirely
  expect(isNearReaction("what is that")).toBe(false);  // a question keeps its budget
  expect(isNearReaction("remember that name")).toBe(false);
  expect(isNearReaction("tell me more about her")).toBe(false);
  expect(isNearReaction("look at the screen now")).toBe(false);
  expect(isNearReaction("one two three four five six seven")).toBe(false); // too long
});

test("the reaction line rotates per chat and never repeats the one before it", () => {
  expect(reactionKey("  Uh OH! ")).toBe("uh oh");
  const first = nextReactionLine("chat-a", "");
  const second = nextReactionLine("chat-a", first);
  const third = nextReactionLine("chat-a", second);
  expect(second).not.toBe(first);
  expect(third).not.toBe(second);
  expect([first, second, third].every((l) => REACTION_LINES.includes(l))).toBe(true);
  // Other chats keep their own rotation; an immediate repeat is skipped.
  const other = nextReactionLine("chat-b", REACTION_LINES[1]!);
  expect(other).not.toBe(REACTION_LINES[1]);
});

test("a short tail only makes sense after its line", async () => {
  const { isContinuation } = await import("./reaction.ts");
  expect(isContinuation("today.")).toBe(true);
  expect(isContinuation("in the morning")).toBe(true);
  expect(isContinuation("right now")).toBe(true);
  expect(isContinuation("what is the price of the Bitcoin?")).toBe(false);
  expect(isContinuation("Hey Carlton, what is the price of the Bitcoin?")).toBe(false);
  expect(isContinuation("today?")).toBe(false);      // a question stands alone
  expect(isContinuation("today I want to talk")).toBe(false);
});

test("a handover turn asks nothing itself", async () => {
  const { isMetaAddress } = await import("./reaction.ts");
  expect(isMetaAddress("I want Carlton to answer this question.")).toBe(true);
  expect(isMetaAddress("let him respond")).toBe(true);
  expect(isMetaAddress("answer this question")).toBe(true);
  expect(isMetaAddress("what is the price of NIO?")).toBe(false);
  expect(isMetaAddress("Neil, NIO")).toBe(false);
});
