# Rust port — one by one, measured

Status: Phase 0 done (2026-12-09). Rule for every step: build it in Rust,
prove it with the existing tests + a benchmark, ship behind a flag with the
TypeScript path still there. If a step can't beat the old tech, we keep the
old tech. George tests each step in the real app and reports.

## Already Rust (working)

| Piece | What it does | Build |
|---|---|---|
| `native/ol-input` (napi addon) | Flow/Dictate hotkeys, text insertion at cursor, accessibility reads, OCR, screenshot, pointer/keyboard | `pnpm native:build` |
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

## Roadmap

1. **Phase 0 — restore + baseline: DONE.** native/ back, built, git
   baseline, numbers above. George: open Flow once, grant Accessibility
   when asked, dictate a sentence into another app.
2. **Phase 1 — measure the voice worker boundary: MEASURED, parked.**
   `pnpm --filter @openlive/agent bench:voice` on this M5 reports "No
   native engines installed in this OpenLive home" — speech runs through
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

**Phase 1 — `native/ol-dsp` proof crate.** `speechStats` ported 1:1
(word counting stays in JS — `Intl.Segmenter`; Rust returns the audio
stats + `speech_secs`). Golden-output tests vs the TS original: 5/5 pass
(tolerance 1e-3). Bench, same 8 s signal, this M5: **Rust 2.77 ms vs
TS 5.71 ms = 2.06x** — passes the ≥2x gate natively. Compiles for
`wasm32-unknown-unknown`. **Not wired into the app yet:** the gate that
matters is the in-browser WASM number (WASM typically runs slower than
native), measured before any flag lands. No napi binding — only the page
calls this function.

## GPUI (evaluated 2026-12-09)

Zed's GPU UI framework left the Zed repo today: own repo
(`zed-industries/gpui`), Apache-2.0, crates.io `gpui` 0.3.0 (pre-1.0,
breaking changes possible; Zed keeps merge rights). Two takeaways:

- **Dual-target precedent (validates our current structure).** Delta
  compiles the same Rust GPUI renderer to desktop and to WASM in a browser
  tab — the same split OpenLive already has (Electron window + web on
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
