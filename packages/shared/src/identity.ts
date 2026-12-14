// The assistant's name: the one identity this software does not own. The
// maker ships a default ("Alice", built by SIFTA); the person who runs it
// names their assistant in Settings → General, and every surface — window
// title, tray, About panel, and the name the agent answers to in its system
// prompt — reads it from the `assistantName` setting through here. A default
// is a brand decision, not a neutral placeholder: it is fully renamable, and
// renaming still moves nothing on disk.
//
// The value is sanitized, not just capped: it lands inside system prompts
// (bracketed preambles, quoted lines), so whitespace runs collapse and the
// bracket/quote characters that would break out of those frames are dropped.
// What stays is a display name, never a storage identity: the on-disk home,
// the Electron profile name and the OPENLIVE_* env keys are deliberately
// untouched by a rename, so renaming can never move anyone's data.

export const DEFAULT_ASSISTANT_NAME = "Alice";
export const ASSISTANT_NAME_MAX = 60;

/** A saved `assistantName` as every consumer should see it: cleaned, or the
 *  default when unset/blank/what's left after cleaning. */
export const DISPLAY_NAME_MAX = 40;

/** The visitor's own display name, cleaned like the assistant's, or "" when
 *  unset — the caller decides the fallback (a generated guest name, below),
 *  because "" here also means "never named themselves", which must not be
 *  silently replaced by a brand default the way Alice's name is. */
export function cleanDisplayName(v: unknown): string {
  if (typeof v !== "string") return "";
  return v
    .replace(/[\u0000-\u001f\u007f[\]"`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DISPLAY_NAME_MAX)
    .trim();
}

/** The name an unnamed visitor gets: `Imperial Daily #<n>`, numbered because
 *  several unregistered visitors can be reading at once — each keeps
 *  their own number until they rename themselves. Generated once and saved
 *  as their `displayName`; the number's only job is telling visitors apart. */
export function guestDisplayName(rand: () => number = Math.random): string {
  const n = 1 + Math.floor(Math.abs(rand()) * 9999);
  return `Imperial Daily #${n}`;
}

export function cleanAssistantName(v: unknown): string {
  if (typeof v !== "string") return DEFAULT_ASSISTANT_NAME;
  const t = v
    .replace(/[\u0000-\u001f\u007f[\]"`]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, ASSISTANT_NAME_MAX)
    .trim();
  return t || DEFAULT_ASSISTANT_NAME;
}
