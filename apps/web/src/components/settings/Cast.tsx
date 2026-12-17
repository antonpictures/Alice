"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BUILTIN_PROVIDERS } from "@companion/harness/registry";
import { orderCallLines, type CallLine } from "@companion/shared";
import { effectiveCallLines, explicitCallLines } from "@/lib/live/effectiveLines";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button, Input, ListGroup, ListRow, Select } from "@/components/ui";
import { Section } from "./Section";
import { InferenceLineFacts } from "./InferenceLineFacts";

// The website's own setup, edited in the app — never on the site: a visitor
// sets neither who answers nor the model, and the main characters are ours.
//   • Call lines — the inference channels a call can run on. Every character on
//     a call is served by the selected line; what changes between lines is who
//     operates it, whose credits pay, and speed.
// Owner-set, stored as JSON settings, read by the agent in the hosted profile
// only, so the app's own model and voice settings are untouched.

export function Cast() {
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const rec = (settings.data ?? {}) as Record<string, string>;
  const { data: configuredProviders = [] } = useQuery({ queryKey: ["providers"], queryFn: api.providers });

  // Lines saved in Cast are the ones the owner edits. A provider with a saved
  // API key but no line of its own also gets one — shown here read-only, from
  // the same merge the agent and the Cast menu use. It never enters the JSON.
  const savedLines = useMemo(() => explicitCallLines(rec.callLines), [rec.callLines]);
  const autoLines = useMemo(
    () => effectiveCallLines(rec.callLines, configuredProviders, rec.providerDisplayNames).filter((l) => !savedLines.some((s) => s.id === l.id)),
    [rec.callLines, rec.providerDisplayNames, configuredProviders, savedLines],
  );
  const [lines, setLines] = useState<CallLine[]>(savedLines);
  // Re-seed when what is saved changes (load, or our own save landing).
  useEffect(() => setLines(explicitCallLines(rec.callLines)), [rec.callLines]);

  const save = useMutation({
    mutationFn: (patch: Record<string, string>) => api.updateSettings(patch),
    onSuccess: (s) => { qc.setQueryData(["settings"], s); toast("Website settings saved."); },
    onError: () => toast("Couldn't save that. Try again.", "error"),
  });

  const providers = useMemo(() => BUILTIN_PROVIDERS.filter((p) => !p.keyless || p.id === "ollama"), []);
  const linesDirty = JSON.stringify(lines) !== JSON.stringify(savedLines);
  // The owner's name for each provider: one name, shared by the automatic line,
  // its host character and the Models → Name box.
  const displayNames: Record<string, string> = useMemo(() => {
    try { return JSON.parse(rec.providerDisplayNames ?? "{}") as Record<string, string>; } catch { return {}; }
  }, [rec.providerDisplayNames]);
  const renameProvider = (providerId: string, name: string) =>
    save.mutate({ providerDisplayNames: JSON.stringify({ ...displayNames, [providerId]: name.trim() }) });
  // The owner's speaking-rate multiplier per character: 1.13 speaks 13% faster.
  const speeds: Record<string, number> = useMemo(() => {
    try { return JSON.parse(rec.characterSpeeds ?? "{}") as Record<string, number>; } catch { return {}; }
  }, [rec.characterSpeeds]);
  const setSpeed = (characterId: string, speed: number) =>
    save.mutate({ characterSpeeds: JSON.stringify({ ...speeds, [characterId]: speed }) });

  const setLine = (i: number, k: keyof CallLine) => (e: { target: { value: string } }) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: e.target.value } : l)));

  /** What this line costs and where its data goes — the same three facts the
   *  default picker shows, so one inference line reads the same everywhere. */
  const factsFor = (providerId: string, model?: string) => {
    const info = BUILTIN_PROVIDERS.find((p) => p.id === providerId);
    if (!providerId || !info) return null;
    const baseURL = providerId === "ollama" && rec.ollamaBaseUrl ? rec.ollamaBaseUrl : info.baseURL;
    const ready = !!info.keyless || configuredProviders.some((r) => r.kind === providerId && r.hasKey);
    return <InferenceLineFacts className="mt-1.5 sm:col-span-3" providerId={providerId} model={model} baseURL={baseURL} keyless={info.keyless} ready={ready} />;
  };

  // "The name I remember": type part of a name, operator, provider or model and
  // only the matching cast members stay — seeing the name is how it comes back.
  const [find, setFind] = useState("");
  const providerName = (id: string) => displayNames[id]?.trim() || BUILTIN_PROVIDERS.find((p) => p.id === id)?.name || id;
  const q = find.trim().toLowerCase();
  const matches = (l: CallLine) =>
    !q || `${l.name} ${l.operator} ${l.id} ${providerName(l.provider)} ${l.model}`.toLowerCase().includes(q);
  // One list in reading order: Alice first, then the automatic inference lines,
  // then the saved cast. `i` is the saved index an editable row writes back to.
  const savedIndex = new Map(lines.map((l, i) => [l.id, i] as const));
  const rows = orderCallLines([...lines, ...autoLines]).filter(matches).map((l) => {
    const i = savedIndex.get(l.id);
    return i === undefined ? { kind: "auto" as const, l } : { kind: "saved" as const, l, i };
  });
  // A new inference character: one more line, named and served by its operator
  // until the owner gives it a provider and model.
  const addLine = () => {
    const id = `character-${lines.length + 1}`;
    setLines((ls) => [...ls, { id, name: "New inference character", operator: id, provider: "", model: "" }]);
  };

  return (
    <Section id="set-general-lines" title="Cast"
      desc="The inference characters a call can run on. Every character on a call is served by the selected cast member; one with no provider is answered by its agent."
      action={<span className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={addLine}>New Inference Character</Button>
        <Button size="sm" variant="primary" disabled={!linesDirty || save.isPending} onClick={() => save.mutate({ callLines: JSON.stringify(lines) })}>{save.isPending ? "Saving…" : "Save"}</Button>
      </span>}>
      <div className="mb-3 max-w-sm">
        <Input value={find} onChange={(e) => setFind(e.currentTarget.value)} aria-label="Find a cast member by name"
          placeholder="Name I remember — type part of it" maxLength={80} />
      </div>
      <ListGroup>
        {rows.map((row) => row.kind === "saved" ? (
          <ListRow key={row.l.id} label={row.l.name || row.l.id} detail={`${row.l.provider ? "Model" : "Agent"} · Operator: ${row.l.operator}${row.l.provider ? ` · ${providerName(row.l.provider)}${row.l.model ? ` · ${row.l.model}` : ""}` : ""}`}>
            <div className="grid w-full min-w-0 gap-2 sm:grid-cols-3">
              <Input value={row.l.name} onChange={setLine(row.i, "name")} aria-label={`${row.l.id} line name`} placeholder="name visitors see" maxLength={60} />
              <Select value={row.l.provider} onChange={setLine(row.i, "provider")} aria-label={`${row.l.id} line provider`}>
                <option value="">No provider (its agent answers)</option>
                {providers.map((p) => <option key={p.id} value={p.id}>{displayNames[p.id]?.trim() || p.name}</option>)}
              </Select>
              <Input value={row.l.model} onChange={setLine(row.i, "model")} aria-label={`${row.l.id} line model`} placeholder="model id" maxLength={120} />
              {factsFor(row.l.provider, row.l.model)}
            </div>
          </ListRow>
        ) : (
          <ListRow key={row.l.id} label={row.l.name} detail={`Model · Operator: ${row.l.operator} · ${providerName(row.l.provider)}${row.l.model ? ` · ${row.l.model}` : ""} · added with its API key`}>
            <div className="grid w-full min-w-0 items-center gap-2 sm:grid-cols-3">
              <AutoLineName line={row.l} saved={displayNames[row.l.provider]} onSave={(name) => renameProvider(row.l.provider, name)} />
              <SpeedBox saved={speeds[row.l.operator]} onSave={(speed) => setSpeed(row.l.operator, speed)} />
              <p className="min-w-0 text-caption text-faint">From the saved {providerName(row.l.provider)} key. The name is what visitors see; clear the key to hide the line.</p>
              {factsFor(row.l.provider, row.l.model)}
            </div>
          </ListRow>
        ))}
        {!rows.length && <p className="px-2.5 py-1.5 text-caption text-muted-foreground">No cast member matches “{find.trim()}”.</p>}
      </ListGroup>
      <p className="mt-2 text-caption text-faint">
        A line left with no provider is answered by its bound agent.
        The name is what visitors see — the vendor&rsquo;s model name stays in Privacy and the terms.
      </p>
    </Section>
  );
}

/** The name box on an automatic (key-backed) line: saved to the provider's
 *  display name, the one name its line, character and Models row share. */
function AutoLineName({ line, saved, onSave }: { line: CallLine; saved?: string; onSave: (name: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      value={draft ?? saved ?? ""}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={(e) => {
        const v = e.currentTarget.value.trim();
        if (v !== (saved ?? "")) onSave(v);
        setDraft(null);
      }}
      placeholder={line.name}
      maxLength={60}
      aria-label={`${line.id} line name`}
    />
  );
}

/** Speaking-rate multiplier for a character: blank or 1 is the app's speed,
 *  saved on blur (0.5–2, the range the voice engines accept). */
function SpeedBox({ saved, onSave }: { saved?: number; onSave: (speed: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      type="number" inputMode="decimal" min={0.5} max={2} step={0.05}
      value={draft ?? (saved ? String(saved) : "")}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={(e) => {
        const n = Number(e.currentTarget.value);
        const next = Number.isFinite(n) && n >= 0.5 && n <= 2 ? n : 1;
        if (next !== (saved ?? 1)) onSave(next);
        setDraft(null);
      }}
      placeholder="speed × (1)"
      aria-label="Speaking speed multiplier"
    />
  );
}
