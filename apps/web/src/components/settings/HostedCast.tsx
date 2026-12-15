"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BUILTIN_PROVIDERS } from "@companion/harness/registry";
import { parseCallLines, type CallLine } from "@companion/shared";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button, Input, ListGroup, ListRow, Select } from "@/components/ui";
import { Section } from "./Section";
import { QueryState } from "./common";

// The website's own settings (hosted build only), in two parts:
//   • Call lines — the inference channels a call can run on. Every character on
//     a call is served by the selected line; what changes between lines is who
//     operates it, whose credits pay, and speed.
//   • Cast faces & voices — per-character overrides for what visitors see/hear.
// Owner-set, stored as JSON settings, read by the agent in the hosted profile
// only, so the desktop app's own Settings are untouched.

type Row = { portrait: string; ttsVoice: string; ttsMode: "browser" | "server" };
type Map = Record<string, Row>;

const emptyRow = (): Row => ({ portrait: "", ttsVoice: "", ttsMode: "browser" });

function parseCast(raw: string | undefined): Map {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    const out: Map = {};
    for (const [id, r] of Object.entries(v ?? {})) {
      if (!r || typeof r !== "object") continue;
      out[id] = {
        portrait: typeof r.portrait === "string" ? r.portrait : "",
        ttsVoice: typeof r.ttsVoice === "string" ? r.ttsVoice : "",
        ttsMode: r.ttsMode === "server" ? "server" : "browser",
      };
    }
    return out;
  } catch { return {}; }
}

