import { describe, expect, it, vi } from "vitest";
import { mkdtempSync } from "node:fs";
import { homedir } from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";

vi.mock("@companion/shared/node", async (orig) => ({ ...(await orig<Record<string, unknown>>()), listWslDistros: async () => ["Ubuntu", "-d"] }));

process.env.OPENLIVE_HOME = mkdtempSync(join(tmpdir(), "openlive-settings-"));
const SECRET = "per-launch-secret";
process.env.OPENLIVE_SETTINGS_SECRET = SECRET;
const { GET, PUT } = await import("./route");
const { getSetting, setSetting, upsertProviderByKind } = await import("@companion/db");
const { DEFAULT_CALL_LINES } = await import("@companion/shared");

const put = (body: Record<string, string>, headers: Record<string, string> = {}) =>
  PUT(new Request("http://x/api/settings", { method: "PUT", body: JSON.stringify(body), headers }));
const confirmed = { "x-openlive-confirmed": SECRET };

describe("ollamaBaseUrl", () => {
  it("is stored as the server root and read back", async () => {
    const res = await put({ ollamaBaseUrl: " http://192.168.1.20:11434/v1/ " }, confirmed);
    expect(res.status).toBe(200);
    expect(getSetting("ollamaBaseUrl")).toBe("http://192.168.1.20:11434");
    expect(((await (await GET()).json()) as Record<string, string>).ollamaBaseUrl).toBe("http://192.168.1.20:11434");
  });

  it("refuses an address that is not http(s), and keeps the one it had", async () => {
    const res = await put({ ollamaBaseUrl: "localhost:11434" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toMatch(/http:\/\/ or https:\/\//);
    expect(getSetting("ollamaBaseUrl")).toBe("http://192.168.1.20:11434");
  });

  it("goes back to the default when cleared", async () => {
    await put({ ollamaBaseUrl: "" });
    expect(getSetting("ollamaBaseUrl")).toBe("");
  });

  it("saves this computer's own address without asking", async () => {
    const res = await put({ ollamaBaseUrl: "http://127.0.0.1:11500" });
    expect(res.status).toBe(200);
    expect(getSetting("ollamaBaseUrl")).toBe("http://127.0.0.1:11500");
  });

  it("refuses an address off this computer without the desktop app's confirmation", async () => {
    for (const headers of [{}, { "x-openlive-confirmed": "" }, { "x-openlive-confirmed": "guess" }, { "x-openlive-confirmed": `${SECRET}x` }]) {
      const res = await put({ ollamaBaseUrl: "https://evil.example.com" }, headers);
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toMatch(/desktop app/);
    }
    expect(getSetting("ollamaBaseUrl")).toBe("http://127.0.0.1:11500");
  });

  it("stores an address off this computer once the desktop app confirms it", async () => {
    const res = await put({ ollamaBaseUrl: "https://gpu.example.com/ollama/" }, confirmed);
    expect(res.status).toBe(200);
    expect(getSetting("ollamaBaseUrl")).toBe("https://gpu.example.com/ollama");
  });

  it("lets the stored address be saved again as it is, but not swapped for another", async () => {
    expect((await put({ ollamaBaseUrl: "https://gpu.example.com/ollama/v1" })).status).toBe(200);
    expect((await put({ ollamaBaseUrl: "https://gpu.example.com:8443/ollama" })).status).toBe(403);
    expect(getSetting("ollamaBaseUrl")).toBe("https://gpu.example.com/ollama");
  });

  it("refuses every address off this computer when no secret was given to the server", async () => {
    delete process.env.OPENLIVE_SETTINGS_SECRET;
    try {
      expect((await put({ ollamaBaseUrl: "http://10.0.0.5:11434" }, { "x-openlive-confirmed": "" })).status).toBe(403);
      expect((await put({ ollamaBaseUrl: "http://localhost:11434" })).status).toBe(200);
    } finally {
      process.env.OPENLIVE_SETTINGS_SECRET = SECRET;
    }
  });
});

describe("liveModel", () => {
  it("is saved with the provider it was picked from, so the turn runs the model the picker shows", async () => {
    await upsertProviderByKind("minimax", "MiniMax", "sk-test");
    await put({ liveModel: "MiniMax-M3" });
    expect(getSetting("liveProviderId")).toBe("minimax");
  });

  it("keeps a provider already chosen", async () => {
    await put({ liveProviderId: "openai" });
    await put({ liveModel: "gpt-5" });
    expect(getSetting("liveProviderId")).toBe("openai");
  });
});

describe("the default", () => {
  it("is saved and read back, so new chats, Flow and Dictate start from it", async () => {
    const res = await put({ defaultAgent: "codex", defaultAgentModel: "gpt-5", defaultAgentEffort: "" });
    expect(await res.json()).toMatchObject({ defaultAgent: "codex", defaultAgentModel: "gpt-5" });
    expect(getSetting("defaultAgent")).toBe("codex");
    await put({ defaultAgent: "", defaultAgentModel: "", defaultAgentEffort: "" });
    expect(getSetting("defaultAgent")).toBe("");
  });
});

describe("displayName", () => {
  it("saves your name and reads it back, so the transcript and the boot screen agree", async () => {
    expect((await put({ displayName: "Ada" })).status).toBe(200);
    expect(getSetting("displayName")).toBe("Ada");
    expect(((await (await GET()).json()) as Record<string, string>).displayName).toBe("Ada");
    await put({ displayName: "" });
  });
});

describe("workspaceRoot", () => {
  const defaultRoot = join(homedir(), "Documents", "Alice");

  it("reports ~/Documents/Alice until one is picked, and names that default", async () => {
    await put({ workspaceRoot: "" });
    const got = (await (await GET()).json()) as Record<string, string>;
    expect(got.workspaceRoot).toBe(defaultRoot);
    expect(got.workspaceRootDefault).toBe(defaultRoot);
  });

  it("stores a picked folder as the absolute path it means, and reads it back", async () => {
    expect((await put({ workspaceRoot: "~/MyWork" })).status).toBe(200);
    expect(getSetting("workspaceRoot")).toBe(join(homedir(), "MyWork"));
    expect(((await (await GET()).json()) as Record<string, string>).workspaceRoot).toBe(join(homedir(), "MyWork"));
    await put({ workspaceRoot: "Work" });
    expect(getSetting("workspaceRoot")).toBe(join(homedir(), "Work"));
  });

  it("goes back to the default when cleared", async () => {
    await put({ workspaceRoot: "" });
    expect(((await (await GET()).json()) as Record<string, string>).workspaceRoot).toBe(defaultRoot);
  });

  it("refuses a path with line breaks, and keeps the one it had", async () => {
    await put({ workspaceRoot: "~/Kept" });
    expect((await put({ workspaceRoot: "~/a\nb" })).status).toBe(400);
    expect(getSetting("workspaceRoot")).toBe(join(homedir(), "Kept"));
    await put({ workspaceRoot: "" });
  });
});

describe("callLines seeding", () => {
  it("heals a pre-seed saved list once, persists it, and never resurrects a later deletion", async () => {
    const mine = [
      { id: "alice", name: "Alice of SIFTA Free", operator: "alice", provider: "ollama", model: "bonsai-2:27b" },
      { id: "hermes", name: "Solar SIFTA Free", operator: "hermes", provider: "nous", model: "upstage/solar-mini-4-5:free" },
    ];
    await setSetting("callLines", JSON.stringify(mine));
    await setSetting("callLinesSeededV4", "");
    const got = (await (await GET()).json()) as Record<string, string>;
    const healed = JSON.parse(got.callLines!) as { name: string; operator: string }[];
    expect(healed.slice(0, 2).map((l) => l.name)).toEqual(["Alice of SIFTA Free", "Solar SIFTA Free"]);
    expect(healed.map((l) => l.operator)).toContain("maria");
    expect(healed.map((l) => l.operator)).toContain("radius");
    expect(healed).toHaveLength(DEFAULT_CALL_LINES.length);
    // Persisted in the store itself, so the next load reads it from there.
    expect(JSON.parse(getSetting("callLines")!)).toHaveLength(DEFAULT_CALL_LINES.length);
    // A deletion saved afterwards sticks.
    await put({ callLines: JSON.stringify(mine) });
    const after = (await (await GET()).json()) as Record<string, string>;
    expect(JSON.parse(after.callLines!).map((l: { operator: string }) => l.operator)).toEqual(["alice", "hermes"]);
  });
});

describe("wslDistro", () => {
  it("takes a distro wsl.exe lists, or empty to turn it off", async () => {
    expect((await put({ wslDistro: "Ubuntu" })).status).toBe(200);
    expect(getSetting("wslDistro")).toBe("Ubuntu");
    expect((await put({ wslDistro: "" })).status).toBe(200);
    expect(getSetting("wslDistro")).toBe("");
  });

  it("refuses a name it did not list, or one that reads as an option, and keeps the one it had", async () => {
    await put({ wslDistro: "Ubuntu" });
    for (const wslDistro of ["Debian", "Ubuntu; calc", "-d", "--exec"]) {
      expect((await put({ wslDistro })).status).toBe(400);
    }
    expect(getSetting("wslDistro")).toBe("Ubuntu");
  });
});
