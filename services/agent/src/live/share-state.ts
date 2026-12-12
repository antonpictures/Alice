// The camera and screen belong to the COMPUTER, not to a chat. A share toggled
// in one conversation has to be visible to every other conversation and to a
// session created after a socket drop — otherwise `look` says "nothing is
// being shared" in the very chat where the owner is showing something.
// Stored in settings like always-allow, so it survives reconnects and restarts.
import { getSetting, updateSetting } from "@companion/db";

const KEY = "shareIntent";
export type ShareSource = "camera" | "screen";
export type ShareIntent = { camera: boolean; screen: boolean };

/** Malformed or absent reads as "nothing shared" — never a guessed camera. */
export function parseShareIntent(raw: string | undefined): ShareIntent {
  if (!raw) return { camera: false, screen: false };
  try {
    const v = JSON.parse(raw) as Record<string, unknown>;
    return { camera: v.camera === true, screen: v.screen === true };
  } catch {
    return { camera: false, screen: false };
  }
}

export function shareIntent(): ShareIntent {
  return parseShareIntent(getSetting(KEY));
}

/** Every source currently shared, read live so a flag set by another chat's
 *  session is visible on this turn. Camera first matches the old default. */
export function shareSources(): ShareSource[] {
  const s = shareIntent();
  const out: ShareSource[] = [];
  if (s.camera) out.push("camera");
  if (s.screen) out.push("screen");
  return out;
}

/** Remember one toggle. Locked read-modify-write, so two chats never lose
 *  each other's share when they toggle at the same moment. */
export async function rememberShare(source: ShareSource, on: boolean): Promise<void> {
  await updateSetting(KEY, (cur) => JSON.stringify({ ...parseShareIntent(cur), [source]: on }));
}
