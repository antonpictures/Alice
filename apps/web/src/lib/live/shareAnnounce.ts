// Share state is announced to the server once, when the owner toggles it —
// but the server session is per-socket, and every reconnect (link drop,
// agent restart) starts a fresh one whose screenOn/cameraOn are false.
// Without a re-announce, `look` believes nothing is shared while the
// owner's preview stays on screen. Both connect handlers therefore replay
// the store's current truth through this one decision.
export type ShareControl = "screen_on" | "camera_on";

export function shareReannounce(state: { screenOn: boolean; cameraOn: boolean }): ShareControl[] {
  const out: ShareControl[] = [];
  if (state.screenOn) out.push("screen_on");
  if (state.cameraOn) out.push("camera_on");
  return out;
}
