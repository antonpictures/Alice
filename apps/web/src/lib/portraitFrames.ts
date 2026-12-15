// A character's face is a small set of frames, not one picture: the same
// person, the same framing, only the smile changing. The orb picks the frame
// the moment calls for and cross-fades to its neighbour, which on aligned
// shots reads as the smile growing rather than a cut.

/** Which two frames a smile level (0..1) picks, and how far between them it
 *  sits. Pure, so the ladder is unit-tested without a canvas. */
/** A drawn face's smile runs about -0.1..0.75 (mood, damped while speaking);
 *  the ladder runs 0..1. Map the honest range onto the ladder so every frame
 *  is reachable: neutral sits near the soft frame, excited reaches the
 *  brightest. Pure, so it is unit-tested. */
export function ladderLevel(smile: number): number {
  if (!Number.isFinite(smile)) return 0;
  return Math.min(1, Math.max(0, smile / 0.6));
}

export function smileFrame(count: number, smile: number): { a: number; b: number; mix: number } {
  if (count <= 1) return { a: 0, b: 0, mix: 0 };
  const s = Math.min(1, Math.max(0, Number.isFinite(smile) ? smile : 0));
  const f = s * (count - 1);
  const a = Math.min(count - 1, Math.floor(f));
  const b = Math.min(count - 1, a + 1);
  return { a, b, mix: f - a };
}

/** Averaged brightness of one pixel, the same weighting the eye uses. */
const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** The studio surround, both layers of it: the black card outside the oval and
 *  the plain light backdrop behind the head inside it. A pixel is background
 *  material when it is either very dark or very light with no colour. */
const isBackgroundMaterial = (r: number, g: number, b: number): boolean => {
  const l = luma(r, g, b);
  if (l < 26) return true;
  return l > 205 && Math.max(r, g, b) - Math.min(r, g, b) < 30;
};

/**
 * Make the studio surround transparent, once, at load.
 *
 * The frames are cut-outs of a face delivered as JPEG (no alpha): a black card
 * outside the oval and a cream backdrop behind the head inside it. Only
 * background pixels CONNECTED TO THE EDGE are cleared: flood fill from the
 * border over both the black card and the light backdrop, so the inside of a
 * black pair of glasses, the teeth, an eye white enclosed by the face are
 * never punched out. After the fill, the boundary is feathered one pixel so
 * the cut does not read as a hard sticker edge.
 * Mutates `data` in place (RGBA), returns how many pixels went transparent.
 */
