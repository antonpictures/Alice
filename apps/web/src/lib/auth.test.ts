import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claimOrAllow, ownerEmail } from "./auth";

let home: string;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "alice-auth-"));
  process.env.OPENLIVE_HOME = home;
  delete process.env.ALICE_ALLOWED_EMAILS;
  delete process.env.ALICE_AUTH_DIR;
});
afterEach(() => {
  delete process.env.OPENLIVE_HOME;
  delete process.env.ALICE_ALLOWED_EMAILS;
  rmSync(home, { recursive: true, force: true });
});

describe("who may sign in", () => {
  it("first verified sign-in claims the owner slot; only that email after", () => {
    expect(claimOrAllow("Owner@Example.com")).toBe(true);
    expect(ownerEmail()).toBe("owner@example.com");
    expect(claimOrAllow("owner@example.com")).toBe(true);
    expect(claimOrAllow("stranger@example.com")).toBe(false);
  });

  it("an env allow-list wins over the owner slot, and claims nothing", () => {
    process.env.ALICE_ALLOWED_EMAILS = "a@example.com, b@example.com";
    expect(claimOrAllow("b@example.com")).toBe(true);
    expect(claimOrAllow("owner@example.com")).toBe(false);
    expect(ownerEmail()).toBeNull();
  });
});
