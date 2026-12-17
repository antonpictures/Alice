import type { StreamFrame } from "../capabilities/types.js";

// The screen as it streams in, held in memory and nowhere else.
//
// Two pressures shape this. Memory: a 24 GB laptop runs Flow beside Electron,
// local speech models and whatever the person is working in, so frames are
// bounded by both a time window and a byte cap, and the oldest goes first.
// Latency: an action wants the newest look, never a queue of stale ones, so a
// frame that arrives late is still just the newest, and `latest` is O(1).

export interface MediaHubOpts {
  /** How far back frames are kept: enough to answer "what was on screen a moment ago". */
  windowMs?: number;
  /** The hard memory cap for pictures, whatever the window would hold. */
  maxBytes?: number;
}

interface Held extends StreamFrame { bytes: number }

const DEFAULTS = { windowMs: 12_000, maxBytes: 24 * 1024 * 1024 };

export class MediaHub {
  private held: Held[] = [];
  private total = 0;
  private readonly windowMs: number;
  private readonly maxBytes: number;

  constructor(opts: MediaHubOpts = {}) {
    this.windowMs = opts.windowMs ?? DEFAULTS.windowMs;
    this.maxBytes = opts.maxBytes ?? DEFAULTS.maxBytes;
  }

  /** Keep one frame, dropping everything that is now too old or too much. */
  push(frame: StreamFrame, now = Date.now()): void {
    const bytes = frame.data.length;
    this.held.push({ ...frame, bytes });
    this.total += bytes;
    while (this.held.length && (this.held[0]!.at < now - this.windowMs || this.total > this.maxBytes)) {
      this.total -= this.held.shift()!.bytes;
    }
  }

  /** The newest frame within `maxAgeMs` of `now`, and not taken before `since`. */
  latest(maxAgeMs = 2_000, since?: number, now = Date.now()): StreamFrame | null {
    const f = this.held[this.held.length - 1];
    if (!f || now - f.at > maxAgeMs || (since !== undefined && f.at < since)) return null;
    const { bytes: _b, ...out } = f;
    return out;
  }

  clear(): void {
    this.held = [];
    this.total = 0;
  }

  /** Bytes of picture held now, for the budget test and a future readout. */
  get bytes(): number { return this.total; }
}
