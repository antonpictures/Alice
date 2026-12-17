"use client";

import { useEffect, useRef, useState } from "react";
import { usePointerDrag } from "@/lib/usePointerDrag";
import { useLiveStore } from "@/lib/live/liveStore";
import { BACKGROUND_BLUR_ENABLED } from "@/lib/live/blur";
import { Video, WandSparkles } from "lucide-react";

// A floating camera tile on the stage during a live video call: small, over
// the shared screen (the screen is the bottom layer, the camera the middle, the
// face the top). Draggable from anywhere on it, corner-resizable, clamped to
// the stage bounds.
export function CameraPiP({ stream }: { stream: MediaStream | null }) {
  const vidRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const blurBg = useLiveStore((s) => s.blurBg);
  const [pos, setPos] = useState({ x: -1, y: -1 }); // -1 = not yet placed
  const [size, setSize] = useState(280);            // a small tile over the shared screen

  useEffect(() => { if (vidRef.current) vidRef.current.srcObject = stream; }, [stream]);

  // First mount (camera just turned on): bottom-left of the stage, small, sitting
  // over the shared screen (the screen is the bottom layer, the camera the middle,
  // the face the top). Still fully draggable/resizable afterward.
  useEffect(() => {
    if (pos.x >= 0 || !boxRef.current?.parentElement) return;
    const p = boxRef.current.parentElement.getBoundingClientRect();
    const sz = Math.min(size, Math.round(p.width * 0.4));
    if (sz !== size) setSize(sz);
    setPos({ x: 16, y: Math.max(8, p.height - sz * 0.75 - 16) });
  }, [pos.x, size]);

  const clamp = (x: number, y: number, w: number, h: number) => {
    const p = boxRef.current?.parentElement?.getBoundingClientRect();
    if (!p) return { x, y };
    return { x: Math.max(8, Math.min(x, p.width - w - 8)), y: Math.max(8, Math.min(y, p.height - h - 8)) };
  };

  // Keep the tile on the stage when the window or the side panel changes its size.
  useEffect(() => {
    const parent = boxRef.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => {
      const fit = Math.max(120, Math.min(size, parent.clientWidth - 16));
      if (fit !== size) setSize(fit);
      setPos((p) => (p.x < 0 ? p : clamp(p.x, p.y, fit, fit * 0.75)));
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
    const h = size * 0.75;
    const move = (ev: PointerEvent) => setPos(clamp(ox + (ev.clientX - startX), oy + (ev.clientY - startY), size, h));
    drag(move);
  };

  const onResize = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const startX = e.clientX, ow = size;
    const move = (ev: PointerEvent) => setSize(Math.max(120, Math.min(640, ow + (ev.clientX - startX))));
    drag(move);
  };

  return (
    <div ref={boxRef} onPointerDown={onDrag} data-interactive
      style={{ left: pos.x < 0 ? undefined : pos.x, top: pos.y < 0 ? undefined : pos.y, width: size, height: size * 0.75, right: pos.x < 0 ? 16 : undefined, bottom: pos.y < 0 ? 96 : undefined, opacity: pos.x < 0 ? 0 : 1 }}
      className="group absolute z-20 cursor-grab touch-none overflow-hidden rounded-xl border border-border/60 bg-black shadow-pop transition-opacity duration-base active:cursor-grabbing">
      {stream
        ? <video ref={vidRef} autoPlay muted playsInline className="h-full w-full object-cover" />
        : <div className="grid h-full place-items-center text-muted-foreground"><Video className="size-6" /></div>}
      {BACKGROUND_BLUR_ENABLED && blurBg && (
        <span className="pointer-events-none absolute left-2 top-2 flex items-center gap-1 rounded-full border border-hairline px-2 py-0.5 text-caption text-foreground shadow-pop surface-float">
          <WandSparkles className="size-3" /> Blur on · model view
        </span>
      )}
      {/* resize handle */}
      <span data-resize onPointerDown={onResize}
        className="absolute bottom-0 right-0 size-5 cursor-nwse-resize opacity-0 grip transition group-hover:opacity-100" />
    </div>
  );
}
