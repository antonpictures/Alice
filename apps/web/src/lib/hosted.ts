// Hosted = the public website build. TWO sources, because a deploy can carry
// only one of them:
//   • NEXT_PUBLIC_PROFILE is inlined at build time, so it works in client
//     components — when the deploy set it.
//   • The server writes `data-profile` on <html> from ALICE_PROFILE (or the
//     public var) per request. A hosted deployment that forgot the public var
//     used to serve the desktop app's chrome — folder menu, agent picker, model
//     menu, Flow tab — to visitors, because every client gate read "" and
//     answered "not hosted". Reading the server's own answer fixes that class
//     of bug once.
// Server components and scripts get the env; the browser gets the attribute.
export const isHosted = (): boolean => {
  const env = process.env.NEXT_PUBLIC_PROFILE?.trim();
  if (env) return env === "hosted";
  if (typeof document !== "undefined") {
    return document.documentElement?.dataset.profile === "hosted";
  }
  return false;
};
