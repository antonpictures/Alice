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
