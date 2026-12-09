// Who is that? Answered from OpenLive's own roster, in code, from evidence:
// the words on screen (handles, names) and local face prints. One signal is
// a hunch; two independent signals are a name. Biometrics only ever match
// people who were enrolled on purpose — public figures, or a human the
// owner introduced and confirmed.
import { readPeopleIndex, upsertPerson, type PersonEntry } from "@companion/db";
import type { FaceInfo } from "../capabilities/device.js";

/** Distances at or under this count as the same face. Vision's own spacing:
 *  same person typically lands well under it, strangers well over. */
export const PRINT_MATCH = 0.45;
/** Between match and this: worth mentioning as a maybe, never a name. */
export const PRINT_MAYBE = 0.65;

export const printDistance = (a: readonly number[], b: readonly number[]): number | null => {
  if (!a.length || a.length !== b.length) return null;
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i]! - b[i]!) ** 2;
  return Math.sqrt(sum);
};

/** Public figures the owner named on day one. No prints until seen and
 *  confirmed; seeds are names and handles, nothing biometric. */
const PUBLIC_SEED: { name: string; handles: string[]; works: string[] }[] = [
  { name: "Taylor Swift", handles: ["taylorswift"], works: ["singer-songwriter"] },
  { name: "Maisie Williams", handles: ["maisiewilliams"], works: ["actress", "Arya Stark in Game of Thrones"] },
];

/** Make sure the day-one public roster exists. Idempotent, print-free. */
export function ensureSeedPeople(): PersonEntry[] {
  const have = new Set(readPeopleIndex().map((p) => p.slug));
  for (const seed of PUBLIC_SEED) {
    const id = seed.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
    if (!have.has(id)) upsertPerson({ name: seed.name, kind: "public", handles: seed.handles, works: seed.works });
  }
  return readPeopleIndex();
}

const norm = (s: string): string => s.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9]+/g, "");

export interface Identification {
  entry: PersonEntry;
  /** Independent signals that agree: text, print, vision. */
  score: number;
  signals: string[];
  /** Best (smallest) print distance seen, when any print compared. */
  distance: number | null;
}

export interface IdentifyInput {
  faces?: readonly FaceInfo[];
  /** Words seen or said around the sighting: OCR text, the owner's words. */
  texts?: readonly string[];
  /** A name a vision model reported, when one was asked. */
  visionName?: string;
  entries?: readonly PersonEntry[];
}

/** Score every enrolled human against the evidence. Pure: writes nothing. */
export function identify(input: IdentifyInput): Identification[] {
  const entries = input.entries ?? readPeopleIndex();
  const haystack = (input.texts ?? []).join("\n");
  const hayNorm = norm(haystack);
  const out: Identification[] = [];
  for (const entry of entries) {
    const signals: string[] = [];
    let score = 0;
    let distance: number | null = null;

    const names = [entry.name, ...entry.aliases];
    const textHit =
      names.some((n) => n.length >= 3 && haystack.toLowerCase().includes(n.toLowerCase())) ||
      entry.handles.some((h) => h.length >= 3 && hayNorm.includes(norm(h)));
    if (textHit) { score += 2; signals.push("words on screen/said"); }

    for (const face of input.faces ?? []) {
      if (!face.feature?.length) continue;
      for (const print of entry.prints) {
        const d = printDistance(face.feature, print.feature);
        if (d === null) continue;
        if (distance === null || d < distance) distance = d;
      }
    }
    if (distance !== null && distance <= PRINT_MATCH) { score += 2; signals.push("face print"); }
    else if (distance !== null && distance <= PRINT_MAYBE) { score += 1; signals.push("face print (weak)"); }

    if (input.visionName && names.some((n) => norm(input.visionName!) === norm(n))) {
      score += 1;
      signals.push("vision model");
    }
    if (score > 0) out.push({ entry, score, signals, distance });
  }
  return out.sort((a, b) => b.score - a.score || (a.distance ?? 9) - (b.distance ?? 9));
}

/** Two independent signals name someone; one is only a likely. */
export const verdictOf = (id: Identification): "named" | "likely" => (id.score >= 3 ? "named" : "likely");

/** The owner's own words of admiration, in the same breath as a sighting. */
export const ADMIRES = /\b(love|adore|admire|gorgeous|beautiful|stunning|obsessed|crush|my favourite|my favorite)\b/i;
export const admirationCue = (text: string): boolean => ADMIRES.test(text);

/** "That's Taylor Swift" / "this is Maisie Williams" — the owner's own
 *  confirmation, the only way a new print may be enrolled. */
export const confirmationName = (text: string): string | null =>
  text.match(/\b(?:[Tt]hat(?:'s| is)|[Tt]his is|[Ss]he is|[Hh]e is|[Hh]er name is|[Hh]is name is)\s+([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)+)/)?.[1] ?? null;
