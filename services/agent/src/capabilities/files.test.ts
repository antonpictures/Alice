// confine() is the security fence for the built-in assistant's file tools — it MUST
// keep every path inside the user's chosen workspace. If it leaks, the voice
// assistant could read or overwrite arbitrary files.
import assert from "node:assert";
import path from "node:path";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, symlinkSync, writeFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { test } from "vitest";
import { assertComplete, confine, stubMarkers, within } from "./files.ts";

// Platform-portable fake root: /home/u/proj on POSIX, <drive>:\home\u\proj on
// Windows — a hardcoded POSIX string made every startsWith comparison fail there.
const root = path.resolve(path.sep, "home", "u", "proj");
const inside = (rel: string) => assert.ok(confine(root, rel)?.startsWith(root), `should allow: ${rel}`);
const blocked = (rel: string) => assert.strictEqual(confine(root, rel), null, `should block: ${rel}`);

test("allows the root itself and anything nested under it", () => {
  inside("");
  inside(".");
  inside("src");
  inside("src/live/session.ts");
  inside("a/../b"); // normalizes to /home/u/proj/b — still inside
  assert.strictEqual(confine(root, "src"), path.join(root, "src"));
});

test("blocks anything that escapes the root", () => {
  blocked("..");
  blocked("../secrets");
  blocked("../../etc/passwd");
  blocked("/etc/passwd");       // absolute path elsewhere
  blocked("src/../../outside"); // climbs out via a nested ..
  assert.strictEqual(confine("", "anything"), null); // no workspace set → nothing allowed
});

test("a sibling folder sharing a name prefix must NOT count as inside", () => {
  blocked("../proj-evil/x");
});

