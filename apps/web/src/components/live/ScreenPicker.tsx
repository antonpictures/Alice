"use client";

import { useId, useRef } from "react";
import { Monitor, AppWindow } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useLiveStore } from "@/lib/live/liveStore";
import { usePresence } from "@/lib/usePopIn";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { Button, sidePanel } from "@/components/ui";
import { cn } from "@/lib/cn";

/** Desktop share picker: the browser shows its own native picker, but Electron
 *  serves whatever main is told with no UI — so the call asks here instead.
 *  Screens first, then windows; dismissing leaves sharing off. */
export function ScreenPicker() {
  const { sources, pick } = useLiveStore(useShallow((s) => ({ sources: s.screenPicker, pick: s.pickScreen })));
  const rootRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const mounted = usePresence(rootRef, !!sources);
  useFocusTrap(rootRef, mounted, () => pick?.(null));
  if (!mounted || !sources) return null;
  const screens = sources.filter((s) => s.kind === "screen");
  const windows = sources.filter((s) => s.kind !== "screen");
  const choose = (id: string) => pick?.(id);
  return (
    <div ref={rootRef} className="ol-over-settings fixed inset-0 z-modal grid place-items-center scrim px-4">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId}
        className={cn(sidePanel(true), "animate-modal-in max-h-[80vh] w-full max-w-lg gap-3 overflow-y-auto p-4")}>
        <div className="flex items-center justify-between gap-2">
          <h2 id={titleId} className="text-h3">Share a screen or window</h2>
          <Button variant="ghost" size="sm" onClick={() => pick?.(null)}>Cancel</Button>
        </div>
        {screens.length > 0 && (
          <section aria-label="Screens">
            <div className="grid grid-cols-2 gap-2">
              {screens.map((s) => (
                <button key={s.id} onClick={() => choose(s.id)}
                  className="group flex flex-col gap-1 rounded-lg border border-hairline p-2 text-left surface-float hover:border-accent">
                  {s.thumbnail
                    ? <img src={s.thumbnail} alt="" className="aspect-video w-full rounded object-cover" />
                    : <span className="grid aspect-video w-full place-items-center rounded bg-foreground/5"><Monitor className="size-6 text-faint" /></span>}
                  <span className="flex items-center gap-1 truncate text-caption"><Monitor className="size-3 shrink-0 text-faint" />{s.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        {windows.length > 0 && (
          <section aria-label="Windows">
            <p className="mb-1 text-micro text-faint">Windows</p>
            <div className="grid max-h-56 grid-cols-3 gap-2 overflow-y-auto">
              {windows.map((s) => (
                <button key={s.id} onClick={() => choose(s.id)} title={s.name}
                  className="group flex flex-col gap-1 rounded-lg border border-hairline p-2 text-left surface-float hover:border-accent">
                  {s.thumbnail
                    ? <img src={s.thumbnail} alt="" className="aspect-video w-full rounded object-cover" />
                    : <span className="grid aspect-video w-full place-items-center rounded bg-foreground/5"><AppWindow className="size-5 text-faint" /></span>}
                  <span className="truncate text-micro">{s.name}</span>
                </button>
              ))}
            </div>
          </section>
        )}
        {sources.length === 0 && <p className="text-body text-faint">No screens or windows found.</p>}
      </div>
    </div>
  );
}
