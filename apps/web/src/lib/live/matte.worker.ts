/// <reference lib="webworker" />
// Portrait matting for the camera's background blur, off the main thread: one
// frame in, a person mask out (255 where the person is, 0 elsewhere). Runs
// only while the person has blur on. The model downloads from the hub on first
// use and then stays in the browser cache, like the voice models.
import { pipeline, env, LogLevel } from "@huggingface/transformers";

env.allowLocalModels = false;
env.useBrowserCache = true;
env.logLevel = LogLevel.ERROR;

const REPO = "Xenova/modnet";
let matting: any = null;
let loading: Promise<void> | null = null;
// One inference at a time: a turn frame and a `look` frame can arrive together.
let chain: Promise<void> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => { chain = chain.then(() => fn().then(resolve, reject)).catch(() => {}); });

const post = (m: any, transfer?: Transferable[]) => (self as any).postMessage(m, transfer ?? []);

async function ensureMatting(): Promise<void> {
  if (matting) return;
  loading ??= pipeline("background-removal", REPO, {
    device: "wasm",
    dtype: "q8",
    progress_callback: (p: any) => post({ type: "progress", data: { status: p.status, file: p.file, loaded: p.loaded, total: p.total } }),
  }).then((p: any) => { matting = p; }).finally(() => { loading = null; });
  return loading;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg?.type !== "matte") return;
  const { id, bitmap, width, height } = msg as { id: number; bitmap: ImageBitmap; width: number; height: number };
  try {
    await ensureMatting();
    const mask = await serial(async () => {
      // The pipeline reads canvases, not ImageBitmaps: draw it once, then close it.
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, width, height);
      const out = await matting(canvas); // RawImage, alpha = the person mask
      const m = new Uint8Array(out.width * out.height);
      for (let i = 0, j = 3; i < m.length; i++, j += 4) m[i] = out.data[j];
      return m;
    });
    post({ type: "mask", id, mask, width, height }, [mask.buffer]);
  } catch (err: any) {
    post({ type: "error", id, message: String(err?.message ?? err) });
  } finally {
    bitmap.close();
  }
};
