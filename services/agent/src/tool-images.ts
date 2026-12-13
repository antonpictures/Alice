import { createHash } from "node:crypto";
import { catalogModels, providerAddress, type ImagePart, type Message, type ProviderInfo } from "@companion/harness";
import { modelVision } from "@companion/shared";
import type { ResolvedLive } from "./providers.js";
import { aliceVisionRead } from "./aliceVision.js";
import { mirageRead } from "./mirage.js";

// A tool that shows the model the screen only helps a model that can see. Every
// model picked in Settings sees images itself, so there is no second brain here:
// a picture goes to that model as a picture, and only a model that truly cannot
// take images gets the words the Rust organ read out of it (or an honest note
// that there was one and it was not sent, so it never claims to see).

/** Answers already read, per provider address and model. Only definite ones are kept, so an unreachable lookup is retried. */
const known = new Map<string, boolean>();

/** Long enough for a warm local server or a fresh catalog cache, short enough not to be the wait before a spoken reply. */
const LOOKUP_MS = 2_500;

const within = <T>(work: Promise<T>, ms: number): Promise<T | undefined> =>
  Promise.race([work, new Promise<undefined>((r) => setTimeout(() => r(undefined), ms).unref?.())]);

/** Ollama says what each pulled model can do, and "vision" is one of the answers. */
async function ollamaSees(p: ProviderInfo, model: string): Promise<boolean | undefined> {
  try {
    const res = await fetch(`${providerAddress(p)}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(LOOKUP_MS),
    });
    if (!res.ok) return undefined;
    const caps = ((await res.json()) as { capabilities?: unknown }).capabilities;
    return Array.isArray(caps) ? caps.includes("vision") : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Does this model take images? The provider's own answer where it gives one
 * (Ollama), then models.dev's input modalities, then the same name heuristic the
 * model picker badges with.
 */
export async function takesImages(p: ProviderInfo, model: string): Promise<boolean> {
  // Qwen4's IQ quants crash the Metal backend when images are sent raw
  // (command buffer error poisons the session). Route images through Mirage
  // instead by pretending the model is text-only.
  if (/qwen4/i.test(model)) return false;
  const key = `${p.baseURL} ${model}`;
  const hit = known.get(key);
  if (hit !== undefined) return hit;
  const catalogId = (p as { catalogId?: string }).catalogId;
  const read = p.id === "ollama"
    ? await ollamaSees(p, model)
    : (await within(catalogModels(catalogId), LOOKUP_MS))?.[model]?.modalities?.input?.includes?.("image") as boolean | undefined;
  if (read !== undefined) known.set(key, read);
  return read ?? modelVision(p.id, model);
}

/** The words a picture contains. Mirage (a 51M vision model) describes the
 *  scene first; the Rust organ's OCR is the fallback when Mirage is unavailable.
 *  "" when nothing readable was found, so the caller falls back to the honest
 *  note. `compact` drops object boxes/masks to save tokens (live-mode frames). */
export async function readPictures(images: ImagePart[], compact = false): Promise<string> {
  const parts: string[] = [];
  for (const img of images.slice(0, 2)) {
    const bytes = Buffer.from(img.data, "base64");
    let quality: string | undefined;
    try {
      const mirage = await mirageRead(bytes, compact);
      if (mirage) {
        parts.push(mirage.text);
        // The measurement rides regardless of which reader won: it is what
        // makes "I can't see you" verifiable (dark frame vs no frame).
        if (mirage.quality) parts.push(`[Picture measurement: ${mirage.quality}]`);
        continue;
      }
    } catch { /* fall through to OCR */ }
    try {
      const r = await aliceVisionRead(bytes, { ocr: true, processTimeoutMs: 30_000 });
      quality = r?.quality;
      if (r?.ok && r.text.trim()) parts.push(r.text.trim());
    } catch { /* the honest note stands */ }
    if (quality) parts.push(`[Picture measurement: ${quality}]`);
  }
  return parts.join("\n\n");
}

const blindNote = (model: string) =>
  `[A picture came with this message or result, but ${model} cannot take images and nothing readable was extracted, so it was not sent. Don't describe it or say you can see it: say plainly you can't read it, and work from text — a tool that reads the screen as text, or what they tell you.]`;

/**
 * The transcript as this turn's model can take it. Pictures in tool results,
 * and in the transient window state at the end, stay when the model sees;
 * otherwise each becomes the words read out of it, or the note that it was not
 * sent. `described` remembers descriptions by call id (by the picture
 * itself for the window state, which has no call), because the transcript is
 * sent again every turn and a picture is only worth describing once.
 */
export async function prepareToolImages(
  messages: Message[],
  live: ResolvedLive,
  described: Map<string, string>,
  forceBlind = false,
): Promise<Message[]> {
  // Every picture, not just tool results and transient views: an image the
  // user attached to a normal turn reaches a blind model through
  // description or an honest note, never raw. `forceBlind` retries a
  // provider that rejected images despite capability detection.
  const pictured = (m: Message) => (m.role === "tool" || m.role === "user") && !!m.images?.length;
  if (!messages.some(pictured)) return messages;
  if (!forceBlind && await takesImages(live.provider, live.model)) return messages;
  return Promise.all(messages.map(async (m): Promise<Message> => {
    if (!pictured(m) || (m.role !== "tool" && m.role !== "user")) return m;
    const images = m.images!;
    let note = blindNote(live.model);
    const key = m.role === "tool" ? m.callId : `state:${createHash("sha1").update(images.map((i) => i.data).join()).digest("hex")}`;
    let text = described.get(key);
    if (text === undefined) {
      // The Rust alice-vision organ reads the words in the picture. There is no
      // second model to load: OCR or nothing, and nothing is an honest note.
      text = await readPictures(images, !!(m as { transient?: boolean }).transient);
      if (text) described.set(key, text);
    }
    if (text) {
      const what = m.role === "tool" ? "this result" : "this message";
      note = `[${live.model} cannot take images, so the text was read out of the picture that came with ${what}, verbatim: ${text}]`;
    }
    return m.role === "tool" ? { ...m, images: undefined, result: `${m.result}\n\n${note}` } : { ...m, images: undefined, text: `${m.text}\n\n${note}` };
  }));
}
