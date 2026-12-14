"use client";

// The annotate overlay: a marker drawn over whatever is on screen, sent by the
// agent's `point_at` through the desktop shell. It is a click-through window, so
// nothing here is interactive: a ring around the spot, an optional short label,
// a gentle fade, and it clears itself.

import { useEffect, useRef } from "react";

type Mark = { x: number; y: number; label?: string; ms?: number; at?: number };

// The overlay draws on a canvas, where a token is read from the page's own
// custom properties rather than a class: same colours, one source.
const cssToken = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

export default function AnnotatePage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const marks = useRef<Mark[]>([]);
  const raf = useRef<number | null>(null);

  useEffect(() => {
    const cv = canvas.current!;
    const fit = () => { cv.width = Math.round(innerWidth * devicePixelRatio); cv.height = Math.round(innerHeight * devicePixelRatio); };
    fit();
    window.addEventListener("resize", fit);

    const paint = (now: number) => {
      const ctx = cv.getContext("2d")!;
      const dpr = devicePixelRatio || 1;
      const ring = cssToken("--success", "green");
      const ink = cssToken("--background", "black");
      const words = cssToken("--foreground", "white");
      ctx.clearRect(0, 0, cv.width, cv.height);
      marks.current = marks.current.filter((m) => now < (m.at ?? now) + (m.ms ?? 4000));
      let busy = false;
      for (const m of marks.current) {
        const age = now - (m.at ?? now), life = m.ms ?? 4000;
        // Fade in fast, hold, fade out over the last fifth.
        const alpha = Math.min(1, age / 150) * Math.min(1, (life - age) / (life * 0.2));
        if (alpha <= 0) continue;
        busy = true;
        const x = m.x * dpr, y = m.y * dpr, r = 34 * dpr;
        ctx.globalAlpha = Math.max(0, alpha);
        // A soft halo so the ring reads on any background, then the ring.
        const glow = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
        glow.addColorStop(0, ring);
        glow.addColorStop(1, "transparent");
        ctx.globalAlpha = Math.max(0, alpha) * 0.18;
        ctx.fillStyle = glow;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.strokeStyle = ring;
        ctx.lineWidth = 2.5 * dpr;
        ctx.beginPath(); ctx.arc(x, y, r * 0.75, 0, Math.PI * 2); ctx.stroke();
        if (m.label) {
          ctx.font = `${13 * dpr}px system-ui, -apple-system, sans-serif`;
          const w = ctx.measureText(m.label).width;
          const bx = x + r * 0.55, by = y - r * 0.55;
          ctx.globalAlpha = Math.max(0, alpha) * 0.9;
          ctx.fillStyle = ink;
          ctx.beginPath(); ctx.roundRect(bx, by - 9 * dpr, w + 14 * dpr, 20 * dpr, 5 * dpr); ctx.fill();
          ctx.globalAlpha = Math.max(0, alpha);
          ctx.fillStyle = words;
          ctx.fillText(m.label, bx + 7 * dpr, by + 5 * dpr);
        }
      }
      ctx.globalAlpha = 1;
      raf.current = busy || marks.current.length ? requestAnimationFrame(paint) : null;
    };
    const kick = () => { if (raf.current == null) raf.current = requestAnimationFrame(paint); };

    const off = (window as unknown as { openlive?: { annotate?: { onMark?: (cb: (m: Mark) => void) => () => void } } })
      .openlive?.annotate?.onMark?.((m) => {
        marks.current.push({ ...m, at: performance.now() });
        kick();
      });
    return () => { off?.(); window.removeEventListener("resize", fit); if (raf.current != null) cancelAnimationFrame(raf.current); };
  }, []);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 h-full w-full" />;
}