test("a symlink inside the workspace pointing outside is refused", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "ol-confine-"));
  try {
    const ws = path.join(tmp, "workspace");
    const outsideDir = path.join(tmp, "outside");
    mkdirSync(ws); mkdirSync(outsideDir);
    writeFileSync(path.join(outsideDir, "secret.txt"), "s");
    symlinkSync(outsideDir, path.join(ws, "link"));           // dir symlink → out
    symlinkSync(path.join(outsideDir, "secret.txt"), path.join(ws, "file-link")); // file symlink → out
    assert.strictEqual(confine(ws, "link/secret.txt"), null, "read through an escaping dir symlink");
    assert.strictEqual(confine(ws, "link/new.txt"), null, "write through an escaping dir symlink");
    assert.strictEqual(confine(ws, "file-link"), null, "escaping file symlink");
    // Sanity: real files inside still pass, including not-yet-existing write targets.
    writeFileSync(path.join(ws, "ok.txt"), "x");
    assert.strictEqual(confine(ws, "ok.txt"), path.join(realpathSync.native(ws), "ok.txt"));
    assert.ok(confine(ws, "new-dir/new.txt"));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test.skipIf(process.platform === "win32")("at the filesystem root (whole-computer mode) every in-root path resolves", () => {
  const fsRoot = path.sep;
  assert.strictEqual(confine(fsRoot, path.join("Users", "ioanganton", "Desktop")), path.join(fsRoot, "Users", "ioanganton", "Desktop"));
  assert.strictEqual(confine(fsRoot, path.join(fsRoot, "Users", "ioanganton", "Desktop", "DELETE ME")), path.join(fsRoot, "Users", "ioanganton", "Desktop", "DELETE ME"));
  assert.strictEqual(confine(fsRoot, ""), fsRoot);
});

test.skipIf(process.platform === "win32")("whole-computer mode: home-folder names anchor at home, everything else at the working folder", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "ol-within-"));
  try {
    const home = realpathSync.native(tmp);
    const ws = path.join(home, "Documents", "Alice");
    mkdirSync(ws, { recursive: true });
    mkdirSync(path.join(home, "Desktop"), { recursive: true });
    const ctx = { workspace: () => ws, fence: () => path.sep };
    // "on my desktop" names the Desktop folder of home, not a subfolder of the working folder.
    assert.strictEqual(within(ctx, "Desktop/Pong.html", home), path.join(home, "Desktop", "Pong.html"));
    assert.strictEqual(within(ctx, "desktop/notes.txt", home), path.join(home, "desktop", "notes.txt"));
    assert.strictEqual(within(ctx, "./Downloads/x.zip", home), path.join(home, "Downloads", "x.zip"));
    // An unnamed relative resolves from the working folder.
    assert.strictEqual(within(ctx, "notes/a.txt", home), path.join(ws, "notes", "a.txt"));
    assert.strictEqual(within(ctx, "Pong.html", home), path.join(ws, "Pong.html"));
    // Absolute paths anywhere still work, and ~ is home.
    const abs = path.join(home, "Desktop", "there.txt");
    assert.strictEqual(within(ctx, abs, home), abs);
    assert.strictEqual(within(ctx, "~/Movies/m.mov", home), path.join(home, "Movies", "m.mov"));
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test("a picked-folder session (no wider fence) stays confined to that folder, symlinks included", () => {
  const tmp = mkdtempSync(path.join(tmpdir(), "ol-within-picked-"));
  try {
    const rootDir = realpathSync.native(tmp);
    const ws = path.join(rootDir, "project");
    const outside = path.join(rootDir, "outside");
    mkdirSync(ws); mkdirSync(outside);
    symlinkSync(outside, path.join(ws, "link"));
    const ctx = { workspace: () => ws };
    assert.strictEqual(within(ctx, "Desktop/in-project.txt"), path.join(ws, "Desktop", "in-project.txt"));
    assert.throws(() => within(ctx, "../outside/x"), /outside the workspace/);
    assert.throws(() => within(ctx, "link/secret.txt"), /outside the workspace/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test("a skeleton with stub comments is refused whole, so the model writes it complete", async () => {
  const { FILE_TOOLS } = await import("./files.ts");
  const tool = (n: string) => FILE_TOOLS.find((t) => t.name === n)!;
  const tmp = mkdtempSync(path.join(tmpdir(), "ol-stub-"));
  try {
    const ctx = { signal: new AbortController().signal, context: null, callId: "c", workspace: () => tmp };
    // The invaders.html Alice actually shipped: movement "would go here".
    const skeleton = `<script>// basic movement or collision check could go here\n// Event listeners (movement, shooting) would go here\nlet score = 0;</script>`;
    assert.deepStrictEqual(stubMarkers(skeleton).length, 2);
    assert.throws(() => assertComplete(skeleton), /comments where code should be/);
    assert.throws(() => tool("write_file").precheck!({ path: "game.html", content: skeleton }, ctx as never), /comments where code should be/);
    await assert.rejects(tool("write_file").execute({ path: "game.html", content: skeleton }, ctx as never), /comments where code should be/);
    assert.strictEqual(existsSync(path.join(tmp, "game.html")), false);
    // Ordinary copy never trips it: a complete game, a placeholder attribute, a TODO list.
    const playable = `<script>addEventListener('keydown', e => {}); // TODO: add sound later\nconst el = document.querySelector('input[placeholder="Search TODOs"]');</script>`;
    assert.deepStrictEqual(stubMarkers(playable), []);
    await tool("write_file").execute({ path: "game.html", content: playable }, ctx as never);
    assert.strictEqual(existsSync(path.join(tmp, "game.html")), true);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test("edit_file refuses files never read, and files changed since they were read", async () => {
  const { FILE_TOOLS } = await import("./files.ts");
  const tool = (n: string) => FILE_TOOLS.find((t) => t.name === n)!;
  const tmp = mkdtempSync(path.join(tmpdir(), "ol-guard-"));
  const prevBin = process.env.ALICE_ACTIONS_BIN;
  try {
    // No Rust binary in play: the guard fires before any matching.
    process.env.ALICE_ACTIONS_BIN = "/nonexistent/alice-actions";
    const ctx = { signal: new AbortController().signal, context: null, callId: "c", workspace: () => tmp };
    writeFileSync(path.join(tmp, "g.txt"), "hello world");
    await assert.rejects(tool("edit_file").execute({ path: "g.txt", find: "hello", replace: "bye" }, ctx as never), /Read that file with read_file before editing/);
    await tool("read_file").execute({ path: "g.txt" }, ctx as never);
    // Someone else edits the file after her read: her snippet is now stale.
    writeFileSync(path.join(tmp, "g.txt"), "HELLO world");
    const future = new Date(Date.now() + 60_000);
    const { utimesSync } = await import("node:fs");
    utimesSync(path.join(tmp, "g.txt"), future, future);
    await assert.rejects(tool("edit_file").execute({ path: "g.txt", find: "hello", replace: "bye" }, ctx as never), /changed since you read it/);
    // A fresh read clears the guard and the exact edit lands.
    await tool("read_file").execute({ path: "g.txt" }, ctx as never);
    await tool("edit_file").execute({ path: "g.txt", find: "HELLO", replace: "bye" }, ctx as never);
    assert.strictEqual(readFileSync(path.join(tmp, "g.txt"), "utf8"), "bye world");
  } finally {
    if (prevBin === undefined) delete process.env.ALICE_ACTIONS_BIN; else process.env.ALICE_ACTIONS_BIN = prevBin;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test.skipIf(process.platform === "win32")("edit_file applies the Rust fuzzy ladder (per-line tier) when the binary answers", async () => {
  const { FILE_TOOLS } = await import("./files.ts");
  const tool = (n: string) => FILE_TOOLS.find((t) => t.name === n)!;
  const tmp = mkdtempSync(path.join(tmpdir(), "ol-fuzzy-"));
  const prevBin = process.env.ALICE_ACTIONS_BIN;
  try {
    // Stand-in for alice-actions: speaks the edit op, lines-tier semantics
    // (the real ladder is covered by the Rust tests in edit.rs).
    const fake = path.join(tmp, "fake-actions.py");
    writeFileSync(fake, [
      "#!/usr/bin/env python3",
      "import json,sys",
      "a=json.load(sys.stdin)",
      "if a['find'] in a['content'] and a['content'].count(a['find'])==1:",
      "    print(json.dumps({'ok':True,'content':a['content'].replace(a['find'],a['replace']),'strategy':'exact','matches':1,'added':1,'removed':1}))",
      "else:",
      "    # per-line tier: compare trimmed lines",
      "    cl=a['content'].split('\\n'); fl=a['find'].split('\\n'); rl=a['replace'].split('\\n')",
      "    hits=[i for i in range(len(cl)-len(fl)+1) if [x.strip() for x in cl[i:i+len(fl)]]==[x.strip() for x in fl]]",
      "    if len(hits)==1:",
      "        i=hits[0]; out=cl[:i]+rl+cl[i+len(fl):]",
      "        print(json.dumps({'ok':True,'content':'\\n'.join(out),'strategy':'lines','matches':1,'added':len(rl),'removed':len(fl)}))",
      "    else:",
      "        print(json.dumps({'ok':False,'error':'no match','added':0,'removed':0}))",
    ].join("\n"));
    const { chmodSync } = await import("node:fs");
    chmodSync(fake, 0o755);
    process.env.ALICE_ACTIONS_BIN = fake;
    const ctx = { signal: new AbortController().signal, context: null, callId: "c", workspace: () => tmp };
    writeFileSync(path.join(tmp, "f.txt"), "a   \nb\n");
    await tool("read_file").execute({ path: "f.txt" }, ctx as never);
    const r = await tool("edit_file").execute({ path: "f.txt", find: "a\nb", replace: "A\nb" }, ctx as never);
    assert.match(r.content[0]!.text ?? "", /matched by lines matching/);
    assert.strictEqual(readFileSync(path.join(tmp, "f.txt"), "utf8"), "A\nb\n");
    // The approval ask carries the delta size.
    assert.match(tool("edit_file").confirm({ path: "f.txt", find: "A", replace: "a" }, ctx as never), /\(\+1 -1 lines\)/);
  } finally {
    if (prevBin === undefined) delete process.env.ALICE_ACTIONS_BIN; else process.env.ALICE_ACTIONS_BIN = prevBin;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test("the file tools read inside the workspace and refuse without one", async () => {
  const { FILE_TOOLS } = await import("./files.ts");
  const tool = (n: string) => FILE_TOOLS.find((t) => t.name === n)!;
  const tmp = mkdtempSync(path.join(tmpdir(), "ol-files-"));
  try {
    writeFileSync(path.join(tmp, "a.txt"), "hello");
    const ctx = (ws: string) => ({ signal: new AbortController().signal, context: null, callId: "c", workspace: () => ws });
    const read = await tool("read_file").execute({ path: "a.txt" }, ctx(tmp));
    assert.deepStrictEqual(read.content, [{ type: "text", text: "hello" }]);
    await assert.rejects(tool("read_file").execute({ path: "a.txt" }, ctx("")), /No workspace folder/);
    await assert.rejects(tool("read_file").execute({ path: "../x" }, ctx(tmp)), /outside the workspace/);
    await tool("edit_file").execute({ path: "a.txt", find: "hello", replace: "bye" }, ctx(tmp));
    assert.deepStrictEqual((await tool("read_file").execute({ path: "a.txt" }, ctx(tmp))).content, [{ type: "text", text: "bye" }]);
    const literal = "$& $1 $$ $` $' $<n>";
    await tool("edit_file").execute({ path: "a.txt", find: "bye", replace: literal }, ctx(tmp));
    assert.deepStrictEqual((await tool("read_file").execute({ path: "a.txt" }, ctx(tmp))).content, [{ type: "text", text: literal }]);
    assert.strictEqual(tool("write_file").available!({}), false);
    assert.strictEqual(tool("write_file").available!({ workspace: () => "" }), true);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