export function HostedCast() {
  const qc = useQueryClient();
  const cast = useQuery({ queryKey: ["characters"], queryFn: () => api.characters(), retry: 1 });
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const rec = (settings.data ?? {}) as Record<string, string>;

  const savedLines = useMemo(() => parseCallLines(rec.callLines), [rec.callLines]);
  const savedCast = useMemo(() => parseCast(rec.hostedBrains), [rec.hostedBrains]);
  const [lines, setLines] = useState<CallLine[]>(savedLines);
  const [castDraft, setCastDraft] = useState<Map>(savedCast);
  // Re-seed when what is saved changes (load, or our own save landing).
  useEffect(() => setLines(parseCallLines(rec.callLines)), [rec.callLines]);
  useEffect(() => setCastDraft(parseCast(rec.hostedBrains)), [rec.hostedBrains]);

  const save = useMutation({
    mutationFn: (patch: Record<string, string>) => api.updateSettings(patch),
    onSuccess: (s) => { qc.setQueryData(["settings"], s); toast("Website settings saved."); },
    onError: () => toast("Couldn't save that. Try again.", "error"),
  });

  const { data: voiceProfiles = [] } = useQuery<{ id: string; name?: string }[]>({
    queryKey: ["voice-profiles"], queryFn: () => fetch("/api/voice/profiles").then((r) => r.json()),
  });
  // Stock voices for the visitor's own engine: the fallback when a clone
  // profile is not speakable on the website (no clone engine there).
  const { data: pipelineCfg } = useQuery({ queryKey: ["pipeline-config"], queryFn: () => fetch("/api/pipeline-config").then((r) => r.json()).catch(() => null), staleTime: 60_000 });
  const stockVoices: { id: string; name: string }[] = (pipelineCfg as { tts?: { family?: string } } | null)?.tts?.family
    ? [{ id: "am_michael", name: "Michael (stock)" }, { id: "am_eric", name: "Eric (stock)" },
       { id: "am_liam", name: "Liam (stock)" }, { id: "bm_george", name: "George (stock)" },
       { id: "bf_emma", name: "Emma (stock)" }, { id: "af_bella", name: "Bella (stock)" }]
    : [];
  const providers = useMemo(() => BUILTIN_PROVIDERS.filter((p) => !p.keyless || p.id === "ollama"), []);
  const characters = cast.data?.characters ?? [];
  const linesDirty = JSON.stringify(lines) !== JSON.stringify(savedLines);
  const castDirty = JSON.stringify(castDraft) !== JSON.stringify(savedCast);

  const setLine = (i: number, k: keyof CallLine) => (e: { target: { value: string } }) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: e.target.value } : l)));
  const setCast = (id: string, k: keyof Row) => (e: { target: { value: string } }) =>
    setCastDraft((m) => ({ ...m, [id]: { ...(m[id] ?? emptyRow()), [k]: e.target.value } }));

  return (
    <>
      <Section id="set-general-lines" title="Call lines"
        desc="The inference channels a call can run on. Every character on a call is served by the selected line; a line with no provider is answered by its agent."
        action={<Button size="sm" variant="primary" disabled={!linesDirty || save.isPending} onClick={() => save.mutate({ callLines: JSON.stringify(lines) })}>{save.isPending ? "Saving…" : "Save lines"}</Button>}>
        <ListGroup>
          {lines.map((l, i) => (
            <ListRow key={l.id} label={l.name || l.id} detail={`Operator: ${l.operator}`}>
              <div className="grid w-full min-w-0 gap-2 sm:grid-cols-3">
                <Input value={l.name} onChange={setLine(i, "name")} aria-label={`${l.id} line name`} placeholder="name visitors see" maxLength={60} />
                <Select value={l.provider} onChange={setLine(i, "provider")} aria-label={`${l.id} line provider`}>
                  <option value="">No provider (its agent answers)</option>
                  {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </Select>
                <Input value={l.model} onChange={setLine(i, "model")} aria-label={`${l.id} line model`} placeholder="model id" maxLength={120} />
              </div>
            </ListRow>
          ))}
        </ListGroup>
        <p className="mt-2 text-caption text-faint">
          A line left with no provider is answered by its bound agent (Hermes, Codex, Cursor, OpenCode).
          The name is what visitors see — the vendor&rsquo;s model name stays in Privacy and the terms.
        </p>
      </Section>

      <Section id="set-general-website" title="Cast faces & voices"
        desc="What visitors see and hear for a character on the site. A row left blank keeps the card's own face and voice."
        action={<Button size="sm" variant="primary" disabled={!castDirty || save.isPending} onClick={() => save.mutate({ hostedBrains: JSON.stringify(castDraft) })}>{save.isPending ? "Saving…" : "Save cast"}</Button>}>
        <QueryState loading={cast.isLoading || settings.isLoading} error={cast.isError ? cast.error : settings.isError ? settings.error : null}
          retrying={cast.isFetching} onRetry={() => { void cast.refetch(); void settings.refetch(); }} what="load the cast" />
        {!cast.isLoading && !cast.isError && (
          <ListGroup>
            {characters.map((c) => {
              const r = castDraft[c.id] ?? emptyRow();
              return (
                <ListRow key={c.id} label={c.name} detail={`${c.desk} desk`}>
                  <div className="grid w-full min-w-0 gap-2 sm:grid-cols-2">
                    <Input value={r.portrait} onChange={setCast(c.id, "portrait")} placeholder="face: /portraits/name.png" aria-label={`${c.name}'s portrait URL`} maxLength={240} />
                    <Select value={r.ttsMode} onChange={setCast(c.id, "ttsMode")} aria-label={`${c.name}'s voice engine`}>
                    <option value="browser">Browser (stock, any browser)</option>
                    <option value="server">Server (cloned voice, our machine)</option>
                  </Select>
                  <Select value={r.ttsVoice} onChange={setCast(c.id, "ttsVoice")} aria-label={`${c.name}'s voice`}>
                      <option value="">Voice: from the card</option>
                      {stockVoices.length ? <optgroup label="Stock voices (always speak)">{stockVoices.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}</optgroup> : null}
                      {voiceProfiles.length ? <optgroup label="Cloned voices (desktop only)">{voiceProfiles.map((v) => <option key={v.id} value={v.id}>{v.name || v.id}</option>)}</optgroup> : null}
                    </Select>
                  </div>
                </ListRow>
              );
            })}
          </ListGroup>
        )}
      </Section>
    </>
  );
}
