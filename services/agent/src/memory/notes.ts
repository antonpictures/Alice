import { createHash, randomUUID } from "node:crypto";
import { LOCAL_OWNER, getMemory, updateMemory } from "@companion/db";
import { cleanNote, noteCost, noteKey, NOTES_BUDGET_CHARS, NOTES_MAX, type MemoryWire } from "@companion/shared";

// The notes behind the `remember` tool: one JSON array in memory.json, oldest
// first. Every brain's prompt reads it through notesInUse.

export interface Note { id: string; text: string; at?: number }

/**
 * The stored array, either shape: bare strings (what was saved before notes had
 * ids) or notes. A bare string's id comes from its text, so it is the same on
 * every read until the next write stores it as a note. Nothing is dropped but
 * entries with no text.
 */
export function parseNotes(arr: unknown): Note[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const notes: Note[] = [];
  for (const [i, n] of arr.entries()) {
    const o = typeof n === "string" ? { text: n } : (n as Partial<Note> | null) ?? {};
    const text = typeof o.text === "string" ? o.text.trim() : "";
    if (!text) continue;
    let id = typeof o.id === "string" && o.id ? o.id : `n${createHash("sha1").update(text).digest("hex").slice(0, 8)}`;
    if (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    notes.push({ id, text, ...(typeof o.at === "number" && Number.isFinite(o.at) && { at: o.at }) });
  }
  return notes;
}

/** A pasted block typed into the composer is material to work on, never the
 *  user's own words — even when the client did not flag the paste (a short
 *  multi-line paste, a right-click paste, another surface). Mirrors
 *  `isPastedText` in apps/web/src/lib/live/composer.ts: a newline or a long
 *  block. Used as the provenance safety net, so the `remember` gate holds
 *  whatever the composer sent. */
export const looksPasted = (text: string): boolean => text.includes("\n") || text.length > 200;

export const readNotes = (owner: string = LOCAL_OWNER): Note[] => parseNotes(getMemory(owner));

/** The newest notes that fit the prompt budget, oldest first as they are listed. A note that does not fit ends the run: older ones are never let in past it. O(notes). */
export function budgeted(notes: readonly Note[]): { inUse: Note[]; used: number } {
  let used = 0, from = notes.length;
  while (from > 0 && used + noteCost(notes[from - 1]!.text) <= NOTES_BUDGET_CHARS) used += noteCost(notes[--from]!.text);
  return { inUse: notes.slice(from), used };
}

/**
 * A clock reading is not a fact about the user. The `remember` tool used to save
 * one on every "what time is it" turn, which pushed real facts (the user's name)
 * out of the prompt budget. Keep them in Settings where they can be deleted, but
 * never spend the prompt budget on them.
 */
const isClockNote = (text: string): boolean =>
  /^\s*(?:at\s+)?\d{1,2}:\d{2}/.test(text) && !/\b(?:my|our|user|name|prefer|like|remember|is|was)\b/i.test(text);

/** Notes that are actually fed to a brain: no clock readings. */
const promptNotes = (owner: string = LOCAL_OWNER): Note[] => readNotes(owner).filter((n) => !isClockNote(n.text));

export const notesInUse = (owner: string = LOCAL_OWNER): Note[] => budgeted(promptNotes(owner)).inUse;

/** The user's name, read from a stored fact rather than guessed from the camera. Newest first. */
export function rememberedName(owner: string = LOCAL_OWNER): string | null {
  for (const note of [...promptNotes(owner)].reverse()) {
    const t = note.text;
    const named = t.match(/\b(?:my|their|the user'?s?)\s+name\s+is\s+([A-Z][\w'-]+)/i)
      ?? t.match(/\bname\s*[:=]\s*([A-Z][\w'-]+)/)
      ?? t.match(/^([A-Z][a-z][\w'-]*)\s*,\s*\d{1,3}\s*years?\s+old\b/);
    if (named) return named[1]!;
  }
  return null;
}

export function memoryWire(notes?: readonly Note[], owner: string = LOCAL_OWNER): MemoryWire {
  const all = notes ?? readNotes(owner);
  const { inUse, used } = budgeted(all.filter((n) => !isClockNote(n.text)));
  const live = new Set(inUse.map((n) => n.id));
  return { notes: all.map((n) => ({ ...n, inUse: live.has(n.id) })).reverse(), used, budget: NOTES_BUDGET_CHARS, max: NOTES_MAX };
}

export type NoteResult<R extends string> = { ok: true; note: Note } | { ok: false; reason: R };

/** Read, change and write the notes under one lock; the stored array always leaves in the current shape. */
async function mutate<R>(fn: (notes: Note[]) => R, owner: string = LOCAL_OWNER): Promise<R> {
  let result!: R;
  await updateMemory((raw) => {
    const notes = parseNotes(raw);
    result = fn(notes);
    return notes;
  }, owner);
  return result;
}

export const addNote = (input: string, owner: string = LOCAL_OWNER): Promise<NoteResult<"empty" | "duplicate" | "full">> => mutate((notes) => {
  const text = cleanNote(input);
  if (!text || isClockNote(text)) return { ok: false, reason: "empty" };
  const key = noteKey(text);
  if (notes.some((n) => noteKey(n.text) === key)) return { ok: false, reason: "duplicate" };
  if (notes.length >= NOTES_MAX) return { ok: false, reason: "full" };
  const note = { id: randomUUID(), text, at: Date.now() };
  notes.push(note);
  return { ok: true, note };
}, owner);

export const editNote = (id: string, input: string, owner: string = LOCAL_OWNER): Promise<NoteResult<"empty" | "duplicate" | "missing">> => mutate((notes) => {
  const i = notes.findIndex((n) => n.id === id);
  if (i < 0) return { ok: false, reason: "missing" };
  const text = cleanNote(input);
  if (!text || isClockNote(text)) return { ok: false, reason: "empty" };
  const key = noteKey(text);
  if (notes.some((n, j) => j !== i && noteKey(n.text) === key)) return { ok: false, reason: "duplicate" };
  notes[i] = { ...notes[i]!, text };
  return { ok: true, note: notes[i]! };
}, owner);

export const deleteNote = (id: string, owner: string = LOCAL_OWNER): Promise<boolean> => mutate((notes) => {
  const i = notes.findIndex((n) => n.id === id);
  if (i >= 0) notes.splice(i, 1);
  return i >= 0;
}, owner);

export const clearNotes = (owner?: string): Promise<void> => mutate((notes) => { notes.length = 0; }, owner);

/** The owner stating their own name: "my name is George", "call me George". */
export const ownerNameFrom = (text: string): string | null => {
  const m = text.match(/\bmy name is\s+([A-Z][\w'-]{1,30})|\bcall me\s+([A-Z][\w'-]{1,30})/i);
  return m ? (m[1] ?? m[2] ?? null) : null;
};

/** Save the owner's name as ONE note, updated in place: a correction replaces
 *  the old name instead of piling a second one beside it. */
export const rememberOwnerName = (name: string, owner: string = LOCAL_OWNER): Promise<void> => mutate((notes) => {
  const text = `My name is ${name}.`;
  const i = notes.findIndex((n) => /\b(?:my|the user'?s?) name is\b/i.test(n.text));
  if (i >= 0) notes[i] = { ...notes[i]!, text };
  else if (notes.length < NOTES_MAX) notes.push({ id: randomUUID(), text, at: Date.now() });
  return undefined;
}, owner);
