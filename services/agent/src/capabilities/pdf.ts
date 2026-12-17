// A tiny PDF writer for documents the companion hands over: today's brief as a
// PDF, notes, a list. Pure and dependency-free — one page size, two fonts, word
// wrap, as many pages as the text needs. It exists so a visitor on the website
// (where file writing is walled off) can still ask for a PDF and get a real one:
// the tool writes into their own outbox, never the host's tree.

const PAGE_W = 595;           // A4 points
const PAGE_H = 842;
const MARGIN = 56;
const TITLE_SIZE = 20;
const TITLE_LEADING = 26;
const HEADING_SIZE = 13;
const HEADING_LEADING = 19;
const BODY_SIZE = 11;
const LEADING = 15;
const PARAGRAPH_GAP = 6;
const BULLET_INDENT = 14;
const WIDTH = PAGE_W - MARGIN * 2;
/** Helvetica averages about half an em per glyph, so this fits WIDTH at BODY_SIZE. */
const WRAP = Math.floor(WIDTH / (BODY_SIZE * 0.5));
const TITLE_WRAP = Math.floor(WIDTH / (TITLE_SIZE * 0.55));
const HEADING_WRAP = Math.floor(WIDTH / (HEADING_SIZE * 0.52));

/** WinAnsi-safe text: escape the three PDF delimiters and fold typography to
 *  ASCII. Anything outside 32..126 becomes "?" — never a broken document. */
function pdfText(s: string): string {
  const folded = s
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2026]/g, "...")
    .replace(/[\u00a0\u202f\u2007]/g, " ")
    .replace(/[\u00b7]/g, "*");
  let out = "";
  for (const ch of folded) {
    const code = ch.codePointAt(0) ?? 63;
    if (code === 9) { out += "    "; continue; }
    // WinAnsiEncoding bullet (0x95): a proper list dot in every PDF reader.
    if (code === 0x2022) { out += "\\225"; continue; }
    out += (code === 40 || code === 41 || code === 92) ? `\\${ch}` : code >= 32 && code <= 126 ? ch : "?";
  }
  return out;
}

/** Greedy word wrap; a word longer than the line is cut rather than lost. */
export function wrapLine(line: string, width = WRAP): string[] {
  const words = line.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = "";
  for (const word of words) {
    const parts: string[] = [];
    let w = word;
    while (w.length > width) { parts.push(w.slice(0, width)); w = w.slice(width); }
    parts.push(w);
    for (const part of parts) {
      if (!cur) cur = part;
      else if (cur.length + 1 + part.length <= width) cur += ` ${part}`;
      else { out.push(cur); cur = part; }
    }
  }
  if (cur) out.push(cur);
  return out.length ? out : [""];
}

/** One laid-out line: its text, font, size, left edge, flow leading and gap
 *  from the line above. */
type FlowLine = { text: string; font: "F1" | "F2"; size: number; x: number; leading: number; gapBefore: number };

/** Turn the body into styled lines: markdown headings and bold labels become
 *  bold section lines, list markers become hanging-indent bullets, blank
 *  lines become paragraph gaps. Pure. */
function flowLines(body: string): FlowLine[] {
  const out: FlowLine[] = [];
  let gap = 0;
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed) { gap = Math.max(gap, PARAGRAPH_GAP); continue; }
    let text = trimmed;
    let heading = false;
    const atx = /^#{1,6}\s+(.+)$/.exec(text);
    const bold = /^\*\*([^*]+)\*\*:?$/.exec(text);
    const label = /^([A-Z][A-Za-z0-9 &/'’\-]{1,40}):$/.exec(text);
    if (atx) { text = atx[1]!; heading = true; }
    else if (bold && text.length <= 100) { text = bold[1]!; heading = true; }
    else if (label) { text = label[1]!; heading = true; }
    const bullet = /^(?:[*\-•·])\s+(.+)$/.exec(text);
    if (heading) {
      for (const w of wrapLine(text.replace(/\*\*/g, ""), HEADING_WRAP)) {
        out.push({ text: w, font: "F1", size: HEADING_SIZE, x: MARGIN, leading: HEADING_LEADING, gapBefore: gap });
        gap = 0;
      }
      gap = Math.max(gap, 3);
    } else if (bullet) {
      const lines = wrapLine(bullet[1]!.replace(/\*\*/g, ""), WRAP - 2);
      lines.forEach((w, i) => {
        out.push({
          text: i === 0 ? `• ${w}` : w, font: "F2", size: BODY_SIZE,
          x: i === 0 ? MARGIN : MARGIN + BULLET_INDENT, leading: LEADING, gapBefore: i === 0 ? gap : 0,
        });
        if (i === 0) gap = 0;
      });
      gap = Math.max(gap, 2);
    } else {
      for (const w of wrapLine(text.replace(/\*\*/g, ""), WRAP)) {
        out.push({ text: w, font: "F2", size: BODY_SIZE, x: MARGIN, leading: LEADING, gapBefore: gap });
        gap = 0;
      }
    }
  }
  return out;
}

