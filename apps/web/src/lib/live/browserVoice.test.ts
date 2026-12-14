// The OS voice needs no download: availability, voice picking, and the
// speak/stop contract, against a fake synth (node has no speechSynthesis).
import { expect, test } from "vitest";
import { browserVoiceAvailable, pickBrowserVoice, speakBrowserReply, stopBrowserVoice, BROWSER_VOICE_MAX_CHARS, type BrowserSynth } from "./browserVoice.ts";

const voice = (lang: string, localService: boolean, name: string) => ({ lang, localService, name }) as SpeechSynthesisVoice;

function fake(voices: SpeechSynthesisVoice[] = []) {
  return {
    spoken: [] as SpeechSynthesisUtterance[],
    cancelled: 0,
    speak(u: SpeechSynthesisUtterance) { this.spoken.push(u); },
    cancel() { this.cancelled++; },
    getVoices: () => voices,
    speaking: false,
  };
}

test("unavailable without a synth, available with one", () => {
  expect(browserVoiceAvailable(null)).toBe(false);
  expect(browserVoiceAvailable(undefined)).toBe(false);
  expect(browserVoiceAvailable(fake() as unknown as BrowserSynth)).toBe(true);
});

test("picks a local voice in the reply's language", () => {
  const s = fake([voice("en-US", false, "remote"), voice("en-GB", true, "local"), voice("de-DE", true, "german")]);
  expect(pickBrowserVoice(s as unknown as BrowserSynth, "en")?.name).toBe("local");
  expect(pickBrowserVoice(s as unknown as BrowserSynth, "de")?.name).toBe("german");
  expect(pickBrowserVoice(fake() as unknown as BrowserSynth, "en")).toBeNull();
});

test("speaking cuts the previous readout, strips markdown, and caps length", () => {
  const s = fake([voice("en-US", true, "local")]);
  speakBrowserReply("**Hello** there, `friend`!", { synth: s as unknown as BrowserSynth, lang: "en" });
  expect(s.cancelled).toBe(1);
  expect(s.spoken).toHaveLength(1);
  expect(s.spoken[0]!.text).toBe("Hello there, friend!");
  expect(s.spoken[0]!.voice).toMatchObject({ name: "local" });

  const long = "word ".repeat(BROWSER_VOICE_MAX_CHARS);
  speakBrowserReply(long, { synth: s as unknown as BrowserSynth });
  expect(s.spoken[1]!.text.length).toBeLessThanOrEqual(BROWSER_VOICE_MAX_CHARS);

  speakBrowserReply("   ", { synth: s as unknown as BrowserSynth });
  expect(s.spoken).toHaveLength(2); // blank says nothing

  speakBrowserReply("hi", { synth: null });
  expect(s.spoken).toHaveLength(2); // no synth, no throw
});

test("stopping cuts the readout and never throws", () => {
  const s = fake();
  speakBrowserReply("hello", { synth: s as unknown as BrowserSynth });
  stopBrowserVoice(s as unknown as BrowserSynth);
  expect(s.cancelled).toBe(2);
  expect(() => stopBrowserVoice(null)).not.toThrow();
  expect(() => stopBrowserVoice(undefined)).not.toThrow();
});
