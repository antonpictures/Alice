// The fallback mic decision, made rather than flinched: macOS re-enumerates
// devices transiently on Bluetooth connects and permission flips, briefly
// omitting the mic. Switching on the first listing would downgrade the call
// for nothing, so a missing mic is re-checked after a beat, and a lost mic
// remembered so the call can return to it when it comes back.

export interface AudioInput { kind: string; deviceId: string }

/** True when micId names no listed audio input. */
export function micMissing(devices: readonly AudioInput[], micId: string): boolean {
  if (!micId) return false;
  return !devices.some((d) => d.kind === "audioinput" && d.deviceId === micId);
}

/** Re-enumerate after a beat. True only if the mic is STILL gone — a verdict
 *  the session can act on. An unavailable enumeration never switches. */
export async function confirmMicGone(
  enumerate: () => Promise<readonly AudioInput[]>,
  micId: string,
  waitMs = 1000,
): Promise<boolean> {
  if (!micId) return false;
  await new Promise((r) => setTimeout(r, waitMs));
  try {
    return micMissing(await enumerate(), micId);
  } catch {
    return false;
  }
}
