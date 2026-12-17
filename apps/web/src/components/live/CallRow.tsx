"use client";

import { Phone } from "lucide-react";
import { agentLabel, isAgentId, type HistoryChat } from "@companion/shared";
import { relativeTime, spanLabel } from "@/lib/historyList";
import { recentsWhere } from "@/lib/live/recents";
import { AgentIcon } from "./AgentIcon";
import { OpenLiveOrb } from "@/components/OpenLiveOrb";
import { Tooltip } from "@/components/ui";

/** One call: who answered, what it was about, when, and how long. The whole row
 *  dials, and the handset appears on hover or focus so a press is never a guess.
 *  Shared by Chat's home and the call stage, so recents read the same everywhere. */
export function CallRow({ chat, cwd, now, title, onDial }: {
  chat: HistoryChat; cwd: string; now: Date; title: string; onDial: () => void;
}) {
  const span = spanLabel(chat.createdAt, chat.updatedAt);
  const external = chat.source === "external";
  return (
    <div className="ol-call-row group/row relative flex items-center rounded-lg transition-colors after:absolute after:bottom-0 after:left-[3.125rem] after:right-2 after:h-px after:bg-hairline last:after:hidden hover:bg-foreground/[0.05] focus-within:bg-foreground/[0.05] active:bg-foreground/[0.08]">
      {/* Green alien hover: a bioluminescent glow and one scanning sheen across the row. */}
      <span aria-hidden className="ol-call-row-glow" />
      <button type="button" data-dial onClick={onDial} aria-label={`Call back ${title} — ${recentsWhere(cwd, agentLabel(chat.agentId), external)}, ${relativeTime(chat.updatedAt, now)}`}
        className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2 pr-1 text-left">
        <span aria-hidden className="ol-call-row-orb grid size-8 shrink-0 place-items-center rounded-full bg-foreground/[0.06]">
          {chat.agentId && isAgentId(chat.agentId) ? <AgentIcon id={chat.agentId} className="size-3.5" /> : <OpenLiveOrb size={18} />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <Tooltip label={title} truncated>
            <span data-truncates className="truncate text-body font-medium text-foreground">{title}</span>
          </Tooltip>
          <Tooltip label={cwd || "No folder"}>
            <span className="truncate text-caption text-muted-foreground">{recentsWhere(cwd, agentLabel(chat.agentId), external)}</span>
          </Tooltip>
        </span>
        <span className="flex shrink-0 flex-col items-end pl-2 text-caption tabular-nums text-muted-foreground">
          <span>{relativeTime(chat.updatedAt, now)}</span>
          {span && <span className="text-faint">{span}</span>}
        </span>
      </button>
      <span aria-hidden className="ol-call-row-phone grid w-7 shrink-0 place-items-center pr-1.5 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100">
        <Phone className="size-3.5" />
      </span>
    </div>
  );
}
