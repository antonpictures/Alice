import { describe, expect, it } from "vitest";
import { irreversibleShell } from "./risk.js";

describe("what cannot be taken back", () => {
  it("names destructive shell commands", () => {
    for (const command of [
      "rm -rf build",
      "sudo rm -r /tmp/x",
      "rm --recursive old",
      "git push origin main --force",
      "git reset --hard HEAD~1",
      "mkfs.ext4 /dev/sda1",
      "dd if=/dev/zero of=/dev/disk2",
      "shutdown -h now",
      "psql -c 'DROP TABLE users'",
      "del /s /q C:\\tmp",
    ]) expect(irreversibleShell(command), command).toBeTruthy();
  });

  it("leaves ordinary commands alone", () => {
    for (const command of [
      "ls -la",
      "rm notes.txt",
      "git push origin main",
      "git status",
      "pnpm test",
      "cargo build --release",
      "echo hello > out.txt",
    ]) expect(irreversibleShell(command), command).toBeNull();
  });

  it("quotes the command back, bounded, so the question names the act", () => {
    const why = irreversibleShell(`rm -rf ${"x".repeat(400)}`)!;
    expect(why).toMatch(/^delete files for good by running: rm -rf/);
    expect(why.length).toBeLessThan(170);
  });
});
