// Guards the agent registry — the single source of agent identity everything
// (driver, API routes, UI) reads. The claude pin test is load-bearing: Imperial Daily
// relies on claude-agent-acp@0.100.0's `_meta.claudeCode.options` passthrough, and
// a drifted pin silently breaks native session persistence / `claude --resume`.
import assert from "node:assert";
import { test } from "vitest";
import { AGENT_IDS, AGENT_LIST, AGENT_REGISTRY, adapterCommand, agentLabel, agentVersion, isAgentId } from "./agent-registry";

test("every agent id has a complete registry entry", () => {
  for (const id of AGENT_IDS) {
    const a = AGENT_REGISTRY[id];
    assert.equal(a.id, id);
    assert.ok(a.label.trim());
    assert.ok(a.adapter.command.trim());
    assert.ok(a.bins.length > 0);
    assert.ok(a.login.trim());
    assert.ok(a.sessionsDir.startsWith("~"));
    assert.ok(a.startHint.trim());
    // A bundled mark (logoSrc) or a letter badge — every agent renders somehow.
    assert.ok(a.logoSrc || a.brand.letter, `${id} needs a bundled mark or letter fallback`);
  }
  assert.deepEqual(AGENT_LIST.map((a) => a.id), [...AGENT_IDS]);
});

test("the npx adapter PINS are intact (byte-identical)", () => {
  assert.equal(adapterCommand("codex"), "npx -y @agentclientprotocol/codex-acp@2.5.0");
});

test("hermes runs through its launcher, and Install uses the official installer", () => {
  // Regression: the adapter/bins used to be `hermes-acp`, which the official
  // installer (git clone + venv) never puts on PATH — hermes showed as "not
  // installed" on a machine where it plainly was. The `hermes` launcher is the
  // one thing every install method provides; `acp` is its ACP entry point.
  assert.equal(adapterCommand("hermes"), "hermes acp");
  assert.ok(AGENT_REGISTRY.hermes.bins.includes("hermes"));
  for (const shell of [AGENT_REGISTRY.hermes.install?.posixShell, AGENT_REGISTRY.hermes.install?.winShell]) {
    assert.match(String(shell), /hermes-agent\.nousresearch\.com\/install\./);
  }
});

test("install recipes actually install (a wizard is sign-in, not an install)", () => {
  // Regression: hermes' Install used to run its setup wizard, so clicking Install
  // on an uninstalled agent just asked you to sign in and installed nothing.
  for (const a of AGENT_LIST) {
    if (!a.install) continue;
    assert.ok(a.install.npm || a.install.posixShell || a.install.winShell,
      `${a.id}: Install must run a real install, not only an interactive flow`);
  }
});

test("cred probes are well-formed (paths ~-relative, anyOf non-empty, patterns compile)", () => {
  const check = (p: (typeof AGENT_REGISTRY)["codex"]["credProbe"]): void => {
    if (p.kind === "anyOf") { assert.ok(p.probes.length > 0); p.probes.forEach(check); return; }
    if (p.kind === "keychain") { assert.ok(p.service.trim()); return; }
    if (p.kind === "fileMatch") assert.doesNotThrow(() => new RegExp(p.pattern, "m"));
    if (p.kind === "sqlite") assert.match(p.query, /^\s*SELECT\b/i, "a sqlite probe is a read-only SELECT");
    assert.ok(p.path.startsWith("~"), `probe paths must be home-relative: ${p.path}`);
  };
  for (const a of AGENT_LIST) check(a.credProbe);
});

test("opencode's cred probe queries its store, never reads it whole", () => {
  // Regression: a fileMatch over ~/.local/share/opencode/opencode.db failed once
  // the store passed Node's string limit, so a signed-in CLI read as signed out.
  const probe = AGENT_REGISTRY.opencode.credProbe;
  assert.ok(probe.kind === "anyOf");
  const sqlite = probe.probes.find((p) => p.kind === "sqlite");
  assert.ok(sqlite && sqlite.kind === "sqlite");
  assert.ok(sqlite.path.endsWith("opencode.db"));
  assert.match(sqlite.query, /FROM credential/i);
  assert.ok(!probe.probes.some((p) => p.kind === "fileMatch" && p.path.endsWith("opencode.db")));
});

