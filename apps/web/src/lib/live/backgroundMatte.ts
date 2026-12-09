// Main-thread handle for matte.worker.ts, plus the mask→pixels step the
// camera's blur composites with.

/** The background-blur matte: one worker, loaded lazily the first time a frame
 *  is actually blurred, disposable with the capture it belongs to. */
export class BackgroundMatte {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (m: Uint8Array) => void; reject: (e: Error) => void }>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./matte.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent) => {
      const msg = e.data;
      if (msg?.type === "progress") return; // a one-time download the UI already announced
      const p = this.pending.get(msg?.id);
      if (!p) return;
      this.pending.delete(msg.id);
      if (msg.type === "mask") p.resolve(msg.mask as Uint8Array);
      else p.reject(new Error(msg?.message ?? "Background matte failed."));
    };
    worker.onerror = () => {
      for (const p of this.pending.values()) p.reject(new Error("Background matte worker failed."));
      this.pending.clear();
      this.worker?.terminate();
      this.worker = null;
    };
    this.worker = worker;
    return worker;
  }

  /** The person mask for `canvas`, at its size: 255 on the person, 0 behind. */
  async mask(canvas: HTMLCanvasElement | OffscreenCanvas): Promise<Uint8Array> {
    const bitmap = await createImageBitmap(canvas);
    const worker = this.ensure();
    return new Promise<Uint8Array>((resolve, reject) => {
      const id = ++this.seq;
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ type: "matte", id, bitmap, width: canvas.width, height: canvas.height }, [bitmap]);
    });
  }

  dispose(): void {
    this.worker?.terminate();
    this.worker = null;
    for (const p of this.pending.values()) p.reject(new Error("Background matte stopped."));
    this.pending.clear();
  }
}

/** White pixels whose alpha is `mask`: the person cut-out the sharp layer keeps. Pure. */
export function maskToImageData(mask: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const n = Math.min(mask.length, width * height);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    data[o] = data[o + 1] = data[o + 2] = 255;
    data[o + 3] = mask[i]!;
  }
  return data;
}

/** The blur composite: `blurred` holds the blurred frame (background + person);
 *  write the SHARP pixels back over the matte's foreground (alpha > threshold),
 *  so the person stays crisp while the ground around them is blurred. Operates on
 *  `blurred`'s context in place and returns it. */
export function compositeSharp(ctx: CanvasRenderingContext2D, blurred: HTMLCanvasElement, mask: Uint8Array, width: number, height: number): HTMLCanvasElement {
  const bctx = blurred.getContext("2d")!;
  const img = bctx.getImageData(0, 0, width, height);
  const sharp = ctx.getImageData(0, 0, width, height);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (mask[i]! > 128) {
      img.data[o] = sharp.data[o]!;
      img.data[o + 1] = sharp.data[o + 1]!;
      img.data[o + 2] = sharp.data[o + 2]!;
    }
  }
  bctx.putImageData(img, 0, 0);
  return blurred;
}
