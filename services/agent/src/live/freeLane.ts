import { freeModelsFor, modelLabel } from "@companion/shared";
import type { ResolvedLive } from "../providers.js";

// The free-only line. OpenCode's Go and Zen lanes cost nothing on their free
// rows and real money on the rest, so a paid model is refused before any
// request is made — a topped-up balance is otherwise a one-typo way to spend
// it. Lives on its own (not in providers.ts) so the turn-runner tests that mock
// the provider resolver still exercise it exactly as the app does.

/** The refusal to speak when the resolved brain may cost money; "" when the
 *  pair is allowed. */
export function paidModelRefusal(live: ResolvedLive | null): string {
  if (!live) return "";
  const free = freeModelsFor(live.provider.id);
  if (!free || free.includes(live.model)) return "";
  return `${live.provider.name} is set to free models only, and ${live.model} is a paid one. Pick ${free.map((id) => modelLabel(id, id)).join(", ")} in Settings, or switch the call to Alice of SIFTA — free.`;
}
