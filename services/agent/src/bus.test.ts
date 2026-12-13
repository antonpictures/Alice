import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createServer, type Server, type Socket } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { busLatest, busPublish, busSocketPath, busSubscribe, senseBlock, type BusEvent } from "./bus.ts";

const dir = mkdtempSync(join(tmpdir(), "openlive-bus-"));
// Windows unix-socket paths in a temp dir never complete listen(); named
// pipes are the native form there.
const sockPath = process.platform === "win32" ? `\\\\.\\pipe\\openlive-bus-${process.pid}` : join(dir, "bus.sock");
const events: BusEvent[] = [];
const subs = new Map<Socket, string[]>();
let seq = 0;
let server: Server;

const matches = (pattern: string, topic: string) =>
  pattern === "*" || (pattern.endsWith("*") ? topic.startsWith(pattern.slice(0, -1)) : pattern === topic);

beforeAll(async () => {
  server = createServer((sock) => {
    let buf = "";
    sock.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      for (;;) {
        const nl = buf.indexOf("\n");
        if (nl < 0) break;
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let req: { op?: string; topic?: string; source?: string; payload?: Record<string, unknown>; topics?: string[] };
        try { req = JSON.parse(line); } catch { continue; }
        if (req.op === "pub" && req.topic) {
          const ev: BusEvent = { op: "event", v: 1, seq: ++seq, ts: Date.now(), topic: req.topic, source: req.source ?? "", payload: req.payload ?? {} };
          events.push(ev);
          for (const [s, topics] of subs) if (topics.some((t) => matches(t, ev.topic))) s.write(`${JSON.stringify(ev)}\n`);
          sock.write(`${JSON.stringify({ op: "ack", seq: ev.seq })}\n`);
        } else if (req.op === "sub") {
          const topics = req.topics?.length ? req.topics : ["*"];
          subs.set(sock, topics);
          for (const ev of events.filter((e) => topics.some((t) => matches(t, e.topic)))) {
            sock.write(`${JSON.stringify(ev)}\n`);
          }
        } else if (req.op === "latest") {
          const topics = req.topics?.length ? req.topics : ["*"];
          const byTopic = new Map<string, BusEvent>();
          for (const ev of events) if (topics.some((t) => matches(t, ev.topic))) byTopic.set(ev.topic, ev);
          sock.write(`${JSON.stringify({ op: "latest", events: [...byTopic.values()] })}\n`);
        }
      }
    });
    sock.on("close", () => subs.delete(sock));
    sock.on("error", () => subs.delete(sock));
  });
  await new Promise<void>((res) => server.listen(sockPath, res));
  process.env.ALICE_BUS_SOCK = sockPath;
});

afterAll(async () => {
  for (const s of subs.keys()) s.destroy();
  await new Promise<void>((res) => server.close(() => res()));
  delete process.env.ALICE_BUS_SOCK;
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  process.env.ALICE_BUS_SOCK = sockPath;
});

describe("bus client against a live socket", () => {
  it("respects the env socket path", () => {
    expect(busSocketPath()).toBe(sockPath);
  });

  it("publishes and is acked", async () => {
    events.length = 0;
    expect(await busPublish("sense.view", { source: "camera", changed: true }, "test")).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]!.topic).toBe("sense.view");
  });

  it("reads the latest snapshot per topic", async () => {
    events.length = 0;
    await busPublish("sense.view", { n: 1 }, "test");
    await busPublish("sense.view", { n: 2 }, "test");
    await busPublish("sense.ocr", { text: "hi" }, "test");
    const snap = await busLatest(["sense.*"]);
    expect(snap).not.toBeNull();
    const byTopic = new Map(snap!.map((e) => [e.topic, e]));
    expect(byTopic.get("sense.view")!.payload).toEqual({ n: 2 });
    expect(byTopic.get("sense.ocr")!.payload).toEqual({ text: "hi" });
  });

  it("streams subscribed events", async () => {
    events.length = 0;
    const seen: BusEvent[] = [];
    const sub = await busSubscribe(["sense.motion"], (e) => seen.push(e));
    expect(sub).not.toBeNull();
    await busPublish("sense.motion", { source: "screen", moving: true }, "test");
    await busPublish("sense.view", { source: "screen" }, "test"); // filtered out
    const deadline = Date.now() + 2000;
    while (!seen.length && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10));
    sub!.close();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.topic).toBe("sense.motion");
  });
});

describe("bus client with no daemon", () => {
  it("fails open: null and false, never a throw", async () => {
    process.env.ALICE_BUS_SOCK = join(dir, "absent.sock");
    await expect(busLatest(["sense.view"], 200)).resolves.toBeNull();
    await expect(busPublish("sense.view", {}, "test", 200)).resolves.toBe(false);
    await expect(busSubscribe(["sense.view"], () => {}, 200)).resolves.toBeNull();
  });
});

describe("senseBlock", () => {
  const view = (source: string, changed: boolean): BusEvent =>
    ({ topic: "sense.view", payload: { source, changed } });

  it("reports a moving shared screen", () => {
    const block = senseBlock([
      { topic: "sense.motion", payload: { source: "screen", moving: true } },
    ]);
    expect(block.motionScreen).toBe(true);
    expect(senseBlock([{ topic: "sense.motion", payload: { source: "camera", moving: true } }]).motionScreen).toBe(false);
  });

  it("reads OCR only for a confirmed-unchanged scene", () => {
    const ocr: BusEvent = { topic: "sense.ocr", payload: { source: "screen", text: "Save  Cancel" } };
    expect(senseBlock([view("screen", false), ocr]).ocrLines).toEqual(["[Words read from the shared screen: Save  Cancel]"]);
    expect(senseBlock([view("screen", true), ocr]).ocrLines).toEqual([]);
    expect(senseBlock([ocr]).ocrLines).toEqual([]); // no view evidence: stale OCR stays out
  });
});
