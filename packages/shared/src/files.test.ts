import { describe, expect, it } from "vitest";
import { folderOf } from "./files";

describe("the folder a stored file sits in", () => {
  const root = "/data/files/anon";

  it("is empty at the root, and the folders below it otherwise", () => {
    expect(folderOf(root, `${root}/token-brief.pdf`)).toBe("");
    expect(folderOf(root, `${root}/january/token-brief.pdf`)).toBe("january");
    expect(folderOf(root, `${root}/january/reports/b.pdf`)).toBe("january/reports");
    // Windows separators read the same way.
    expect(folderOf("C:\\data\\files\\anon", "C:\\data\\files\\anon\\january\\x.pdf")).toBe("january");
  });

  it("is empty for a path outside the folder, never a way up", () => {
    expect(folderOf(root, `${root}/../other/x.pdf`)).toBe("");
    expect(folderOf(root, `${root}-other/x.pdf`)).toBe("");
    expect(folderOf(root, "/elsewhere/x.pdf")).toBe("");
    expect(folderOf(root, root)).toBe("");
    expect(folderOf("", "/x.pdf")).toBe("");
  });
});
