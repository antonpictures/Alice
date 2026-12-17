# Rust port — one by one, measured

Status: Phase 0 done (2026-12-09). Rule for every step: build it in Rust,
prove it with the existing tests + a benchmark, ship behind a flag with the
TypeScript path still there. If a step can't beat the old tech, we keep the
old tech. George tests each step in the real app and reports.

## Already Rust (working)

| Piece | What it does | Build |
|---|---|---|
| `native/ol-input` (napi addon) | Flow hotkeys, text insertion at cursor, accessibility reads, OCR, screenshot, pointer/keyboard | `pnpm native:build` |
| `native/openlive-cu` (helper app) | Computer-use: window accessibility trees, actions, screen text | `pnpm native:build` |

Both were deleted locally by a cleanup pass and restored verbatim from
upstream `katipally/openlive` (native/ is unchanged between v0.4.2 and HEAD;
the local fork's addon calls match upstream's API exactly). A git baseline
commit now protects the whole tree: `3c43b93`.

Verification at restore time:

- `cargo test` in `native/ol-input`: 84 passed.
- JS suite: 2717 passed / 2718 (1 pre-existing failure, unrelated:
  `packages/shared/src/speech/normalize.test.ts` Hindi golden date).
- Running Electron had `ol-input.darwin-arm64.node` loaded with no
  flow-input errors in the log.

## Baseline numbers (M5, this machine)

Folder: 2.1 GB total — `node_modules` 1.6 GB, `.next` 476 MB, source+data
~40 MB. Rust `target/` dirs are build junk: `cargo clean` in each crate
removes ~1.9 GB and regenerates on the next `pnpm native:build`; the built
`.node` addon and helper app stay.

Voice glue (`services/agent/src/voice/pcm.ts`, measured in Node directly):

| Function | Cost |
|---|---|
| `splitAtPauses` on 20 s of audio | 0.07 ms |
| `limitPeak` on a 1 s streamed chunk | 0.06 ms |
| `fitSilence` on 5 s | 0.48 ms |

Real turn latency lives in sherpa-onnx / onnxruntime inference (already
native C++) and in model/network calls — tens to hundreds of ms. Porting
the TypeScript glue to Rust would save under 0.1% of a voice turn. **Keep
TypeScript there.** (Proven by measurement, not opinion.)

## Voice cloning step (2026-12-15)

`native/ol-tts` wraps chatterbox-rs (Apache-2.0/MIT) over ONNX Runtime for
Chatterbox-Turbo cloning, behind the agent's clone worker with the TypeScript
loader (`services/agent/src/voice/chatterbox.ts`, onnxruntime-node) as the
default path. Measured on this M5, one short sentence, warm: TypeScript loads
in ~2.6 s and synthesizes at ~1.0x realtime; Rust warms to ~0.93x but its cold
load is ~14 s. Same graphs, same manifest — so Rust stays opt-in (`OL_TTS=1`)
until it wins cold too. Both are slower than the ZipVoice (sherpa-onnx) they
replaced (~0.22x): the swap bought MIT weights, and the speed cost is recorded
here rather than smoothed over.

## Roadmap

1. **Phase 0 — restore + baseline: DONE.** native/ back, built, git
   baseline, numbers above. George: open Flow once, grant Accessibility
   when asked, and confirm it types where the cursor is.
2. **Phase 1 — measure the voice worker boundary: MEASURED, parked.**
   `pnpm --filter @companion/agent bench:voice` on this M5 reports "No
   native engines installed in this Imperial Daily home" — speech runs through
   kokoro-js / onnxruntime-web in the browser, which is already native
   inference. There is no Node worker boundary to port today. Revisit only
   if a sherpa engine gets installed; then bench it first, and gate any
   Rust voice worker (`ort` crate, same models, same protocol, behind a
   flag) on `voice:regress` score and RTF at least baseline.
3. **Phase 2 — measure storage/search.** `packages/db` sits on node:sqlite
   (built into Node, zero native deps) + FTS5. Measure before touching;
   expected verdict: keep.
4. **Phase 3 — agent core (only if 1–2 justify it).** `live/` +
   `capabilities/` + `agents/` (~8.4k lines). MCP has a Rust SDK (`rmcp`);
   ACP server-side does not — that part stays TypeScript or gets a thin
   bridge. Highest cost per line, last.

## Phase 0/1 measured (2026-12-09)

Full scan + plan: `~/.opencode/plan/rust-port-100-percent-plan.md`.

