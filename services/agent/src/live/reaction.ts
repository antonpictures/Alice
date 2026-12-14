// A pure reaction gets an answer in code. "Uh oh." used to reach the model with
// the memory header, the last-glance note and a full reasoning channel attached,
// and spent thirty seconds deliberating about whether an unchanged Instagram post
// mattered. It did not. The turn has no content to weigh, so nothing is weighed.

/** Reaction lexemes, punctuation and case ignored: surprise, concern, wince.
 *  Greetings, thanks and farewells are NOT here — those get a real reply, not
 *  a "What's up?". */
const REACTIONS = new Set([
  "uh oh", "oh no", "oh well", "oh boy", "oh god", "oh geez", "oh crap", "oh my",
  "no way", "oops", "ow", "ouch", "ah", "aha", "huh", "hmm", "hm", "mm", "mmm",
  "wow", "damn", "dang", "jeez", "geez", "yikes", "whoa", "woah", "ugh", "eh",
  "meh", "oof", "phew", "ahem", "lol", "haha", "hahaha", "yay", "welp",
]);

/** Normalize a turn to its bare words: lowercased, punctuation gone. */
export const reactionKey = (text: string): string =>
  text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, " ").replace(/\s+/g, " ").trim();

/**
 * The whole turn is a reaction: short, no question, no digits, nothing to look
 * up. Answered in code — no model, no reasoning, no latency.
 */
export function isReaction(text: string): boolean {
  const key = reactionKey(text);
  if (!key || key.length > 24) return false;
  if (/[?？]/.test(text) || /\d/.test(text)) return false;
  return REACTIONS.has(key);
}

/** Words that make a short turn a request rather than a reaction. */
const NOT_A_REACTION = /\b(?:what|when|why|how|who|where|which|remember|save|forget|delete|stop|look|describe|tell|explain|again|more|please|mean)\b/i;

/**
 * Short and contentless enough that the model does not need the memory header,
 * the last glance or an open budget to answer it: "oh nice", "so weird", "that
 * body". Still answered by the model — there may be something to say — but with
 * nothing to deliberate over and one sentence to say it in.
 */
/** One word or two that only makes sense as a continuation of the line just
 *  before it ("today.", "in the morning", "and then?"). A fresh turn on it
 *  alone has nothing to answer with — the earlier line must carry it. */
export const CONTINUATION = new Set([
  "today", "tonight", "tomorrow", "yesterday", "now", "then", "later", "again",
  "in the morning", "in the afternoon", "in the evening", "this morning",
  "this afternoon", "this evening", "right now",
]);

/** True for a very short turn that only continues the previous line. */
export function isContinuation(text: string): boolean {
  const key = reactionKey(text);
  if (!key || /[?？]/.test(text) || /\d/.test(text)) return false;
  return CONTINUATION.has(key);
}

/** A turn that hands the floor over without asking anything itself ("I want
 *  Carlton to answer this question", "let him respond", "answer this
 *  question"). The real question is the one before it; answered alone, this
 *  turn is a meta-request and the actual ask gets lost. */
const META_ADDRESS = /\b(?:want|need|let|ask|have|get)\s+(?:\w+\s+){0,2}?(?:to\s+)?(?:answer|respond|weigh in)\b|\banswer this question\b|\bweigh in on (?:this|that|it)\b/i;
export function isMetaAddress(text: string): boolean {
  return META_ADDRESS.test(text.trim());
}

export function isNearReaction(text: string): boolean {
  const key = reactionKey(text);
  if (!key || /[?？]/.test(text) || /\d/.test(text)) return false;
  if (key.split(" ").length > 6) return false;
  return !NOT_A_REACTION.test(key) && !isReaction(text);
}

/** Lines a pure reaction is answered with, rotating per chat. */
export const REACTION_LINES = ["What's up?", "What happened?", "What is it?", "What's wrong?"];

/** Rotation counters, one per chat (module-level: the runner lives per session). */
const reactionCounters = new Map<string, number>();

/**
 * The next line for a reaction, per chat: rotated, and never the one said
 * last. A fixed answer sounds canned the second time it comes back, which is
 * the whole reason this set rotates instead of one line standing forever.
 */
export function nextReactionLine(chatId: string | undefined, last: string): string {
  const key = chatId ?? "default";
  const n = (reactionCounters.get(key) ?? 0) + 1;
  reactionCounters.set(key, n);
  let line = REACTION_LINES[n % REACTION_LINES.length]!;
  if (line === last) line = REACTION_LINES[(n + 1) % REACTION_LINES.length]!;
  return line;
}
