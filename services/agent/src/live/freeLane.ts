import { freeModelsFor, isFreeModel, modelLabel } from "@companion/shared";
import type { ResolvedLive } from "../providers.js";

// The free-only line. OpenCode's Go and Zen lanes cost nothing on their free
// rows and real money on the rest, so a paid model is refused before any
// request is made — a topped-up balance is otherwise a one-typo way to spend
// it. Lives on its own (not in providers.ts) so the turn-runner tests that mock
// the provider resolver still exercise it exactly as the app does.

/** The refusal to speak when the resolved brain may cost money; "" when the
 *  pair is allowed. Covers both kinds of free rule: a listed free model
 *  (OpenCode) and a suffixed one (OpenRouter's `:free`). */
export function paidModelRefusal(live: ResolvedLive | null): string {
  if (!live) return "";
  if (isFreeModel(live.provider.id, live.model)) return "";
  const free = freeModelsFor(live.provider.id);
  const named = free
    ? free.map((id) => modelLabel(id, id)).join(", ")
    : `${live.provider.id === "openrouter" ? "a model whose id ends in :free" : "a free model"}`;
  return `${live.provider.name} is set to free models only, and ${live.model} is a paid one. Pick ${named} in Settings, or switch the call to Alice of SIFTA Free.`;
}
