// A phone browser: one mic, front and back cameras, and no tolerance for a
// 296 MB wasm voice stack. Calls there are the light ones (text + OS voice +
// push-to-talk); a computer browser with the power keeps the full voice loop.
export const isPhoneBrowser = (): boolean =>
  typeof navigator !== "undefined" && /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
