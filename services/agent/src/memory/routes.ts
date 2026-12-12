import { Hono, type Context } from "hono";
import { z } from "zod";
import { NOTES_MAX } from "@companion/shared";
import { deletePersonProfile, listChats, readFacts, readPeopleIndex, listPeopleFiles, resetLearnedMemory } from "@companion/db";
import { ensureSeedPeople } from "./people.js";
import { sealConsolidation } from "./consolidate.js";
import { addNote, clearNotes, deleteNote, editNote, memoryWire, type NoteResult } from "./notes.js";

// The /memory REST surface, behind the agent's shared-secret gate. Every
// change answers with the whole list, since one note joining or leaving moves
// the prompt budget's cutoff for the others.

export const memoryRoutes = new Hono();

const REFUSED = {
  empty: ["Write something to remember.", 400],
  duplicate: ["That is already remembered.", 409],
  full: [`Memory holds ${NOTES_MAX} notes. Delete some to make room.`, 409],
  missing: ["not found", 404],
} as const;

const text = z.object({ text: z.string() });

async function textOf(c: Context): Promise<string | null> {
  try { const r = text.safeParse(await c.req.json()); return r.success ? r.data.text : null; }
  catch { return null; }
}

memoryRoutes.get("/", (c) => c.json(memoryWire()));

/** One place everything remembered is visible: facts from every conversation,
 *  plus the people profiles, with which thread each came from. */
memoryRoutes.get("/facts", (c) => {
  let titles = new Map<string, string>();
  try { titles = new Map(listChats().map((x) => [x.id, x.title || "Conversation"])); } catch { /* */ }
  const facts = readFacts().map((f) => ({
    kind: f.kind,
    text: f.text,
    chatId: f.chatId,
    at: f.at,
    chatTitle: f.chatId ? titles.get(f.chatId) ?? undefined : undefined,
    source: f.source,
  }));
  ensureSeedPeople();
  // Prints and the private admiration count never leave the agent service.
  const roster = readPeopleIndex().map(({ prints: _prints, admiredByOwner: _admired, ...p }) => p);
  return c.json({ facts, people: listPeopleFiles(), roster });
});

memoryRoutes.delete("/person/:slug", (c) => {
  deletePersonProfile(c.req.param("slug"));
  return c.json({ ok: true });
});

const saved = (c: Context, r: NoteResult<keyof typeof REFUSED>, status: 200 | 201) => {
  if (r.ok) return c.json(memoryWire(), status);
  const [error, code] = REFUSED[r.reason];
  return c.json({ error }, code);
};

memoryRoutes.post("/", async (c) => {
  const t = await textOf(c);
  return t === null ? c.json({ error: "send { text }" }, 400) : saved(c, await addNote(t), 201);
});

memoryRoutes.put("/note/:id", async (c) => {
  const t = await textOf(c);
  return t === null ? c.json({ error: "send { text }" }, 400) : saved(c, await editNote(c.req.param("id"), t), 200);
});

memoryRoutes.delete("/note/:id", async (c) =>
  (await deleteNote(c.req.param("id"))) ? c.json(memoryWire()) : c.json({ error: "not found" }, 404));

memoryRoutes.delete("/", async (c) => { await clearNotes(); return c.json(memoryWire()); });

/** Forget everything about the person in one action: notes, consolidated
 *  facts, the people roster and journal, and every stored reasoning trace
 *  (in `resetLearnedMemory`). The consolidator's watermark is pinned to the
 *  newest turn of each chat first, or the next idle pass would re-learn from
 *  the very conversations just forgotten. */
memoryRoutes.delete("/all", async (c) => {
  sealConsolidation();
  resetLearnedMemory();
  await clearNotes();
  return c.json(memoryWire());
});
