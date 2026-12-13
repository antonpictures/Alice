// The Rust reply-path guards (native/alice-say), with the TypeScript
// implementations as the fallback. Drop-in replacements for the live
// turn runner's imports: speech-act classification, reaction lines, and
// the streaming ReplyGuard.
//
// Parity between the two implementations is asserted by
// aliceSayParity.test.ts over a shared corpus; a missing addon (a checkout
// that never ran `pnpm native:build`) silently uses TypeScript, and
// ALICE_SAY=0 forces it. A native guard that throws mid-turn falls back to
// a fresh TypeScript guard rather than taking the turn down.

import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Mood } from "@companion/shared";
import {
  ReplyGuard,
  claimsUnbackedAction as tsClaimsUnbackedAction,
  looksLikeRequest as tsLooksLikeRequest,
  needsFillerRetry as tsNeedsFillerRetry,
  retryNoteFor as tsRetryNoteFor,
  stripTemplateTokens as tsStripTemplateTokens,
  echoGate as tsEchoGate,
  type GuardOpts,
} from "./replyGuards.js";
import { classifySpeechAct as tsClassifySpeechAct, isViewCorrection as tsIsViewCorrection, rhythmCue as tsRhythmCue } from "./speechAct.js";
import { REASONING_OPEN, stripReasoning as tsStripReasoning } from "../memory/recall.js";
import { isNearReaction as tsIsNearReaction, isReaction as tsIsReaction, nextReactionLine as tsNextReactionLine } from "./reaction.js";

interface NativeSay {
  classifySpeechAct(text: string, prev?: string): string;
  isViewCorrection(text: string): boolean;
  rhythmCue(text: string): boolean;
  isReaction(text: string): boolean;
  isNearReaction(text: string): boolean;
  nextReactionLine(chatId: string | undefined, last: string): string;
  claimsUnbackedAction(said: string): boolean;
  looksLikeRequest(userText: string): boolean;
  retryNoteFor(userText: string): string;
  needsFillerRetry(said: string, guardSaw: boolean, stepLeak: boolean, proactive: boolean, hasToolCalls: boolean, alreadyRetried: boolean): boolean;
  stripTemplateTokens(s: string): string;
  looksLikeReasoning(text: string): boolean;
  stripReasoning(text: string): string;
  echoGate(utterance: string, recentSpoken: string, nowMs: number, ownAudioEndedAt: number): boolean;
  ReplyGuard: new (opts: Record<string, unknown>) => NativeGuardInstance;
}

interface NativeGuardInstance {
  push(chunk: string): string;
  endStep(): string;
  endTurn(): string[];
  drainMoods(): string[];
  readonly said: string;
}

let cached: NativeSay | null | undefined;

function loadNative(): NativeSay | null {
  if (cached !== undefined) return cached;
  if (process.env.ALICE_SAY === "0") { cached = null; return cached; }
  try {
    const require = createRequire(import.meta.url);
    const path = fileURLToPath(new URL("../../../../native/alice-say/index.js", import.meta.url));
    cached = require(path) as NativeSay;
  } catch {
    cached = null;
  }
  return cached;
}

// ── stateless helpers ───────────────────────────────────────────────────────

export const classifySpeechAct = (text: string, prevAssistantText = "") =>
  loadNative()?.classifySpeechAct(text, prevAssistantText) as ReturnType<typeof tsClassifySpeechAct> | undefined
    ?? tsClassifySpeechAct(text, prevAssistantText);

export const isViewCorrection = (text: string): boolean =>
  loadNative()?.isViewCorrection(text) ?? tsIsViewCorrection(text);

export const rhythmCue = (text: string): boolean =>
  loadNative()?.rhythmCue(text) ?? tsRhythmCue(text);

export const isReaction = (text: string): boolean =>
  loadNative()?.isReaction(text) ?? tsIsReaction(text);

export const isNearReaction = (text: string): boolean =>
  loadNative()?.isNearReaction(text) ?? tsIsNearReaction(text);

export const nextReactionLine = (chatId: string | undefined, last: string): string =>
  loadNative()?.nextReactionLine(chatId, last) ?? tsNextReactionLine(chatId, last);

