"use client";

import { useMemo, type CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isHosted } from "@/lib/hosted";
import { useLiveStore } from "@/lib/live/liveStore";
import { useCallLines } from "@/lib/live/useCallLines";
import { tickerItems, type TickerItem } from "@/lib/live/tickerItems";
import { cn } from "@/lib/cn";

// The Cast drifting past under the dial row: a face and one line from each
// character, encouraging the call. Clicking a face is the same pick as the
// Cast dropdown (local in the lobby, the server's line switch mid-call), so
// the marquee never invents a second way to choose.
//
// No new prompt context: names, faces and lines are the ones /api/characters
// already serves the Cast menu (shared react-query cache, key "characters").

export function CharacterTicker({ className }: { className?: string }) {
  const { data } = useQuery({ queryKey: ["characters"], queryFn: () => api.characters(), retry: 1 });
  const activeLine = useLiveStore((s) => s.activeLine);
  // The same pick the Cast menu makes, so both dropdown pills follow the face
  // that was pressed. A visitor's own settings stay unread: the pick is local.
  const { pick: pickLine } = useCallLines({ enabled: !isHosted() });

  const items = useMemo(() => tickerItems(data?.characters ?? [], data?.lines ?? []), [data]);

  if (items.length === 0) return null;

  const pick = (item: TickerItem) => {
    const line = data?.lines?.find((l) => l.id === item.lineId);
    pickLine(line ?? { id: item.lineId, operator: item.operator });
  };

  const group = (copy: number) => (
    <div className="ol-ticker-group" aria-hidden={copy > 0 || undefined}>
      {items.map((item, i) => (
        <button
          key={`${copy}-${item.lineId}`}
          type="button"
          tabIndex={copy > 0 ? -1 : undefined}
          aria-label={`Call ${item.name}`}
          onClick={() => pick(item)}
          style={{ "--i": i } as CSSProperties}
          className={cn("ol-ticker-item", activeLine === item.lineId && "is-active")}
        >
          <span className="ol-ticker-face" aria-hidden>
            {item.face ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={item.face} alt="" loading="lazy" draggable={false} />
            ) : (
              <span className="ol-ticker-initial">{item.name.trim().charAt(0).toUpperCase()}</span>
            )}
          </span>
          <span className="flex min-w-0 flex-col">
            <span className="ol-ticker-name">{item.name}</span>
            {item.message && <span className="ol-ticker-msg">{item.message}</span>}
          </span>
        </button>
      ))}
    </div>
  );

  return (
    <div className={cn("ol-ticker", className)} role="group" aria-label="The cast">
      <div className="ol-ticker-track">
        {group(0)}
        {group(1)}
      </div>
    </div>
  );
}
