// The Google OAuth web client id. Public by design (it ships to every browser
// in the sign-in page): knowing it grants nothing, the ID token it mints still
// has to verify against Google's keys and audience on the server (lib/auth.ts).
export const GOOGLE_CLIENT_ID =
  process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "224061404297-fosrqhchqm3kpqv9ovfvevkn6ii0ocvm.apps.googleusercontent.com";
