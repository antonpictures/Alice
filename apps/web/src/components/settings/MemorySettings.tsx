"use client";

import { useEffect, useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Brain, Loader2, Pencil, Search, Trash2 } from "lucide-react";
import { NOTE_MAX_CHARS, type MemoryWire, type NoteWire } from "@companion/shared";
import { api } from "@/lib/api";
import { useUi } from "@/lib/uiStore";
import { toast } from "@/lib/toast";
import { telemetry } from "@/lib/telemetry";
import { cn } from "@/lib/cn";
import { relativeTime } from "@/lib/historyList";
import { budgetMeter, budgetSegments, filterNotes, noteProblem } from "@/lib/memory";
import { Button, Input, ListGroup, ListRow, Textarea, groupLabel } from "@/components/ui";
import { EmptyState, MoreMenu, NoMatch, OneLine, QueryState, card, msg } from "./common";

const memoryQuery = { queryKey: ["memory"], queryFn: api.memory };
// Notes drawn at once: the list can run to hundreds, and the filter reaches the rest.
const PAGE = 50;
const SEGMENT = { used: "bg-accent", free: "bg-foreground/5", unused: "bg-foreground/20" } as const;

/** The ⋯ beside the page's title, holding Clear all. */
export function MemoryClearAll() {
  const qc = useQueryClient();
  const { data } = useQuery({ ...memoryQuery, retry: 1 });
  const n = data?.notes.length ?? 0;
  if (!n) return null;
  const clear = async () => {
    try { qc.setQueryData(memoryQuery.queryKey, await api.clearNotes()); telemetry.track("capability_changed", { kind: "memory", action: "remove" }); }
    catch (e) { toast(`Couldn’t clear memory. ${msg(e)}`); }
  };
  return <MoreMenu label="More for Memory" actions={[{ label: "Clear all", icon: Trash2, confirm: `Clear all ${n}?`, run: () => void clear() }]} />;
}

/** Forget everything in one action: notes, consolidated facts, people, journal.
 *  Two-step, because it cannot be undone. */
function ResetMemory() {
  const qc = useQueryClient();
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const reset = async () => {
    if (!armed) { setArmed(true); return; }
    setBusy(true);
    try {
      qc.setQueryData(memoryQuery.queryKey, await api.resetMemory());
      await qc.invalidateQueries({ queryKey: ["memory-facts"] });
      setArmed(false);
      toast("Memory reset.");
    } catch (e) { toast(`Couldn’t reset memory. ${msg(e)}`); }
    finally { setBusy(false); }
  };
  return (
    <div className={cn(card, "flex flex-wrap items-center gap-x-3 gap-y-2 p-card-x")}>
      <div className="min-w-0 flex-1 basis-60">
        <p className="text-body font-medium text-foreground">Reset memory</p>
        <p className="text-caption text-muted-foreground">
          {armed ? "This forgets every note, fact and person — and every stored reasoning trace — for good. Click again to do it." : "Forget every note, fact, person and reasoning trace she has learned. Your conversations stay."}
        </p>
      </div>
      <Button size="sm" variant="destructive" disabled={busy} onClick={() => void reset()}>
        <Trash2 aria-hidden /> {busy ? "Resetting…" : armed ? "Yes, forget everything" : "Reset memory…"}
      </Button>
      {armed && !busy && <Button size="sm" variant="ghost" onClick={() => setArmed(false)}>Cancel</Button>}
    </div>
  );
}

/** The notes every brain carries into its prompt. The agent adds to them on its
 *  own, so the list refreshes on focus. Every change answers with the whole list,
 *  because one note joining or leaving moves the budget's cutoff for the others. */
