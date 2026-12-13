import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The working folder is visible in every surface that needs it: the in-call pill
// (built-in brain included) and Settings. There is no pre-call folder gate —
// the stage dials and the server heals a gone folder to the working folder.
// These pin the wiring by source, the way layers.test.ts pins its surfaces.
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

  it("the folder pill names the working folder plainly, never an unexplained '(optional)'", () => {
    const bar = read("components/live/AgentBar.tsx");
    const pill = segment(bar, "export function WorkspacePill", "/** Top-bar controls");
    expect(pill).toContain('label: "Working folder"');
    expect(pill).not.toContain("(optional)");
  });

  it("no pre-call screen gates the folder: dialing lands in the call", () => {
    const dock = read("components/live/LiveDock.tsx");
    expect(dock).toContain("function CallStage");
    expect(dock).not.toContain("Lobby");
  });

  it("Settings has a Working folder section that can reset to the default", () => {
    const general = read("components/settings/GeneralSettings.tsx");
    expect(general).toContain('id="set-general-workspace"');
    expect(general).toContain("workspaceRootDefault");
    expect(general).toContain("Reset");
  });
});
