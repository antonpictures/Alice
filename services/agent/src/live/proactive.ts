// Speaking up unprompted, with rails. The brain may notice something new on
// the shared screen during a quiet stretch and say one short remark — only
// when the owner turned it on, only when the view actually changed, never
// over a running turn or a pending ask, and never more than once in a while.
// Stored timestamps are for this arithmetic only; nothing here reads the
// clock out loud.

/** Quiet this long before she may notice anything. */
export const IDLE_MS = 90_000;
/** Never more often than this, however interesting the screen gets. */
export const PROACTIVE_COOLDOWN_MS = 180_000;

/** Off unless explicitly on: presence is a choice, not a default. */
export const proactiveEnabled = (setting: string | null | undefined): boolean => setting === "1";

/** What the brain is told, once, in place of a user turn. It is never stored
 * as something the owner said, and the reply guard caps it at two sentences. */
export const PROACTIVE_PROMPT =
  "[The owner has been quiet for a while, sharing their screen. If something genuinely new is visible worth one short remark, make it naturally, about what's there now. If nothing warrants it, one brief line is enough. Don't mention being prompted, the time, or that you were waiting.]";

export interface FrameLike { data: string; source?: string }

/** A cheap fingerprint of a frame set: enough to tell "same view" from "new view". */
export const frameKeyOf = (frames: readonly FrameLike[]): string =>
  frames.map((f) => `${f.source ?? "?"}:${f.data.length}:${f.data.slice(0, 24)}:${f.data.slice(-24)}`).join("|");

export interface ProactiveGate {
  enabled: boolean;
  /** Screen or camera is being shared right now. */
  sharing: boolean;
  turnActive: boolean;
  /** A barge-in utterance is waiting to run. */
  queued: boolean;
  /** A permission or elicitation ask is open. */
  pendingAsk: boolean;
  /** Milliseconds until the cooldown from the last proactive line expires. */
  cooldownLeftMs: number;
  /** The fresh frame differs from the last one she saw. */
  frameChanged: boolean;
}

/** Every rail must pass. Any doubt stays silent. */
export const shouldSpeakProactively = (g: ProactiveGate): boolean =>
  g.enabled && g.sharing && !g.turnActive && !g.queued && !g.pendingAsk && g.cooldownLeftMs <= 0 && g.frameChanged;
