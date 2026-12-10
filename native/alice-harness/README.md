# alice-harness

One deterministic Rust bridge for every Alice surface (Electron/web orb,
`alice-web`, phone, coding arms). The LLM proposes; this harness verifies.
Enforceable invariants live in compiled Rust, not in prompt prose;
prompts are compiled per model family; the world reaches the model as a
small labeled text block instead of raw screenshots on every turn.

## Modules

- **`gate`** — deterministic output checks: fake-done (completion claim
  without a successful mutating-tool receipt), third-person self-reference,
  canned service phrases, unprompted clock announcements, TTS hygiene
  (mood-tag extraction, markdown/URL stripping), public-lane procedure
  tripwire, explicit-narration tripwire (term + second-person address;
  clinical words alone pass).
- **`prompt`** — model-aware profiles: `fast_omni` (lfm3-omni), `local_gemma`
  (Gemma4 E2B/E4B), `local_reasoner` (AliceG4U, Gemma4-12B), `frontier`
  (Claude/Gemini/GPT/Grok/Kimi/DeepSeek/MiMo — goal + contract only, no
  step-by-step), worker and inner-vision variants. Voice base prompts run
  ~107–122 tokens before tool guidelines/notes, vs ~1k+ for the previous
  one-size-fits-all prompt; the gate, not prose, now carries the rules.
- **`world`** — capped (~250-token) labeled snapshot: frontmost app/title,
  browser URL/title/selection, `[camera]` (physical room) strictly separate
  from `[screen]` (display pixels) with the binding source rule, next
  reminders, running jobs, structured clock.
- **`scientist`** — replay grader over built-in cases or a JSONL trace
  (`{id,text,mode,mutating_tool_ok,public_lane,expected_blocked,
  expect_any_violation}`), per-model prompt-cost table, and ablation
  suggestions: clauses whose violation codes never fire are delete
  candidates to verify on real traces, never auto-deleted.

## CLI (the bridge contract — language-neutral JSON in/out)

```sh
cargo build --release            # binary: target/release/alice-harness

alice-harness prompt --model lfm3-omni:latest --mode voice --user George
alice-harness gate --mode voice --tool-ok false < draft.txt   # JSON; exit 2 if blocked
printf '%s' '{"text":"I opened it.","mode":"chat","mutating_tool_ok":false}' \
  | alice-harness turn                                        # prompt+world+gate JSON
printf '%s' '{"front_app":"Chrome","camera_desc":"…","screen_desc":"…"}' \
  | alice-harness world                                       # labeled block
alice-harness scientist --builtin                             # grade + costs + ablation
alice-harness scientist traces.jsonl
alice-harness models
```

TypeScript: `services/agent/src/aliceHarness.ts` (`gateDraft` /
`gateShadow`, fail-open to `null`, opt-in via `ALICE_HARNESS_GATE=shadow`,
binary via `ALICE_HARNESS_BIN`). Python sidecars call the same CLI over
stdin/stdout — no Python logic moves back in.

## Rollout rule (from docs/RUST_PORT.md)

Shadow first: log violation codes on finished drafts, change nothing.
Enforce only after a reviewed trace set shows the gate agrees with human
judgment. The TypeScript prompt path stays until a measured step wins.
With `ALICE_HARNESS_GATE=enforce`, a blocked finished line (completion
claim whose tool failed, explicit narration) gets a spoken correction
appended before storage — she catches herself out loud rather than the
claim standing. Enforcement still fails open when the binary is absent.

Live wiring today: `live/turn-runner.ts` grades each finished spoken
line via `gateShadow` when `ALICE_HARNESS_GATE=shadow|1|enforce`
(fire-and-forget; the Flow path is not covered yet). Set
`ALICE_HARNESS_TRACE=/path/under/data/traces.jsonl` to also append one
scientist case per graded draft, then review with
`alice-harness scientist <trace>` before considering enforcement.
Final tool-free steps grade completion claims against the tool outcomes
dispatched earlier that turn; mid-turn and no-tool claims still grade
`UNVERIFIED_DONE` by design — that residual noise is what trace review
measures before enforcement.

## Verify

```sh
cargo test       # 19 unit tests (gate, prompt, world, scientist)
```