**Phase 0 — frozen baseline.** Source totals 84,203 lines; Rust today
(`native/` + `scratch/gpui-orb`) 18,375 = 21.8%. Even a full server
rewrite caps at 53.9% — the web UI + Electron shell (46%) are the product
surface, not porting candidates. Suite: 2724/2725 after fixing
`services/agent/src/reminders/tools.test.ts`, whose byte-identical-prompt
assertion predated the per-turn clock (the chat prompt now legitimately
carries a fresh `clockLine()`; the test now judges byte-identity at the
same instant). Remaining failure is the pre-existing Hindi golden.
`pnpm typecheck` clean. Hotspot baselines: `speechStats` 5.71 ms,
`normalizeSpeech` 0.057 ms/chunk, voice `pcm.ts` 0.06–0.5 ms/call.

**Phase 1 — `native/ol-dsp`, wired behind a flag.** `speechStats` ported
1:1 (word counting stays in JS — `Intl.Segmenter`; Rust returns the audio
stats + `speech_secs`). Golden-output tests vs the TS original: 5/5 pass
(tolerance 1e-3). Native bench: 2.77 ms vs TS 5.71 ms. In-page bench
(Electron renderer, same signal): TS 5.65–6.63 ms vs WASM 3.01–4.35 ms;
after f32 accumulation + slice-zip loops + simd128, **~2.1x** — passes the
≥2x gate in the browser too. Wired as `speechStatsFast`
(`apps/web/src/lib/live/dspStats.ts`): NEXT_PUBLIC_ORB_DSP=1 enables it,
default off, TS fallback on any failure, word counting in JS. Module
vendored same-origin to `public/dsp/` by `copy-dsp-asset.mjs` (39 KB).
Drift guard: `packages/shared/src/speech/speechStats-goldens.json`
asserted by `addressee-golden.test.ts` on the TS side and by the crate's
golden tests on the Rust side. No napi binding — only the page calls
this function.

**Phase 2 — measured, all keep.** node:sqlite FTS5: insert 0.018 ms,
MATCH over 2,000 docs 0.081 ms. flow-store JSONL: append 0.021 ms,
read+fold 1,000 lines 0.33 ms total. Prompt assembly: `clockLine()`
0.070 ms, `buildLivePrompt([])` 0.107 ms per turn. All noise against
turn latencies of tens to hundreds of ms.

**Bloat gate.** `pnpm audit:bloat` (`scripts/audit-bloat.mjs`, warn-only):
baseline 0 orphan files, 0 unused dependencies, 77 unused value exports.
Run before merging features; a new file must be imported from a real
entry point or a test.

## GPUI (evaluated 2026-12-09)

Zed's GPU UI framework left the Zed repo today: own repo
(`zed-industries/gpui`), Apache-2.0, crates.io `gpui` 0.3.0 (pre-1.0,
breaking changes possible; Zed keeps merge rights). Two takeaways:

- **Dual-target precedent (validates our current structure).** Delta
  compiles the same Rust GPUI renderer to desktop and to WASM in a browser
  tab — the same split Imperial Daily already has (Electron window + web on
  47834), which we serve from one TypeScript codebase, the cheap correct
  answer today. The precedent matters only if the orb renderer ever moves
  to Rust+wgpu: then one Rust renderer serves both surfaces instead of
  GLSL for the browser plus a second renderer for native.
- **Verdict for the app: no dependency.** GPUI owns the window, the event
  loop, and every pixel; it has no display-capture/webview path, and the
  orb is a WebGL2 canvas fed by the browser audio graph. Adopting it means
  rewriting the renderer and losing screen share, TCC flows, tray, and
  the always-on-top Flow windows. A small standalone GPUI orb is kept as a
  native sibling showcase under `scratch/gpui-orb/` — separate from the
  app, no risk to it, sized/measured like everything else here.

## alice-harness — prompt/gate/world/scientist (2026-12-10)

`native/alice-harness`: one deterministic Rust bridge for every surface
(orb/Electron, `alice-web`, phone, coding arms, Python sidecars via CLI).

- **gate** — fake-done (no claim without a successful mutating-tool
  receipt), third-person, canned phrases, clock-announce, TTS hygiene,
  public-lane procedure + explicit tripwires. Built-in scientist set:
  13/13 pass, 3 blocked, avg gate cost ~38 µs (debug build; model turns
  cost tens–hundreds of ms, so this is noise — measured, not asserted).
- **prompt** — per-model-family profiles (fast_omni / local_gemma /
  local_reasoner / frontier / worker / inner_vision). Voice base
  ~107–122 tok before tool guidelines/notes; rules that are enforceable
  moved out of prose into the gate.
- **world** — ~250-token labeled snapshot ([camera] room ≠ [screen]
  pixels), app/URL/selection/reminders/jobs/clock.
- **scientist** — replay grading over JSONL traces + clause ablation
  suggestions (codes that never fire = delete candidates, verified on
  real traces first).
