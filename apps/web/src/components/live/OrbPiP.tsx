"use client";

import { useEffect, useRef, useState } from "react";
import { usePointerDrag } from "@/lib/usePointerDrag";
import type { WaveOrbMood, WaveOrbState } from "@/lib/waveOrb";
import { Orb } from "./Orb";

// The agent's face as a floating tile: parked top-right under the activity
// button, draggable anywhere on the stage and corner-resizable, just like the
// camera and screen tiles. Transparent (the orb brings its own glass and
// glow), so it reads as a face floating over the call, not a boxed panel.
export function OrbPiP({ phase, mood, getLevels, getBands, portrait, portraits, thinkingPortrait, warming = false, mouthSpans, mouthStart, lipSync, character }: {
  phase: WaveOrbState;
  mood?: WaveOrbMood | null;
  getLevels?: () => { mic: number; agent: number };
  getBands?: () => { mic: number[]; agent: number[] };
  portrait?: string | null;
  portraits?: string[] | null;
  thinkingPortrait?: string | null;
  warming?: boolean;
  mouthSpans?: import("@companion/shared/speech/mouth").MouthSpan[];
  mouthStart?: number;
  lipSync?: boolean;
  character?: string | null;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: -1, y: -1 }); // -1 = not yet placed
  const [size, setSize] = useState(124);

  // Park top-right on first mount, clear of the activity button (top-3 + ~36px
  // button + gap). Fully draggable afterward — this only sets where it lands.
  useEffect(() => {
    if (pos.x >= 0 || !boxRef.current?.parentElement) return;
    const p = boxRef.current.parentElement.getBoundingClientRect();
    const sz = Math.min(size, Math.round(p.width * 0.4));
    if (sz !== size) setSize(sz);
    setPos({ x: Math.max(8, p.width - sz - 16), y: 60 });
  }, [pos.x, size]);

  const clamp = (x: number, y: number, s: number) => {
    const p = boxRef.current?.parentElement?.getBoundingClientRect();
    if (!p) return { x, y };
    return { x: Math.max(8, Math.min(x, p.width - s - 8)), y: Math.max(8, Math.min(y, p.height - s - 8)) };
  };

  // Keep the tile on the stage when the window or the side panel changes size.
  useEffect(() => {
    const parent = boxRef.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => {
      const fit = Math.max(72, Math.min(size, parent.clientWidth - 16, parent.clientHeight - 16));
      if (fit !== size) setSize(fit);
      setPos((p) => (p.x < 0 ? p : clamp(p.x, p.y, fit)));
    });
    ro.observe(parent);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  const drag = usePointerDrag();
  const onDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).dataset.resize) return; // resize handle owns this
    e.preventDefault();
    const startX = e.clientX, startY = e.clientY, ox = pos.x, oy = pos.y;
    const move = (ev: PointerEvent) => setPos(clamp(ox + (ev.clientX - startX), oy + (ev.clientY - startY), size));
    drag(move);
  };

  const onResize = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX, ow = size;
    const move = (ev: PointerEvent) => setSize(Math.max(72, Math.min(260, ow + (ev.clientX - startX))));
    drag(move);
  };

  return (
    <div ref={boxRef} onPointerDown={onDrag} data-interactive role="presentation" aria-label="Agent face (drag to move)"
      style={{ left: pos.x < 0 ? undefined : pos.x, top: pos.y < 0 ? undefined : pos.y, width: size, height: size, right: pos.x < 0 ? 16 : undefined, opacity: pos.x < 0 ? 0 : 1 }}
      className="group absolute z-20 cursor-grab touch-none active:cursor-grabbing">
      <Orb phase={phase} mood={mood} getLevels={getLevels} getBands={getBands} size={size} portrait={portrait} portraits={portraits} thinkingPortrait={thinkingPortrait} warming={warming} mouthSpans={mouthSpans} mouthStart={mouthStart} lipSync={lipSync} character={character} />
      {/* resize handle */}
      <span data-resize onPointerDown={onResize}
        className="absolute bottom-1 right-1 size-5 cursor-nwse-resize opacity-0 grip transition group-hover:opacity-100" />
    </div>
  );
}
