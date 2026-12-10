// What the live call needs from the browser before it loads a single weight.
// Old browsers (Safari 12 on macOS Sierra, Chrome 103) otherwise fail deep
// inside a worker with an unreadable error; this names the gap up front.
export interface VoiceGap { id: string; said: string }

/** The browser features the voice loop needs and this browser lacks, in the
 *  words the call shows. Empty when it can run. O(1). */
export function voiceGaps(): VoiceGap[] {
  if (typeof window === "undefined") return [];
  const out: VoiceGap[] = [];
  if (!("Worker" in window)) out.push({ id: "worker", said: "web workers" });
  if (typeof WebAssembly === "undefined") out.push({ id: "wasm", said: "WebAssembly" });
  if (typeof structuredClone === "undefined") out.push({ id: "clone", said: "structuredClone" });
  if (!navigator.mediaDevices?.getUserMedia) out.push({ id: "mic", said: "microphone access" });
  if (typeof AudioContext === "undefined" && typeof (window as { webkitAudioContext?: unknown }).webkitAudioContext === "undefined") {
    out.push({ id: "audio", said: "the Web Audio API" });
  }
  return out;
}

/** One sentence naming every gap: "This browser can't run the voice call: it lacks web workers and WebAssembly." */
export function voiceGapMessage(gaps: VoiceGap[]): string {
  const said = gaps.map((g) => g.said);
  const listed = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0] ?? "";
  return `This browser can't run the voice call: it lacks ${listed}. Update your browser, then try again.`;
}
