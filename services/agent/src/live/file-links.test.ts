import { describe, expect, it } from "vitest";
import { callArgsKey, fileLinkOf } from "./file-links";

describe("fileLinkOf", () => {
  it("reads the structured details.file make_document/publish_file return", () => {
    const out = fileLinkOf({
      content: [{ type: "text", text: 'Made "Latest News" (1200 bytes). Download: /api/files/0123456789abcdef0123456789abcdef — tell them it is on their screen.' }],
      details: { file: { url: "/api/files/0123456789abcdef0123456789abcdef", name: "Latest News - December 15, 2026", bytes: 1200, mime: "application/pdf" } },
    });
    expect(out).toEqual({
      url: "/api/files/0123456789abcdef0123456789abcdef",
      name: "Latest News - December 15, 2026",
      mime: "application/pdf",
      bytes: 1200,
    });
  });

  it("falls back to a link and quoted name in the text, and normalizes an absolute URL", () => {
    const out = fileLinkOf({
      content: [{ type: "text", text: 'Solved "Today\'s News Brief". Download: https://imperialdaily.com/api/files/abcdefabcdefabcdefabcdefabcdefab' }],
    });
    expect(out).toEqual({ url: "/api/files/abcdefabcdefabcdefabcdefabcdefab", name: "Today's News Brief" });
  });

  it("ignores results with no published file", () => {
    expect(fileLinkOf({ content: [{ type: "text", text: "Searched the web, 3 results." }] })).toBeNull();
    expect(fileLinkOf(null)).toBeNull();
  });
});

describe("callArgsKey", () => {
  it("matches the same arguments regardless of key order, differs when content differs", () => {
    const a = callArgsKey({ title: "News", text: "Hello", format: "pdf" });
    const b = callArgsKey({ format: "pdf", text: "Hello", title: "News" });
    const c = callArgsKey({ title: "News", text: "Other", format: "pdf" });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });
});
