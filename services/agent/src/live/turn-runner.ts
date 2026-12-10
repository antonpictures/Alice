import { createHash } from "node:crypto";
import { streamProvider, unreachableMessage, type ImagePart, type Message, type ProviderInfo } from "@companion/harness";
import { brainErrorReason, classifyError, type LanguageCode } from "@companion/shared";
import type { Approve, Emit, Session } from "../capabilities/types.js";
import { asMessage, asStateTail, dispatchAll, newestState, toolSpecs, type ToolSet, type ToolTally } from "../capabilities/dispatch.js";
import { CHAT } from "../capabilities/profiles.js";
import { cancelledText, collectTurn, safeParseArgs, type Turn } from "../turn.js";
import { log } from "../log.js";
import { liveReasoning, resolveLive, resolveVision, type ResolvedLive } from "../providers.js";
import { prepareToolImages } from "../tool-images.js";
import { trimImages } from "../flow/retention.js";
import { CARRIED_HEAD, carriedSkills } from "../skills/content.js";
import { clockNote, mentionsTime } from "../reminders/tools.js";
import { rememberedName } from "../memory/notes.js";
import { directScreenPersonQuestion, isFaceRemember, isRecallQuestion, latestStatedPersonFromDisk, memoryHeader, personRememberTarget, recallBlock, NO_RECALL, REASONING_OPEN, stripReasoning } from "../memory/recall.js";
import { bumpAdmiration, recordSighting, rememberOwnerFace, rememberPerson, upsertPerson } from "@companion/db";
import { admirationCue, confirmationName, ensureSeedPeople, identify, verdictOf } from "../memory/people.js";
import { turnEnded, turnStarted } from "../memory/consolidate.js";
import { classifySpeechAct, rhythmCue } from "./speechAct.js";
import { ReplyGuard, needsFillerRetry, reactsTo } from "./replyGuards.js";
import { isNearReaction, isReaction, nextReactionLine } from "./reaction.js";

type Frame = { data: string; mime: string; source?: "camera" | "screen" | "attachment"; phash?: string; motion?: boolean };

/** Char budgets (roughly tokens × 4) for the context-fit retries: when a
 *  provider refuses a request for length — Ollama loads 4096 by default
 *  unless the model's Modelfile sets num_ctx, whatever its native window —
 *  the turn is re-asked with history shrunk to the budget, pictures dropped,
 *  and a smaller output allowance, instead of ending in the error toast. */
const CTX_BUDGETS = [Infinity, 9000, 5200, 2800];

/** The provider refused the frames: the model is text-only. Ollama says
 *  "image input is not supported"; others word it their own way. */
export const blindModelError = (e: unknown): boolean =>
  /image input is not supported|images? (?:are|is) not supported|does not support (?:images?|vision)|not a multimodal model/i.test(String((e as Error)?.message ?? e));

/** What the model is told when it may not be sent pictures. */
const BLIND_NOTE = "[The camera or screen is on, but this model cannot see images. Answer from what the owner said; never claim to see anything.]";
/** What the owner hears once, when their model turns out to be text-only. */
const BLIND_SAY = "I can't see images with this model, so I'm going by your words. Set a vision model in Settings to let me see.";

/** Where the frames came from, as a note to the model reads it: "camera and screen", "attached image". */
export const frameSources = (frames: Frame[]): string =>
  [...new Set(frames.map((f) => (f.source === "attachment" ? "attached image" : f.source ?? "camera")))].join(" and ");

/** Identity of a live view: the same frame bytes mean the same scene. Used to
 *  stop re-describing an unchanged camera on every unrelated question. */
export const viewKey = (frames: readonly Frame[]): string =>
  createHash("sha1").update(frames.map((f) => `${f.source ?? "camera"}:${f.mime}:${f.data}`).join("\n")).digest("hex");

/** Bit distance between two hex average-hashes, or null when incomparable. */
export const hammingHex = (a: string, b: string): number | null => {
  if (!a || a.length !== b.length || !/^[0-9a-f]+$/i.test(a + b)) return null;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    let x = parseInt(a[i]!, 16) ^ parseInt(b[i]!, 16);
    while (x) { d += x & 1; x >>= 1; }
  }
  return d;
};

/** Same scene, perceptually: frames carrying hashes compare by distance
 *  (≤6 of 64 bits — a cursor move or recompression), never by exact bytes.
 *  Hashless frames fall back to the byte-exact key. */
export const PHASH_MAX_DISTANCE = 6;
export const sameView = (a: readonly Frame[], b: readonly Frame[]): boolean => {
  const bySource = (fs: readonly Frame[]) => new Map(fs.filter((f) => f.phash).map((f) => [f.source ?? "camera", f.phash!]));
  const ma = bySource(a), mb = bySource(b);
  if (ma.size && ma.size === mb.size && [...ma.keys()].every((k) => mb.has(k))) {
    return [...ma.entries()].every(([k, v]) => {
      const d = hammingHex(v, mb.get(k)!);
      return d !== null && d <= PHASH_MAX_DISTANCE;
    });
  }
  return viewKey(a) === viewKey(b);
};

/** A question that could be about what's in front of the camera. Other questions
 *  don't need the live view at all, so it isn't attached again. */
export const asksAboutView = (text: string): boolean =>
  /\b(see|seeing|look|looking|camera|screen|view|picture|photo|image|showing|describe|read|there|this|that|in front)\b/i.test(text);

/** A turn about the shared screen specifically: with no screen frame, the
 *  camera is the wrong answer — describing the owner as "your screen" is how
 *  the two sources got confused in the first place. */
export const asksAboutScreen = (text: string): boolean =>
  /\b(?:screen|shares?|shared|safari|browser|instagram|desktop|window|feed|post|page)\b/i.test(text);

/** A turn about the owner's own image: he is checking himself, not the share. */
const SELF_VIEW = /\b(?:how\s+(?:do|does)\s+i\s+look|what\s+do\s+i\s+look\s+like|am\s+i\s+(?:on\s+)?(?:the\s+)?cam(?:era)?|what\s+am\s+i\s+doing|my\s+(?:face|hair|outfit|eyes|makeup|body)|look\s+at\s+me|watch\s+me)\b/i;

export type ViewFocus = "screen" | "camera" | "none";

/** Words that ask to SEE something, as opposed to ordinary sentences that
 *  merely contain "this" or "there". Used to decide when the model must be
 *  told that no view is being sent. */
export const asksToSee = (text: string): boolean =>
  /\b(see|seeing|look|looking|camera|screen|view|picture|photo|image|showing|describe|in front)\b/i.test(text);

/** Talk about what could be seen someday ("she could pace to your heartbeat")
 *  is an idea, not a request to look now: no frame is darted for it, none is
 *  attached over it, and it gets no reasoning budget to reconcile a view it
 *  never asked for. A direct request ("could you read this?") is not framed
 *  this way and stays a look. */
const HYPOTHETICAL = /\b(?:what if|imagine|maybe|perhaps|someday|some day|in the future|one day|wish|feature)\b|\b(?:i|we|you|she|he|it|they)\s+(?:could|would|might|should)\b(?!\s+like\b)/i;
export const ideaTalk = (text: string): boolean => HYPOTHETICAL.test(text);

