// Hosted = the public website build (stigmergicoin.com). NEXT_PUBLIC_PROFILE is
// inlined at build time, so this works in client components too. The desktop app
// and local dev builds are never hosted and keep every screen they have.
export const isHosted = (): boolean => process.env.NEXT_PUBLIC_PROFILE?.trim() === "hosted";
