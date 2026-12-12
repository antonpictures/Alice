// Saving a file while Alice repairs her own body must not tear down the live
// session: `tsx watch` restarts the whole server, which closes every socket,
// disposes every bound agent ( SIGTERM / exit 143 ) and drops screenOn so
// `look` goes blind mid-turn. The dev stack runs the plain server; watching is
// an explicit opt-in for a human working on the live tree.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
  scripts: Record<string, string>;
};

describe("agent dev script", () => {
  it("does not watch the tree the body edits", () => {
    expect(pkg.scripts.dev).toBe("tsx src/server.ts");
    expect(pkg.scripts["dev:watch"]).toContain("tsx watch");
  });
});
