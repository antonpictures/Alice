// WhatsApp through the linked wacli session on this Mac: the same store, chats and
// send path the CLI uses. Every character gets these tools through the registry;
// the whatsapp skill teaches the model when to reach for them. When wacli is not
// installed (or not linked) the tools are not offered and the skill falls back to
// computer use on the WhatsApp desktop app.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { root } from "./files.js";
import type { Tool, ToolCtx, ToolResult } from "./types.js";

const text = (t: string): ToolResult<null> => ({ content: [{ type: "text", text: t }], details: null });
const fail = (why: string): never => { throw new Error(why); };

/** Where wacli lives. WACLI_BIN wins so tests and custom installs can point at one. */
export function wacliBin(): string | null {
  const fromEnv = process.env.WACLI_BIN?.trim();
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
  const home = homedir();
  const fixed = [
    "/opt/homebrew/bin/wacli",
    "/usr/local/bin/wacli",
    "/usr/bin/wacli",
    path.join(home, ".local", "bin", "wacli"),
    path.join(home, "go", "bin", "wacli"),
  ];
  for (const p of fixed) if (existsSync(p)) return p;
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir, "wacli");
    if (existsSync(p)) return p;
  }
  return null;
}

interface WacliReply<T> {
  success?: boolean;
  data?: T;
  error?: string | null;
}

/**
 * Run one wacli command with --json and return its `data`. A refusal from wacli
 * (not authenticated, ambiguous chat, ...) is thrown with its own words, and a
 * missing binary gets a plain explanation the model can repeat to the user.
 */
export function runWacli<T = unknown>(args: string[], timeoutMs = 60_000): Promise<T> {
  const bin = wacliBin();
  if (!bin) return Promise.reject(new Error("wacli is not installed on this Mac, so the linked WhatsApp session is not available."));
  return new Promise((resolve, reject) => {
    execFile(bin, [...args, "--json"], { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const raw = String(stdout ?? "").trim();
      const line = raw.split(/\r?\n/).map((l) => l.trim()).reverse().find((l) => l.startsWith("{"));
      let reply: WacliReply<T> | null = null;
      if (line) {
        try { reply = JSON.parse(line) as WacliReply<T>; } catch { reply = null; }
      }
      if (reply) {
        if (reply.success === false) reject(new Error(String(reply.error || "wacli refused the request.")));
        else resolve(reply.data as T);
        return;
      }
      if (err) {
        const detail = String(stderr ?? "").trim() || raw || err.message;
        reject(new Error(detail.slice(0, 600)));
        return;
      }
      reject(new Error("wacli answered something unreadable."));
    });
  });
}

const p2 = (n: number) => String(n).padStart(2, "0");

/** Local wall-clock time for a wacli RFC3339 timestamp, or empty for the zero date. */
export function fmtTime(iso: string | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() < 2000) return "";
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

export interface WacliChat {
  jid: string;
  kind: string;
  name?: string;
  last_message_ts?: string;
  unread?: boolean;
  unread_count?: number;
  archived?: boolean;
  muted_until?: number;
}

export interface WacliMessage {
  ChatJID?: string;
  ChatName?: string;
  MsgID?: string;
  SenderJID?: string;
  SenderName?: string;
  Timestamp?: string;
  FromMe?: boolean;
  Text?: string;
  DisplayText?: string;
  MediaType?: string;
  MediaCaption?: string;
  Filename?: string;
  Edited?: boolean;
  Revoked?: boolean;
  DeletedForMe?: boolean;
}

