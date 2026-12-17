// The cast on a call, client side: the default host's id and the
// participant-list edits the picker makes. The server owns the same default
// HOST_ID (services/agent/src/characters/participants.ts); the ids are the
// contract. The actual host is whoever leads the roster (the active line's
// operator) — these helpers take it as a parameter, defaulting to Alice.

export const HOST_ID = "alice";

/** Bring `id` onto the call: host leads, no duplicates, unknown order kept. */
export function addParticipant(list: readonly string[], id: string, hostId: string = HOST_ID): string[] {
  const next = list.includes(id) ? [...list] : [...list, id];
  return [hostId, ...next.filter((p) => p !== hostId)];
}

/** Take `id` off the call. The host cannot be taken off. */
export function removeParticipant(list: readonly string[], id: string, hostId: string = HOST_ID): string[] {
  if (id === hostId) return [...list];
  return list.filter((p) => p !== id);
}
