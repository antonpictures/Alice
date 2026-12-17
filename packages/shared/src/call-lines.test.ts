import { expect, test } from "vitest";
import { DEFAULT_CALL_LINES, isProviderLine, lineById, lineHasBrain, parseCallLines, providerLineId, withMissingDefaults, withProviderLines } from "@companion/shared";

test("the seeds name the lines, Alice first", () => {
  expect(DEFAULT_CALL_LINES.map((l) => l.name)).toEqual([
    "Alice of SIFTA Free", "Solar SIFTA Free", "Jensen's Girlfriend Free", "Radius", "Cleopatra OC Free",
    "Carlton Free", "Codex Altman Free", "SpaceX Free", "The Octocat Free",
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

test("withMissingDefaults appends the seeds a saved list lacks, names untouched", () => {
  const mine = parseCallLines(JSON.stringify([{ id: "alice", name: "Mine", operator: "alice", provider: "ollama", model: "x" }]));
  const healed = withMissingDefaults(mine);
  expect(healed[0]!.name).toBe("Mine");
  expect(healed.map((l) => l.operator)).toEqual(DEFAULT_CALL_LINES.map((l) => l.operator));
});

test("an API key adds one stable line per uncovered provider and no more", () => {
  const saved = [{ id: "alice", name: "Alice", operator: "alice", provider: "ollama", model: "" }];
  const active = [
    { id: "ollama", name: "Ollama (local)" }, // already a line — never duplicated
    { id: "inception", name: "Inception" },
    { id: "nvidia", name: "NVIDIA NIM" },
  ];
  const lines = withProviderLines(saved, active, (id) => `default-${id}`);
  expect(lines).toHaveLength(3);
  const auto = lines.slice(1);
  expect(auto.map((l) => l.id)).toEqual(["provider-inception", "provider-nvidia"]);
  expect(auto.map((l) => l.operator)).toEqual(["provider-inception", "provider-nvidia"]);
  expect(auto.map((l) => l.provider)).toEqual(["inception", "nvidia"]);
  expect(auto.map((l) => l.model)).toEqual(["default-inception", "default-nvidia"]);
  for (const l of auto) expect(isProviderLine(l)).toBe(true);
  expect(isProviderLine(saved[0]!)).toBe(false);
  expect(providerLineId("inception")).toBe("provider-inception");
});

test("automatic lines read right after the host, before the rest of the cast", () => {
  const saved = [
    { id: "radius", name: "Radius", operator: "radius", provider: "radius", model: "" },
    { id: "alice", name: "Alice", operator: "alice", provider: "ollama", model: "" },
    { id: "hermes", name: "Hermes", operator: "hermes", provider: "openrouter", model: "" },
  ];
  const lines = withProviderLines(saved, [{ id: "inception", name: "Inception" }]);
  expect(lines.map((l) => l.id)).toEqual(["alice", "provider-inception", "radius", "hermes"]);
});

test("hiding a key hides its line; re-adding the key restores the same line", () => {
  const active = [{ id: "inception", name: "My Mercury" }];
  const shown = withProviderLines([], active);
  const gone = withProviderLines([], []);
  const back = withProviderLines([], active);
  expect(gone).toEqual([]);
  expect(back).toEqual(shown);
  expect(shown[0]!.name).toBe("My Mercury");
  // An owner-saved line with that provider is authoritative instead.
  const mine = [{ id: "mercury", name: "My line", operator: "alice", provider: "inception", model: "mercury-2" }];
  expect(withProviderLines(mine, active)).toEqual(mine);
});

test("a line is our inference whenever a provider backs it, even with the model left to that lane", () => {
  const byId = (id: string) => DEFAULT_CALL_LINES.find((l) => l.id === id)!;
  // Alice's seed names Ollama and no model: the lane's own default answers, so
  // the picker must not read "its agent answers" (she is our inference).
  expect(byId("alice").model).toBe("");
  expect(lineHasBrain(byId("alice"))).toBe(true);
  expect(lineHasBrain(byId("hermes"))).toBe(true);
  // The CLI lines have no provider: their bound agent is the channel.
  for (const id of ["opencode", "kiro", "codex", "cursor"]) expect(lineHasBrain(byId(id))).toBe(false);
});
