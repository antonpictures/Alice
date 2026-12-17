// The document tool: a visitor asks for the day's brief as a PDF and gets a
// real one, in their own outbox, on the hosted site too (where file writing is
// walled off). The PDF builder is pure; these tests read the bytes back.
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi, afterEach, beforeEach } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "ol-doc-"));
process.env.OPENLIVE_HOME = dir;

const { buildHtml, buildPdf, wrapLine } = await import("./pdf.ts");
const { ToolSet } = await import("./dispatch.ts");
const { ASSISTANT_TOOLS } = await import("./assistant.ts");
const { fileByToken, filesDirFor, deleteOwnerFiles } = await import("@companion/db");

const tool = new ToolSet(ASSISTANT_TOOLS).list.find((t) => t.name === "make_document")!;
const ctx = (owner: string) => ({ owner, signal: new AbortController().signal, callId: "c1", context: null }) as never;
const textOf = (r: { content: { text?: string }[] }) => r.content.map((c) => c.text ?? "").join("\n");

beforeEach(() => vi.resetModules());
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

test("the PDF is a real one: header, trailer, the title and the words", () => {
  const bytes = buildPdf("Today's Brief", "The market opened higher.\n\nBitcoin held its ground.");
  const raw = new TextDecoder("latin1").decode(bytes);
  expect(raw.startsWith("%PDF-1.4")).toBe(true);
  expect(raw.trimEnd().endsWith("%%EOF")).toBe(true);
  expect(raw).toContain("/Type /Catalog");
  expect(raw).toContain("(Today's Brief) Tj");
  expect(raw).toContain("(The market opened higher.) Tj");
  expect(raw).toContain("/Count 1");
});

test("every body line is drawn inside the page below the title (no off-page Td drift)", () => {
  const raw = new TextDecoder("latin1").decode(buildPdf("Today's Brief", "# U.S. Politics\n* Judge blocks the plan.\nBitcoin held its ground."));
  expect(raw).toContain("(U.S. Politics) Tj");
  expect(raw).toContain("Judge blocks the plan.");
  // Absolute text matrices: all baselines live inside the A4 page, below the title.
  const ys = [...raw.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)].map((m) => Number(m[2]));
  expect(ys.length).toBeGreaterThanOrEqual(4); // title + heading + bullet + paragraph
  for (const y of ys) { expect(y).toBeGreaterThan(56); expect(y).toBeLessThan(842 - 56); }
  const ordered = [...raw.matchAll(/1 0 0 1 ([\d.]+) ([\d.]+) Tm\n\((.*)\) Tj/g)];
  const titleY = Number(ordered.find((m) => m[3] === "Today's Brief")![2]);
  const firstBodyY = Number(ordered.find((m) => m[3] === "U.S. Politics")![2]);
  expect(firstBodyY).toBeLessThan(titleY);
  // The old relative-Td bug never emits a second absolute Td jump.
  expect(raw).not.toContain(" Td\n");
});

test("long text becomes more pages, and the xref matches the objects", () => {
  const long = Array.from({ length: 120 }, (_, i) => `Line ${i} of the brief.`).join("\n");
  const raw = new TextDecoder("latin1").decode(buildPdf("Brief", long));
  const count = Number(/\/Count (\d+)/.exec(raw)![1]);
  expect(count).toBeGreaterThan(1);
  // Every object the xref lists exists, and startxref points at the xref table.
  const startxref = Number(/startxref\n(\d+)/.exec(raw)![1]);
  expect(raw.slice(startxref, startxref + 4)).toBe("xref");
  for (const m of raw.matchAll(/^(\d{10}) 00000 n $/gm)) {
    const at = Number(m[1]);
    expect(raw.slice(at)).toMatch(/^\d+ 0 obj\n/);
  }
});

test("delimiters and typography never break the document", () => {
  const raw = new TextDecoder("latin1").decode(buildPdf("A (test) \\ brief", "Café — “quoted” … 50%"));
  expect(raw).toContain("(A \\(test\\) \\\\ brief) Tj");
  expect(raw).toContain("(Caf? - \"quoted\" ... 50%) Tj");
});

test("wrapLine keeps every word and never exceeds the width", () => {
  const words = "one two three four five six seven eight nine ten".split(" ");
  const lines = wrapLine(words.join(" "), 12);
  expect(lines.join(" ").split(/\s+/)).toEqual(words);
  for (const l of lines) expect(l.length).toBeLessThanOrEqual(12);
  expect(wrapLine("supercalifragilistic", 8).join("")).toBe("supercalifragilistic");
});

test("HTML output is escaped and printable", () => {
  const html = buildHtml("A & B", "<script>alert(1)</script>");
  expect(html).toContain("<title>A &amp; B</title>");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>alert");
});

test("make_document lands a PDF in the caller's outbox with an owner-bound token", async () => {
  const r = await tool.execute!({ title: "Today's Brief", text: "The market opened higher." }, ctx("anon-x"));
  const text = textOf(r as never);
  const m = text.match(/\/api\/files\/([0-9a-f]{32})/);
  expect(m).toBeTruthy();
  expect(text).not.toContain(filesDirFor("anon-x")); // no server paths leak
  const row = fileByToken(m![1]!)!;
  expect(row).toMatchObject({ owner: "anon-x", name: "today-s-brief.pdf", mime: "application/pdf" });
  expect(row.path.startsWith(filesDirFor("anon-x"))).toBe(true);
  expect(existsSync(row.path)).toBe(true);
  expect(readFileSync(row.path).subarray(0, 8).toString()).toBe("%PDF-1.4");
  expect(existsSync(join(filesDirFor("anon-y"), "today-s-brief.pdf"))).toBe(false);
  deleteOwnerFiles("anon-x");
});

test("an empty document is refused, and md is honoured", async () => {
  const empty = await tool.execute!({ title: "Nothing", text: "   " }, ctx("anon-x"));
  expect(textOf(empty as never)).toMatch(/nothing to write/i);
  const md = await tool.execute!({ title: "Notes", text: "one\ntwo", format: "md" }, ctx("anon-x"));
  const m = textOf(md as never).match(/\/api\/files\/([0-9a-f]{32})/);
  expect(fileByToken(m![1]!)!.mime).toBe("text/markdown");
  deleteOwnerFiles("anon-x");
});