export function keyStudioBackground(data: Uint8ClampedArray, width: number, height: number): number {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return 0;
  const bg = new Uint8Array(width * height);
  const cleared = new Uint8Array(width * height); // 1 = transparent
  for (let i = 0, p = 0; i < bg.length; i++, p += 4) {
    if (isBackgroundMaterial(data[p]!, data[p + 1]!, data[p + 2]!)) bg[i] = 1;
  }
  const stack: number[] = [];
  const seed = (i: number) => { if (bg[i] && !cleared[i]) stack.push(i); };
  for (let x = 0; x < width; x++) { seed(x); seed((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { seed(y * width); seed(y * width + width - 1); }
  while (stack.length) {
    const i = stack.pop()!;
    if (!bg[i] || cleared[i]) continue;
    cleared[i] = 1;
    const x = i % width, y = (i - x) / width;
    if (x > 0) seed(i - 1);
    if (x + 1 < width) seed(i + 1);
    if (y > 0) seed(i - width);
    if (y + 1 < height) seed(i + width);
  }
  let count = 0;
  for (let i = 0; i < cleared.length; i++) {
    if (!cleared[i]) continue;
    data[i * 4 + 3] = 0;
    count++;
  }
  if (!count) return 0;
  // Feather: an opaque pixel touching cleared space gets soft alpha, so the
  // cut edge blends into the glass instead of reading as a hard sticker.
  const soft = new Uint8Array(width * height);
  for (let i = 0; i < cleared.length; i++) {
    if (cleared[i]) continue;
    const x = i % width, y = (i - x) / width;
    let n = 0;
    if (x > 0 && cleared[i - 1]) n++;
    if (x + 1 < width && cleared[i + 1]) n++;
    if (y > 0 && cleared[i - width]) n++;
    if (y + 1 < height && cleared[i + width]) n++;
    if (n) soft[i] = n >= 2 ? 90 : 150;
  }
  for (let i = 0; i < soft.length; i++) {
    if (soft[i]) data[i * 4 + 3] = Math.min(data[i * 4 + 3]!, soft[i]!);
  }
  return count;
}

/** An image with its studio surround keyed out, drawn onto a canvas once so
 *  the orb can blit it cheaply every frame. Falls back to the image itself
 *  when there is nothing to key or the pixels cannot be read. */
/** Which frames to draw and whether a photo is fading in or out, from the
 *  three portrait slots: the smile ladder, the single photo, and the copy
 *  kept only so a departing face can fade out. The kept copy must never count
 *  as the target — that was the stuck-face bug: with no live photo, the kept
 *  copy made the target 1 forever, so the fade-out never started and the
 *  guest's face stayed up under the host's voice. Pure, so it is unit-tested. */
export function portraitFramesFor<T>(frames: readonly T[], img: T | null, shown: T | null): { frames: T[]; target: 0 | 1 } {
  const active: T[] = frames.length ? [...frames] : img ? [img] : [];
  return { frames: active.length ? active : shown ? [shown] : [], target: active.length ? 1 : 0 };
}

/** Opaque studio surround still on the image border: very dark, or very
 *  light with no colour, in a run — an oval's backdrop crossing the edge
 *  runs for many pixels, while a clean cut-out shows at most a few dark
 *  hair pixels straying onto the border (5px on Kiro's warm frame, against
 *  8–35px runs on Maria's half-cut ones). Pure, so it is unit-tested. */
export function borderSurround(data: Uint8ClampedArray, w: number, h: number): boolean {
  if (w <= 0 || h <= 0 || data.length < w * h * 4) return false;
  const hit = (x: number, y: number): boolean => {
    const p = (y * w + x) * 4;
    return data[p + 3]! > 250 && isBackgroundMaterial(data[p]!, data[p + 1]!, data[p + 2]!);
  };
  const run = (flags: Iterable<boolean>): boolean => {
    let n = 0;
    for (const f of flags) { n = f ? n + 1 : 0; if (n >= 6) return true; }
    return false;
  };
  const row = (y: number) => { const xs: boolean[] = []; for (let x = 0; x < w; x++) xs.push(hit(x, y)); return xs; };
  const col = (x: number) => { const ys: boolean[] = []; for (let y = 0; y < h; y++) ys.push(hit(x, y)); return ys; };
  return run(row(0)) || run(row(h - 1)) || run(col(0)) || run(col(w - 1));
}

export function keyPortrait(img: HTMLImageElement): CanvasImageSource {
  const w = img.naturalWidth, h = img.naturalHeight;
  if (!w || !h) return img;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return img;
  ctx.drawImage(img, 0, 0);
  try {
    const d = ctx.getImageData(0, 0, w, h);
    // Already cut out (a PNG with transparent edges): keep it, no key pass —
    // unless opaque studio surround still sits on the border inside the
    // cut-out (transparent corners over an opaque black backdrop: Maria).
    const a = (x: number, y: number) => d.data[(y * w + x) * 4 + 3]!;
    const cutOut = a(0, 0) === 0 || a(w - 1, 0) === 0 || a(0, h - 1) === 0 || a(w - 1, h - 1) === 0;
    if (cutOut && !borderSurround(d.data, w, h)) return img;
    if (!keyStudioBackground(d.data, w, h)) return img;
    ctx.putImageData(d, 0, 0);
    return c;
  } catch { return img; }
}