export function MemorySettings() {
  const qc = useQueryClient();
  const [filter, setFilter] = useState("");
  const [shown, setShown] = useState(PAGE);
  const { data, isLoading, error, refetch, isFetching } = useQuery({ ...memoryQuery, retry: 1, refetchOnWindowFocus: true });
  const put = (m: MemoryWire) => qc.setQueryData<MemoryWire>(memoryQuery.queryKey, m);
  useEffect(() => setShown(PAGE), [filter]);

  const all = data?.notes ?? [];
  const matches = filterNotes(all, filter);
  const meter = data && budgetMeter(data);

  const page = matches.slice(0, shown);
  const inUse = page.filter((n) => n.inUse);
  const past = page.filter((n) => !n.inUse);
  const tone = { ok: "text-muted-foreground", near: "text-arc-text", full: "text-destructive-text" }[meter?.tone ?? "ok"];

  return (
    <div id="set-memory-list" className="flex flex-col gap-4">
      <ResetMemory />
      <QueryState loading={isLoading} error={error} retrying={isFetching} onRetry={() => void refetch()} />
      {data && meter && (
        <>
          <div className={cn(card, "gap-2 p-card-x")}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-body font-medium text-foreground">Prompt budget</span>
              <span className={cn("text-caption tabular-nums", tone)}>{data.used.toLocaleString()} / {data.budget.toLocaleString()} characters</span>
            </div>
            <div role="meter" aria-label="Prompt budget used by memory" aria-valuemin={0} aria-valuemax={data.budget} aria-valuenow={Math.min(data.used, data.budget)}
              className="flex h-2 w-full gap-0.5">
              {budgetSegments(data).map((x) => <span key={x.key} style={{ flexGrow: x.weight }} className={cn("h-full min-w-0.5 basis-0 rounded-sm", SEGMENT[x.kind])} />)}
            </div>
            {meter.tone !== "ok" && (
              <OneLine className={cn("text-caption", tone)}
                text={meter.tone === "full" ? `Full. ${meter.unused} saved past it, so no conversation sees them.` : "Nearly full. Notes past it are saved, but no conversation sees them."} />
            )}
          </div>
          <AddNote notes={all} full={all.length >= data.max} onSaved={put} />
          {all.length > 0 && (
            <Input type="search" size="sm" icon={<Search />} value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Find" aria-label="Find a note"
              className="w-full max-w-xs" />
          )}
        </>
      )}
      {data && all.length === 0 && (
        <EmptyState icon={Brain}>Nothing remembered yet. Add a fact above, or say &ldquo;remember that&rdquo; in a call.</EmptyState>
      )}
      {filter.trim() && matches.length === 0 && all.length > 0 && <NoMatch what="note" query={filter} />}
      {inUse.length > 0 && <ListGroup>{inUse.map((n) => <NoteRow key={n.id} n={n} all={all} put={put} />)}</ListGroup>}
      {past.length > 0 && (
        <section aria-label="Past the budget" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <h3 className={groupLabel}>Past the budget</h3>
            <span className="text-caption text-muted-foreground">Saved, but no conversation sees these.</span>
          </div>
          <ListGroup className="opacity-60">{past.map((n) => <NoteRow key={n.id} n={n} all={all} put={put} />)}</ListGroup>
        </section>
      )}
      {matches.length > shown && (
        <Button size="sm" className="self-center" onClick={() => setShown((s) => s + PAGE)}>Show {Math.min(PAGE, matches.length - shown)} more of {matches.length - shown}</Button>
      )}
      <UnifiedFacts filter={filter} />
    </div>
  );
}

// Everything remembered anywhere, one place: facts learned in any conversation
// (people, preferences, objects, events), each showing which thread it came
// from; plus the readable people profiles on disk. Notes above live in the same
// memory, hand-written.
const KINDS: [string, string][] = [
  ["person", "People"], ["preference", "Preferences"], ["object", "Things"], ["event", "Events"], ["fact", "Facts"],
];

