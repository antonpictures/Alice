# gpui-orb (scratch prototype)

A native Rust sibling of the OpenLive web orb, built with
[GPUI](https://gpui.rs) 0.3.0 (Apache-2.0) — the Zed framework that got
its own repository on 2026-12-09. This is a showcase/measurement crate,
**not** part of the app: the app keeps its WebGL orb, Electron shell,
screen share and TCC flows (see `docs/RUST_PORT.md`).

Run: `cargo run --release` (from this folder). A 340x340 transparent
floating window shows the orb: hue-cycling fill, hazel eyes that follow
the mouse, blinking, an eye-contact cycle (avert while "speaking",
glance back every ~3.2 s), a mouth that opens while speaking, and a hum
("mm-hmm") with mouth movement when you click.

## What maps to what

| Web orb (`apps/web`) | Here |
|---|---|
| `waveOrb.ts` WebGL rainbow shader | solid HSL fill (`hue_rgb`) |
| `orbFace.ts` canvas face | GPUI divs (eyes/iris/pupil, mouth cavity/teeth/tongue) |
| audio level from browser graph | simulated envelope in `face.rs` (pure, unit-tested) |
| Electron always-on-top Flow windows | `WindowKind::Floating` + transparent background |

The production bridge (if this ever graduates) is one small protocol:
the local agent streams `{level, speaking}` and `FaceState` consumes it
instead of the simulator. The dual-target point from Delta applies in
reverse here: the same Rust face logic could compile to WASM for the
browser tab later.

Measured receipts (M5, 2026-12-09): `cargo test` 6/6 passed;
`cargo build --release` binary = **7.2 MB** (vs the Electron app's
hundreds of MB); live launch smoke test ran 5 s with no stderr output
and closed cleanly.
