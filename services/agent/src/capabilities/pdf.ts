// A tiny PDF writer for documents the companion hands over: today's brief as a
// PDF, notes, a list. Pure and dependency-free — one page size, two fonts, word
// wrap, as many pages as the text needs. It exists so a visitor on the website
// (where file writing is walled off) can still ask for a PDF and get a real one:
// the tool writes into their own outbox, never the host's tree.

const PAGE_W = 595;           // A4 points
const PAGE_H = 842;
const MARGIN = 56;
const TITLE_SIZE = 18;
const BODY_SIZE = 11;
const LEADING = 15;
const WIDTH = PAGE_W - MARGIN * 2;
/** Helvetica averages about half an em per glyph, so this fits WIDTH at BODY_SIZE. */
const WRAP = Math.floor(WIDTH / (BODY_SIZE * 0.5));

/** WinAnsi-safe text: escape the three PDF delimiters and fold typography to
 *  ASCII. Anything outside 32..126 becomes "?" — never a broken document. */
function pdfText(s: string): string {
  const folded = s
    .replace(/[\u2018\u2019\u201a\u2032]/g, "'")
    .replace(/[\u201c\u201d\u201e\u2033]/g, '"')
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2026]/g, "...")
    .replace(/[\u00a0\u202f\u2007]/g, " ")
    .replace(/[\u00b7\u2022]/g, "*");
  let out = "";
  for (const ch of folded) {
    const code = ch.codePointAt(0) ?? 63;
    if (code === 9) { out += "    "; continue; }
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

/** A document as PDF bytes: a bold title on page one, the body wrapped, one
 *  blank line per blank line in the source. */
export function buildPdf(title: string, body: string): Uint8Array {
  const t = pdfText(title.trim() || "Document");
  const lines: string[] = [];
  for (const raw of body.replace(/\r\n?/g, "\n").split("\n")) lines.push(...wrapLine(raw));
  // Page one loses one body line to the title and its gap.
  const perPage = Math.floor((PAGE_H - MARGIN * 2) / LEADING);
  const firstPage = perPage - 2;
  const pages: string[][] = [];
  if (lines.length <= firstPage) pages.push(lines);
  else {
    pages.push(lines.slice(0, firstPage));
    for (let i = firstPage; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  }

  const streamFor = (page: string[], first: boolean) => {
    const parts = ["BT"];
    let y = PAGE_H - MARGIN;
    if (first) {
      parts.push(`/F1 ${TITLE_SIZE} Tf`, `${MARGIN} ${y} Td`, `(${t}) Tj`);
      y -= LEADING * 2;
      parts.push(`/F2 ${BODY_SIZE} Tf`, `${MARGIN} ${y} Td`);
    } else {
      parts.push(`/F2 ${BODY_SIZE} Tf`, `${MARGIN} ${y} Td`);
    }
    page.forEach((line, i) => {
      if (i) parts.push(`0 -${LEADING} Td`);
      parts.push(`(${pdfText(line)}) Tj`);
    });
    parts.push("ET");
    return parts.join("\n");
  };

  // Object numbers: 1 catalog, 2 pages, 3 title font, 4 body font, then a page
  // and its stream per page.
  const objects: string[] = [];
  const kids: string[] = [];
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";
  objects[4] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  let next = 5;
  pages.forEach((page, i) => {
    const pageNo = next++;
    const streamNo = next++;
    kids.push(`${pageNo} 0 R`);
    objects[pageNo] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamNo} 0 R >>`;
    const stream = streamFor(page, i === 0);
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
