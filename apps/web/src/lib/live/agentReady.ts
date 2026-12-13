import { isAgentId } from "@companion/shared";
import type { AgentStatus } from "../api";

/** A coding agent that is installed, signed in and not hidden: a brain that needs no API key. Pure. */
export const readyAgent = (rows: AgentStatus[] | undefined): AgentStatus | undefined =>
  rows?.find((r) => isAgentId(r.id) && r.installed && r.credState === "ready" && !r.hidden);
