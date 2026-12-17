"use strict";
// Loads the compiled addon. Node only dlopens files named `.node`, so
// scripts/build.cjs stages the cargo artifact under this name. The clone
// worker catches a missing addon and speaks through its TypeScript loader
// instead, so a checkout that never ran `pnpm native:build` still clones.
const fs = require("node:fs");
const path = require("node:path");

const candidates = [
  process.env.OL_TTS_BINARY,
  path.join(__dirname, `ol-tts.${process.platform}-${process.arch}.node`),
].filter(Boolean);

const found = candidates.find((candidate) => fs.existsSync(candidate));
if (!found) {
  throw new Error(
    `ol-tts native addon not built. Run \`pnpm native:build\` from the repo root. Looked in:\n  ${candidates.join("\n  ")}`,
  );
}

module.exports = require(found);