- **Bridge**: `services/agent/src/aliceHarness.ts` (`gateDraft`/
  `gateShadow`, fail-open `null`, `ALICE_HARNESS_GATE=shadow` opt-in,
  `ALICE_HARNESS_BIN` override). Shadow grading is wired at the finished
  spoken line in `live/turn-runner.ts` (fire-and-forget, default off;
  Flow path not yet covered); `ALICE_HARNESS_TRACE=<path>` appends
  scientist-compatible JSONL per graded draft for trace review.
  Enforcement still waits for that review.
- **Verify**: `cargo test` in the crate = 19 passed; TS bridge tests
  4 passed; `@companion/agent` typecheck clean. Prompt profiles carry an
  optional `skills.catalog` clause (top-3 skill hints, ≤~110 tokens) for
  surfaces that compile prompts through this harness.

## alice-actions — coding hands (2026-12-10)

`native/alice-actions`: delete (to `.alice-trash`, never unlink), move,
mkdir, allowlisted argv-only runs (cargo/pnpm/python3/git… with timeout
and output caps), and SKILL.md list/read across workspace + home skill
roots (~90 installed agent skills found, descriptions parsed). All
confinement re-checked in Rust behind the TS workspace fence and the
existing per-action approval (`confirm` lines). TS tools in
`capabilities/actions.ts` (`delete_path`, `move_path`, `make_dir`,
`run_command`, `skill_list`, `skill_read`); mutating hands are
project-session only, skills reading is everywhere, hosted profile
excludes both groups as before. Verify: crate `cargo test` 10 passed;
TS actions/registry/hosted/prompt suites green; agent typecheck clean.
Skills v2 (same day): full frontmatter parse (description block scalars,
when_to_use, allowed-tools, version), `skill_match` (field-weighted
IDF ranking; e.g. a vulnerability-hunt query ranks the hunt-* skills
top), `skill_resource` (confined bundled-file reads), TS tools for both,
and an opt-in per-turn hint (`ALICE_SKILL_MATCH=1`, top-3 names only,
fail-open, ≤800 ms) injected in `turn-runner.ts`. Verify: actions
crate 14 passed, harness crate 20 passed, TS targeted 65 passed.
Latency bench (release, median incl. spawn, n=50): gate 1.8 ms,
skill_match 3.5 ms over ~90 skills, skills_list 3.1 ms, skill_read
2.0 ms. The hint is typed-chat only — voice calls never wait on it.
Receipts (same day): every mutating op appends a hash-chained receipt
to `~/.alice-receipts.jsonl`; `alice-actions receipts` verifies the
chain (live: 6 links valid after smoke deletes). Verify: crate tests
17 passed across 8 consecutive parallel runs.

## alice-memory — stigmergic ledger, Phase 0 (2026-12-12)

`native/alice-memory` extended from the orphaned hash-chain scaffold to the
stigmergic design in `~/.opencode/plan/alice-memory-stigmergic-plan.md`:
people-pyramid rows (owner→family→friend→celebrity→public), computed
evaporation (per-rank half-lives, owner never decays), reinforcement copies,
CORRECTED/AVOID negative pheromones, distinct-agent consensus grouping,
who/where/when queries, `tick` pressure scan, char-capped `header`, fs4-locked
multi-writer append. One-way projection is the decided end state (Phase 3);
TS fallback stays for failures. This is a capability port (tamper-evident
chain, corrections, decay), not a latency one — Phase 2 storage numbers above
still say keep TS for search speed.

Verify: `cargo test` 15 passed (chain/tamper, v1-legacy verify fallback,
decay halving, owner immortality, reinforcement collapse, AVOID/CORRECTED
suppression, rank+consensus order,who/where/when, tick, header cap, %/brace
text safety, 8-thread × 25 concurrent appends = one valid 200-link chain).
Bench (`cargo run --release --example bench`, M5): append 10k rows 1,024 ms
(0.102 ms/row, incl. lock + tail read), verify 10k 11 ms, recall 11.4 ms/query
over 10k rows (full re-tokenize per query; sub-ms at realistic hundreds),
header 0.45 ms. CLI smoke: append/recall/who/header/verify all green.
Known scaling note: append re-reads the file tail under lock (O(n) bytes per
append) — fine to ~100k rows, seek-from-end when measured necessary. No TS
files changed this phase; bridge is Phase 1.

## Keep the old tech (decided)

- **Web UI + orb + WebGL** (`apps/web`): browsers render this; Rust has
  nothing to offer in the renderer. The orb face/rainbow stays as is.
- **`packages/shared`**: imported by 81 web files and 71 agent files — it is
  the browser↔server contract. A Rust port would strand the browser.
- **Electron shell**: screen share (`setDisplayMediaRequestHandler`),
  macOS permission/TCC flows, tray, always-on-top Flow windows. Tauri has
  no display capture and its macOS webview (WKWebView) changes the
  WebGL/WebGPU behaviour the camera matte depends on. Not worth breaking
  graphics that work today.
- **Voice glue** (`pcm.ts` etc.): measured above; cost is noise.
