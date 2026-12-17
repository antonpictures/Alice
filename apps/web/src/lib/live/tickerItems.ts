import type { CharacterWire } from "@companion/shared";

// One face for the dial-card ticker. Pure so it can be pinned by a test: the
// ticker shows the Cast's own names, faces and greeting lines, joined from the
// same /api/characters payload the Cast menu uses.

export interface TickerItem {
  lineId: string;
  operator: string;
  name: string;
  face?: string;
  message: string;
}

export interface TickerLine {
  id: string;
  name: string;
  operator: string;
}

export function tickerItems(cast: CharacterWire[], lines: TickerLine[] = []): TickerItem[] {
  const rows = lines.length
    ? lines
    : cast.map((c) => ({ id: c.id, name: c.name, operator: c.id }));
  // Every Cast line stays, face or not: Alice (the host) has no portrait yet,
  // and the ticker shows her initial chip rather than silently dropping her.
  return rows.map((l) => {
    const c = cast.find((x) => x.id === l.operator);
    const name = l.name?.trim() || c?.name?.trim() || l.operator;
    return {
      lineId: l.id,
      operator: l.operator,
      name,
      face: c?.portraits?.[0] ?? c?.portrait,
      message: withoutName((c?.greeting ?? "").trim(), name),
    };
  });
}

// The name is already the label beside the face; a greeting that opens with
// it ("Jensen's Girlfriend Free here. What's on your mind?") reads as the name
// twice. Strip the leading name and its "here", keep the rest. Codex is the
// odd one: his line is "Codex Altman Free" but the greeting says "Codex Altman
// here." — so an opener that is a prefix either way counts too.
function withoutName(message: string, name: string): string {
  const n = name.trim().toLowerCase();
  if (!message || !n) return message;
  let rest = message;
  if (rest.toLowerCase().startsWith(n)) {
    rest = rest.slice(name.trim().length).replace(/^\s*(?:here)?\s*[.!:;,\u2014-]*\s*/i, "");
  } else {
    const m = rest.match(/^([^.!?]{2,80}?)\s+here\b/i);
    const intro = m?.[1]?.trim().toLowerCase();
    if (!m || !intro || !(n.startsWith(intro) || intro.startsWith(n))) return message;
    rest = rest.slice(m[0].length).replace(/^\s*[.!:;,\u2014-]*\s*/, "");
  }
  rest = rest.trim();
  if (!rest) return "";
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}
