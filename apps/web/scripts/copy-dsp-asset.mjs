// Copy the ol-dsp WASM module into public/dsp/ so the page can load it
// same-origin (no CDN, no bundler plugin). Runs before dev and build,
// mirroring copy-voice-assets.mjs. public/dsp is gitignored (binaries
// stay out of the repo; the version tracks native/ol-dsp).
import { copyFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..", "..", "native", "ol-dsp", "target", "wasm32-unknown-unknown", "release", "ol_dsp.wasm");
if (!existsSync(src)) {
  console.warn(`[copy-dsp-asset] ${src} missing — build it first, in native/ol-dsp: RUSTFLAGS="-C target-feature=+simd128" cargo build --release --target wasm32-unknown-unknown. The page falls back to the TS speechStats.`);
  process.exit(0);
}
const out = join(here, "..", "public", "dsp");
mkdirSync(out, { recursive: true });
copyFileSync(src, join(out, "ol_dsp.wasm"));
console.log("[copy-dsp-asset] ol_dsp.wasm -> public/dsp/");