test("hermes cred patterns match real setups and reject pre-setup defaults", () => {
  // Regression: probing only auth.json showed "Setup incomplete" on a machine
  // where `hermes setup` had configured an API-key provider (key in ~/.hermes/.env,
  // provider in config.yaml — auth.json is only written for OAuth providers).
  const probes = AGENT_REGISTRY.hermes.credProbe;
  assert.ok(probes.kind === "anyOf");
  const [env, cfg] = probes.probes as unknown as [{ pattern: string }, { pattern: string }];
  const envRe = new RegExp(env.pattern, "m");
  assert.ok(envRe.test("FOO=bar\nMINIMAX_API_KEY=sk-abc123"));
  assert.ok(!envRe.test("# MINIMAX_API_KEY=sk-abc123\nGOOGLE_API_KEY="));
  const cfgRe = new RegExp(cfg.pattern, "m");
  assert.ok(cfgRe.test("model:\n  default: MiniMax-M3\n  provider: minimax"));
  assert.ok(cfgRe.test('model:\n  provider: "lmstudio"'));
  assert.ok(!cfgRe.test('model:\n  provider: "auto"'));
});

test("only file-backed session stores are externally deletable", () => {
  for (const a of AGENT_LIST) {
    const readOnly = a.sessionParser.endsWith("sqlite") || a.sessionParser === "none";
    assert.equal(a.externalDeletable, !readOnly, `${a.id}: never delete inside a live sqlite db or a store Imperial Daily does not parse`);
  }
});

test("copilot and kiro start through their documented ACP entry points", () => {
  assert.equal(adapterCommand("copilot"), "copilot --acp");
  assert.equal(adapterCommand("kiro"), "kiro-cli acp");
  assert.deepEqual(AGENT_REGISTRY.copilot.bins, ["copilot"]);
  assert.deepEqual(AGENT_REGISTRY.kiro.bins, ["kiro-cli"]);
});

test("npm-installed new agents use their real packages; kiro uses its official installer", () => {
  assert.equal(AGENT_REGISTRY.copilot.install?.npm, "@github/copilot");
  for (const shell of [AGENT_REGISTRY.kiro.install?.posixShell, AGENT_REGISTRY.kiro.install?.winShell]) {
    assert.match(String(shell), /cli\.kiro\.dev\/install/);
  }
  assert.equal(AGENT_REGISTRY.kiro.uninstall, undefined, "no documented headless uninstaller");
});

test("copilot reads .mcp.json itself", () => {
  assert.equal(AGENT_REGISTRY.copilot.acp.mcp, "native");
});

test("copilot and kiro cred patterns match real stores and reject signed-out ones", () => {
  const re = (a: "copilot" | "kiro", i: number) => {
    const probe = AGENT_REGISTRY[a].credProbe;
    const one = probe.kind === "anyOf" ? probe.probes[i]! : probe;
    assert.ok(one.kind === "fileMatch");
    return new RegExp(one.pattern, "m");
  };
  assert.ok(re("copilot", 0).test('{\n  "lastLoggedInUser": {\n    "host": "https://github.com"'));
  assert.ok(!re("copilot", 0).test('{\n  "askedSetupTerminals": true\n}'));
  assert.ok(re("kiro", 0).test("\0kirocli:odic:token\0{...}"));
  assert.ok(!re("kiro", 0).test("\0kirocli:odic:device-registration\0"));
});

test("helpers: isAgentId / agentLabel", () => {
  assert.ok(isAgentId("codex"));
  assert.ok(!isAgentId("emacs"));
  assert.equal(agentLabel("codex"), "Codex");
  assert.equal(agentLabel(null), "Model");
  assert.equal(agentLabel("nope"), "Model");
});

test("an agent's --version output reads as its version alone", () => {
  assert.equal(agentVersion("GitHub Copilot CLI 1.0.91.\nRun 'copilot --help' for usage."), "1.0.91");
  assert.equal(agentVersion("2.1.288 (Codex)\n"), "2.1.288");
  assert.equal(agentVersion("codex-cli 0.157.1"), "0.157.1");
  assert.equal(agentVersion("1.18.33\r\n"), "1.18.33");
  assert.equal(agentVersion("hermes v2.0.0-beta.3."), "2.0.0-beta.3");
  assert.equal(agentVersion("  nightly build  \nmore"), "nightly build");
  assert.equal(agentVersion("x".repeat(80)), "x".repeat(48));
  assert.equal(agentVersion("   \n"), undefined);
});
