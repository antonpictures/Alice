import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ACTION_TOOLS, actionsBinPath, skillMatchHint } from "./actions.js";
import type { ToolCtx } from "./types.js";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

/** Stand-in for the Rust binary: speaks the same JSON, keyed by operation. */
function fakeActionsBin(): string {
  const dir = mkdtempSync(join(tmpdir(), "alice-actions-test-"));
  const bin = join(dir, "fake-actions");
  writeFileSync(
    bin,
    [
      "#!/bin/sh",
      "cat >/dev/null",
      'case "$3" in',
      `  delete) printf '{"ok":true,"trashed":".alice-trash/1-Pong","is_dir":true}' ;;`,
      `  skills_list) printf '[{"name":"pong-making","description":"Build a tiny game fast"}]' ;;`,
      `  skill_read) printf '{"ok":true,"name":"pong-making","content":"# Pong steps"}' ;;`,
      `  skill_match) printf '{"ok":true,"matches":[{"name":"pong-making","score":9,"description":"Build a tiny game fast"}]}' ;;`,
      `  skill_resource) printf '{"ok":true,"name":"pong-making","content":"<html>hi</html>"}' ;;`,
      `  run) printf '{"ok":true,"exit_code":0,"stdout":"tests passed","stderr":"","timed_out":false}' ;;`,
      `  *) printf '{"ok":true}' ;;`,
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(bin, 0o755);
  return bin;
}

let workspace: string;
let ctx: ToolCtx;

function tool(name: string) {
  const found = ACTION_TOOLS.find((t) => t.name === name);
  if (!found) throw new Error(`no such tool ${name}`);
  return found;
}

const textOf = (r: { content: { type: string; text?: string }[] }) =>
  r.content.map((c) => c.text ?? "").join("");

beforeEach(() => {
  workspace = mkdtempSync(join(tmpdir(), "alice-ws-"));
  mkdirSync(join(workspace, "Pong"));
  process.env.ALICE_ACTIONS_BIN = fakeActionsBin();
  ctx = {
    workspace: () => workspace,
    signal: new AbortController().signal,
    context: null,
    callId: "test-call",
  } as unknown as ToolCtx;
});

describe("coding hands (actions)", () => {
  it("resolves the binary under the repo's native/alice-actions target", () => {
    delete process.env.ALICE_ACTIONS_BIN;
    const p = actionsBinPath();
    expect(p.replaceAll("\\", "/")).toContain("/native/alice-actions/target/");
    expect(p).not.toContain("services/native");
  });

  it.skipIf(process.platform === "win32")("delete_path reports the trash move from the Rust binary", async () => {
    const r = await tool("delete_path").execute({ path: "Pong" }, ctx);
    expect(textOf(r)).toContain(".alice-trash/1-Pong");
    expect(textOf(r)).toContain("folder");
  });

  it("escapes are refused before the binary is called", async () => {
    await expect(tool("delete_path").execute({ path: "../evil" }, ctx)).rejects.toThrow(/outside/);
  });

  // The shell daemon speaks over a unix socket; Windows has no such listener
  // for a temp-dir path (EACCES), and run_shell falls back to run_command there.
  it.skipIf(process.platform === "win32")("run_shell talks to the persistent-shell daemon and reports cwd", async () => {
    // In-process stand-in for alice-shell: NDJSON in, NDJSON out, one
    // request per connection (the real daemon is covered by Rust tests).
    const sockPath = join(workspace, "shell.sock");
    const seen: string[] = [];
    const server: Server = createServer((s) => {
      let buf = "";
      s.on("data", (d) => { buf += String(d); });
      s.on("end", () => {
        const req = JSON.parse(buf.trim());
        seen.push(req.command);
        expect(req.op).toBe("exec");
        expect(req.root).toBe(workspace);
        if (String(req.command).includes("curl")) {
          s.end(JSON.stringify({ ok: false, error: "command 'curl' is not allowed", cwd: req.cwd }) + "\n");
          return;
        }
        s.end(JSON.stringify({ ok: true, exit_code: 0, stdout: "checked", cwd: req.cwd, timed_out: false }) + "\n");
      });
    });
    await new Promise<void>((r) => server.listen(sockPath, r));
    const prevSock = process.env.ALICE_SHELL_SOCK;
    process.env.ALICE_SHELL_SOCK = sockPath;
    try {
      const out = textOf(await tool("run_shell").execute({ command: "cd sub && node --check f.js" }, ctx));
      expect(out).toContain("Exit code 0");
      expect(out).toContain("checked");
      expect(out).toContain(`cwd: ${workspace}`);
      expect(seen).toEqual(["cd sub && node --check f.js"]);
      // A daemon refusal (allowlist) is handed back to the model verbatim.
      const refused = await tool("run_shell").execute({ command: "curl https://x" }, ctx).catch((e: Error) => e);
      expect(String((refused as Error).message)).toContain("not allowed");
    } finally {
      if (prevSock === undefined) delete process.env.ALICE_SHELL_SOCK; else process.env.ALICE_SHELL_SOCK = prevSock;
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it("run_shell fails open to run_command when no daemon is listening", async () => {
    process.env.ALICE_SHELL_SOCK = join(workspace, "no-such.sock");
    await expect(tool("run_shell").execute({ command: "ls" }, ctx)).rejects.toThrow(/run_command/);
  });

  it.skipIf(process.platform === "win32")("run_command returns exit code and output for the coding loop", async () => {
    const r = await tool("run_command").execute({ argv: ["cargo", "test"] }, ctx);
    expect(textOf(r)).toContain("Exit code 0");
    expect(textOf(r)).toContain("tests passed");
  });

  it.skipIf(process.platform === "win32")("skill_list and skill_read speak the agent skill shape", async () => {
    const listed = await tool("skill_list").execute({}, ctx);
    expect(textOf(listed)).toContain("pong-making");
    expect(textOf(listed)).toContain("Build a tiny game fast");
    const read = await tool("skill_read").execute({ name: "pong-making" }, ctx);
    expect(textOf(read)).toContain("# Pong steps");
  });

  it.skipIf(process.platform === "win32")("skill_match ranks and skill_resource reads bundled files", async () => {
    const matched = await tool("skill_match").execute({ query: "build a tiny pong game" }, ctx);
    expect(textOf(matched)).toContain("pong-making");
    expect(textOf(matched)).toContain("score 9");
    const res = await tool("skill_resource").execute({ name: "pong-making", path: "templates/page.html" }, ctx);
    expect(textOf(res)).toContain("<html>hi</html>");
  });

  it.skipIf(process.platform === "win32")("skillMatchHint is one compact line, and empty when the binary is gone", async () => {
    const hint = await skillMatchHint("build a tiny pong game", workspace);
    expect(hint).toContain("pong-making");
    expect(hint.length).toBeLessThan(300);
    process.env.ALICE_ACTIONS_BIN = "/nonexistent/alice-actions";
    expect(await skillMatchHint("build a tiny pong game", workspace)).toBe("");
  });

  it("missing binary fails with build instructions, not a hang", async () => {
    process.env.ALICE_ACTIONS_BIN = "/nonexistent/alice-actions";
    await expect(tool("move_path").execute({ from: "a", to: "b" }, ctx)).rejects.toThrow(/not built/);
  });

  it("whole-computer fence (/) unlocks the mutating hands; a home fence does not", () => {
    const del = tool("delete_path");
    expect(del.available?.({ workspace: () => "/", fence: () => "/" } as never)).toBe(true);
    expect(del.available?.({ workspace: () => "/Users/x", fence: () => "/Users/x" } as never)).toBe(false);
    expect(del.available?.({ workspace: () => "/proj" } as never)).toBe(true);
    expect(del.available?.({} as never)).toBe(false);
  });

  it("mutating hands confirm; skill reads do not", () => {
    expect(tool("delete_path").confirm?.({ path: "Pong" })).toContain("trash");
    expect(tool("run_command").confirm?.({ argv: ["cargo", "test"] })).toContain("cargo test");
    expect(tool("skill_list").confirm).toBeUndefined();
    expect(tool("skill_list").readOnly).toBe(true);
  });
});
