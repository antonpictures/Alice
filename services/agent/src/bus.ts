// Thin client for the Rust alice-bus (native/alice-bus).
//
// Every call fails open: no socket, no daemon, a timeout — all resolve to
// null/false and the caller uses the path it had before the bus existed.
// The bus is an enhancement spine, never a single point of failure.

import { connect, type Socket } from "node:net";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface BusEvent {
  /** "event" on the wire; absent on shapes built by hand. */
  op?: string;
  v?: number;
  seq?: number;
  ts?: number;
  topic: string;
  source?: string;
  payload?: Record<string, unknown>;
}

/** The primary socket path (env override, else the Imperial Daily home). */
export function busSocketPath(): string {
  const env = process.env.ALICE_BUS_SOCK?.trim();
  if (env) return env;
  const home = process.env.OPENLIVE_HOME?.trim();
  if (home) return join(home, "bus.sock");
  const data = process.env.OPENLIVE_DATA_DIR?.trim();
  if (data) return join(data, "bus.sock");
  return join(homedir(), ".openlive", "bus.sock");
}

/** Every path worth trying, in order: the env override wins alone; otherwise
 *  the Imperial Daily home, then ~/.openlive, then the dev checkout's data/ — so a
 *  daemon started with defaults meets the agent in both layouts. */
function busSocketCandidates(): string[] {
  const env = process.env.ALICE_BUS_SOCK?.trim();
  if (env) return [env];
  const out: string[] = [];
  const push = (p: string) => { if (!out.includes(p)) out.push(p); };
  const home = process.env.OPENLIVE_HOME?.trim();
  if (home) push(join(home, "bus.sock"));
  const data = process.env.OPENLIVE_DATA_DIR?.trim();
  if (data) push(join(data, "bus.sock"));
  push(join(homedir(), ".openlive", "bus.sock"));
  try {
    push(join(dirname(fileURLToPath(import.meta.url)), "../../../data/bus.sock"));
  } catch { /* no import.meta.url here: the candidates above stand */ }
  return out;
}

function firstSocket(): string | null {
  for (const p of busSocketCandidates()) {
    try { if (existsSync(p)) return p; } catch { /* keep looking */ }
  }
  return null;
}

function connectFirst(timeoutMs: number): Promise<Socket | null> {
  const path = firstSocket();
  if (!path) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const done = (s: Socket | null) => {
      if (settled) return;
      settled = true;
      resolve(s);
    };
    let sock: Socket;
    try {
      sock = connect(path, () => done(sock));
    } catch {
      done(null);
      return;
    }
    sock.setTimeout(timeoutMs, () => {
      sock.destroy();
      done(null);
    });
    sock.once("error", () => done(null));
  });
}

/** Send one request line and resolve with the first response line parsed. */
function request<T>(line: string, timeoutMs: number): Promise<T | null> {
  return connectFirst(timeoutMs).then((sock) => {
    if (!sock) return null;
    return new Promise<T | null>((resolve) => {
      let buf = "";
      let settled = false;
      const done = (v: T | null) => {
        if (settled) return;
        settled = true;
        sock.destroy();
        resolve(v);
      };
      sock.setTimeout(timeoutMs, () => done(null));
      sock.once("error", () => done(null));
      sock.on("data", (chunk: Buffer) => {
        buf += chunk.toString();
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        try {
          done(JSON.parse(buf.slice(0, nl)) as T);
        } catch {
          done(null);
        }
      });
      sock.write(`${line}\n`, (err) => { if (err) done(null); });
    });
  }).catch(() => null);
}

/** Publish one event. True only when the bus acked it. */
export async function busPublish(
  topic: string,
  payload: Record<string, unknown> = {},
  source = "agent",
  timeoutMs = 800,
): Promise<boolean> {
  const ack = await request<{ op?: string; seq?: number }>(
    JSON.stringify({ op: "pub", topic, source, payload }),
    timeoutMs,
  ).catch(() => null);
  return ack?.op === "ack";
}

/** The newest event per topic filter, or null when no bus answers. */
export async function busLatest(topics: string[], timeoutMs = 600): Promise<BusEvent[] | null> {
  const resp = await request<{ op?: string; events?: BusEvent[] }>(
    JSON.stringify({ op: "latest", topics }),
    timeoutMs,
  ).catch(() => null);
  if (!resp || resp.op !== "latest" || !Array.isArray(resp.events)) return null;
  return resp.events.filter((e) => e && typeof e.topic === "string");
}

export interface BusSubscription {
  close: () => void;
}

/** Subscribe to matching events until closed. Null when no bus answers. */
export async function busSubscribe(
  topics: string[],
  onEvent: (event: BusEvent) => void,
  timeoutMs = 800,
): Promise<BusSubscription | null> {
  const sock = await connectFirst(timeoutMs).catch(() => null);
  if (!sock) return null;
  let buf = "";
  sock.on("data", (chunk: Buffer) => {
    buf += chunk.toString();
    for (;;) {
      const nl = buf.indexOf("\n");
      if (nl < 0) break;
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      try {
        const v = JSON.parse(line) as BusEvent;
        if (v.op === "event" && typeof v.topic === "string") onEvent(v);
      } catch { /* a garbled line is skipped, never fatal */ }
    }
  });
  sock.on("error", () => { /* close() is the caller's cue; nothing to do */ });
  await new Promise<void>((resolve) => {
    sock.write(`${JSON.stringify({ op: "sub", topics })}\n`, () => resolve());
  }).catch(() => undefined);
  if (sock.destroyed) return null;
  return { close: () => sock.destroy() };
}

/**
 * The few lines the model may hear from a sense snapshot — never the raw
 * event stream. Motion on the shared screen, and words read out of a scene
 * the aggregator just confirmed is unchanged (so OCR is about the picture
 * in hand, not a stale earlier one).
 */
export function senseBlock(events: readonly BusEvent[]): { motionScreen: boolean; ocrLines: string[] } {
  const motionScreen = events.some(
    (e) => e.topic === "sense.motion" && e.payload?.source === "screen" && e.payload?.moving === true,
  );
  const changedBySource = new Map<string, unknown>();
  for (const e of events) {
    if (e.topic !== "sense.view") continue;
    const source = e.payload?.source;
    if (typeof source === "string") changedBySource.set(source, e.payload?.changed);
  }
  const ocrLines: string[] = [];
  for (const e of events) {
    if (e.topic !== "sense.ocr") continue;
    const source = typeof e.payload?.source === "string" ? e.payload.source : "screen";
    const text = typeof e.payload?.text === "string" ? e.payload.text.trim() : "";
    if (!text) continue;
    if (changedBySource.get(source) !== false) continue;
    const where = source === "screen" ? "shared screen" : source === "camera" ? "camera" : source;
    const line = `[Words read from the ${where}: ${text.slice(0, 600)}]`;
    if (!ocrLines.includes(line)) ocrLines.push(line);
  }
  return { motionScreen, ocrLines };
}
