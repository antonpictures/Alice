// The cast on a call, client side: the host's id and the participant-list
// edits the picker makes. The server owns the same HOST_ID
// (services/agent/src/characters/participants.ts); the ids are the contract.

export const HOST_ID = "alice";

/** Bring `id` onto the call: host leads, no duplicates, unknown order kept. */
export function addParticipant(list: readonly string[], id: string): string[] {
  const next = list.includes(id) ? [...list] : [...list, id];
  return [HOST_ID, ...next.filter((p) => p !== HOST_ID)];
}

/** Take `id` off the call. The host cannot be taken off. */
export function removeParticipant(list: readonly string[], id: string): string[] {
  if (id === HOST_ID) return [...list];
  return list.filter((p) => p !== id);
}
