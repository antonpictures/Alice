// Spoken replies with zero download: the operating system's own voice
// (window.speechSynthesis), for calls whose browser cannot run the neural
// voices — an old machine, an old browser, or a voice download that will not
// start. A text-only call speaks each finished reply; typing a new message
// cuts her off. Injectable synth keeps this unit-testable under node.
import { stripMarkdown } from "./voiceText";
import type { LanguageCode } from "@companion/shared";

/** The slice of window.speechSynthesis this module touches. */
export interface BrowserSynth {
  speak(u: SpeechSynthesisUtterance): void;
  cancel(): void;
  getVoices(): SpeechSynthesisVoice[];
  readonly speaking: boolean;
}

/** A reply longer than this is capped: an endless read-out helps nobody. */
export const BROWSER_VOICE_MAX_CHARS = 1200;

const synthNow = (): BrowserSynth | null => {
  const s = (globalThis as { speechSynthesis?: BrowserSynth }).speechSynthesis;
  return s && typeof s.speak === "function" ? s : null;
};

/** This browser can voice a text-only call with its own OS voice. */
export function browserVoiceAvailable(synth: BrowserSynth | null = synthNow()): boolean {
  return !!synth;
}

/** iOS only speaks what a USER GESTURE asked for: a speak() fired later, when
 *  the reply arrives, is silently dropped. Called once from a tap/keypress
 *  (sending, starting the call), it speaks an empty utterance so every later
 *  reply is allowed. Idempotent; a no-op where the gesture rule does not exist. */
let primed = false;
export function primeBrowserVoice(synth: BrowserSynth | null = synthNow()): void {
  if (primed || !synth) return;
  primed = true;
  try {
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    synth.speak(u);
  } catch { /* no gesture rule here: nothing to prime */ }
}

/** An OS voice for `lang` (English fallback): a local one first, so a call
 *  with no network still talks. Null = let the synth pick its default. */
export function pickBrowserVoice(synth: BrowserSynth, lang: LanguageCode = "en"): SpeechSynthesisVoice | null {
  let voices: SpeechSynthesisVoice[] = [];
  try { voices = synth.getVoices() ?? []; } catch { return null; }
  if (!voices.length) return null;
  const want = lang.split("-")[0]!.toLowerCase();
  const match = (v: SpeechSynthesisVoice) => (v.lang ?? "").toLowerCase().startsWith(want);
  return voices.find((v) => match(v) && v.localService)
    ?? voices.find(match)
    ?? voices.find((v) => (v.lang ?? "").toLowerCase().startsWith("en"))
    ?? null;
}

const utteranceOf = (text: string): SpeechSynthesisUtterance => {
  const Ctor = (globalThis as { SpeechSynthesisUtterance?: new (text: string) => SpeechSynthesisUtterance }).SpeechSynthesisUtterance;
  if (Ctor) return new Ctor(text);
  // No DOM (unit tests, SSR): the shape the synth consumes, nothing more.
  return { text, lang: "", rate: 1, voice: null } as unknown as SpeechSynthesisUtterance;
};

/** Speak a finished reply with the OS voice, cutting whatever it was saying.
 *  No-op (never a throw) where speech synthesis is unavailable. */
export function speakBrowserReply(text: string, opts: { synth?: BrowserSynth | null; lang?: LanguageCode; rate?: number } = {}): void {
  const synth = opts.synth ?? synthNow();
  if (!synth) return;
  const said = stripMarkdown(text).replace(/\s+/g, " ").trim().slice(0, BROWSER_VOICE_MAX_CHARS).trim();
  if (!said) return;
  try {
    synth.cancel();
    const u = utteranceOf(said);
    u.lang = opts.lang ?? "en";
    if (opts.rate) u.rate = opts.rate;
    const voice = pickBrowserVoice(synth, opts.lang ?? "en");
    if (voice) u.voice = voice;
    synth.speak(u);
  } catch { /* an old browser's synth misbehaving must never break the chat */ }
}

/** Cut the OS voice: a new typed message, a toggle-off, or the call ending. */
export function stopBrowserVoice(synth: BrowserSynth | null = synthNow()): void {
  try { synth?.cancel(); } catch { /* same as above */ }
}