const oneLine = (s: string, max: number) => {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 3).trimEnd()}...` : flat;
};

export function formatChats(chats: WacliChat[]): string {
  const rows = chats.filter((c) => c.kind !== "newsletter" && c.jid !== "0@status" && !c.jid.endsWith("@newsletter"));
  if (!rows.length) return "No chats matched.";
  return rows.map((c) => {
    const name = c.name?.trim() || c.jid;
    const when = fmtTime(c.last_message_ts);
    const flags = [c.unread_count ? `unread:${c.unread_count}` : c.unread ? "unread" : "", c.archived ? "archived" : ""].filter(Boolean).join(",");
    return [c.kind, name, c.jid, when && `last:${when}`, flags].filter(Boolean).join(" | ");
  }).join("\n");
}

export function formatMessages(msgs: WacliMessage[]): string {
  if (!msgs.length) return "No messages found.";
  return msgs.map((m) => {
    const who = m.FromMe ? "me" : (m.SenderName?.trim() || m.SenderJID || "unknown");
    const chat = m.ChatName?.trim() || m.ChatJID || "";
    let body = (m.Text || "").trim();
    if (!body) {
      const shown = (m.DisplayText || "").trim();
      body = m.MediaType ? `[${m.MediaType}${m.MediaCaption ? `: ${m.MediaCaption}` : ""}${shown ? ` (${shown})` : ""}]` : shown;
    }
    if (m.DeletedForMe) body = "[deleted for me]";
    if (m.Revoked) body = "[revoked]";
    if (m.Edited) body += " (edited)";
    const when = fmtTime(m.Timestamp);
    return `[${when || "?"}] ${chat} | ${who}: ${oneLine(body || "(no text)", 800)}${m.MsgID ? ` [id:${m.MsgID}]` : ""}`;
  }).join("\n");
}

const clampLimit = (v: unknown, fallback: number, max = 100) => {
  const n = typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : fallback;
};

const syncTool: Tool<Record<string, never>, null> = {
  name: "whatsapp_sync",
  group: "whatsapp",
  description: "Pull new WhatsApp messages into the local store from the linked session (wacli sync --once). Call it before reading when the user asks to check WhatsApp, so messages that arrived since the last sync are present. Takes a few seconds.",
  parameters: { type: "object", properties: {}, additionalProperties: false },
  promptGuidelines: ["Before reading WhatsApp for the user, call `whatsapp_sync` once so recent incoming messages are in the local store, then read with `whatsapp_chats` and `whatsapp_messages`."],
  async execute() {
    const data = await runWacli<{ messages_stored?: number; synced?: boolean }>(["sync", "--once", "--idle-exit", "5s"], 90_000);
    const n = data?.messages_stored ?? 0;
    return text(n ? `Synced WhatsApp: ${n} new message${n === 1 ? "" : "s"} stored.` : "Synced WhatsApp: no new messages.");
  },
};

const chatsTool: Tool<{ query?: string; limit?: number }, null> = {
  name: "whatsapp_chats",
  group: "whatsapp",
  description: "List or search WhatsApp chats from the local store: people and groups, with their JID, unread count and last activity. Use a name in query to find the exact chat before reading or sending.",
  parameters: {
    type: "object",
    properties: {
      query: { type: "string", description: "Name to search for in the chat list (optional; omit for the most recent chats)" },
      limit: { type: "number", description: "How many chats to return (default 25, max 100)" },
    },
    additionalProperties: false,
  },
  readOnly: true,
  async execute(args) {
    const cmd = ["chats", "list", "--limit", String(clampLimit(args.limit, 25))];
    const q = String(args.query ?? "").trim();
    if (q) cmd.push("--query", q);
    const data = await runWacli<WacliChat[]>(cmd, 30_000);
    return text(formatChats(Array.isArray(data) ? data : []));
  },
};

const messagesTool: Tool<{ chat?: string; query?: string; from?: string; after?: string; before?: string; limit?: number }, null> = {
  name: "whatsapp_messages",
  group: "whatsapp",
  description: "Read or search WhatsApp messages in the local store. Give a chat (name, phone number or JID) to read its latest messages, or a query to search across chats; you can combine both to search one chat. Returns timestamps, senders and message text, with the message id for quoting.",
  parameters: {
    type: "object",
    properties: {
      chat: { type: "string", description: "Chat name, phone number or JID (optional when query is given)" },
      query: { type: "string", description: "Words to search for (optional; gives a full-text search instead of the chat's latest messages)" },
      from: { type: "string", description: "Only messages from this sender, for a search (optional)" },
      after: { type: "string", description: "Only messages after this date or RFC3339 time, e.g. 2026-12-01 (optional)" },
      before: { type: "string", description: "Only messages before this date or RFC3339 time (optional)" },
      limit: { type: "number", description: "Maximum messages to return (default 30, max 100)" },
    },
    additionalProperties: false,
  },
  readOnly: true,
  async execute(args) {
    const limit = clampLimit(args.limit, 30);
    const chat = String(args.chat ?? "").trim();
    const query = String(args.query ?? "").trim();
    const from = String(args.from ?? "").trim();
    const after = String(args.after ?? "").trim();
    const before = String(args.before ?? "").trim();
    let data: { messages?: WacliMessage[] } | WacliMessage[] = [];
    if (query) {
      const cmd = ["messages", "search", query, "--limit", String(limit)];
      if (chat) cmd.push("--chat", chat);
      if (from) cmd.push("--from", from);
      if (after) cmd.push("--after", after);
      if (before) cmd.push("--before", before);
      data = await runWacli<{ messages?: WacliMessage[] }>(cmd, 30_000);
    } else if (chat) {
      const cmd = ["messages", "list", "--chat", chat, "--limit", String(limit)];
      if (after) cmd.push("--after", after);
      if (before) cmd.push("--before", before);
      data = await runWacli<{ messages?: WacliMessage[] }>(cmd, 30_000);
    } else {
      return fail("Give a chat (name, number or JID) to read, or a query to search WhatsApp messages.");
    }
    const msgs = Array.isArray(data) ? data : (data?.messages ?? []);
    return text(formatMessages(msgs));
  },
};

const sendTool: Tool<{ to: string; message: string; reply_to?: string }, null> = {
  name: "whatsapp_send",
  group: "whatsapp",
  description: "Send a WhatsApp text message to a person or group (name, phone number or JID exactly as found in whatsapp_chats). The user approves first; the draft message is part of the approval prompt.",
  parameters: {
    type: "object",
    properties: {
      to: { type: "string", description: "Recipient chat name, phone number or JID" },
      message: { type: "string", description: "The exact text to send" },
      reply_to: { type: "string", description: "Message id to quote/reply to (optional, from whatsapp_messages)" },
    },
    required: ["to", "message"],
    additionalProperties: false,
  },
  confirm: (a) => `send a WhatsApp message to ${oneLine(String(a.to ?? ""), 60)}: ${oneLine(String(a.message ?? ""), 160)}`,
  consequential: (a) => `send this WhatsApp message to ${oneLine(String(a.to ?? ""), 60)}: ${oneLine(String(a.message ?? ""), 120)}`,
  precheck: (args) => {
    if (!String(args.to ?? "").trim()) fail("whatsapp_send needs a recipient in to: a chat name, number or JID.");
    if (!String(args.message ?? "").trim()) fail("whatsapp_send needs message text.");
  },
  promptGuidelines: [
    "Only call `whatsapp_send` when the user asked for that message to that person. Never send to a guess: if the chat name is ambiguous, read the matches back and ask. Never invent money, terms, dates or commitments the user did not say.",
    "After sending, report only what the send result says; if it failed, say so and do not claim the message went out.",
  ],
  async execute(args) {
    const to = String(args.to ?? "").trim();
    const message = String(args.message ?? "");
    const replyTo = String(args.reply_to ?? "").trim();
    const cmd = ["send", "text", "--to", to, "--message", message];
    if (replyTo) cmd.push("--reply-to", replyTo);
    const data = await runWacli<unknown>(cmd, 90_000);
    const detail = data && typeof data === "object" && "id" in data ? ` (id: ${String((data as { id?: unknown }).id ?? "")})` : "";
    return text(`Sent the WhatsApp message to ${to}${detail}. ${typeof data === "string" ? data : ""}`.trim());
  },
};

const sendFileTool: Tool<{ to: string; file: string; caption?: string; reply_to?: string }, null> = {
  name: "whatsapp_send_file",
  group: "whatsapp",
  description: "Send a local file (image, video, audio or document) over WhatsApp to a person or group. The user approves first and sees the recipient, file and caption in the approval prompt.",
  parameters: {
    type: "object",
    properties: {
      to: { type: "string", description: "Recipient chat name, phone number or JID" },
      file: { type: "string", description: "Path to the local file (absolute, ~/..., or relative to the workspace)" },
      caption: { type: "string", description: "Caption to send with the file (optional)" },
      reply_to: { type: "string", description: "Message id to quote/reply to (optional)" },
    },
    required: ["to", "file"],
    additionalProperties: false,
  },
  confirm: (a) => `send the file ${oneLine(String(a.file ?? ""), 80)} on WhatsApp to ${oneLine(String(a.to ?? ""), 60)}${a.caption ? ` with caption: ${oneLine(String(a.caption), 120)}` : ""}`,
  consequential: (a) => `send ${oneLine(String(a.file ?? ""), 80)} on WhatsApp to ${oneLine(String(a.to ?? ""), 60)}`,
  precheck: (args, ctx) => {
    if (!String(args.to ?? "").trim()) fail("whatsapp_send_file needs a recipient in to: a chat name, number or JID.");
    if (!String(args.file ?? "").trim()) fail("whatsapp_send_file needs a file path.");
    resolveFile(ctx, String(args.file));
  },
  async execute(args, ctx) {
    const to = String(args.to ?? "").trim();
    const file = resolveFile(ctx, String(args.file));
    if (!existsSync(file)) fail(`There is no file at ${file}.`);
    const caption = String(args.caption ?? "").trim();
    const replyTo = String(args.reply_to ?? "").trim();
    const cmd = ["send", "file", "--to", to, "--file", file];
    if (caption) cmd.push("--caption", caption);
    if (replyTo) cmd.push("--reply-to", replyTo);
    const data = await runWacli<unknown>(cmd, 120_000);
    const detail = data && typeof data === "object" && "id" in data ? ` (id: ${String((data as { id?: unknown }).id ?? "")})` : "";
    return text(`Sent ${path.basename(file)} on WhatsApp to ${to}${detail}.`);
  },
};

function resolveFile(ctx: ToolCtx, raw: string): string {
  let p = raw.trim();
  if (p === "~") p = homedir();
  else if (p.startsWith("~/")) p = path.join(homedir(), p.slice(2));
  if (path.isAbsolute(p)) return p;
  const base = ctx.workspace?.().trim() || root(ctx);
  return path.resolve(base, p);
}

/** The WhatsApp tools, all on the same linked wacli store. */
export function whatsappTools(): Tool[] {
  return [syncTool, chatsTool, messagesTool, sendTool, sendFileTool];
}
