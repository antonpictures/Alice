import assert from "node:assert";
import { test } from "vitest";
import { pickLocalModel } from "./localFallback.ts";

test("picks the smallest non-cloud local model", () => {
  assert.strictEqual(
    pickLocalModel([
      { name: "big:27b", size: 16_000_000_000 },
      { name: "small:0.8b", size: 900_000_000 },
      { name: "mid:e4b", size: 3_000_000_000 },
    ]),
    "small:0.8b",
  );
});

test("cloud models are only a last resort", () => {
  assert.strictEqual(
    pickLocalModel([
      { name: "fast:cloud", size: 1 },
      { name: "local:e4b", size: 9_000_000_000 },
    ]),
    "local:e4b",
  );
  assert.strictEqual(pickLocalModel([{ name: "only:cloud", size: 1 }]), "only:cloud");
});

test("unknown sizes sort last, empty list is null", () => {
  assert.strictEqual(pickLocalModel([{ name: "nosize" }, { name: "known", size: 5 }]), "known");
  assert.strictEqual(pickLocalModel([]), null);
});