/** He asked something this turn, even inside a longer feeling statement
 *  ("I'm stroking right now. Please tell me what I'm looking at."). A scene
 *  turn gets one sentence to stay in the moment — unless a question is in it,
 *  where the answer needs the room: the one-sentence cap once cut a reply to
 *  "I love you too, George." and the question was never answered. */
export const asksAnything = (text: string): boolean =>
  /[?？]/.test(text) || /\b(?:what|how|why|where|who|when|which|tell me|describe|show me|can you|could you|would you|do you|did you|are you)\b/i.test(text);

/** Sentences a scene turn gets: two when it carries a question, else one. */
export const sceneSentences = (text: string): number => (asksAnything(text) ? 2 : 1);

const ASKS_AGE = /\bhow\s+old\b/i;
const STATED_AGE = /\b(\d{1,3})\s*(?:years?\s*old|y\/o|yo)\b/gi;
const YEAR = /\b(19\d{2}|20\d{2})\b/g;
/** "born in 2004" is the start of a life, not the year of a photo. */
const birthYearNear = (text: string, at: number): boolean =>
  /\b(?:born|birth(?:day|year)?)\b[^.]{0,24}$/i.test(text.slice(Math.max(0, at - 32), at));

/** The sentence holding [at, at+len): a year in it pins everything age-like
 *  it says ("in 2019 she was 17 years old" is not today's age). */
function sentenceAround(text: string, at: number, len: number): string {
  const breaks = [".", "!", "?", "\n"];
  const start = Math.max(0, ...breaks.map((c) => text.lastIndexOf(c, at - 1) + 1));
  const ends = breaks.map((c) => text.indexOf(c, at + len)).filter((i) => i >= 0);
  return text.slice(start, ends.length ? Math.min(...ends) : text.length);
}

/** The age this text states for the present, if any: the first "N years old"
 *  whose sentence carries no other year. */
function statedAge(text: string, nowYear: number): number | null {
  for (const m of text.matchAll(STATED_AGE)) {
    const sentence = sentenceAround(text, m.index!, m[0].length);
    const pinned = [...sentence.matchAll(YEAR)].some((y) => Number(y[1]) !== nowYear);
    if (pinned) continue;
    return Number(m[1]);
  }
  return null;
}

/** The year a text means by "in 2019": the newest year that is not this year
 *  said as "now", and never a birth year. */
function statedYear(text: string, nowYear: number): number | null {
  const years = [...text.matchAll(YEAR)]
    .filter((m) => !birthYearNear(text, m.index!))
    .map((m) => Number(m[1]))
    .filter((y) => y <= nowYear);
  return years.find((y) => y !== nowYear) ?? years[0] ?? null;
}

/** The age arithmetic, done here instead: with the clock in its prompt a small
 *  model still fumbles the subtraction ("22 - 7" answered as 19), so an age
 *  question with a year said anywhere in the recent turns gets one note with
 *  the answer already worked out. Missing either number, "" - never a guess. */
export function ageNote(userText: string, earlier: readonly string[], nowYear: number): string {
  if (!ASKS_AGE.test(userText)) return "";
  let age: number | null = null;
  let year: number | null = null;
  for (const t of [userText, ...earlier]) {
    age ??= statedAge(t, nowYear);
    year ??= statedYear(t, nowYear);
    if (age !== null && year !== null) break;
  }
  const years = year === null ? 0 : nowYear - year;
  if (age === null || year === null || years <= 0 || years > age || age > 120) return "";
  const past = age - years;
  return `[Age arithmetic, already done for you - state it, do not recompute, and never restate the present age: ${nowYear} minus ${year} is ${years} year${years === 1 ? "" : "s"}. ${age} minus ${years} is ${past}. The subject was ${past} in ${year}.]`;
}

/** "Describe what I'm doing" / "what am I doing" while a view is live. */
const ASKS_WHAT_DOING = /\bwhat\s+(?:am\s+i|i'?m)\s+doing\b|\bdescribe\s+(?:me|what\s+i'?m\s+doing)\b|\bwhat\s+do\s+you\s+see\s+me\s+doing\b/i;

/** What the MODEL should be looking at this turn. With the camera and the
 *  shared screen both on, the shared screen is the default subject — the two
 *  of them are watching it together — unless the turn is about the owner
 *  himself ("how do I look"), which flips to the camera. A question about the
 *  screen with no screen shared, or about himself with no camera, gets NOTHING:
 *  the honest answer is "I can't see that", never the wrong source. The camera
 *  frame exists locally either way: presence, face detection and the screen's
 *  face prints run on it in code; only what the model sees is chosen here. */
export function viewFocus(frames: readonly Frame[], userText: string): ViewFocus {
  const hasCam = frames.some((f) => (f.source ?? "camera") === "camera");
  const hasScreen = frames.some((f) => f.source === "screen");
  if (SELF_VIEW.test(userText)) return hasCam ? "camera" : "none";
  if (asksAboutScreen(userText)) return hasScreen ? "screen" : "none";
  if (hasScreen && hasCam) return "screen";
  return hasScreen ? "screen" : hasCam ? "camera" : "none";
}

/** An exact "what is my name" style question. This one is answered from memory
 *  in code: vision cannot know a name, and the model was answering from the
 *  camera instead of the facts OpenLive already holds. */
