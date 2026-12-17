// A screen frame on the live wire: the picture Flow streamed while it was open,
// with the geometry that turns a point in it back into a screen coordinate.
//
// One binary message is [tag byte][u32 header length, little-endian][header JSON
// utf-8][payload]. The header carries everything a reader needs to place the
// payload, so a field added later never moves the picture's first byte. Every
// reader validates: anything malformed decodes to null and is dropped, because a
// socket carries whatever a bug or an attacker put on it.

/** First byte of a binary WS message. Call frames keep 0x02. */
export const STREAM_TAG = { SCREEN: 0x03 } as const;

/** The geometry a streamed picture is in, the same numbers `ShotGeometry` holds
 *  in the agent: where its top-left sits on the desktop, image pixels per
 *  logical point, and the image's own size. */
export interface StreamShot {
  originX: number;
  originY: number;
  scale: number;
  width: number;
  height: number;
}

export interface StreamFrameHeader {
  /** When the picture was taken, epoch ms. */
  at: number;
  mime: "image/png" | "image/jpeg";
  shot: StreamShot;
  /** Which display it is of, when the capture named one. */
  displayId?: number;
}

const MIMES: readonly string[] = ["image/png", "image/jpeg"];
const HEAD = 5; // tag + u32 length

const enc = new TextEncoder();
const dec = new TextDecoder();

const shotOk = (s: unknown): s is StreamShot => {
  const o = s as StreamShot;
  return !!o && ["originX", "originY", "scale", "width", "height"].every((k) => Number.isFinite((o as unknown as Record<string, unknown>)[k]))
    && o.scale > 0 && o.width > 0 && o.height > 0;
};

export function encodeStreamFrame(h: StreamFrameHeader, payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const header = enc.encode(JSON.stringify(h));
  const out = new Uint8Array(HEAD + header.length + payload.length);
  out[0] = STREAM_TAG.SCREEN;
  new DataView(out.buffer).setUint32(1, header.length, true);
  out.set(header, HEAD);
  out.set(payload, HEAD + header.length);
  return out;
}

/** Null for anything that is not a well-formed screen frame. Never throws. */
export function decodeStreamFrame(buf: Uint8Array): { header: StreamFrameHeader; payload: Uint8Array } | null {
  if (buf.length <= HEAD || buf[0] !== STREAM_TAG.SCREEN) return null;
  const headerLength = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint32(1, true);
  if (headerLength === 0 || HEAD + headerLength >= buf.length) return null;
  let header: StreamFrameHeader;
  try { header = JSON.parse(dec.decode(buf.subarray(HEAD, HEAD + headerLength))); } catch { return null; }
  if (!header || !Number.isFinite(header.at) || header.at <= 0) return null;
  if (!MIMES.includes(header.mime) || !shotOk(header.shot)) return null;
  if (header.displayId !== undefined && !Number.isFinite(header.displayId)) return null;
  const payload = buf.subarray(HEAD + headerLength);
  return payload.length ? { header, payload } : null;
}
