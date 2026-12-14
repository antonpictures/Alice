"use client";

import { useRef } from "react";
import { useShallow } from "zustand/react/shallow";
import { Plus } from "lucide-react";
import { HOST_ID, addParticipant, removeParticipant } from "@/lib/characters";
import { useLiveStore } from "@/lib/live/liveStore";
import { cn } from "@/lib/cn";
import { Button, Tooltip, menuItem, menuLabel, menuPanel, useMenu } from "@/components/ui";

/** Who is on the call: the host always, guests tapped in. One chip per
 *  participant — lit while they speak, tap a guest to send them home. Built-in
 *  brain only: with a coding agent bound, the agent holds the whole call and
 *  the row stays hidden.
 *  `dock` puts the row inside the call control bar (compact chips, divider
 *  after); `hero` is the standalone row under the orb/caption. */
/** The host is always on the call, so her chip shows even before the cast list
 *  has loaded (a slow or failed fetch must never make the row vanish). */
type BarPerson = { id: string; name: string; desk: string; portrait?: string };

export function ParticipantsBar({ variant = "hero" }: { variant?: "hero" | "dock" }) {
  const { cast, castEnabled, participants, activeSpeaker, boundAgent, assistantName } = useLiveStore(useShallow((s) => ({
    cast: s.cast, castEnabled: s.castEnabled, participants: s.participants, activeSpeaker: s.activeSpeaker, boundAgent: s.boundAgent, assistantName: s.assistantName,
  })));
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { open, mounted, requestClose, toggle } = useMenu(ref, menuRef);

  // With a coding agent bound, the agent holds the whole call: the roster stays
  // visible (who is on the line, whose turn it is) but read-only, and Add is not
  // offered, since the server would ignore it anyway.
  const frozen = !!boundAgent;
  const byId = new Map(cast.map((c) => [c.id, c as BarPerson]));
  const host: BarPerson = byId.get(HOST_ID) ?? { id: HOST_ID, name: assistantName || "Alice", desk: "Host" };
  const onCall: BarPerson[] = participants.map((id) => (id === HOST_ID ? host : byId.get(id))).filter((c): c is BarPerson => c !== undefined);
  if (!onCall.some((c) => c.id === HOST_ID)) onCall.unshift(host);
  const waiting = castEnabled && !frozen ? cast.filter((c) => !participants.includes(c.id)) : [];

  const apply = (next: string[]) => {
    const st = useLiveStore.getState();
    useLiveStore.setState({
      participants: next,
      ...(next.includes(st.activeSpeaker) ? {} : { activeSpeaker: HOST_ID }),
    });
    st.sendParticipants?.(next);
  };
  const remove = (id: string) => apply(removeParticipant(participants, id));
  const add = (id: string) => { apply(addParticipant(participants, id)); requestClose(); };
  const dock = variant === "dock";

  return (
    <div className={dock ? "relative flex items-center gap-1.5" : "relative mt-3 flex shrink-0 items-center justify-center gap-2"} ref={ref}>
      {onCall.map((c) => {
        const speaking = activeSpeaker === c.id;
        const chip = (
          <span className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-label",
            dock ? "" : "shadow-pop surface-float",
            speaking ? "border-foreground/40 font-medium text-foreground" : "border-hairline text-muted-foreground",
          )}>
            {c.portrait && <img src={c.portrait} alt="" aria-hidden className="size-4 shrink-0 rounded-full object-cover" draggable={false} />}
            <span aria-hidden className={cn("size-1.5 rounded-full", speaking ? "bg-foreground" : "bg-muted-foreground/40")} />
            {c.name}
          </span>
        );
        return c.id === HOST_ID ? (
          <Tooltip key={c.id} label={`${c.desk} desk — hosts the call`}>
            <span>{chip}</span>
          </Tooltip>
        ) : frozen ? (
          <Tooltip key={c.id} label={`${c.desk} desk — a coding agent is answering this call`}>
            <span>{chip}</span>
          </Tooltip>
        ) : (
          <Tooltip key={c.id} label={`${c.desk} desk — tap to take off the call`}>
            <button type="button" onClick={() => remove(c.id)} aria-pressed={speaking} aria-label={`${c.name}, ${c.desk} desk. Tap to take off the call.`}>
              {chip}
            </button>
          </Tooltip>
        );
      })}
      {waiting.length > 0 && (
        <>
          <Tooltip label="Bring a character onto the call">
            <Button variant="ghost" size="sm" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label="Bring a character onto the call">
              <Plus /> Add
            </Button>
          </Tooltip>
          {mounted && (
            <div ref={menuRef} role="menu" aria-label="Characters" className={cn("absolute bottom-full z-overlay mb-2 w-72 max-w-[calc(100vw-2rem)] overflow-hidden", dock ? "left-0" : "left-1/2 -translate-x-1/2", menuPanel)}>
              <div aria-hidden className={menuLabel}>Bring onto the call</div>
              {waiting.map((c) => (
                <button key={c.id} type="button" role="menuitem" onClick={() => add(c.id)}
                  className={cn(menuItem, "text-left")}>
                  <span className="min-w-0">
                    <span className="block truncate text-label font-medium text-foreground">{c.name} · {c.desk} desk</span>
                    <span className="mt-0.5 line-clamp-2 block text-caption text-muted-foreground">{c.description}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