/** A document as PDF bytes: a centered bold title on page one, styled section
 *  headings and bullets, paragraphs wrapped across A4 pages. */
export function buildPdf(title: string, body: string): Uint8Array {
  type Draw = { font: "F1" | "F2"; size: number; x: number; y: number; text: string };
  const pages: Draw[][] = [];
  let page: Draw[] = [];
  let cursorY = PAGE_H - MARGIN;
  const newPage = () => { if (page.length) pages.push(page); page = []; cursorY = PAGE_H - MARGIN; };
  const add = (font: "F1" | "F2", size: number, x: number, text: string, leading: number, gapBefore = 0) => {
    if (cursorY - gapBefore - leading < MARGIN) { newPage(); gapBefore = 0; }
    cursorY -= gapBefore;
    page.push({ font, size, x, y: cursorY - size, text });
    cursorY -= leading;
  };

  // Title wraps and centers on the first page.
  const titleText = (title.trim() || "Document").replace(/\s+/g, " ");
  for (const line of wrapLine(titleText, TITLE_WRAP)) {
    const estWidth = Math.min(WIDTH, line.length * TITLE_SIZE * 0.54);
    add("F1", TITLE_SIZE, MARGIN + Math.max(0, (WIDTH - estWidth) / 2), line, TITLE_LEADING);
  }
  cursorY -= 12; // breathing room under the title
  for (const fl of flowLines(body)) add(fl.font, fl.size, fl.x, fl.text, fl.leading, fl.gapBefore);
  if (page.length || !pages.length) pages.push(page);

  // Absolute text matrix per line: no cumulative `Td` can walk text off-page.
  const streamFor = (draws: Draw[]) => {
    const parts = ["BT"];
    let font = "";
    for (const d of draws) {
      const next = `/${d.font} ${d.size} Tf`;
      if (next !== font) { parts.push(next); font = next; }
      parts.push(`1 0 0 1 ${d.x.toFixed(1)} ${d.y.toFixed(1)} Tm`, `(${pdfText(d.text)}) Tj`);
    }
    parts.push("ET");
    return parts.join("\n");
  };

  // Object numbers: 1 catalog, 2 pages, 3 bold font, 4 body font, then a page
  // and its stream per page.
  const objects: string[] = [];
  const kids: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  let next = 5;
  pages.forEach((draws) => {
    const pageNo = next++;
    const streamNo = next++;
    kids.push(`${pageNo} 0 R`);
    objects[pageNo] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamNo} 0 R >>`;
    const stream = streamFor(draws);
    objects[streamNo] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${pages.length} >>`;

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    offsets[n] = out.length;
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xrefAt = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let n = 1; n < objects.length; n++) out += `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

/** A printable HTML document, for anyone who prefers that to a PDF. */
export function buildHtml(title: string, body: string): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const paragraphs = body.replace(/\r\n?/g, "\n").split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("\n");
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font:16px/1.55 -apple-system,Segoe UI,sans-serif;max-width:44rem;margin:3rem auto;padding:0 1.2rem;color:#111}h1{font-size:1.6rem;margin-bottom:1.2rem}@media print{body{margin:0}}</style></head><body><h1>${esc(title)}</h1>${paragraphs}</body></html>`;
}
