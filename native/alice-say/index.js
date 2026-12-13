"use strict";
// Loads the compiled addon. Node only dlopens files named `.node`, so
// scripts/build.cjs stages the cargo artifact under this name. The agent's
// TS wrappers catch a missing addon and fall back to the TypeScript guards,
// so a checkout that never ran `pnpm native:build` still answers.
const fs = require("node:fs");
const path = require("node:path");

const candidates = [
  process.env.ALICE_SAY_BINARY,
  path.join(__dirname, `alice-say.${process.platform}-${process.arch}.node`),
].filter(Boolean);

const found = candidates.find((candidate) => fs.existsSync(candidate));
if (!found) {
  throw new Error(
    `alice-say native addon not built. Run \`pnpm native:build\` from the repo root. Looked in:\n  ${candidates.join("\n  ")}`,
  );
}

module.exports = require(found);
