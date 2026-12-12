// The move, not the words: repair beats description, bids stay short,
// questions about the screen are visual questions.
import { expect, test } from "vitest";
import { classifySpeechAct, isViewCorrection, rhythmCue } from "./speechAct.ts";

test("repairs are called out before anything else", () => {
  expect(classifySpeechAct("I would like to make a correction. Her name is in the first comment")).toBe("repair");
  expect(classifySpeechAct("No, I'm asking you about the other guys")).toBe("repair");
  expect(classifySpeechAct("I mean the account, not the picture")).toBe("repair");
  expect(classifySpeechAct("stop, let me finish")).toBe("repair");
  expect(classifySpeechAct("That's beautiful, you mixed me and her.")).toBe("repair");
  expect(isViewCorrection("you mixed me and her")).toBe(true);
  expect(isViewCorrection("no im not wearing glasses")).toBe(true);
  expect(isViewCorrection("I don't have a beard")).toBe(true);
  expect(isViewCorrection("No, my glasses are not on.")).toBe(true);
  expect(isViewCorrection("And I have glasses, yes or no?")).toBe(false);
  expect(isViewCorrection("what is that?")).toBe(false);
  expect(isViewCorrection("I am not sure about that")).toBe(false);
});

test("questions split by whether they are about the view", () => {
  expect(classifySpeechAct("what brand is that?")).toBe("visual_question");
  expect(classifySpeechAct("can you see her face?")).toBe("visual_question");
  expect(classifySpeechAct("what time is it?")).toBe("question");
  expect(classifySpeechAct("how does it work?")).toBe("question");
});

test("short feeling bids stay bids; plain statements stay statements", () => {
  expect(classifySpeechAct("just like me")).toBe("bid");
  expect(classifySpeechAct("she looks stunning")).toBe("bid");
  expect(classifySpeechAct("I know you can see the post")).toBe("statement");
  expect(classifySpeechAct("tell me about bitcoin")).toBe("statement");
  expect(classifySpeechAct("")).toBe("statement");
});

test("first-person feeling and rhythm declarations are scene turns, not statements", () => {
  expect(classifySpeechAct("I feel amazing right now. I'm stroking hard, taking a break, then stroking hard again")).toBe("scene");
  expect(classifySpeechAct("I don't dare to say what I want to say")).toBe("scene");
  expect(classifySpeechAct("I'm pacing and taking a break, then pacing again")).toBe("scene");
  // Questions about feeling stay questions; ordinary activity stays plain.
  expect(classifySpeechAct("do you feel amazing right now?")).toBe("question");
  expect(classifySpeechAct("I'm working on the report today")).toBe("statement");
  expect(rhythmCue("taking a break, then again")).toBe(true);
  expect(rhythmCue("what is the capital of France")).toBe(false);
});
