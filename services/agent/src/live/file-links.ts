// A downloadable file a tool produced for the caller. Pure: one shared shape
// for every tool, every character and every inference line (built-in provider
// loop and MCP/ACP agents alike), unit-tested without a socket.

export interface DeliveredFile {
  url: string;
  name: string;
  mime?: string;
  bytes?: number;
}

type ToolOut = {
  content?: readonly { type: string; text?: string }[];
  details?: unknown;
};

const FILE_PATH = /\/api\/files\/[0-9a-f]{32}/;
const FILE_NAME = /"([^"\n]{1,160})"|'([^'\n]{1,160})'|([A-Za-z0-9][\w\-. ]{1,159}\.(?:pdf|md|html|txt|json|csv|png|jpe?g))/i;

/** Find the published file a tool result carries: `details.file` first
 *  (make_document / publish_file), then a `/api/files/<token>` anywhere in the
 *  text. Null when the result delivered no downloadable file. */
export function fileLinkOf(out: ToolOut | null | undefined): DeliveredFile | null {
  if (!out) return null;
  const details = (out.details && typeof out.details === "object" ? out.details : {}) as { file?: Record<string, unknown> };
  const d = details.file && typeof details.file === "object" ? details.file : undefined;
  const text = (out.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n");
  const fromDetails = typeof d?.url === "string" ? d.url.match(FILE_PATH)?.[0] : undefined;
  const url = fromDetails ?? text.match(FILE_PATH)?.[0];
  if (!url) return null;
  const detailName = typeof d?.name === "string" ? d.name.trim() : "";
  const textName = text.match(FILE_NAME);
  const name = detailName || textName?.[1] || textName?.[2] || textName?.[3] || "file";
  const mime = typeof d?.mime === "string" && d.mime.trim() ? d.mime.trim() : undefined;
  const bytes = typeof d?.bytes === "number" && Number.isFinite(d.bytes) ? d.bytes : undefined;
  return { url, name, ...(mime && { mime }), ...(bytes !== undefined && { bytes }) };
}

/** The tools that hand the caller a file — retried identical calls in one
 *  turn must not create duplicate deliverables. */
export const FILE_TOOLS = new Set(["make_document", "publish_file"]);

/** Stable JSON key for a tool call's arguments (object key order ignored), so
 *  an identical retry within a turn hits the turn's cache. */
export function callArgsKey(args: unknown): string {
  const norm = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(norm);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])]));
    }
    return v;
  };
  try { return JSON.stringify(norm(args)); } catch { return String(args); }
}
