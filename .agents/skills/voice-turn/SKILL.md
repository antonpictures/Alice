# Skill: voice turns & the clock

Use when touching live voice turns, prompts, or backchannels. Files:
`services/agent/src/prompt.ts` (`clockLine()`, `buildLivePrompt`),
`services/agent/src/flow/prompt.ts`, `services/agent/src/agents/acp-agent.ts`,
`services/agent/src/voice/pcm.ts`.

Rules of the body:

- **Clock grounding:** every turn's prompt carries a fresh
  `clockLine()` (date + time + zone), and the prompt explicitly forbids
  announcing/confirming the time unless asked. Never remove the rule or
  make the clock chatty. It is TypeScript on purpose — string formatting
  per turn; Rust would add IPC for no gain.
- Prompts are **rebuilt per turn** (`turn-runner.ts`), so anything
  time- or state-dependent belongs in the builder, not cached at boot.
- Voice glue (`pcm.ts`: `splitAtPauses`, `limitPeak`, `fitSilence`)
  stays TypeScript — measured 0.06–0.5 ms/call against tens/hundreds of
  ms of inference (`docs/RUST_PORT.md`). Port only with new numbers.
- Backchannels ("Listening sounds") and shared-view remarks are user
  toggles under Settings > Experimental. The orb mouth must move on
  hums even though they carry no words (see orb-face skill).

Verify: `prompt.test.ts` + agent typecheck (`pnpm typecheck`), then a
live call: she knows the time silently, answers when asked, hums along.
