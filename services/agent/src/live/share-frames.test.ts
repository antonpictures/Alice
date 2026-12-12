// Every turn opens both eyes: when the camera and screen are both shared, the
// server asks for a frame from each, by name. The old camera-first handshake
// could only ever fetch one, so a screen share stayed blind on turns that did
// not happen to attach a client frame.
import { EventEmitter } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

const dir = mkdtempSync(join(tmpdir(), "ol-share-frames-"));
process.env.OPENLIVE_HOME = dir;
const { LiveSession } = await import("./session.ts");
const { closeDbForTests, setSetting } = await import("@companion/db");

const model = createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    if ((req.url ?? "").includes("/api/tags")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "stub-local", size: 10 }] }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end(`data: ${JSON.stringify({ type: "response.output_text.delta", delta: "Hi." })}\n\ndata: ${JSON.stringify({ type: "response.completed", response: {} })}\n\n`);
  });
});
await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
await setSetting("liveProviderId", "ollama");
await setSetting("liveModel", "stub");
await setSetting("ollamaBaseUrl", `http://127.0.0.1:${(model.address() as AddressInfo).port}`);

afterAll(async () => {
  // The db module keeps one data dir per worker: leave no share intent behind
  // for the next test file, whose sessions would boot with both eyes on.
  await setSetting("shareIntent", JSON.stringify({ camera: false, screen: false }));
  model.close();
  delete process.env.OPENLIVE_HOME;
  closeDbForTests();
  rmSync(dir, { recursive: true, force: true });
});

test("a turn with both shares on requests a camera frame and a screen frame by name", async () => {
  const ws = Object.assign(new EventEmitter(), { OPEN: 1, readyState: 1, sent: [] as Record<string, any>[] });
  const say = (m: unknown) => ws.emit("message", Buffer.from(JSON.stringify(m)), false);
  (ws as any).send = (raw: string) => {
    const m = JSON.parse(raw);
    ws.sent.push(m);
    if (m.t === "need_frame") {
      // Answer exactly as the client does: response first, then one binary JPEG.
      say({ t: "frame_response", reqId: m.reqId });
      ws.emit("message", Buffer.concat([Buffer.from([2]), Buffer.from("jpeg")]), true);
    }
  };
  const started = new LiveSession(ws as never, "share-frames").start();
  say({ t: "bind", agentId: null, cwd: "" });
  say({ t: "control", action: "camera_on" });
  say({ t: "control", action: "screen_on" });
  say({ t: "user_text", text: "hello" });
  const before = ws.sent.filter((m) => m.event?.type === "done").length;
  while (ws.sent.filter((m) => m.event?.type === "done").length === before) await new Promise((r) => setTimeout(r, 10));
  await started;

  const needs = ws.sent.filter((m) => m.t === "need_frame");
  expect(needs.map((m) => m.source).sort()).toEqual(["camera", "screen"]);
  expect(needs.every((m) => typeof m.reqId === "string" && m.reqId.length > 0)).toBe(true);
  ws.emit("close");
});

test("a session opened after a reload inherits the computer's stored share intent", async () => {
  const { parseShareIntent } = await import("./share-state.ts");
  expect(parseShareIntent(undefined)).toEqual({ camera: false, screen: false });
  expect(parseShareIntent("not json")).toEqual({ camera: false, screen: false });
  await setSetting("shareIntent", JSON.stringify({ camera: true, screen: true }));

  const ws = Object.assign(new EventEmitter(), { OPEN: 1, readyState: 1, sent: [] as Record<string, any>[] });
  const say = (m: unknown) => ws.emit("message", Buffer.from(JSON.stringify(m)), false);
  // No binary frames answered: this test only needs to see which sources the
  // server asks for, and unanswered frames keep the Rust sense bus untouched
  // for the next test file in this worker.
  (ws as any).send = (raw: string) => ws.sent.push(JSON.parse(raw));
  const started = new LiveSession(ws as never, "share-inherit").start();
  say({ t: "bind", agentId: null, cwd: "" });
  say({ t: "user_text", text: "hello" });
  const needs = () => ws.sent.filter((m) => m.t === "need_frame").map((m) => m.source);
  // Sources are fetched one at a time, with up to 1.5s each when a client
  // does not answer — allow for both under a loaded test worker.
  for (let i = 0; i < 500 && new Set(needs()).size < 2; i++) await new Promise((r) => setTimeout(r, 10));

  // No camera_on / screen_on control message this time — boot adopted them.
  expect(needs().sort()).toEqual(["camera", "screen"]);
  ws.emit("close");
  await started.catch(() => {});
}, 20_000);
