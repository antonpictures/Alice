import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gateDraft, gateShadow, harnessGateEnabled } from "./aliceHarness.js";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

/** A tiny stand-in binary: drains stdin, prints one fixed gate JSON. */
function fakeHarnessBin(): string {
  const dir = mkdtempSync(join(tmpdir(), "alice-harness-test-"));
  const bin = join(dir, "fake-harness");
  writeFileSync(
    bin,
    '#!/bin/sh\ncat >/dev/null\nprintf \'%s\' \'{"allowed":false,"blocked":true,"violations":[{"code":"FAKE_DONE","severity":"block","detail":"test"}],"sanitized_for_tts":"x","mood_tag":null}\'\nexit 2\n',
  );
  chmodSync(bin, 0o755);
  return bin;
}

describe("aliceHarness bridge", () => {
  it("is disabled unless ALICE_HARNESS_GATE opts in", () => {
    delete process.env.ALICE_HARNESS_GATE;
    expect(harnessGateEnabled()).toBe(false);
    process.env.ALICE_HARNESS_GATE = "shadow";
    expect(harnessGateEnabled()).toBe(true);
  });

  it("fails open to null when the binary is missing", async () => {
    expect(await gateDraft("hello", { bin: "/nonexistent/alice-harness" })).toBeNull();
  });

  it.skipIf(process.platform === "win32")("parses gate JSON even when the binary exits 2 (blocked)", async () => {
    const result = await gateDraft("I opened it.", { bin: fakeHarnessBin() });
    expect(result).not.toBeNull();
    expect(result?.blocked).toBe(true);
    expect(result?.violations[0]?.code).toBe("FAKE_DONE");
  });

  it.skipIf(process.platform === "win32")("shadow helper returns the result without throwing", async () => {
    const result = await gateShadow("I opened it.", { bin: fakeHarnessBin() });
    expect(result?.allowed).toBe(false);
  });

  it.skipIf(process.platform === "win32")("appends a scientist-compatible trace line when ALICE_HARNESS_TRACE is set", async () => {
    const dir = mkdtempSync(join(tmpdir(), "alice-harness-trace-"));
    const trace = join(dir, "traces.jsonl");
    process.env.ALICE_HARNESS_TRACE = trace;
    await gateShadow("I opened it.", { bin: fakeHarnessBin(), mode: "voice" });
    const line = JSON.parse(readFileSync(trace, "utf8").trim());
    expect(line.text).toBe("I opened it.");
    expect(line.mode).toBe("voice");
    expect(line.id).toMatch(/^shadow-/);
  });
});