export const claimsUnbackedAction = (said: string): boolean =>
  loadNative()?.claimsUnbackedAction(said) ?? tsClaimsUnbackedAction(said);

export const looksLikeRequest = (userText: string): boolean =>
  loadNative()?.looksLikeRequest(userText) ?? tsLooksLikeRequest(userText);

export const retryNoteFor = (userText: string): string =>
  loadNative()?.retryNoteFor(userText) ?? tsRetryNoteFor(userText);

export const stripTemplateTokens = (s: string): string =>
  loadNative()?.stripTemplateTokens(s) ?? tsStripTemplateTokens(s);

export const looksLikeReasoning = (text: string): boolean =>
  loadNative()?.looksLikeReasoning(text) ?? REASONING_OPEN.test(text.trimStart());

export const stripReasoning = (text: string): string =>
  loadNative()?.stripReasoning(text) ?? tsStripReasoning(text);

export const echoGate = (utterance: string, recentSpoken: string, nowMs: number, ownAudioEndedAt: number): boolean =>
  loadNative()?.echoGate(utterance, recentSpoken, nowMs, ownAudioEndedAt) ?? tsEchoGate(utterance, recentSpoken, nowMs, ownAudioEndedAt);

export const needsFillerRetry = (
  said: string,
  o: { guardSaw: boolean; stepLeak: boolean; proactive: boolean; hasToolCalls: boolean; alreadyRetried: boolean },
): boolean =>
  loadNative()?.needsFillerRetry(said, o.guardSaw, o.stepLeak, o.proactive, o.hasToolCalls, o.alreadyRetried)
    ?? tsNeedsFillerRetry(said, o);

// ── the streaming guard ─────────────────────────────────────────────────────

export interface ReplyGuardLike {
  push(chunk: string): string;
  endStep(): string;
  endTurn(): void;
  readonly said: string;
}

class NativeGuardHandle implements ReplyGuardLike {
  private native: NativeGuardInstance;
  private fallback: ReplyGuard | null = null;

  constructor(native: NativeGuardInstance, private readonly opts: GuardOpts) {
    this.native = native;
  }

  private drainMoods(): void {
    try {
      for (const m of this.native.drainMoods()) this.opts.onMood?.(m as Mood);
    } catch { /* mood is cosmetic; speech continues */ }
  }

  private degrade(): ReplyGuard {
    this.fallback ??= new ReplyGuard(this.opts);
    return this.fallback;
  }

  push(chunk: string): string {
    if (this.fallback) return this.fallback.push(chunk);
    try {
      const out = this.native.push(chunk);
      this.drainMoods();
      return out;
    } catch {
      return this.degrade().push(chunk);
    }
  }

  endStep(): string {
    if (this.fallback) return this.fallback.endStep();
    try {
      const out = this.native.endStep();
      this.drainMoods();
      return out;
    } catch {
      return this.degrade().endStep();
    }
  }

  endTurn(): void {
    if (this.fallback) { this.fallback.endTurn(); return; }
    try {
      const openers = this.native.endTurn();
      // The runner keeps the array by reference across turns: sync in place.
      this.opts.openers.length = 0;
      this.opts.openers.push(...openers);
    } catch {
      this.degrade().endTurn();
    }
  }

  get said(): string {
    return this.fallback ? this.fallback.said : this.native.said;
  }
}

/** A ReplyGuard over the Rust addon when it is built, TypeScript otherwise. */
export function createReplyGuard(opts: GuardOpts): ReplyGuardLike {
  const nat = loadNative();
  if (!nat) return new ReplyGuard(opts);
  try {
    const instance = new nat.ReplyGuard({
      openers: [...opts.openers],
      userText: opts.userText,
      recentSentences: opts.recentSentences,
      recentTexts: opts.recentTexts,
      repair: opts.repair,
      maxSentences: opts.maxSentences,
      liveSources: opts.liveSources,
      scene: opts.scene,
      ownerName: opts.ownerName,
      ownerNameRecently: opts.ownerNameRecently,
    });
    return new NativeGuardHandle(instance, opts);
  } catch {
    return new ReplyGuard(opts);
  }
}
