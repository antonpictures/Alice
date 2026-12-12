// Full-text search over every chat, on disk. The brain never keeps old turns in
// RAM (LiveTurnRunner caps them at 30), but SQLite has all of them — this is the
// read path that makes "did I ever mention X?" answerable from evidence.
import { getDb, scrubDeleted, withBusyRetry } from "./sqlite";
import type { MessageBlock, MessageRole } from "@companion/shared";

export interface SearchHit {
  seq: number;
  chatId: string;
  role: MessageRole;
  createdAt: string;
  text: string;
}

let ready = false;
let fts = true; // false when this SQLite build has no FTS5: fall back to LIKE.

const words = (text: string): string[] => text.match(/[\p{L}\p{N}_]+/gu) ?? [];

const plainText = (content: string): string => {
  try {
    return (JSON.parse(content) as MessageBlock[])
      .filter((b) => b.type === "text")
      .map((b) => String((b as { text?: string }).text ?? ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  } catch { return ""; }
};

function ensureIndex(): void {
  if (ready) return;
  ready = true;
  const db = getDb();
  try {
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(text, chat_id UNINDEXED, role UNINDEXED, created_at UNINDEXED, tokenize = 'unicode61')`);
  } catch {
    fts = false;
    return;
  }
  // Standalone FTS, synced, not appended-to: anything orphaned or missing is
  // fixed in one pass. A few hundred rows make this cheap even after a long gap.
  try {
    withBusyRetry(() => {
      // A chat deleted while the app was closed leaves rows with no message.
      db.exec("DELETE FROM message_fts WHERE rowid NOT IN (SELECT seq FROM messages)");
      const rows = db.prepare(
        "SELECT seq, chat_id, role, content, created_at FROM messages WHERE seq NOT IN (SELECT rowid FROM message_fts)",
      ).all() as unknown as { seq: number; chat_id: string; role: MessageRole; content: string; created_at: string }[];
      const put = db.prepare("INSERT OR REPLACE INTO message_fts(rowid, text, chat_id, role, created_at) VALUES (?, ?, ?, ?, ?)");
      for (const r of rows) {
        const text = plainText(r.content);
        if (text) put.run(r.seq, text, r.chat_id, r.role, r.created_at);
      }
    });
  } catch { fts = false; }
}

/** A conversation deleted takes its searchable words with it, immediately. */
export function purgeChatIndex(chatId: string): void {
  if (!chatId) return;
  const db = getDb();
  try { withBusyRetry(() => db.prepare("DELETE FROM message_fts WHERE chat_id = ?").run(chatId)); } catch { /* no table yet */ }
}

/** Called right after a message lands so search is current on the next turn. */
export function indexMessage(seq: number, chatId: string, role: MessageRole, content: string, createdAt: string): void {
  if (!fts) return;
  const db = getDb();
  try {
    withBusyRetry(() => {
      const text = plainText(content);
      if (!text) return;
      db.prepare("DELETE FROM message_fts WHERE rowid = ?").run(seq);
      db.prepare("INSERT INTO message_fts(rowid, text, chat_id, role, created_at) VALUES (?, ?, ?, ?, ?)").run(seq, text, chatId, role, createdAt);
    });
  } catch { /* FTS is an index; a failed write never loses the message */ }
}

/** Strip every reasoning block from stored messages. Conversations keep their
 *  text (and the FTS index of it); the model's private thinking is memory too,
 *  so a reset forgets it with the rest. `secure_delete` zeroes the freed
 *  pages and `scrubDeleted` empties the WAL, so the bytes leave the file as
 *  well as the queries. Returns how many messages changed. */
export function purgeReasoning(): number {
  const db = getDb();
  let changed = 0;
  withBusyRetry(() => {
    const rows = db.prepare("SELECT seq, content FROM messages WHERE content LIKE '%\"reasoning\"%'").all() as unknown as { seq: number; content: string }[];
    const put = db.prepare("UPDATE messages SET content = ? WHERE seq = ?");
    for (const r of rows) {
      let blocks: MessageBlock[];
      try { blocks = JSON.parse(r.content) as MessageBlock[]; } catch { continue; }
      if (!Array.isArray(blocks)) continue;
      const kept = blocks.filter((b) => b.type !== "reasoning");
      if (kept.length === blocks.length) continue;
      put.run(JSON.stringify(kept), r.seq);
      changed++;
    }
  });
  scrubDeleted();
  return changed;
}

/** Turns after a seq, for the idle consolidator. Text only, oldest first. */
export function recentTurns(chatId: string, afterSeq: number, limit = 200): SearchHit[] {
  const db = getDb();
  const rows = db.prepare(
    "SELECT seq, chat_id, role, content, created_at FROM messages WHERE chat_id = ? AND seq > ? ORDER BY seq LIMIT ?",
  ).all(chatId, afterSeq, limit) as unknown as { seq: number; chat_id: string; role: MessageRole; content: string; created_at: string }[];
  return rows.map((r) => ({ seq: r.seq, chatId: r.chat_id, role: r.role, createdAt: r.created_at, text: plainText(r.content) })).filter((r) => r.text);
}

/** Each chat's newest stored turn seq, where a memory reset pins its
 *  consolidator watermark so the idle pass does not re-learn the past. */
export function latestSeqs(): Record<string, number> {
  const db = getDb();
  const rows = db.prepare("SELECT chat_id, MAX(seq) AS seq FROM messages GROUP BY chat_id").all() as { chat_id: string; seq: number }[];
  return Object.fromEntries(rows.map((r) => [r.chat_id, r.seq]));
}

/** Verbatim matching turns, newest-relevant first. Never invents: empty means no hit. */
export function searchMessages(query: string, opts: { limit?: number; chatId?: string } = {}): SearchHit[] {
  const terms = words(query);
  if (!terms.length) return [];
  ensureIndex();
  const db = getDb();
  const limit = Math.max(1, Math.min(opts.limit ?? 8, 20));
  if (!fts) {
    const named: Record<string, string | number> = { limit };
    terms.forEach((t, i) => { named[`p${i}`] = `%${t}%`; });
    const like = terms.map((_, i) => `content LIKE :p${i}`).join(" AND ");
    const rows = db.prepare(`SELECT seq, chat_id, role, content, created_at FROM messages WHERE ${like} ORDER BY seq DESC LIMIT :limit`)
      .all(named) as unknown as { seq: number; chat_id: string; role: MessageRole; content: string; created_at: string }[];
    return rows.map((r) => ({ seq: r.seq, chatId: r.chat_id, role: r.role, createdAt: r.created_at, text: plainText(r.content) }));
  }
  const quoted = (t: string) => `"${t.replace(/"/g, '""')}"*`;
  const scope = opts.chatId ? "AND chat_id = :chatId" : "";
  const run = (expr: string, n: number) => db.prepare(
    `SELECT rowid, text, chat_id, role, created_at FROM message_fts WHERE message_fts MATCH :expr ${scope} ORDER BY bm25(message_fts), rowid DESC LIMIT :limit`,
  ).all({ expr, ...(opts.chatId ? { chatId: opts.chatId } : {}), limit: n }) as unknown as { rowid: number; text: string; chat_id: string; role: MessageRole; created_at: string }[];
  let rows = run(terms.map(quoted).join(" AND "), limit);
  if (!rows.length && terms.length > 1) rows = run(terms.map(quoted).join(" OR "), limit);
  return rows.map((r) => ({ seq: r.rowid, chatId: r.chat_id, role: r.role, createdAt: r.created_at, text: r.text }));
}
