# Skill: measured Rust ports

Use before moving anything to Rust. The roadmap, baseline numbers, and
the "keep the old tech" decisions live in `docs/RUST_PORT.md` — read it
first; this skill is the checklist, not a replacement.

The rule, verbatim from the roadmap: build it in Rust, prove it with the
existing tests + a benchmark, ship behind a flag with the TypeScript path
still there. If a step can't beat the old tech, keep the old tech.

- Phase 0 (restore `native/`, baseline) is done. Phase 1 (voice worker)
  is measured and parked: speech runs via kokoro-js in the browser, so
  there is no Node worker boundary to port today. Phase 2 (storage) is
  measure-first; expected verdict keep. Phase 3 (agent core) last, only
  if 1–2 justify it.
- Punched already, with reasons in the doc: Tauri/Electron-shell port,
  `packages/shared` port, full rewrite. GPUI (evaluated 2026-12-09) is
  not an app dependency — see the GPUI section of `RUST_PORT.md`; the
  `scratch/gpui-orb/` crate is a showcase sibling, not a migration path.
- `cargo clean` per crate reclaims ~1.9 GB of build junk; the built
  `.node` addon and helper app in `native/` are the artifacts to keep.
- Verify per step: existing test suite green (`pnpm test`, minus the one
  known pre-existing Hindi golden failure), `cargo test` in the crate,
  and a number recorded in `docs/RUST_PORT.md`. George tests each step
  in the real app and reports.
