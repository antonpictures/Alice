// Bloat audit (warn-only, exit 0): finds files nothing imports, exports
// nothing references, and declared dependencies nothing imports. Run it
// before merging a feature: every new file must be reachable from a real
// entry point or a test. Baseline at introduction (2026-12-09): 3
// orphan-named files (all wired to scripts), 0 unused deps.
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, resolve, relative, basename } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKIP = new Set(["node_modules", ".next", "target", ".git", "dist", "build"]);
const SRC_EXT = [".ts", ".tsx", ".cjs", ".mjs", ".js"];
const ENTRY = new Set([
  "page", "layout", "route", "loading", "error", "not-found", "proxy",
  "instrumentation", "middleware", "main", "index",
]);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (SRC_EXT.some((e) => name.endsWith(e))) out.push(p);
  }
  return out;
}

const roots = [
  "apps/web/src", "apps/desktop", "services/agent/src",
  ...["db", "flow-store", "harness", "shared"].map((p) => `packages/${p}/src`),
  ...readdirSync(join(root, "tools")).map((t) => `tools/${t}/src`),
].filter((r) => existsSync(join(root, r)));

const files = roots.flatMap((r) => walk(join(root, r)));
const text = new Map(files.map((f) => [f, readFileSync(f, "utf8")]));
const isTest = (f) => /\.test\.|\.selfcheck\.|__tests__/.test(f);

// --- import graph ---------------------------------------------------------
const PKG_SRC = {
  "@companion/shared": "packages/shared/src",
  "@companion/db": "packages/db/src",
  "@companion/flow-store": "packages/flow-store/src",
  "@companion/harness": "packages/harness/src",
};
function resolveImport(fromFile, spec) {
  let base = null;
  if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec);
  else if (spec.startsWith("@/")) base = join(root, "apps/web/src", spec.slice(2));
  else {
    for (const [pkg, dir] of Object.entries(PKG_SRC)) {
      if (spec === pkg) { base = join(root, dir, "index"); break; }
      if (spec.startsWith(pkg + "/")) { base = join(root, dir, spec.slice(pkg.length + 1)); break; }
    }
    if (!base) return null;
  }
  for (const cand of [base, base + ".ts", base + ".tsx", base + ".js", base + ".cjs", join(base, "index.ts"), join(base, "index.tsx")]) {
    if (existsSync(cand) && statSync(cand).isFile()) return cand;
  }
  return null;
}

const imported = new Set();
const importRe = /(?:from\s+|require\(|import\s*\(|import\s+)["']([^"']+)["']/g;
for (const f of files) {
  for (const m of text.get(f).matchAll(importRe)) {
    const t = resolveImport(f, m[1]);
    if (t) imported.add(t);
  }
}

// Basename mentioned anywhere counts as referenced (workers, scripts, configs).
const allText = [...text.values()].join("\n");
const orphans = files.filter((f) => {
  if (isTest(f) || imported.has(f)) return false;
  const stem = basename(f).replace(/\.[^.]+$/, "");
  if (ENTRY.has(stem)) return false;
  if (f.includes("/scripts/")) return false; // run directly by package.json
  if (basename(f).startsWith("run")) return false; // tool CLIs (tsx src/run*.ts)
  return !allText.includes(stem);
});

// --- unused exports -------------------------------------------------------
// Value exports only: unused exported *types* are erased at compile time
// and cost nothing; an unused exported function/const is dead weight.
// Next.js calls these by convention; they are entry points, not dead exports.
const NEXT_CONVENTIONS = new Set(["metadata", "generateMetadata", "generateStaticParams", "generateViewport", "viewport", "default"]);
const exportRe = /^export\s+(?:declare\s+)?(const|function|class|enum|let|var)\s+([A-Za-z_$][\w$]*)/gm;
const unusedExports = [];
for (const f of files) {
  if (isTest(f)) continue;
  for (const m of text.get(f).matchAll(exportRe)) {
    const name = m[2];
    if (NEXT_CONVENTIONS.has(name)) continue;
    const word = new RegExp(`\\b${name}\\b`, "g");
    let elsewhere = 0;
    for (const [other, t] of text) {
      if (other === f) continue;
      word.lastIndex = 0;
      if (word.test(t)) { elsewhere++; break; }
    }
    if (!elsewhere) unusedExports.push(`${relative(root, f)}: ${name}`);
  }
}

// --- unused deps ----------------------------------------------------------
const unusedDeps = [];
for (const rel of ["apps/web", "apps/desktop", "services/agent", "packages/db", "packages/flow-store", "packages/harness", "packages/shared", ...readdirSync(join(root, "tools")).map((t) => `tools/${t}`)]) {
  const pj = join(root, rel, "package.json");
  if (!existsSync(pj)) continue;
  const deps = { ...JSON.parse(readFileSync(pj, "utf8")).dependencies };
  const hay = files.filter((f) => f.startsWith(join(root, rel) + "/")).map((f) => text.get(f)).join("\n");
  for (const dep of Object.keys(deps)) {
    if (dep.startsWith("@companion/") || dep.startsWith("@types/") || dep === "typescript") continue;
    const stem = dep.startsWith("@") ? dep.split("/")[1] : dep;
    if (!hay.includes(dep) && !hay.includes(stem)) unusedDeps.push(`${rel}: ${dep}`);
  }
}

const show = (title, list) => {
  console.log(`\n== ${title} (${list.length}) ==`);
  for (const x of list.slice(0, 30)) console.log("  " + x);
  if (list.length > 30) console.log(`  ... and ${list.length - 30} more`);
};
show("orphan files (nothing imports them)", orphans.map((f) => relative(root, f)));
show("unused exports", unusedExports);
show("unused dependencies", unusedDeps);
console.log(`\nscanned ${files.length} files. Warn-only: fix or whitelist with a comment in this script.`);
