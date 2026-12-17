import { isAgentId, type AgentId } from "@companion/shared";

// Where a Cast-menu pick goes. In a live call the server leads the switch
// (sendLine); otherwise — the lobby, or just after hang-up when no call is
// open to send to — the pick is local store state, re-applied on connect by
// onLineChanged. Deciding by the stale presence of sendLine instead made
// every row dead after hang-up: the send went to a closed client and the
// local pick never happened.
export function castPick(inCall: boolean, row: { id: string; operator: string }): { server: string | null; local: { activeLine: string; activeSpeaker: string } | null } {
  return inCall
    ? { server: row.id, local: null }
    : { server: null, local: { activeLine: row.id, activeSpeaker: row.operator } };
}

/** A Cast line as a pick sees it: the live rows carry a provider/model, the
 *  ticker's may only know the line id and its operator. */
export interface PickRow { id: string; operator: string; provider?: string; model?: string }

/** What a Cast pick writes besides the live pick itself. The website writes
 *  nothing: a visitor's pick belongs to the visit. On the desktop a provider
 *  line becomes the API-mode choice (clearing any agent bind), an agent line
 *  binds that agent, and any other line in the lobby becomes the saved default
 *  call line. Mid-call, the server already leads and nothing is saved. */
export function lineChoiceWrites(row: PickRow, ctx: { hosted: boolean; savedModel?: string; inCall: boolean }): { bind?: AgentId | null; settings?: Record<string, string> } {
  if (ctx.hosted) return {};
  if (row.provider) return { bind: null, settings: { liveProviderId: row.provider, liveModel: ctx.savedModel ?? row.model ?? "" } };
  if (isAgentId(row.operator)) return { bind: row.operator };
  if (!ctx.inCall) return { settings: { callLine: row.id } };
  return {};
}

/** The one checked line in the Cast menu: the live/lobby pick wins; the
 *  legacy provider+model match is only a fallback when nothing was picked;
 *  then the saved default. Exactly one id, so exactly one checkmark — the
 *  old code OR-ed the pick and the provider match and showed two. */
export function checkedLineIdFor(activeLine: string | undefined, providerMatchId: string | undefined, defaultLineId: string | undefined): string | undefined {
  return activeLine ?? providerMatchId ?? defaultLineId;
}

/** What a server `line_changed` means while a fresh socket is still applying
 *  the client's line. The FIRST echo can be the server's own default from
 *  session boot: a lobby pick would be overwritten by it, so re-send that
 *  pick once and ignore the stale echo. After that, the server is
 *  authoritative — an in-call pick's echo must never be bounced back to the
 *  old line, and a rejected pick must never turn into a re-send loop. */
export function lineEchoFor(awaitingFirst: boolean, current: string | undefined, incoming: string): { apply: boolean; resend: string | null } {
  return awaitingFirst && current && current !== incoming
    ? { apply: false, resend: current }
    : { apply: true, resend: null };
}