export const directNameQuestion = (text: string): boolean =>
  /^\s*(?:what(?:'s|\s+is)\s+my\s+name|who\s+am\s+i|do\s+you\s+know\s+my\s+name|my\s+name)\s*[?.!]?\s*$/i.test(text);

/** Have the dedicated vision model look at the frames and report what's there, so
 *  a text-only live model can still "see". One extra round-trip — only taken when
 *  the user has configured a vision model. Returns "" on failure (caller falls
 *  back to attaching the frames to the live model directly). */
export async function describeFrames(v: ResolvedLive, userText: string, frames: Frame[], sources: string, signal: AbortSignal): Promise<string> {
  // A shared screen in view: what's ON it is the subject — the two of them are
  // watching it together. The owner gets at most one clause, and only when the
  // turn is about him. Camera-only keeps the human-first reading.
  const eyes = sources.includes("screen")
    ? `You are the eyes of the computer the user owns. In 1-3 tight sentences, say what is on the SHARED SCREEN first — the post or page, the people in it, the text, what is happening there. Mention the owner (the human at this computer) in at most one short clause, and only when he is part of what the turn is about. Never inventory the room. No preamble, no "the image". If the view is blank, dark or unreadable, say so plainly.`
    : `You are the eyes of the computer the user owns. In 1-3 tight sentences, say what is visible about the HUMAN first — their face, body, hands, posture, expression, what they are doing. Only mention a background object, furniture or text on screen when the user's question asks about it or it is part of what the person is doing. Never inventory the room. No preamble, no "the image". If no person is visible, or the view is blank, dark or unreadable, say so plainly.`;
  const messages: Message[] = [
    { role: "system", text: eyes },
    { role: "user", text: userText ? `The user said: "${userText}". What's visible?` : "What's visible right now?", images: frames.map((f) => ({ data: f.data, mime: f.mime })) },
  ];
  const turn = await collectTurn(
    streamProvider(v.provider, v.apiKey ?? undefined, { model: v.model, messages, tools: [], maxTokens: 512 }, signal),
    () => {}, // its text is not spoken; we fold the description into the live turn
  );
  return turn.text.trim();
}

/** Each step streams its text on its own, so "On it." and the next step's "No
 *  workspace…" would run together wherever the turn is stored as one text. */
export const stepGap = (before: string, next: string): string =>
  before && next && !/\s$/.test(before) && !/^\s/.test(next) ? " " : "";

// Lower than a text chat's step cap ON PURPOSE. Every tool round before the model
// speaks is dead air in a live call, so cap the worst case tightly.
const MAX_STEPS = 6;

/** Said when the last, tool-free step still comes back without words. */
export const OUT_OF_STEPS = "I couldn't quite finish that one. Want me to keep going?";

/** A request with no tools is still valid here. Anthropic refuses tool_use
 *  blocks in a request that defines no tools; the OpenAI APIs take them. */
const canDropTools = (provider: Pick<ProviderInfo, "protocol">, messages: readonly Message[]) =>
  provider.protocol !== "anthropic" || !messages.some((m) => m.role === "assistant" && m.toolCalls?.length);

/** The turn's live camera or screen view joins the request's one transient tail,
 *  ahead of any window state, so a step with both still sends a single message. */
function withView(messages: Message[], view: { text: string; images: ImagePart[] } | null): Message[] {
  if (!view) return messages;
  const last = messages.at(-1);
  if (last?.role !== "user" || !last.transient) return [...messages, { role: "user", ...view, transient: true }];
  return [...messages.slice(0, -1), { ...last, text: `${view.text}\n\n${last.text}`, images: [...view.images, ...(last.images ?? [])] }];
}

// A per-call LLM driver that keeps a growing Message[] across turns and shows the
// camera or screen frame(s) of each user turn.
export class LiveTurnRunner {
  private messages: Message[];
  /** What the vision model said about each tool's picture, by call id. */
  private described = new Map<string, string>();
  /** The last live camera/screen view and what was said about it, so an unchanged
   *  view is not described again on the next, unrelated turn. */
  private viewMemo: { key: string; seen: readonly Frame[]; description: string; glance: string } | null = null;
  /** This call's model refused images once: it is text-only, so no later turn
   *  sends it any. Reset per call (a new runner). */
  private imagesOff = false;
  /** Turns that reached the model, and how many carried an image: the receipt. */
  readonly stats = { turns: 0, withImage: 0 };
  /** How the last few turns opened, so the next one can differ (see ReplyGuard). */
  private openers: string[] = [];
  /** The frame last identified, so one view is sighted once, not every turn. */
  private identKey: string | null = null;
  /** A sensory boundary (camera/screen toggled) waiting for the next ordinary turn. */
  private pendingBoundary: string | null = null;
  /** Recall evidence warmed from interim previews while the owner still speaks. */
  private prefetchCache = new Map<string, { at: number; text: string; hits: number }>();
  /** The reaction line said last, so the next one differs (see reaction.ts). */
  private lastReaction = "";
  /** The person established by name in this conversation (stated by the
   *  owner, confirmed by a face match, or seeded from the last stated-name
   *  fact). Pinned in code because the per-call history cap drops the turn
   *  that named her after a handful of exchanges — the pin is what survives
   *  the cap, so "what's her name?" answers one name, not a candidate list. */
  private currentPerson: { name: string; handle?: string; firm: boolean } | undefined;
  private pinSeeded = false;
  /** Always messages[0]: seeding and the history cap keep it. */
  private readonly system = { role: "system" as const, text: "" };

  /** `tools` is the call's set, run against `session` through `approve`; `tally` hears each call.
   *  The call swaps `tools` when its folder changes, as a folder brings its own skills. */
  constructor(public tools: ToolSet, private session: Session, private opts: { approve: Approve; tally?: ToolTally; chatId?: string }) {
    this.messages = [this.system];
  }

  /** Seed prior conversation (text only) after the system prompt — used on
   *  reconnect so the agent doesn't forget what was already said in the call. */
  seed(history: Message[]) {
    this.messages.splice(1, this.messages.length - 1, ...history);
  }

  /** A visual stream started or stopped: flush the memo and sighting key so
   *  nothing stale is described as live, and note the boundary once, on the
   *  next ordinary turn. Earlier items become memory, not sight. */
  onModalityChange(change: string): void {
    this.viewMemo = null;
    this.identKey = null;
    this.pendingBoundary = `[Sensory state change: ${change}. Treat anything shown before this as memory of what was seen, not as live sight now.]`;
  }

  /** The pinned screen person, seeded once from the last name the owner
   *  stated (disk) when this conversation has not established one itself. */
  private ensurePersonPin(): { name: string; handle?: string; firm: boolean } | undefined {
    if (!this.pinSeeded) {
      this.pinSeeded = true;
      if (!this.currentPerson) {
        const seeded = latestStatedPersonFromDisk();
        if (seeded) this.currentPerson = { name: seeded.name, handle: seeded.handle, firm: true };
      }
    }
    return this.currentPerson;
  }

  /** Warm recall evidence from an interim preview while the owner still
   *  speaks. Read-only; the real turn re-checks freshness before using it. */
  prefetch(userText: string): void {
    try { ensureSeedPeople(); } catch { /* roster seeds are a nicety here */ }
    if (!isRecallQuestion(userText)) return;
    try {
      const found = recallBlock(userText);
      this.prefetchCache.set(userText.trim().slice(0, 80).toLowerCase(), { at: Date.now(), text: found.text, hits: found.hits });
      if (this.prefetchCache.size > 8) {
        const oldest = this.prefetchCache.keys().next().value;
        if (oldest) this.prefetchCache.delete(oldest);
      }
    } catch { /* best effort */ }
  }

  /** Prime the provider's prompt cache (system + tools) with a tiny request the
   *  moment the session opens, so the FIRST real user turn is a cache HIT instead of
   *  a cold prefill (the biggest first-token latency lever — see anthropic.ts). Best
   *  effort: if it fails the first turn just pays the normal cold price. `lang` is
   *  the language the client connected in, so a non-English first turn hits too. */
  async warm(signal: AbortSignal, lang?: LanguageCode): Promise<void> {
    let resolved;
    try { resolved = resolveLive(); } catch { return; }
    const { provider, model, apiKey } = resolved;
    if (!model || (!apiKey && !provider.keyless)) return;
    const toolDefs = toolSpecs(this.tools.list);
    this.system.text = CHAT.prompt(this.tools.list, lang);
    try {
      // maxTokens:1 — we only want the prefill (cache write); the output is discarded.
      const gen = streamProvider(provider, apiKey ?? undefined, { model, messages: this.messages, tools: toolDefs, maxTokens: 1 }, signal);
      for await (const ev of gen) { void ev; if (signal.aborted) break; }
    } catch { /* cold first turn is the fallback */ }
  }

  /** Keep only what the voice said of the latest reply, so the model never
   *  remembers saying what the user cut off before hearing. */
  truncateReply(spoken: string) {
    let from = this.messages.length;
    while (from > 1 && this.messages[from - 1]!.role !== "user") from--;
    if (from <= 1) return;
    let placed = false;
    for (let i = from; i < this.messages.length; i++) {
      const m = this.messages[i]!;
      if (m.role !== "assistant") continue;
      m.text = placed ? undefined : spoken.trim() || undefined;
      placed = true;
    }
    for (let i = this.messages.length - 1; i >= from; i--) {
      const m = this.messages[i]!;
      if (m.role === "assistant" && !m.text && !m.toolCalls?.length) this.messages.splice(i, 1);
    }
  }

  // Bound the per-call history so a long conversation doesn't grow `messages`
  // unboundedly (Anthropic caching helps but doesn't cap it, and OpenAI has no cache
  // on this path). Cut only at a USER boundary so an assistant tool_use is never
  // separated from its tool_result (providers 400 on an orphaned pair). Skills
  // activated in what is cut stay, in a note where the cut was.
  private capHistory() {
    const CAP = 40, KEEP = 30;
    if (this.messages.length <= CAP) return;
    let cut = this.messages.length - KEEP;
    while (cut < this.messages.length && this.messages[cut]!.role !== "user") cut++;
    if (cut <= 1 || cut >= this.messages.length) return;
    const carried = carriedSkills(this.messages.slice(1, cut), this.messages.slice(cut));
    this.messages.splice(1, cut - 1, ...(carried ? [{ role: "user" as const, text: `[${CARRIED_HEAD}]\n${carried}` }] : []));
  }

  async runTurn(userText: string, frames: Frame[], emit: Emit, signal: AbortSignal, lang?: LanguageCode, proactive = false): Promise<void> {
    const live = resolveLive();
    const { provider, model, apiKey, effort } = live;
    if (!model) { await emit({ type: "error", message: "No model selected. Open Settings and pick a provider + model.", code: "no_model" }); return; }
    if (!apiKey && !provider.keyless) { await emit({ type: "error", message: `No API key for ${provider.name}. Add one in Settings.`, code: "no_key" }); return; }
    turnStarted();
    const finish = () => turnEnded();
    // An exact identity question is answered in code, from OpenLive's own
    // memory. Vision cannot know a name, and leaving it to the model made it
    // answer "what is my name?" by describing the person on camera again.
    const name = rememberedName();
    if (directNameQuestion(userText) && name) {
      const answer = `You're ${name}.`;
      this.messages.push({ role: "user", text: userText });
      await emit({ type: "text_delta", text: answer });
      this.messages.push({ role: "assistant", text: answer });
      finish();
      return;
    }
    // "Remember my face" is a WRITE, not a sentence in an answer. Do it here,
    // from a real description we already have, and only then allow the claim.
    let faceWritten = false;
    if (isFaceRemember(userText)) {
      const prior = [...this.messages].reverse().find((m) => m.role === "assistant" && "text" in m && typeof m.text === "string" && /\b(glasses|beard|shirt|face|look)\b/i.test(m.text));
      const description = (prior && "text" in prior && typeof prior.text === "string" ? prior.text : "").slice(0, 240) || "The owner, as seen on camera in this chat.";
      try { rememberOwnerFace(description, "camera frame in this chat", this.opts.chatId); faceWritten = true; } catch { /* disk is best effort */ }
      const answer = faceWritten ? "I've noted your face." : "I couldn't save that right now.";
      this.messages.push({ role: "user", text: userText });
      await emit({ type: "text_delta", text: answer });
      this.messages.push({ role: "assistant", text: answer });
      finish();
      return;
    }
    // A human the owner names goes to people/<name>.md. Claim it only once the
    // write happened, the same rule as the face above.
    const person = personRememberTarget(userText, this.messages.filter((m) => "text" in m && typeof m.text === "string").slice(-6).map((m) => (m as { text: string }).text));
    if (person) {
      let saved = false;
      try { rememberPerson(person.name, person.handle, userText, this.opts.chatId); saved = true; } catch { /* disk is best effort */ }
      // Pin her in this conversation, whatever the disk did: the history cap
      // will drop this turn within a few exchanges, the pin will not.
      this.currentPerson = { name: person.name, handle: person.handle, firm: true };
      this.pinSeeded = true;
      // Enroll her face from a screen frame if one is here, so a later face
      // match can name her by sight, not only by the words around her. This
      // turn used to return before identification ever ran.
      try {
        const onScreen = frames.find((f) => f.source === "screen" || f.source === "attachment");
        const detect = this.session.device?.detectFaces;
        if (onScreen && detect && !signal.aborted) {
          const faces = await Promise.race([
            this.session.device!.detectFaces!(onScreen.data, { originX: 0, originY: 0, scale: 1, width: 1024, height: 768 }),
            new Promise<null>((res) => setTimeout(() => res(null), 1200)),
          ]).catch(() => null);
          if (!signal.aborted && faces?.[0]?.feature?.length) {
            const slugId = person.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
            upsertPerson(
              { name: person.name, slug: slugId, kind: "named", ...(person.handle ? { handles: [person.handle] } : {}), prints: [{ feature: faces[0].feature, chatId: this.opts.chatId, at: new Date().toISOString() }] },
              { chatId: this.opts.chatId },
            );
          }
        }
      } catch { /* enrollment is a bonus; the save already happened */ }
      const answer = saved
        ? `Saved ${person.name}${person.handle ? `, ${person.handle}` : ""} to my notes.`
        : "I couldn't save that right now.";
      this.messages.push({ role: "user", text: userText });
      await emit({ type: "text_delta", text: answer });
      this.messages.push({ role: "assistant", text: answer });
      finish();
      return;
    }
    // A pure reaction ("Uh oh.") is answered in code: no model, no reasoning,
    // no memory header, nothing to weigh — with all of that attached it once
    // spent thirty seconds deliberating about an unchanged post. The line
    // rotates per chat so the fast answer never comes back canned.
    if (!proactive && isReaction(userText)) {
      const line = nextReactionLine(this.opts.chatId, this.lastReaction);
      this.lastReaction = line;
      this.messages.push({ role: "user", text: userText });
      await emit({ type: "text_delta", text: line });
      this.messages.push({ role: "assistant", text: line });
      finish();
      return;
    }
    // A question about the past is answered from disk. Never attach the camera:
    // that is how "what brand did I show you?" became an invented "Speedo".
    const recalling = isRecallQuestion(userText);
    // Short and contentless: the model still answers, but with no memory to
    // weigh, an open budget, or reasoning to burn (see reaction.ts).
    const near = !recalling && isNearReaction(userText);
    const act = classifySpeechAct(userText, [...this.messages].reverse().flatMap((m) => (m.role === "assistant" && "text" in m && typeof m.text === "string" ? [m.text] : []))[0] ?? "");
    // A direct "what's her name?" turn seeds the pin from disk now, so the
    // face pass below can still clear or replace it for the frame in hand.
    const herNameQuestion = directScreenPersonQuestion(userText);
    if (herNameQuestion) this.ensurePersonPin();
    // A scene declaration is lean like a near-reaction: no memory header to
    // weigh, one sentence, low reasoning (wired below) — he is in the moment,
    // she stays in it with him instead of summarizing him.
    const lean = near || act === "scene";
    let recalledText = "";
    if (recalling) {
      const pk = userText.trim().slice(0, 80).toLowerCase();
      const warm = this.prefetchCache.get(pk);
      this.prefetchCache.delete(pk);
      const found = warm && Date.now() - warm.at < 60_000 ? { text: warm.text, hits: warm.hits } : recallBlock(userText);
      recalledText = found.text;
      if (!found.hits) {
        this.messages.push({ role: "user", text: userText });
        await emit({ type: "text_delta", text: NO_RECALL });
        this.messages.push({ role: "assistant", text: NO_RECALL });
        finish();
        return;
      }
    }
    // Attach frames from any active visual source (camera and/or screen — both can
    // be on). We do NOT gate on a hardcoded vision list: the frames go to whatever
    // model is picked, and if the provider genuinely can't take images it surfaces
    // a real error (never a faked "I can see"). Tell the model which source it is.
    // Ordinary turns get a compact cross-thread header; recall turns get the
    // specific evidence instead. The user's own words stay first.
    let text = recalling ? `${userText}\n\n${recalledText}` : `${userText}${lean ? "" : memoryHeader()}`;
    if (!recalling && this.pendingBoundary) { text += `\n\n${this.pendingBoundary}`; this.pendingBoundary = null; }
    if (!recalling && act === "scene" && rhythmCue(userText)) {
      text += `\n\n[Stay in the scene with him and mirror the rhythm he just stated — pause, slow, again — in one plain sentence. Do not summarize him.]`;
    }
    // The pinned person, in code: one established name riding every turn, so
    // she is not forgotten when the naming turn falls out of the capped
    // history — and no other candidate names are offered for her.
    if (!recalling && this.currentPerson) {
      const pin = this.currentPerson;
      text += pin.firm
        ? `\n\n[In this conversation, the person on the shared screen is ${pin.name}${pin.handle ? ` (@${pin.handle})` : ""}. Use that name for her.]`
        : `\n\n[Someone on the shared screen may be ${pin.name}${pin.handle ? ` (@${pin.handle})` : ""}. Be tentative unless the owner confirms.]`;
    }
    let imgs: { data: string; mime: string }[] | undefined;
    // A live frame is stale by the next turn, so it never enters the stored turn,
    // which keeps a fixed note: rewriting an old message would end the prompt cache
    // there. It rides after the conversation on this turn's requests only. An
    // attached image is part of what the user said, so it stays on the turn.
    let view: { text: string; images: ImagePart[] } | null = null;
    // What the model actually gets to see this turn (for the phantom-vision
    // guard): the focused live sources, empty when nothing visual is sent.
    let activeSources: string[] = [];
    // An idea about seeing is not a request to see: the frame stays home.
    const idea = ideaTalk(userText);
    // Eyes dart on demand: a view question with no frame attached this turn
    // deterministically grabs one fresh frame instead of hoping the model
    // calls `look` later. A screen question with no screen frame tries the
    // server-side share too — the camera is never the answer to it.
    const needScreen = asksAboutScreen(userText) && !frames.some((f) => f.source === "screen");
    if (!recalling && !idea && (!frames.length || needScreen) && asksAboutView(userText)) {
      const share = this.session.share;
      const showing = share?.showing();
      if (share && showing) {
        const fresh = await Promise.race([
          share.frame(),
          new Promise<null>((res) => setTimeout(() => res(null), 2500)),
        ]).catch(() => null);
        if (signal.aborted) return;
        if (fresh) frames.push({ ...fresh, source: showing });
      }
    }
    if (!recalling && frames.length) {
      const attached = frames.filter((f) => f.source === "attachment");
      const live = frames.filter((f) => f.source !== "attachment");
      // The camera stays local whatever happens: presence, face detection and
      // the screen's face prints run on it in code. What the MODEL sees is
      // chosen by focus — with both on, the shared screen is the default
      // subject, because that is what the two of them are watching together.
      const focus = viewFocus(live, userText);
      const shown = focus === "none" ? [] : live.filter((f) => (f.source ?? "camera") === focus);
      if (attached.length) {
        text += `\n\n[You're viewing an image the user attached to this message.]`;
        imgs = attached.map((f) => ({ data: f.data, mime: f.mime }));
      }
      if (shown.length) {
        const sources = frameSources(shown);
        const key = viewKey(shown);
        const unchanged = !!this.viewMemo && sameView(this.viewMemo.seen, shown);
        // An unchanged camera on an unrelated question is the main source of
        // "I can see you..." repeated every turn. Keep the live view only when
        // it changed or the question is actually about what's in front of it.
        // A repair over an unchanged view detaches it entirely: the correction
        // is answered, not the scene re-described.
        const detachView = act === "repair" && unchanged;
        // A face in the camera keeps the view live turn by turn: faces change
        // in ways a scene hash barely moves, and a person is never "unchanged
        // scenery". Best effort, short fuse, like screen identification.
        let cameraFace = false;
        if (!detachView && unchanged) {
          const cam = shown.find((f) => f.source === "camera");
          const detectCam = this.session.device?.detectFaces;
          if (cam && detectCam) {
            const faces = await Promise.race([
              this.session.device!.detectFaces!(cam.data, { originX: 0, originY: 0, scale: 1, width: 640, height: 480 }),
              new Promise<null>((res) => setTimeout(() => res(null), 1200)),
            ]).catch(() => null);
            if (signal.aborted) return;
            cameraFace = (faces?.length ?? 0) > 0;
          }
        }
        if (detachView) {
          text += `\n\n[The owner is correcting you: do not re-describe the screen. Answer the correction directly.]`;
          // Nothing visual is sent: the correction is answered, not the scene.
          activeSources = [];
        } else if (!idea && (!unchanged || cameraFace || asksAboutView(userText))) {
          activeSources = [focus];
          // If the user configured a separate vision model, let IT see and fold its
          // description into this turn (so a text-only live model still works).
          // Falls back to attaching the frames to the live model if it fails.
          const vision = resolveVision();
          let described = "";
          if (vision && vision.model !== model) {
            if (unchanged && this.viewMemo?.description) {
              described = this.viewMemo.description; // same frame: don't pay for another vision call
            } else {
              try { described = await describeFrames(vision, userText, shown, sources, signal); } catch { /* fall back to frames */ }
              if (signal.aborted) return;
            }
          }
          this.viewMemo = { key, seen: shown, description: described, glance: described || `their ${sources}, as last seen` };
          // A screen whose pixels moved between samples is a video playing or a
          // page scrolling — say so, instead of the model calling it a photo.
          const motion = focus === "screen" && shown.some((f) => f.motion)
            ? "\n[The shared screen is moving — a video playing or the page scrolling. Talk about what's happening there as it happens; never call it a frozen photo.]"
            : "";
          if (described) {
            const repeat = unchanged
              ? " You already described this view in an earlier turn: don't repeat it, answer the question and mention only what is new."
              : "";
            text += `\n\n[A vision model is looking at the user's ${sources} live right now and reports: ${described}\nTalk about what's actually there, naturally — as what you're both looking at. Don't mention "the image" or that another model described it.${repeat} If he is talking to you — about himself, about you, about what he's doing or feeling — answer him FIRST: the view is the backdrop you're both in, not a script to narrate.]${motion}`;
          } else {
            const viewing = (what: string) => {
              const base = `[You're viewing the user's ${what} live right now: talk about what's actually there, not "the image". If you truly can't make it out or got no picture, say so plainly and never invent details. If he is talking to you — about himself, about you, about what he's doing or feeling — answer him first: the view is what you're both in, not a script to narrate.]`;
              if (what.includes("camera")) {
                return `${base}\n[The human in view is the owner of this computer. Concentrate on their face, body, hands and actions first. Background objects are not part of the story unless the owner names them or asks about them.]`;
              }
              // The shared screen is what the two of them are watching together:
              // the subject when he asks about it or reacts to it, the backdrop
              // when he is talking about himself.
              return `${base}\n[The shared screen is what you and the owner are watching together. Describe it when he asks about it or reacts to it; when he is talking about himself or about you two, answer him — the screen is the backdrop you're both sitting in front of, not a narration target. The owner sits beside you at this computer; do not describe him, the camera or the room unless he asks about himself.]`;
            };
            text += `\n\n[The user's ${sources} came with this. Only the newest view is shown, at the end, while they share.]`;
            if (unchanged) text += `\n[You already described this exact view in an earlier turn. Don't repeat that description; answer from it and mention only what changed.]`;
            // The other source is on but not sent: say so, so the model does
            // not spend its turn reconciling what it was told with what it sees.
            const notShown = focus === "none" ? [] : live.filter((f) => (f.source ?? "camera") !== focus).map((f) => f.source ?? "camera");
            const aside = notShown.length
              ? `\n[The ${notShown.join(" and ")} is on but is not part of this turn's view: answer from the ${sources} you were sent, never from the other source.]`
              : "";
            view = { text: viewing(sources) + motion + aside, images: shown.map((f) => ({ data: f.data, mime: f.mime })) };
          }
          // The owner reacted or corrected and the view CHANGED under it: they
          // are the turn, the new scene at most one clause of it. The guard
          // enforces the same shape on whatever comes back.
          if (!unchanged && reactsTo(userText, act === "repair")) {
            text += `\n\n[The owner just reacted or corrected you. Answer them FIRST — what they said — and only then, in at most one short clause, what's new in the view. Never open with a description.]`;
          }
          // He asked what he is doing while a view is live: the answer has to
          // come from what is SEEN. Read back, his own words are not an answer
          // ("You're describing your heart beating hard…" was the last one).
          if (ASKS_WHAT_DOING.test(userText)) {
            text += `\n\n[He asked what he's doing: say what you actually SEE in the view right now, not what he said he was doing. If the view is unclear, say what you can make out and no more.]`;
          }
        } else if (this.viewMemo && !near && !idea) {
          // Unchanged and unasked: no image this turn, but the last glance is
          // still known — one line, so she can answer from it without sight.
          activeSources = [focus];
          text += `\n\n[Last glance at their ${sources}, unchanged: ${this.viewMemo.glance}. Refer to it as memory of that glance; do not re-describe it.]`;
        }
      }
    }
    // Nothing visual is sent this turn: say so, on this request only. A
    // conversation full of earlier screen descriptions is exactly where a
    // phantom "I can see the Instagram page" comes from — with no frame in
    // hand the model answers from words and memory, never from sight.
    // A turn about seeing something, with nothing visual sent: say so, on
    // this request only. A conversation full of earlier screen descriptions is
    // exactly where a phantom "I can see the Instagram page" comes from.
    if (!recalling && !view && !imgs?.length && !activeSources.length && asksToSee(userText)) {
      const liveNow = frames.filter((f) => f.source !== "attachment");
      const hasScreen = liveNow.some((f) => f.source === "screen");
      const hasCam = liveNow.some((f) => (f.source ?? "camera") === "camera");
      const note = !liveNow.length
        ? "[Nothing visual is being sent this turn — no camera, no screen, no picture. You cannot see anything right now. Never claim to see the owner, the room, a screen or anything on it; answer from the conversation and your memory only.]"
        : asksAboutScreen(userText) && !hasScreen
          ? "[He's asking about the shared screen, but no screen is being shared this turn. Say that plainly — you cannot see any screen, post or page right now; never describe one from memory as if it were live.]"
          : SELF_VIEW.test(userText) && !hasCam
            ? "[He's asking about himself, but the camera is off — you cannot see him. Say so plainly; never describe him as if he were on screen.]"
            : "[No frame is attached this turn — do not describe any view. Answer from the words alone; never claim to see something you were not sent.]";
      view = { text: note, images: [] };
    }
    // Who is on the shared screen? Local face prints + the words around them,
    // matched against the kept roster in code. Two signals name a person;
    // one is a tentative maybe; an unenrolled face is only ever "unknown".
    // Best effort with a short fuse: identification never delays the reply.
    // A direct name question runs it too, even though it is a recall turn:
    // the answer must be about the face in hand, not only the last name said.
    let screenFaceUnknown = false;
    if (!recalling || herNameQuestion) {
      const onScreen = frames.find((f) => f.source === "screen" || f.source === "attachment");
      const detect = this.session.device?.detectFaces;
      if (onScreen && detect) {
        const key = onScreen.phash ?? viewKey([onScreen]);
        if (key !== this.identKey || asksAboutView(userText)) {
          this.identKey = key;
          try {
            ensureSeedPeople();
            const shot = { originX: 0, originY: 0, scale: 1, width: 1024, height: 768 };
            const faces = await Promise.race([
              this.session.device!.detectFaces!(onScreen.data, shot),
              new Promise<never>((_, reject) => setTimeout(() => reject(new Error("face detection timed out")), 2500)),
            ]).catch(() => null);
            if (signal.aborted) return;
            if (faces?.length) {
              const confirmed = confirmationName(userText);
              if (confirmed && faces[0]?.feature?.length) {
                const slugId = confirmed.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
                upsertPerson(
                  { name: confirmed, slug: slugId, kind: "named", prints: [{ feature: faces[0].feature, chatId: this.opts.chatId, at: new Date().toISOString() }] },
                  { chatId: this.opts.chatId },
                );
                this.currentPerson = { name: confirmed, firm: true };
                this.pinSeeded = true;
              }
              const ids = identify({ faces, texts: [userText, this.viewMemo?.description ?? ""] });
              const top = ids[0];
              if (top && top.score >= 2) {
                const verdict = verdictOf(top);
                recordSighting({ who: top.entry.name, slug: top.entry.slug, evidence: top.signals.join(" + "), chatId: this.opts.chatId });
                // A firm face match re-pins her to the woman actually in
                // hand; a tentative one never overrides a name the owner
                // himself established.
                if (verdict === "named") {
                  this.currentPerson = { name: top.entry.name, handle: top.entry.handles[0], firm: true };
                  this.pinSeeded = true;
                } else if (!this.currentPerson?.firm) {
                  this.currentPerson = { name: top.entry.name, handle: top.entry.handles[0], firm: false };
                  this.pinSeeded = true;
                }
                if (this.viewMemo) this.viewMemo.glance = `${top.entry.name} on their ${onScreen.source ?? "screen"}`;
                if (admirationCue(userText)) bumpAdmiration(top.entry.slug);
                const known = [top.entry.handles.map((h) => `@${h}`), top.entry.works].flat().join(", ");
                text += verdict === "named"
                  ? `\n\n[You recognise ${top.entry.name} on the shared screen (${top.signals.join(", ")}). ${known ? `You know them as: ${known}. ` : ""}Talk like someone who remembers them; don't recite the evidence.]`
                  : `\n\n[Someone on the shared screen may be ${top.entry.name} (${top.signals.join(", ")}). Be tentative unless the owner confirms who it is.]`;
              } else {
                // A face in hand that matches nobody: the pinned name belongs
                // to an earlier post, not this woman. Clear it rather than
                // answering her name with someone else's.
                screenFaceUnknown = true;
                this.currentPerson = undefined;
                this.pinSeeded = true;
                recordSighting({ who: "Someone unknown", evidence: `${faces.length} face(s) on the shared screen, not enrolled`, chatId: this.opts.chatId });
              }
            }
          } catch { /* identification is a bonus; the reply goes on */ }
        }
      }
    }
    // "What's her name?" with a firmly established person: answered in code,
    // one name — never the candidate list a recall search hands the model.
    // An unknown face in hand (above) clears the pin first, so this cannot
    // name the wrong woman; a merely tentative pin falls through to the model.
    if (herNameQuestion && !screenFaceUnknown && this.currentPerson?.firm) {
      const pin = this.currentPerson;
      const answer = `That's ${pin.name}${pin.handle ? ` (@${pin.handle})` : ""}.`;
      this.messages.push({ role: "user", text: userText });
      await emit({ type: "text_delta", text: answer });
      this.messages.push({ role: "assistant", text: answer });
      finish();
      return;
    }
    // Per turn, so a language change in the middle of a call applies from the next turn.
    this.system.text = CHAT.prompt(this.tools.list, lang);
    this.stats.turns++;
    if (view?.images.length || imgs?.length) this.stats.withImage++;
    const asked = { role: "user" as const, text, images: imgs };
    this.messages.push(asked);

    const toolDefs = toolSpecs(this.tools.list);

    // Live wants the SNAPPIEST conversation. Auto = thinking OFF for an instant
    // reply — OpenAI can't fully disable it so we ask for "minimal"; Anthropic just
    // omits the thinking block (no reasoning). A user override in Settings raises it.
    // (MiniMax's reasoning is always-on and ignores this — see anthropic.ts.)
    // A near-reaction, a scene declaration, or an idea about seeing is pinned
    // to the low tier: there is nothing to deliberate over, and given a view
    // it never asked for the model spends its whole budget reconciling the two.
    const reasoning = liveReasoning({ provider, model, apiKey, effort: lean || idea ? "low" : effort });

    // Track assistant text AS it streams, so a barge-in that aborts mid-sentence
    // doesn't lose what we'd started saying. The guard is the last word before
    // anything is spoken or stored: it drops the repeated opener, the stage
    // direction, the echoed clock, and everything past the voice budget.
    let partial = "";
    let before = "";
    let stepLeak = false;
    // True once the guard has seen this step's words: a provider that streams
    // may only say what the guard approved, and a step it rejected entirely
    // says nothing — the raw model text is never the fallback.
    let guardSaw = false;
    // The filler retry fires at most once per turn (see needsFillerRetry).
    let fillerRetried = false;
    // Context-fit shrink level for this turn (see CTX_BUDGETS): 0 = full request.
    let ctxLevel = 0;
    const recentSentences = this.messages
      .filter((m) => m.role === "assistant" && "text" in m && typeof m.text === "string" && m.text.trim())
      .slice(-3)
      .flatMap((m) => (m as { text: string }).text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean))
      .slice(-8);
    const recentTexts = this.messages
      .filter((m) => "text" in m && typeof m.text === "string" && m.text.trim())
      .slice(-6)
      .map((m) => (m as { text: string }).text);
    const ownerFirst = rememberedName()?.trim().split(/\s+/)[0];
    const lastAssistantText = [...this.messages].reverse().find((m) => m.role === "assistant" && "text" in m && typeof m.text === "string" && m.text.trim());
    const ownerNameRecently = !!ownerFirst && !!lastAssistantText && new RegExp(`\\b${ownerFirst.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test((lastAssistantText as { text: string }).text);
    const guard = new ReplyGuard({
      openers: this.openers, userText, recentSentences, recentTexts,
      liveSources: activeSources,
      repair: act === "repair",
      scene: act === "scene" || act === "bid",
      ownerName: ownerFirst,
      ownerNameRecently,
      maxSentences: near || act === "bid" ? 1 : act === "scene" ? sceneSentences(userText) : undefined,
      onMood: (mood) => { void emit({ type: "mood", mood }); },
    });
    const track: Emit = (e) => {
      if (e.type !== "text_delta") return emit(e);
      // A small local model can emit its reasoning into the spoken channel.
      // Detect it at the start of a step and swallow it: never say it aloud,
      // never store it as something the assistant said.
      if (!partial) stepLeak = REASONING_OPEN.test(e.text.trimStart());
      if (stepLeak) return;
      const text = guard.push((partial ? "" : stepGap(before, e.text)) + e.text);
      guardSaw = true;
      if (!text) return;
      partial += text;
      return emit({ ...e, text });
    };

    try {
      // Once the tool budget is spent, one more step with tools forbidden, so the
      // turn always ends in a spoken reply instead of silence.
      for (let step = 0; step <= MAX_STEPS; step++) {
        if (signal.aborted) return;
        if (partial) before = partial;
        partial = "";
        // As in Flow: only the newest tool pictures show the screen as it is, and every picture kept is sent again each step.
        const trimmed = trimImages(this.messages);
        if (trimmed) this.messages.splice(0, this.messages.length, ...trimmed);
        const last = step === MAX_STEPS;
        // The local time and the newest window state ride after the conversation on this request only, so no stored message changes.
        const shown = newestState.get(this.messages);
        const clock = mentionsTime(userText) ? clockNote(this.tools.list) : "";
        // The age subtraction, done here when the turn asks how old and a year
        // was said: the model has the clock but still gets "22 minus 7" wrong.
        const earlier = this.messages
          .filter((m) => m.role === "user" && "text" in m && typeof m.text === "string")
          .slice(-9, -1).reverse().map((m) => (m as { text: string }).text);
        const ages = ageNote(userText, earlier, new Date().getFullYear());
        const tail: { text: string; images?: ImagePart[] } | null = clock || ages || shown ? { text: [clock, ages, shown?.text].filter(Boolean).join("\n\n"), ...(shown?.images && { images: shown.images }) } : null;
        // This step's request, shrunk to a char budget once a context refusal
        // has raised ctxLevel: oldest turns fall away at a user boundary (tool
        // pairs stay intact), pictures are dropped, tail text rides alone.
        const buildSent = (): { sentNow: Message[]; viewNow: { text: string; images: ImagePart[] } | null } => {
          let msgs = this.messages;
          if (ctxLevel > 0) {
            const budget = CTX_BUDGETS[Math.min(ctxLevel, CTX_BUDGETS.length - 1)]!;
            const size = (arr: readonly Message[]): number =>
              arr.reduce((n, m) => n + (("text" in m && typeof m.text === "string" ? m.text.length : 0) + (m.role === "tool" ? (m.result?.length ?? 0) : 0)), 0);
            let start = 1;
            while (start < msgs.length - 1 && (msgs[start]!.role !== "user" || size([msgs[0]!, ...msgs.slice(start)]) > budget)) start++;
            msgs = [msgs[0]!, ...msgs.slice(start).map((m) => ({ ...m, images: undefined }))];
          }
          const viewNowIn = ctxLevel > 0 && view ? { text: view.text, images: [] as ImagePart[] } : view;
          // Once this model refused pictures, no later turn sends it any: the
          // viewing text would otherwise promise sight it does not have.
          const viewNow = this.imagesOff && viewNowIn?.images.length ? { text: BLIND_NOTE, images: [] as ImagePart[] } : viewNowIn;
          if (!tail) return { sentNow: msgs, viewNow };
          const tailMsg: Message = { role: "user", text: tail.text, transient: true, ...(ctxLevel === 0 && tail.images?.length ? { images: tail.images } : {}) };
          return { sentNow: [...msgs, tailMsg], viewNow };
        };
        let { sentNow, viewNow } = buildSent();
        // The view joins after the tool pictures are prepared: frames go to whatever model is picked, as above.
        // At the deepest shrink the tool schemas themselves go: they are bulk
        // the reply does not need, and the turn must end in words.
        const ask = async (bare: boolean): Promise<Turn> => {
          const once = async (v: typeof viewNow) => collectTurn(
            streamProvider(provider, apiKey ?? undefined, { model, messages: withView(await prepareToolImages(sentNow, live, signal, this.described), v), tools: bare || ctxLevel >= 2 ? [] : toolDefs, ...(last && !bare && { toolChoice: "none" as const }), ...reasoning, maxTokens: ctxLevel ? 1024 : 4096 }, signal),
            track,
          );
          try { return await once(viewNow); }
          catch (e) {
            // A text-only model with the camera on rejects the frames. Answer
            // this turn from the words, say why once, and stop sending it any.
            if (signal.aborted || !viewNow?.images.length || !blindModelError(e)) throw e;
            this.imagesOff = true;
            await emit({ type: "say", text: BLIND_SAY });
            viewNow = { text: BLIND_NOTE, images: [] };
            return once(viewNow);
          }
        };
        let turn: Turn | null = null;
        for (;;) {
          try { turn = await ask(false); break; }
          catch (e) {
            if (signal.aborted) throw e;
            // Refused for length: shrink this turn's request and ask again,
            // down to the floor budget, rather than ending in the error.
            if (brainErrorReason(e) === "context_length" && ctxLevel < CTX_BUDGETS.length - 1) {
              ctxLevel++;
              ({ sentNow, viewNow } = buildSent());
              continue;
            }
            if (!last || partial) throw e;
            // Perhaps a provider that refuses tool_choice "none": once more without tools, where that is a valid request.
            log.warn("live", "the last, tool-free step failed:", String((e as Error)?.message ?? e));
            turn = canDropTools(provider, this.messages) ? await ask(true).catch(() => null) : null;
            if (signal.aborted) return;
            break;
          }
        }
        // Whatever the guard held back (its tail) is spoken now, and the next
        // step gets a fresh voice budget.
        const flushed = guard.endStep();
        if (flushed) {
          partial += flushed;
          await emit({ type: "text_delta", text: flushed });
        }
        // A provider that ignores toolChoice may still call one; drop it, as it would never get a result.
        let toolCalls = last ? [] : turn!.toolCalls;
        // The turn always ends in words: a last step with none says so plainly.
        // Store what was actually spoken, never the unguarded model text.
        let said = partial;
        if (!said && !stepLeak && !guardSaw) {
          // A provider that hands its text over in one piece never streamed
          // through the guard — run it through now, so one delivery mode gets
          // the same filtering as the other.
          const raw = stripReasoning(turn?.text ?? "");
          if (raw) { guardSaw = true; said = guard.push(raw) + guard.endStep(); }
        }
        if (!faceWritten) said = said.replace(/\bI(?:'ve| have)?\s+noted your face\.?/gi, "").trim();
        // The guard rejected every word (a narrator summary, a purple
        // flourish, or scene filler) and nothing was spoken yet: re-ask once,
        // bare and plain, instead of falling through to silence. The retry
        // streams through the same guard, so it is filtered the same way.
        if (needsFillerRetry(said, { guardSaw, stepLeak, proactive, hasToolCalls: toolCalls.length > 0, alreadyRetried: fillerRetried })) {
          fillerRetried = true;
          const retryNote = "[That reply was dropped: it only summarized him, praised emptily, asked a generic question back, or turned purple. Answer what he actually said, in one plain sentence, as the person in this conversation with him — no summary of him, no metaphor flourish.]";
          const retryView = viewNow ? { text: `${viewNow.text}\n${retryNote}`, images: viewNow.images } : { text: retryNote, images: [] };
          before = "";
          partial = "";
          guardSaw = false;
          try {
            turn = await collectTurn(
              streamProvider(provider, apiKey ?? undefined, { model, messages: withView(await prepareToolImages(sentNow, live, signal, this.described), retryView), tools: [], ...reasoning, maxTokens: 1024 }, signal),
              track,
            );
          } catch { turn = null; }
          const flushedRetry = guard.endStep();
          if (flushedRetry) {
            partial += flushedRetry;
            await emit({ type: "text_delta", text: flushedRetry });
          }
          said = partial;
          if (!said && !stepLeak && !guardSaw) {
            const raw = stripReasoning(turn?.text ?? "");
            if (raw) { guardSaw = true; said = guard.push(raw) + guard.endStep(); }
          }
          if (!faceWritten) said = said.replace(/\bI(?:'ve| have)?\s+noted your face\.?/gi, "").trim();
          toolCalls = [];
        }
        const silent = last && !said.trim();
        // A proactive turn that finds nothing to say stays silent: no fallback
        // line, no stored reply. Quiet is a complete answer here.
        if (silent && proactive) break;
        // Our own line, not the model's: it skips the guard and comes out whole.
        if (silent) { said = OUT_OF_STEPS; await emit({ type: "text_delta", text: OUT_OF_STEPS }); }
        this.messages.push({
          role: "assistant",
          text: said,
          reasoning: turn?.reasoning || undefined,
          reasoningSignature: turn?.reasoningSignature,
          toolCalls: toolCalls.length ? toolCalls : undefined,
        });
        if (turn) await emit({ type: "usage", contextTokens: turn.usage.input, outputTokens: turn.usage.output, costUsd: 0 });
        if (!toolCalls.length) break;
        // Run this step's tool calls CONCURRENTLY. Serializing them was extra dead
        // air (two web_searches back-to-back); fanned out, they finish while the
        // model's spoken bridge line is still being voiced. A tool's events go to
        // THIS turn's emit, so a barge-in drops them with the rest of the turn.
        // Results come back in the original call order (providers pair each result
        // to its call by id), one for EVERY call, unconditionally, even on a
        // barge-in abort: an assistant message carrying toolCalls with no matching
        // results makes the very next turn 400 at Anthropic/OpenAI (orphaned
        // tool_use), poisoning the rest of the call.
        const calls = toolCalls.map((tc) => ({ id: tc.id, name: tc.name, args: safeParseArgs(tc.arguments) }));
        const results = await dispatchAll(calls, this.tools, { ...this.session, emit, signal, context: null }, this.opts);
        for (const r of results) {
          this.messages.push({ role: "tool", ...asMessage(r) });
          if (r.state) newestState.set(this.messages, asStateTail(r.name, r.state));
        }
        if (signal.aborted) return;
      }
    } catch (e: any) {
      if (signal.aborted) {
        if (partial.trim()) this.messages.push({ role: "assistant", text: partial.trim() });
        return;
      }
      const raw = String(e?.message ?? e);
      const code = classifyError(e);
      const msg = code === "unreachable" ? unreachableMessage(provider)
        : code === "quota"
        ? `${provider.name}: API quota exhausted — add billing, or pick a different model in Settings.`
        : code === "auth"
          ? `${provider.name} rejected the API key — update it in Settings.`
          : `Live model error: ${raw}`;
      await emit({ type: "error", message: msg, code });
    } finally {
      if (signal.aborted) asked.text = cancelledText(asked.text);
      guard.endTurn();
      finish();
    }
    this.capHistory();
  }
}
