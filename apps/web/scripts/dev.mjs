#!/usr/bin/env node
// Cross-platform `next dev` launcher. The old script used POSIX-only inline env +
// ${VAR:-default} expansion, which breaks on Windows cmd/powershell.
import { spawn } from "node:child_process";

const agentPort = process.env.AGENT_PORT ?? "8787";
const webPort = process.env.WEB_PORT ?? "3000";
// Scrub a poisoned NODE_OPTIONS preload before Next sees it: Turbopack turns
// every --require entry into a graph module, so one inherited
// `--require .../configstore/.node_init.cjs` (Lilith, 2026-12-09) makes every
// compile fail with "Can't resolve './Users/.../node_init.cjs'". Strip only
// that entry; legitimate flags ride through untouched. Turbopack's native
// preload handling picks the entry up even from a scrubbed env in this
// session (server env verified clean by probe), so a poisoned launch falls
// back to webpack for that run only — clean envs keep Turbopack.
const poisonedOptions = /\s*--require\s+\S*configstore\/\.node_init\.cjs/.test(process.env.NODE_OPTIONS ?? "");
const scrubbedOptions = (process.env.NODE_OPTIONS ?? "").replace(/\s*--require\s+\S*configstore\/\.node_init\.cjs/g, "").trim();
if (scrubbedOptions) process.env.NODE_OPTIONS = scrubbedOptions;
else delete process.env.NODE_OPTIONS;
const child = spawn("next", ["dev", ...(poisonedOptions ? ["--webpack"] : []), "-p", webPort], {
  stdio: "inherit",
  shell: process.platform === "win32", // .cmd shims need a shell on Windows
  env: { ...process.env, NEXT_PUBLIC_LIVE_WS_URL: `ws://localhost:${agentPort}` },
});
// Forward termination so `next` (and its next-server child) die WITH us instead of
// lingering when concurrently tears the dev stack down — otherwise next-server keeps
// holding the web port and the next start fails.
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { try { child.kill(sig); } catch { /* */ } });
child.on("exit", (code) => process.exit(code ?? 0));
