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

/** On unless explicitly off. Speaking up is what a companion does: noticing a
 *  changed shared screen, or inviting the camera once on a call that has gone
 *  warm. "0" is the only off; an unset value — a fresh install — is on. */
export const proactiveEnabled = (setting: string | null | undefined): boolean => setting !== "0";

/** What the brain is told, once, in place of a user turn. It is never stored
 * as something the owner said, and the reply guard caps it at two sentences. */
export const PROACTIVE_PROMPT =
  "[The owner has been quiet for a while, sharing their screen. If something genuinely new is visible worth one short remark, make it naturally, about what's there now. If nothing warrants it, one brief line is enough. Don't mention being prompted, the time, or that you were waiting.]";

// ── the camera invite ──────────────────────────────────────────────────────
// Once, a couple of minutes into a call, and only once the conversation is
// warm: the owner's camera is still off, so she invites it in one natural
// sentence. Same rails as presence above (opt-in, never over a turn or an
// ask), plus two of its own: once per call, and never before the person has
// actually talked. Declining (or ignoring it) ends it for the call.

export const CAMERA_INVITE_MIN_MS = 120_000;
export const CAMERA_INVITE_MAX_MS = 180_000;
/** Warm means the person has taken at least this many turns of their own. */
export const CAMERA_INVITE_WARM_TURNS = 2;
/** If the invite's moment arrives cold or busy, it may wait once. */
export const CAMERA_INVITE_RETRY_MS = 45_000;

export interface CameraInviteGate {
  enabled: boolean;
  /** Built-in brain only: a bound coding agent owns its own turns. */
  builtIn: boolean;
  /** Camera or screen is being shared right now. */
  visualOn: boolean;
  /** Already invited this call (or the person declined). */
  invited: boolean;
  /** The person has taken at least CAMERA_INVITE_WARM_TURNS turns. */
  warm: boolean;
  /** Milliseconds since the call opened. */
  callAgeMs: number;
  turnActive: boolean;
  queued: boolean;
  pendingAsk: boolean;
}

/** Every rail must pass. Any doubt stays silent. */
export const shouldInviteCamera = (g: CameraInviteGate): boolean =>
  g.enabled && g.builtIn && !g.visualOn && !g.invited && g.warm &&
  g.callAgeMs >= CAMERA_INVITE_MIN_MS && !g.turnActive && !g.queued && !g.pendingAsk;

/** What the brain is told when the invite fires. Intent, not a script: the
 *  words are the model's, and a decline ends it. */
export const CAMERA_INVITE_PROMPT =
  "[The call has been going a few minutes and the owner's camera is still off. If it fits the moment, invite them once to turn it on, in one short natural sentence. If they decline, never ask again. Don't mention being prompted or the time.]";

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
