import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The working folder is visible in every surface that needs it: the in-call pill
// (built-in brain included), the lobby before the call, and Settings. These pin
// the wiring by source, the way layers.test.ts pins its surfaces.
const SRC = join(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(join(SRC, p), "utf8");
const segment = (src: string, from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to));

describe("the working folder is visible and changeable", () => {
  it("the in-call pill shows for the built-in brain too, naming the effective folder", () => {
    const bar = read("components/live/AgentBar.tsx");
    const pill = segment(bar, "export function WorkspacePill", "/** Top-bar controls");
    expect(pill).not.toContain("!boundAgent");
    expect(pill).toContain("settings?.workspaceRoot");
    expect(pill).toContain("Working folder: ${effective}");
  });

  it("the lobby shows the working folder with its default, never an unexplained '(optional)'", () => {
    const lobby = read("components/live/Lobby.tsx");
    const field = segment(lobby, "function WorkspaceField", "// Per-agent setup");
    expect(field).toContain("Working folder");
    expect(field).toContain("workingFolderLabel");
    expect(field).not.toContain("(optional)");
  });

  it("Settings has a Working folder section that can reset to the default", () => {
    const general = read("components/settings/GeneralSettings.tsx");
    expect(general).toContain('id="set-general-workspace"');
    expect(general).toContain("workspaceRootDefault");
    expect(general).toContain("Reset");
  });
});
