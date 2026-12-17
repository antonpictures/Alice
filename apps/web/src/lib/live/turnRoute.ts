// Which message a live turn's output belongs to. A user turn keeps the
// assistant bubble it opened (kept after `done` so trailing events attach). A
// server-initiated turn — a guest's greeting, a proactive remark — carries no
// turn number and has no user turn: it must open its own message, never reuse
// the finished reply of the last user turn. Reusing it is how a guest's
// greeting once printed inside the host's bubble ("Alice: Thinking…") while
// the guest never visibly spoke. Pure, so the rule is unit-tested.

export interface TurnPlace {
  /** The event carries no turn number (server-initiated). */
  turnless: boolean;
  /** The server-turn message still open for the current server turn, if any. */
  serverTurnId: string | null;
  /** That message already got `done`: the voice may still be revealing its last
   *  words into it, but the next event is a NEW remark and needs its own. */
  serverTurnDone?: boolean;
  /** The message this user turn opened (or the last one, after `done`). */
  assistantId: string | null;
}

/** `openNew` means: create a fresh server message and put it in `id`. */
export function placeTurn(p: TurnPlace): { openNew: boolean; id: string | null } {
  if (p.turnless) {
    if (p.serverTurnId && !p.serverTurnDone) return { openNew: false, id: p.serverTurnId };
    return { openNew: true, id: null };
  }
  if (p.assistantId) return { openNew: false, id: p.assistantId };
  return { openNew: true, id: null };
}
