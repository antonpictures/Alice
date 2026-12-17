import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Tool, ToolCtx } from "./types.js";
import { fmtTime, formatChats, formatMessages, wacliBin, whatsappTools } from "./whatsapp.js";

const tmp = mkdtempSync(join(tmpdir(), "ol-whatsapp-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => { delete process.env.WACLI_BIN; });

const script = (name: string, body: string) => {
  const p = join(tmp, name);
  writeFileSync(p, `#!/bin/sh\n${body}\n`);
  chmodSync(p, 0o755);
  return p;
};

const okScript = script("wacli-ok", `
case "$1 $2" in
  "sync --once") echo '{"success":true,"data":{"messages_stored":2,"synced":true}}' ;;
  "chats list") echo '{"success":true,"data":[{"jid":"1@s.whatsapp.net","kind":"dm","name":"Ana","last_message_ts":"2026-12-16T17:00:00Z","unread_count":2},{"jid":"1@newsletter","kind":"newsletter","name":"News"}]}' ;;
  "messages search") echo '{"success":true,"data":{"messages":[{"ChatJID":"1@s.whatsapp.net","ChatName":"Ana","MsgID":"M1","SenderName":"Ana","Timestamp":"2026-12-16T17:00:00Z","FromMe":false,"Text":"see you at 8"}]}}' ;;
  "messages list") echo '{"success":true,"data":{"messages":[{"ChatJID":"1@s.whatsapp.net","ChatName":"Ana","MsgID":"M2","SenderName":"me","Timestamp":"2026-12-16T17:05:00Z","FromMe":true,"Text":"ok"}]}}' ;;
  "send text") echo '{"success":true,"data":{"id":"OUT1"}}' ;;
  "send file") echo '{"success":true,"data":{"id":"OUT2"}}' ;;
  *) echo '{"success":false,"error":"unexpected args"}'; exit 1 ;;
esac
`);

const authFailScript = script("wacli-authfail", `echo '{"success":false,"error":"Not authenticated. Run wacli auth."}'; exit 1`);

const ctx = () => ({ signal: new AbortController().signal, context: null, workspace: () => tmp } as unknown as ToolCtx);
const tools = () => new Map(whatsappTools().map((t) => [t.name, t]));
const out = (r: { content: { text?: string }[] }) => r.content.map((c) => c.text ?? "").join("");

describe("whatsapp formatting", () => {
  it("hides newsletters and the status broadcast from the chat list", () => {
    const s = formatChats([
      { jid: "1@s.whatsapp.net", kind: "dm", name: "Ana", last_message_ts: "2026-12-16T17:00:00Z", unread_count: 2 },
      { jid: "0@status", kind: "unknown" },
      { jid: "9@newsletter", kind: "newsletter", name: "News" },
      { jid: "2@g.us", kind: "group", name: "Crew" },
    ]);
    expect(s).toContain("dm | Ana | 1@s.whatsapp.net");
    expect(s).toContain("unread:2");
    expect(s).toContain("group | Crew | 2@g.us");
    expect(s).not.toContain("News");
    expect(s).not.toContain("0@status");
  });

  it("formats text, media and edited messages with sender and id", () => {
    const s = formatMessages([
      { ChatName: "Ana", MsgID: "M1", SenderName: "Ana", Timestamp: "2026-12-16T17:00:00Z", Text: "hi" },
      { ChatName: "Ana", MsgID: "M2", FromMe: true, Timestamp: "2026-12-16T17:01:00Z", MediaType: "audio", Edited: true },
    ]);
    expect(s).toContain("Ana | Ana: hi [id:M1]");
    expect(s).toContain("Ana | me: [audio] (edited) [id:M2]");
  });

  it("leaves the zero timestamp blank", () => {
    expect(fmtTime("0001-01-01T00:00:00Z")).toBe("");
    expect(fmtTime("2026-12-16T17:00:00Z")).toMatch(/^2026-12-16 \d\d:00$/);
  });
});

describe("whatsapp tools", () => {
  it("say plainly when wacli is missing", async () => {
    process.env.WACLI_BIN = join(tmp, "nope");
    expect(wacliBin()).toBeNull();
    const t = tools();
    await expect(t.get("whatsapp_chats")!.execute({}, ctx())).rejects.toThrow(/not installed/);
  });

  it("sync, chats, messages and send ride on wacli --json", async () => {
    process.env.WACLI_BIN = okScript;
    writeFileSync(join(tmp, "note.txt"), "hi");
    const t = tools();
    expect(out(await t.get("whatsapp_sync")!.execute({}, ctx()))).toContain("2 new messages");
    const chats = out(await t.get("whatsapp_chats")!.execute({ query: "Ana" }, ctx()));
    expect(chats).toContain("Ana");
    const found = out(await t.get("whatsapp_messages")!.execute({ query: "see you" }, ctx()));
    expect(found).toContain("see you at 8");
    const thread = out(await t.get("whatsapp_messages")!.execute({ chat: "Ana" }, ctx()));
    expect(thread).toContain("me: ok");
    const sent = out(await t.get("whatsapp_send")!.execute({ to: "Ana", message: "on my way" }, ctx()));
    expect(sent).toContain("Sent the WhatsApp message to Ana");
    const file = out(await t.get("whatsapp_send_file")!.execute({ to: "Ana", file: "note.txt", caption: "look" }, ctx()));
    expect(file).toContain("Sent note.txt on WhatsApp to Ana");
  });

  it("requires a chat or a query before reading, and recipient and message before sending", async () => {
    process.env.WACLI_BIN = okScript;
    const t = tools();
    await expect(t.get("whatsapp_messages")!.execute({}, ctx())).rejects.toThrow(/Give a chat/);
    expect(() => t.get("whatsapp_send")!.precheck?.({ to: "", message: "x" }, ctx())).toThrow(/recipient/);
    expect(() => t.get("whatsapp_send")!.precheck?.({ to: "Ana", message: " " }, ctx())).toThrow(/message text/);
    expect(t.get("whatsapp_send")!.confirm?.({ to: "Ana", message: "hello there" })).toBe("send a WhatsApp message to Ana: hello there");
    expect(t.get("whatsapp_send")!.readOnly).toBeFalsy();
  });

  it("passes an unauthenticated refusal through in wacli's words", async () => {
    process.env.WACLI_BIN = authFailScript;
    const t = tools();
    await expect(t.get("whatsapp_messages")!.execute({ chat: "Ana" }, ctx())).rejects.toThrow(/Not authenticated/);
  });

  it("every tool is grouped under whatsapp and only send asks first", () => {
    const list: Tool[] = whatsappTools();
    expect(list.map((t) => t.name)).toEqual(["whatsapp_sync", "whatsapp_chats", "whatsapp_messages", "whatsapp_send", "whatsapp_send_file"]);
    for (const t of list) expect(t.group).toBe("whatsapp");
    expect(list.filter((t) => t.confirm).map((t) => t.name)).toEqual(["whatsapp_send", "whatsapp_send_file"]);
  });
});
