// What a phone browser's own speech recognition gives a text call: you talk,
// the words land in the thread. No models, no download, no wasm worker — this
// is the OS/keyboard recognizer the browser exposes (Safari: webkitSpeechRecognition).
// It is the listening half the iPhone needs, where the neural stack cannot start.

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

const ctor = (): (new () => RecognitionLike) | undefined =>
  (globalThis as { webkitSpeechRecognition?: new () => RecognitionLike; SpeechRecognition?: new () => RecognitionLike }).webkitSpeechRecognition
  ?? (globalThis as { SpeechRecognition?: new () => RecognitionLike }).SpeechRecognition;

/** This browser can listen without any model. */
export function browserListenAvailable(): boolean {
  return !!ctor();
}

/** Start one listening turn. Returns a stop function, or null when the browser
 *  cannot listen. `onText` gets the running transcript; `final` is true on the
 *  last result, when the recognizer has decided the sentence is done. */
export function listenOnce(onText: (text: string, final: boolean) => void, lang?: string): (() => void) | null {
  const C = ctor();
  if (!C) return null;
  const rec = new C();
  rec.lang = lang || (typeof navigator !== "undefined" && navigator.language) || "en-US";
  rec.interimResults = true;
  rec.continuous = false;
  rec.onresult = (e) => {
    let text = "";
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i]!;
      text += r[0]?.transcript ?? "";
      if (r.isFinal) final = true;
    }
    onText(text.trim(), final);
  };
  rec.onerror = () => {};
  try { rec.start(); } catch { return null; }
  return () => { try { rec.abort(); } catch { /* already ended */ } };
}

/** Push-to-talk: start listening now, and finish() on release so the recognizer
 *  settles its final transcript (abort() drops it). The phone's way to talk. */
export function holdToTalk(onText: (text: string, final: boolean) => void, lang?: string): { finish: () => void; abort: () => void } | null {
  const C = ctor();
  if (!C) return null;
  const rec = new C();
  rec.lang = lang || (typeof navigator !== "undefined" && navigator.language) || "en-US";
  rec.interimResults = true;
  rec.continuous = false;
  rec.onresult = (e) => {
    let text = "";
    let final = false;
    for (let i = 0; i < e.results.length; i++) {
      const r = e.results[i]!;
      text += r[0]?.transcript ?? "";
      if (r.isFinal) final = true;
    }
    onText(text.trim(), final);
  };
  rec.onerror = () => {};
  try { rec.start(); } catch { return null; }
  return {
    finish: () => { try { rec.stop(); } catch { /* already ended */ } },
    abort: () => { try { rec.abort(); } catch { /* already ended */ } },
  };
}
