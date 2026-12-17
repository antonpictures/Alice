"use client";

// The annotate overlay: marks drawn over whatever is on screen, sent by the
// agent's `point_at` and `draw_overlay` through the desktop shell. It is a
// click-through window, so nothing here is interactive: rings, labels, arrows,
// boxes, big numbers, a gentle fade, and each clears itself.
//
// One window serves every mark: the page keeps a list with when each arrived,
// paints them all every frame, and stops the frame loop when the last expires.

import { useEffect, useRef } from "react";

type Kind = "ring" | "label" | "text" | "score" | "arrow" | "rect";
type Mark = {
  kind?: Kind;
  x: number; y: number;
  to_x?: number; to_y?: number;
  w?: number; h?: number;
  text?: string;
  color?: "success" | "danger" | "info" | "ink";
  ms?: number;
  at?: number;
};
type Incoming = Mark | { marks?: Mark[] } | { clear?: boolean } | Mark[];

// The overlay draws on a canvas, where a token is read from the page's own
// custom properties rather than a class: same colours, one source.
const cssToken = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;

const asMarks = (m: Incoming): Mark[] => (Array.isArray(m) ? m : Array.isArray((m as { marks?: Mark[] }).marks) ? (m as { marks: Mark[] }).marks : "clear" in m ? [] : [m as Mark]);

export default function AnnotatePage() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const marks = useRef<Mark[]>([]);
  const raf = useRef<number | null>(null);

  useEffect(() => {
    const cv = canvas.current!;
    const fit = () => { cv.width = Math.round(innerWidth * devicePixelRatio); cv.height = Math.round(innerHeight * devicePixelRatio); };
    fit();
    window.addEventListener("resize", fit);

    const color = (name: Mark["color"]): string => {
      if (name === "danger") return cssToken("--destructive", "red");
      if (name === "info") return cssToken("--icon-info", cssToken("--link-foreground", "blue"));
      if (name === "ink") return cssToken("--foreground", "white");
      return cssToken("--success", "green");
    };

    /** A rounded pill of words, centred on (x, y): the caption over a head. */
    const pill = (ctx: CanvasRenderingContext2D, words: string, x: number, y: number, ink: string, paper: string, scale: number) => {
      const px = 13 * scale;
      ctx.font = `600 ${px}px system-ui, -apple-system, sans-serif`;
      const w = ctx.measureText(words).width;
      const h = px + 9 * scale;
      ctx.fillStyle = paper;
      ctx.globalAlpha *= 0.92;
      ctx.beginPath(); ctx.roundRect(x - w / 2 - 7 * scale, y - h / 2, w + 14 * scale, h, h / 2); ctx.fill();
      ctx.globalAlpha /= 0.92;
      ctx.fillStyle = ink;
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(words, x, y + 0.5 * scale);
      ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
    };

    const paint = (now: number) => {
      const ctx = cv.getContext("2d")!;
      const dpr = devicePixelRatio || 1;
      const ink = cssToken("--background", "black");
      const words = cssToken("--foreground", "white");
      ctx.clearRect(0, 0, cv.width, cv.height);
      marks.current = marks.current.filter((m) => now < (m.at ?? now) + (m.ms ?? 5000));
      let busy = false;
      for (const m of marks.current) {
        const age = now - (m.at ?? now), life = m.ms ?? 5000;
        // Fade in fast, hold, fade out over the last fifth.
        const alpha = Math.min(1, age / 150) * Math.min(1, (life - age) / (life * 0.2));
        if (alpha <= 0) continue;
        busy = true;
        const x = m.x * dpr, y = m.y * dpr;
        const kind: Kind = m.kind ?? "ring";
        const tint = color(m.color);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.strokeStyle = tint;
        ctx.fillStyle = tint;
        ctx.lineWidth = 2.5 * dpr;
        ctx.lineCap = "round";

        if (kind === "ring") {
          const r = 34 * dpr;
          // A soft halo so the ring reads on any background, then the ring.
          const glow = ctx.createRadialGradient(x, y, r * 0.2, x, y, r);
          glow.addColorStop(0, tint);
          glow.addColorStop(1, "transparent");
          ctx.globalAlpha = Math.max(0, alpha) * 0.18;
          ctx.fillStyle = glow;
          ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = Math.max(0, alpha);
          ctx.strokeStyle = tint;
          ctx.beginPath(); ctx.arc(x, y, r * 0.75, 0, Math.PI * 2); ctx.stroke();
          if (m.text) pill(ctx, m.text, x + r * 0.9, y - r * 0.7, words, ink, dpr);
        } else if (kind === "label") {
          pill(ctx, m.text || "", x, y - 22 * dpr, words, ink, dpr);
        } else if (kind === "text") {
          ctx.font = `600 ${13 * dpr}px system-ui, -apple-system, sans-serif`;
          ctx.fillStyle = tint;
          ctx.fillText(m.text || "", x, y);
        } else if (kind === "score") {
          ctx.font = `800 ${30 * dpr}px system-ui, -apple-system, sans-serif`;
          ctx.fillStyle = tint;
          ctx.textAlign = "center";
          ctx.fillText(m.text || "", x, y);
          ctx.textAlign = "start";
        } else if (kind === "arrow") {
          const tx = (m.to_x ?? m.x) * dpr, ty = (m.to_y ?? m.y) * dpr;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(tx, ty); ctx.stroke();
          const a = Math.atan2(ty - y, tx - x), head = 11 * dpr;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - head * Math.cos(a - 0.42), ty - head * Math.sin(a - 0.42));
          ctx.lineTo(tx - head * Math.cos(a + 0.42), ty - head * Math.sin(a + 0.42));
          ctx.closePath(); ctx.fill();
          if (m.text) pill(ctx, m.text, (x + tx) / 2, (y + ty) / 2 - 14 * dpr, words, ink, dpr);
        } else if (kind === "rect") {
          const w = (m.w ?? 60) * dpr, h = (m.h ?? 40) * dpr;
          ctx.beginPath(); ctx.roundRect(x, y, w, h, 6 * dpr); ctx.stroke();
          if (m.text) pill(ctx, m.text, x + w / 2, y - 12 * dpr, words, ink, dpr);
        }
      }
      ctx.globalAlpha = 1;
      raf.current = busy || marks.current.length ? requestAnimationFrame(paint) : null;
    };
    const kick = () => { if (raf.current == null) raf.current = requestAnimationFrame(paint); };

    const off = (window as unknown as { openlive?: { annotate?: { onMark?: (cb: (m: Incoming) => void) => () => void } } })
      .openlive?.annotate?.onMark?.((m) => {
        // A clear takes everything down; anything else is added to what is up.
        marks.current = "clear" in m ? [] : [...marks.current, ...asMarks(m).map((k) => ({ ...k, at: performance.now() }))];
        kick();
      });
    return () => { off?.(); window.removeEventListener("resize", fit); if (raf.current != null) cancelAnimationFrame(raf.current); };
  }, []);

  return <canvas ref={canvas} aria-hidden className="pointer-events-none fixed inset-0 h-full w-full" />;
}
