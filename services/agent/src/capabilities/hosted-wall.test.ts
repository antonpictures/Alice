import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { DevicePort } from "./device.js";
import type { ComputerPort } from "../computer/helper.js";
import type { Session, Tool } from "./types.js";

// Its own home, and the profile flipped per test: the wall is read from the
// environment per call, so these set it; the desktop tests elsewhere never
// see "hosted". A hostile prompt can only call tools the registry offers, so
// the gate is: in hosted mode the registry literally does not contain them.
const dir = mkdtempSync(join(tmpdir(), "ol-hosted-wall-"));
process.env.OPENLIVE_HOME = dir;
delete process.env.OPENLIVE_PROFILE;
const { disabledGroups, HOSTED_ALLOWED_GROUPS, HOSTED_DENIED_GROUPS, isHostedProfile, setGroupEnabled } = await import("./groups.js");
const { registry, ToolRegistry } = await import("./registry.js");
const { CHAT, FLOW } = await import("./profiles.js");
const { buildLivePrompt, HOSTED_WORKER_PROMPT } = await import("../prompt.js");

afterAll(() => {
  delete process.env.OPENLIVE_PROFILE;
  rmSync(dir, { recursive: true, force: true });
});
afterEach(() => {
  delete process.env.OPENLIVE_PROFILE;
});

const device = {} as DevicePort;
const computer = { call: async () => ({}) } as ComputerPort;
const clipboard = { read: async () => "", write: async () => {} };
const insert = { commit: async () => {}, end: async () => {}, abandon: async () => {}, committed: () => "" };
/** Every port a session could carry: device, helper, workspace, screen, clipboard. */
const armed: Session = {
  foreground: { capture: async () => null }, insert, clipboard, device, computer,
  workspace: () => "/home/u", fence: () => "/home/u", emit: () => {},
  dictate: async () => "", openUrl: async () => "",
  share: { showing: () => null, frame: async () => null },
};

/** Host-touching tools a fully equipped desktop session gets. None may exist hosted. */
const DENIED_TOOLS = [
  "shell", "click", "screenshot", "open_url", "get_app_state",
  "read_file", "write_file", "edit_file", "list_dir", "find_files", "list_edits", "undo_edit",
  "save_skill", "read_skill_file", "activate_skill",
  "insert_text", "clipboard_write", "get_context", "set_dictation",
  "add_connector", "find_tools", "use_tool", "read_tool",
];
/** What a hosted companion may still do: talk, remember, plan, look up, remind. */
const ALLOWED_TOOLS = ["delegate", "remember", "forget", "update_todos", "look", "set_timer", "remind", "list_reminders", "cancel_reminder", "publish_file", "make_document"];

const tool = (name: string, group?: Tool["group"]): Tool =>
  ({ name, ...(group && { group }), description: "", parameters: { type: "object", properties: {} }, async execute() { return { content: [], details: null }; } });

describe("the hosted profile", () => {
  it("is the deployment's environment, not a setting", () => {
    expect(isHostedProfile()).toBe(false);
    process.env.OPENLIVE_PROFILE = "hosted";
    expect(isHostedProfile()).toBe(true);
    process.env.OPENLIVE_PROFILE = "desktop";
    expect(isHostedProfile()).toBe(false);
  });

  it("always switches the denied groups off, and a settings write cannot reopen them", async () => {
    process.env.OPENLIVE_PROFILE = "hosted";
    expect([...disabledGroups()].filter((g) => HOSTED_DENIED_GROUPS.includes(g as never))).toEqual([...HOSTED_DENIED_GROUPS]);
    await setGroupEnabled("shell", true);
    expect(disabledGroups()).toContain("shell");
    expect(registry.tools(CHAT, armed).resolve("shell")).toBeNull();
    delete process.env.OPENLIVE_PROFILE;
    expect(disabledGroups()).not.toContain("shell");
    expect(registry.tools(CHAT, armed).resolve("shell")).toBeDefined();
  });
});

describe("the hosted wall", () => {
  it("offers a hostile prompt no host-touching tool, even from a fully equipped session", () => {
    process.env.OPENLIVE_PROFILE = "hosted";
    for (const profile of [CHAT, FLOW]) {
      const set = registry.tools(profile, armed);
      for (const t of set.list) {
        expect(t.group, t.name).toBeDefined();
        expect(HOSTED_ALLOWED_GROUPS.has(t.group!), t.name).toBe(true);
      }
      for (const name of DENIED_TOOLS) expect(set.resolve(name), name).toBeNull();
      for (const name of ALLOWED_TOOLS) expect(set.resolve(name), name).toBeDefined();
    }
  });

  it("drops ungrouped tools too: the allowlist, not the group switch, is the wall", () => {
    const r = new ToolRegistry();
    r.register(() => [tool("shell", "shell"), tool("read_skill_file"), tool("web_search", "web")]);
    process.env.OPENLIVE_PROFILE = "hosted";
    expect(r.tools(CHAT, armed).list.map((t) => t.name)).toEqual(["web_search"]);
    delete process.env.OPENLIVE_PROFILE;
    expect(r.tools(CHAT, armed).list.map((t) => t.name).sort()).toEqual(["read_skill_file", "shell", "web_search"]);
  });
});

describe("the hosted spoken prompt", () => {
  it("does not claim the machine, and the desktop prompt still does", () => {
    process.env.OPENLIVE_PROFILE = "hosted";
    const hosted = buildLivePrompt([]);
    expect(hosted).toContain("browser");
    expect(hosted).toContain("companion");
    for (const lie of ["You are this computer", "the tools your hands", "owner of this computer", "easygoing computer"])
      expect(hosted, lie).not.toContain(lie);
    expect(HOSTED_WORKER_PROMPT).not.toContain("that one machine");

    delete process.env.OPENLIVE_PROFILE;
    const desktop = buildLivePrompt([]);
    expect(desktop).toContain("You are this computer: the screen is your body");
    expect(desktop).toContain("The human in view is the person talking to you");
  });
});
