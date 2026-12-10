// Who is that? Answered from OpenLive's own roster, in code, from evidence:
// the words on screen (handles, names) and local face prints. One signal is
// a hunch; two independent signals are a name. Biometrics only ever match
// people who were enrolled on purpose — public figures, or a human the
// owner introduced and confirmed.
import { readPeopleIndex, upsertPerson, writePeopleIndex, type PersonEntry } from "@companion/db";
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

/** Public figures the owner named on day one, plus a testing roster of
 *  well-known and less-known screen actors. No prints until seen and
 *  confirmed; seeds are names, handles and works, nothing biometric. A
 *  handle is listed only where the person's official account is well
 *  established — the name alone still matches. */
const PUBLIC_SEED: { name: string; handles: string[]; works: string[] }[] = [
  { name: "Taylor Swift", handles: ["taylorswift"], works: ["singer-songwriter"] },
  { name: "Maisie Williams", handles: ["maisiewilliams"], works: ["actress", "Arya Stark in Game of Thrones"] },
  // The biggest names.
  { name: "Tom Cruise", handles: [], works: ["Mission: Impossible", "Top Gun: Maverick"] },
  { name: "Brad Pitt", handles: [], works: ["Fight Club", "Ocean's Eleven"] },
  { name: "Leonardo DiCaprio", handles: ["dicaprio"], works: ["Titanic", "Inception"] },
  { name: "Robert Downey Jr.", handles: ["robertdowneyjr"], works: ["Iron Man", "Sherlock Holmes"] },
  { name: "Scarlett Johansson", handles: [], works: ["Black Widow", "Lost in Translation"] },
  { name: "Emma Watson", handles: ["emmawatson"], works: ["Harry Potter", "Little Women"] },
  { name: "Jennifer Lawrence", handles: [], works: ["The Hunger Games", "Silver Linings Playbook"] },
  { name: "Margot Robbie", handles: [], works: ["Barbie", "The Wolf of Wall Street"] },
  { name: "Gal Gadot", handles: ["gal_gadot"], works: ["Wonder Woman"] },
  { name: "Chris Evans", handles: ["chrisevans"], works: ["Captain America", "Knives Out"] },
  { name: "Chris Hemsworth", handles: ["chrishemsworth"], works: ["Thor"] },
  { name: "Dwayne Johnson", handles: ["therock"], works: ["Fast & Furious", "Moana"] },
  { name: "Zendaya", handles: ["zendaya"], works: ["Euphoria", "Dune"] },
  { name: "Timothée Chalamet", handles: ["tchalamet"], works: ["Dune", "Call Me by Your Name"] },
  { name: "Anya Taylor-Joy", handles: ["anyataylorjoy"], works: ["The Queen's Gambit", "Furiosa"] },
  // Known, working actors — the harder tests.
  { name: "Pedro Pascal", handles: ["pedropascal"], works: ["The Last of Us", "The Mandalorian"] },
  { name: "Paul Mescal", handles: ["paulmescal"], works: ["Normal People", "Gladiator II"] },
  { name: "Florence Pugh", handles: ["florencepugh"], works: ["Little Women", "Oppenheimer"] },
  { name: "Austin Butler", handles: ["austinbutler"], works: ["Elvis", "Dune: Part Two"] },
  { name: "Sydney Sweeney", handles: ["sydneysweeney"], works: ["Euphoria", "Anyone But You"] },
  { name: "Jenna Ortega", handles: ["jennaortega"], works: ["Wednesday", "Scream"] },
  { name: "Cillian Murphy", handles: [], works: ["Oppenheimer", "Peaky Blinders"] },
  { name: "Oscar Isaac", handles: [], works: ["Ex Machina", "Inside Llewyn Davis"] },
  { name: "Carey Mulligan", handles: [], works: ["Promising Young Woman", "Drive"] },
  { name: "Saoirse Ronan", handles: [], works: ["Lady Bird", "Little Women"] },
  { name: "Maya Hawke", handles: ["maya_hawke"], works: ["Stranger Things", "Maestro"] },
  { name: "Sadie Sink", handles: ["sadiesink"], works: ["Stranger Things", "The Whale"] },
  { name: "Lily-Rose Depp", handles: ["lilyrose_depp"], works: ["The Idol", "Nosferatu"] },
  { name: "Michelle Yeoh", handles: ["michellyeoh_official"], works: ["Everything Everywhere All at Once", "Crouching Tiger, Hidden Dragon"] },
  { name: "Monica Bellucci", handles: [], works: ["Malèna", "The Matrix Reloaded"] },
  { name: "Penélope Cruz", handles: [], works: ["Volver", "Vicky Cristina Barcelona"] },
];

/** Make sure the day-one public roster exists. Idempotent, print-free. */
export function ensureSeedPeople(): PersonEntry[] {
  const slugOf = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-");
  const insertMissing = (): void => {
    const have = new Set(readPeopleIndex().map((p) => p.slug));
    for (const seed of PUBLIC_SEED) {
      if (!have.has(slugOf(seed.name))) upsertPerson({ name: seed.name, kind: "public", handles: seed.handles, works: seed.works });
    }
  };
  // Repair a bad merge from before seed pairs could collide ("Chris Evans"
  // folded into "Chris Hemsworth"): a seed entry's canonical name is its
  // seed name, no seed entry carries another seed's name as an alias, and
  // handles belong to the seed that owns them.
  const repair = (): void => {
    const seedNames = new Set(PUBLIC_SEED.map((s) => s.name.toLowerCase()));
    const handleOwner = new Map<string, string>();
    for (const s of PUBLIC_SEED) for (const h of s.handles) if (!handleOwner.has(h)) handleOwner.set(h, s.name);
    const entries = readPeopleIndex();
    let changed = false;
    for (const seed of PUBLIC_SEED) {
      const entry = entries.find((p) => p.slug === slugOf(seed.name));
      if (!entry) continue;
      if (entry.name !== seed.name && seedNames.has(entry.name.toLowerCase())) { entry.name = seed.name; changed = true; }
      const aliases = entry.aliases.filter((a) => !seedNames.has(a.toLowerCase()));
      if (aliases.length !== entry.aliases.length) { entry.aliases = aliases; changed = true; }
      const handles = entry.handles.filter((h) => !handleOwner.has(h) || handleOwner.get(h) === seed.name);
      if (handles.length !== entry.handles.length) { entry.handles = handles; changed = true; }
    }
    if (changed) writePeopleIndex(entries);
  };
  // Two passes: the first renames a merged blob back to its slug's seed, so
  // the second can insert the swallowed seed as its own person.
  insertMissing();
  repair();
  insertMissing();
  repair();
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
