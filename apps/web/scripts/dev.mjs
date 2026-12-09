#!/usr/bin/env node
// Cross-platform `next dev` launcher. The old script used POSIX-only inline env +
// ${VAR:-default} expansion, which breaks on Windows cmd/powershell.
import { spawn } from "node:child_process";

const agentPort = process.env.AGENT_PORT ?? "8787";
const webPort = process.env.WEB_PORT ?? "3000";
// Scrub a poisoned NODE_OPTIONS preload before Next sees it, and compile with
// webpack: Turbopack turns --require entries into graph modules, so the Lilith
// entry `--require .../configstore/.node_init.cjs` (2026-12-09) makes every
// compile fail with "Can't resolve './Users/.../node_init.cjs'". Turbopack's
// native preload pickup proved impossible to scrub reliably here — it
// injected the entry even with a verified-clean server env, fresh caches, no
// payload file, and after a reboot — while webpack compiles clean in all of
// those states. Dev runs webpack until that pickup is traced; production
// builds are unaffected.
const scrubbedOptions = (process.env.NODE_OPTIONS ?? "").replace(/\s*--require\s+\S*configstore\/\.node_init\.cjs/g, "").trim();
if (scrubbedOptions) process.env.NODE_OPTIONS = scrubbedOptions;
else delete process.env.NODE_OPTIONS;
const child = spawn("next", ["dev", "--webpack", "-p", webPort], {
  stdio: "inherit",
  shell: process.platform === "win32", // .cmd shims need a shell on Windows
  env: { ...process.env, NEXT_PUBLIC_LIVE_WS_URL: `ws://localhost:${agentPort}` },
});
// Forward termination so `next` (and its next-server child) die WITH us instead of
// lingering when concurrently tears the dev stack down — otherwise next-server keeps
// holding the web port and the next start fails.
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { try { child.kill(sig); } catch { /* */ } });
child.on("exit", (code) => process.exit(code ?? 0));
