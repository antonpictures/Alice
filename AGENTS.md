# Imperial Daily — agent notes

One repo, one rule above all: **never degrade current function or speed.**
Every change is proven by the existing tests/benchmarks before it ships,
and the TypeScript path stays until a Rust step measurably wins
(`docs/RUST_PORT.md`).

## Layout

- `apps/web` — Next.js UI + the WebGL orb. Dev compiles with webpack
  (`scripts/dev.mjs` scrubs a poisoned `NODE_OPTIONS` preload and passes
  `--webpack`; Turbopack injects it even from a clean env on this machine).
- `apps/desktop` — Electron shell (screen share, TCC flows, tray, Flow).
- `services/agent` — live agent, prompts, voice glue (`pcm.ts` stays TS:
  measured 0.06–0.5 ms/call vs tens/hundreds of ms of inference).
- `native/` — Rust crates `ol-input`, `openlive-cu` (built via
  `pnpm native:build`).
- `packages/` — shared contracts; `packages/shared` is the browser↔server
  contract and does not get ported to Rust.

## Verify before claiming done

```sh
pnpm test                 # vitest run (suite-wide)
pnpm typecheck            # per-package tsc
pnpm native:build         # rebuild Rust addons when native/ changes
```

Pre-existing failure, unrelated: `packages/shared/src/speech/normalize.test.ts`
Hindi golden date. If the only red is that one, it is not your change.

## Skills

Task-specific traps live in `.agents/skills/` — read the matching one
before touching that area (orb face, voice turns, measured Rust ports).

## Token hygiene

- Never dump large outputs into chat. Redirect test/build logs to a file
  and read `tail -40` or grep for failures.
- Grep before reading; read files with `offset`/`limit`, never `cat`
  entire files or whole-file diffs.
- Don't re-read files or logs already in context.
- Batch independent tool calls into one turn.
- Use subagents for broad codebase exploration; return only a short summary.
- Write plans, reports, and generated artifacts to disk; keep chat to
  summaries.
- Keep sessions scoped to one task to avoid compaction rewriting the
  cached prefix.