function UnifiedFacts({ filter }: { filter: string }) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["memory-facts"], queryFn: api.memoryFacts, retry: 1, refetchOnWindowFocus: true });
  const q = filter.trim().toLowerCase();
  const match = (s: string) => !q || s.toLowerCase().includes(q);
  const facts = (data?.facts ?? []).filter((f) => match(f.text) || match(f.chatTitle ?? "") || match(f.kind));
  const people = (data?.people ?? []).filter((p) => match(p.name) || match(p.body));
  const roster = (data?.roster ?? []).filter((p) => match(p.name) || p.handles.some(match) || p.works.some(match));
  if (isLoading || error) return null;
  if (!facts.length && !people.length && !roster.length) return null;

  const forgetPerson = async (slug: string, name: string) => {
    try { await api.deletePerson(slug); void qc.invalidateQueries({ queryKey: ["memory-facts"] }); }
    catch (e) { toast(`Couldn’t forget ${name}. ${msg(e)}`); }
  };

  const openThread = (chatId?: string) => {
    if (!chatId) return;
    const ui = useUi.getState();
    ui.resumeChat(chatId);
    ui.setLiveOpen(true);
    ui.closeSettings();
  };

  return (
    <section aria-label="Everything remembered" className="flex flex-col gap-4 border-t border-border pt-4">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className={groupLabel}>From your conversations</h3>
        <span className="text-caption text-muted-foreground">Facts kept from any thread. Deleting a conversation removes what it added.</span>
      </div>
      {KINDS.map(([kind, label]) => {
        const rows = facts.filter((f) => f.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} aria-label={label} className="flex flex-col gap-1.5">
            <h4 className={groupLabel}>{label}</h4>
            <ul className="flex flex-col gap-1">
              {rows.map((f, i) => (
                <li key={`${f.text}-${i}`} className="flex min-w-0 items-start gap-2 rounded-lg px-2.5 py-1.5 hover:bg-foreground/[0.04]">
                  <span className="min-w-0 flex-1 break-words text-body text-foreground">{f.text}</span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5 text-caption text-muted-foreground">
                    {f.chatTitle ? (
                      <button type="button" onClick={() => openThread(f.chatId)} className="max-w-[12rem] truncate hover:text-foreground" aria-label={`Open conversation ${f.chatTitle}`}>
                        {f.chatTitle}
                      </button>
                    ) : <span>you told me</span>}
                    {f.at && <span className="text-faint">{relativeTime(f.at)}</span>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {roster.length > 0 && (
        <section aria-label="People" className="flex flex-col gap-1.5">
          <h4 className={groupLabel}>People</h4>
          <ul className="flex flex-col gap-1">
            {roster.map((p) => (
              <li key={p.slug} className="flex min-w-0 items-start gap-2 rounded-lg px-2.5 py-1.5 hover:bg-foreground/[0.04]">
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-body font-medium text-foreground">{p.name}</span>
                  <span className="block break-words text-caption text-muted-foreground">
                    {[p.handles.map((h) => `@${h}`).join(" · "), p.works.join(" · ")].filter(Boolean).join(" — ")}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5 text-caption text-muted-foreground">
                  <span>{p.sightings ? `seen ${p.sightings}×` : "not seen yet"}</span>
                  {p.lastSeen && <span className="text-faint">{relativeTime(p.lastSeen)}</span>}
                </span>
                <MoreMenu label={`More for ${p.name}`} actions={[
                  { label: "Forget this person", icon: Trash2, confirm: "Forget them everywhere?", run: () => void forgetPerson(p.slug, p.name) },
                ]} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {people.length > 0 && (
        <section aria-label="People profiles" className="flex flex-col gap-1.5">
          <h4 className={groupLabel}>Profile files</h4>
          {people.map((p) => (
            <details key={p.name} className="rounded-lg border border-hairline px-2.5 py-1.5">
              <summary className="cursor-pointer text-body font-medium capitalize text-foreground">{p.name.replace(/-/g, " ")}</summary>
              <pre className="mt-1 whitespace-pre-wrap break-words text-caption text-muted-foreground">{p.body}</pre>
            </details>
          ))}
        </section>
      )}
    </section>
  );
}

/** One line over the list. Enter saves; spacing is tidied on the server. */
function AddNote({ notes, full, onSaved }: { notes: readonly NoteWire[]; full: boolean; onSaved: (m: MemoryWire) => void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const helpId = useId();
  const problem = full ? "Memory is full. Delete a note to add another." : error || noteProblem(text, notes);
  const ready = !!text.trim() && !problem;
  const length = text.replace(/\s+/g, " ").trim().length;
  const submit = async () => {
    if (!ready || busy) return;
    setError("");
    setBusy(true);
    try { onSaved(await api.addNote(text)); setText(""); telemetry.track("capability_changed", { kind: "memory", action: "add" }); }
    catch (e) { setError(msg(e)); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Input size="md" icon={<Brain />} value={text} onChange={(e) => { setText(e.target.value); setError(""); }} invalid={!!text.trim() && !!problem}
          aria-label="Add a fact to remember" aria-describedby={problem ? helpId : undefined} placeholder="Add a fact, like: they prefer short answers"
          trailing={length > 0 && <span className="shrink-0 text-caption tabular-nums text-faint">{length}/{NOTE_MAX_CHARS}</span>}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          className="min-w-0 flex-1 basis-56" />
        <Button variant="primary" onClick={() => void submit()} disabled={!ready || busy}>{busy && <Loader2 className="animate-spin" />} Remember</Button>
      </div>
      {problem && <p id={helpId} className="break-words text-caption text-destructive-text">{problem}</p>}
    </div>
  );
}

function NoteRow({ n, all, put }: { n: NoteWire; all: readonly NoteWire[]; put: (m: MemoryWire) => void }) {
  const [editing, setEditing] = useState(false);
  const remove = async () => {
    try { put(await api.removeNote(n.id)); telemetry.track("capability_changed", { kind: "memory", action: "remove" }); }
    catch (e) { toast(`Couldn’t delete that note. ${msg(e)}`); }
  };
  if (editing) return <div className="py-3"><Editor n={n} all={all} onSaved={(m) => { put(m); setEditing(false); }} onCancel={() => setEditing(false)} /></div>;
  return (
    <ListRow label={<OneLine text={n.text} />} detail={n.at != null ? relativeTime(new Date(n.at).toISOString()) : undefined}>
      <MoreMenu label={`More for ${n.text.slice(0, 40)}`} actions={[
        { label: "Edit", icon: Pencil, run: () => setEditing(true) },
        { label: "Delete", icon: Trash2, confirm: "Delete it?", run: () => void remove() },
      ]} />
    </ListRow>
  );
}

function Editor({ n, all, onSaved, onCancel }: { n: NoteWire; all: readonly NoteWire[]; onSaved: (m: MemoryWire) => void; onCancel: () => void }) {
  const [text, setText] = useState(n.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const problem = noteProblem(text, all, n.id);
  const ready = !!text.trim() && !problem;
  const save = async () => {
    if (!ready || busy) return;
    if (text === n.text) return onCancel();
    setError("");
    setBusy(true);
    try { onSaved(await api.saveNote(n.id, text)); }
    catch (e) { setError(msg(e)); setBusy(false); }
  };
  return (
    <div className="flex flex-col gap-2">
      <Textarea rows={3} autoFocus value={text} onChange={(e) => setText(e.target.value)} invalid={!!problem} aria-label="Edit note"
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); }
        }} />
      <p className={cn("break-words text-caption", problem || error ? "text-destructive" : "text-faint")}>
        {error || problem || `${text.replace(/\s+/g, " ").trim().length} of ${NOTE_MAX_CHARS} characters.`}
      </p>
      <span className="flex flex-wrap gap-1.5">
        <Button variant="primary" size="sm" onClick={() => void save()} disabled={!ready || busy}>{busy && <Loader2 className="animate-spin" />} Save</Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </span>
    </div>
  );
}
