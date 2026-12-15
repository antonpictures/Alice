import { expect, test } from "vitest";
import { DEFAULT_CALL_LINES, lineById, parseCallLines } from "@companion/shared";

test("the seeds name the six lines, Alice first", () => {
  expect(DEFAULT_CALL_LINES.map((l) => l.name)).toEqual([
    "Alice of SIFTA Free", "Hermes SIFTA Free", "OpenCode Cleopatra Free",
    "Kiro Carlton Free", "Codex Altman Free", "Auto Cursor Free",
  ]);
  expect(parseCallLines(undefined)).toEqual([...DEFAULT_CALL_LINES]);
});

test("a saved list wins, bad entries drop, and a stale id falls back to the first line", () => {
  const lines = parseCallLines(JSON.stringify([
    { id: "alice", name: "Alice of SIFTA Free", operator: "alice", provider: "ollama", model: "qwen3" },
    { id: "hermes", name: "Hermes SIFTA Free", operator: "hermes", provider: "openrouter", model: "x:free", fallbackProvider: "nvidia", fallbackModel: "n" },
    { id: "", name: "no id" },
    "junk",
  ]));
  expect(lines.map((l) => l.id)).toEqual(["alice", "hermes"]);
  expect(lines[1]!.fallbackModel).toBe("n");
  expect(lineById(lines, "hermes").name).toBe("Hermes SIFTA Free");
  expect(lineById(lines, "gone").id).toBe("alice");
  // Garbage never leaves a call brainless.
  expect(parseCallLines("{not json").length).toBe(DEFAULT_CALL_LINES.length);
  expect(parseCallLines("[]").length).toBe(DEFAULT_CALL_LINES.length);
});
