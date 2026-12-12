import { existsSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

// The db resolves its data dir at import time, so this has to be set first.
process.env.OPENLIVE_HOME = mkdtempSync(join(tmpdir(), "ol-workspace-"));
const { defaultWorkspaceDir, expandHome, resolveWorkspaceRoot } = await import("./workspace.ts");
const { setSetting } = await import("@companion/db");

const home = mkdtempSync(join(tmpdir(), "ol-home-"));
const real = (p: string) => realpathSync.native(p);

afterAll(() => {
  delete process.env.OPENLIVE_HOME;
  rmSync(home, { recursive: true, force: true });
});

test("defaults to ~/Documents/Alice, created owner-only on first use", () => {
  const root = resolveWorkspaceRoot({ home, configured: "" });
  expect(root).toBe(real(join(home, "Documents", "Alice")));
  expect(existsSync(root)).toBe(true);
  if (process.platform !== "win32") expect(statSync(root).mode & 0o777).toBe(0o700);
  expect(defaultWorkspaceDir(home)).toBe(join(home, "Documents", "Alice"));
});

test("an unset setting resolves to the default; a set one wins", () => {
  expect(resolveWorkspaceRoot({ home, configured: undefined })).toBe(real(join(home, "Documents", "Alice")));
  const custom = join(home, "Work");
  expect(resolveWorkspaceRoot({ home, configured: custom })).toBe(real(custom));
});

test("~ and bare relatives root at home", () => {
  expect(expandHome("~/Work", home)).toBe(join(home, "Work"));
  expect(expandHome("Work", home)).toBe(join(home, "Work"));
  expect(resolveWorkspaceRoot({ home, configured: "~/Elsewhere" })).toBe(real(join(home, "Elsewhere")));
});

test("the workspaceRoot setting is read live when nothing is passed", async () => {
  const custom = join(home, "FromSetting");
  await setSetting("workspaceRoot", custom);
  expect(resolveWorkspaceRoot({ home })).toBe(real(custom));
  await setSetting("workspaceRoot", "");
  expect(resolveWorkspaceRoot({ home })).toBe(real(join(home, "Documents", "Alice")));
});
