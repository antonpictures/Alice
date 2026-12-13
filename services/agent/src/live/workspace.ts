// Alice's one working folder: where files she makes go when no place is named.
// A single setting (`workspaceRoot`), defaulting to ~/Documents/Alice, created
// on first use with owner-only permissions. Read live per call, so a change in
// Settings applies from the next turn without a restart.
import { chmodSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { getSetting } from "@companion/db";

export const defaultWorkspaceDir = (home: string = homedir()): string => path.join(home, "Documents", "Alice");

/** `~/x` against `home`; a bare relative path also roots at `home`. */
export function expandHome(p: string, home: string = homedir()): string {
  const s = p.trim();
  if (s === "~") return home;
  if (s.startsWith("~/") || s.startsWith("~\\")) return path.join(home, s.slice(2));
  return path.isAbsolute(s) ? s : path.join(home, s);
}

/** True when `p` is there and is a folder — the check a saved conversation folder
 *  must pass before anything spawns in it (a deleted/renamed/off-machine folder
 *  fails here, on every OS the same way). */
export function isExistingDir(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

/**
 * The effective working folder: the `workspaceRoot` setting when set, else
 * ~/Documents/Alice. Created (0700, recursive) so a write never fails on a
 * missing folder, and canonicalized so every surface compares it the same way.
 */
export function resolveWorkspaceRoot(opts: { home?: string; configured?: string | null } = {}): string {
  const home = opts.home ?? homedir();
  const configured = (opts.configured ?? getSetting("workspaceRoot"))?.trim() ?? "";
  const raw = configured ? expandHome(configured, home) : defaultWorkspaceDir(home);
  try {
    mkdirSync(raw, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") chmodSync(raw, 0o700);
  } catch { /* a bad path surfaces on the write itself, with its real error */ }
  try { return realpathSync.native(raw); } catch { return path.resolve(raw); }
}
