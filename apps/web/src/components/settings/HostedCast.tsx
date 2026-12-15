"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BUILTIN_PROVIDERS } from "@companion/harness/registry";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button, Input, ListGroup, ListRow, Select } from "@/components/ui";
import { Section } from "./Section";
import { QueryState } from "./common";

// The website's own cast → brain map: which inference answers for each
// character on the public site, and the name the site shows for that model
// (our name, not the vendor's). Owner-set, stored once as `hostedBrains`, and
// read by the agent only in the hosted profile — the desktop app's own
// Settings are untouched. SIFTA stays the fallback for a character with no row.

type Row = { provider: string; model: string; label: string; portrait: string; ttsVoice: string };
type Map = Record<string, Row>;

const empty = (): Row => ({ provider: "", model: "", label: "", portrait: "", ttsVoice: "" });

function parseMap(raw: string | undefined): Map {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== "object" || Array.isArray(v)) return {};
    const out: Map = {};
    for (const [id, r] of Object.entries(v as Record<string, unknown>)) {
      if (!r || typeof r !== "object") continue;
      const { provider, model, label } = r as Record<string, unknown>;
      const portrait = (r as Record<string, unknown>).portrait;
      const ttsVoice = (r as Record<string, unknown>).ttsVoice;
      out[id] = {
        provider: typeof provider === "string" ? provider : "",
        model: typeof model === "string" ? model : "",
        label: typeof label === "string" ? label : "",
        portrait: typeof portrait === "string" ? portrait : "",
        ttsVoice: typeof ttsVoice === "string" ? ttsVoice : "",
      };
    }
    return out;
  } catch { return {}; }
}

/** The name the site gives its own free lane, in the owner's words. Unset:
 *  "Alice of SIFTA Free". Read wherever a visitor sees what answers them. */
export function siteFreeName(settings: Record<string, string> | undefined): string {
  return (settings?.siteFreeName ?? "").trim() || "Alice of SIFTA Free";
}

/** The model field for one character: a picker fed by the provider's own live
 *  catalog (so the three NVIDIA rows appear by name instead of being typed from
 *  memory), falling back to plain text when the list cannot be fetched. */
function ModelSelect({ providerId, value, onChange, label }: {
  providerId: string; value: string; onChange: (e: { target: { value: string } }) => void; label: string;
}) {
  const q = useQuery({
    queryKey: ["models", "website", providerId],
    queryFn: () => api.models(providerId),
    enabled: !!providerId,
    retry: false,
    staleTime: 60_000,
  });
  const list = q.data ?? [];
  if (!providerId || q.isError) {
    return <Input value={value} onChange={onChange} placeholder="model id" aria-label={label} maxLength={120} />;
  }
  const known = list.some((m) => m.id === value);
  return (
    <Select value={value} onChange={onChange} aria-label={label}>
      <option value="">{q.isLoading ? "Loading models…" : "Pick a model"}</option>
      {value && !known && <option value={value}>{value}</option>}
      {list.map((m) => <option key={m.id} value={m.id}>{m.display_name}</option>)}
    </Select>
  );
}

export function HostedCast() {
  const qc = useQueryClient();
  const cast = useQuery({ queryKey: ["characters"], queryFn: () => api.characters(), retry: 1 });
  const settings = useQuery({ queryKey: ["settings"], queryFn: api.settings });
  const saved = parseMap((settings.data as Record<string, string> | undefined)?.hostedBrains);
  const [draft, setDraft] = useState<Map>({});
  // Seed from what is saved, and re-seed when it loads or a save lands.
  const savedJson = JSON.stringify(saved);
  useEffect(() => { setDraft(parseMap(savedJson)); }, [savedJson]);

  const save = useMutation({
    mutationFn: (patch: Record<string, string>) => api.updateSettings(patch),
    onSuccess: (s) => { qc.setQueryData(["settings"], s); toast("Website cast saved."); },
    onError: () => toast("Couldn't save that. Try again.", "error"),
  });

  const characters = useMemo(() => (cast.data?.characters ?? []).filter((c) => c.id !== "alice" || true), [cast.data]);
  // Cloned voices made in Settings → Voice: a character on the site can borrow one.
  const { data: voiceProfiles = [] } = useQuery<{ id: string; name?: string }[]>({
    queryKey: ["voice-profiles"], queryFn: () => fetch("/api/voice/profiles").then((r) => r.json()),
  });
  const providers = useMemo(
    () => BUILTIN_PROVIDERS.filter((p) => !p.keyless || p.id === "ollama"),
    [],
  );
  const freeName = siteFreeName(settings.data as Record<string, string> | undefined);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const saveName = useMutation({
    mutationFn: (value: string) => api.updateSettings({ siteFreeName: value.trim() }),
    onSuccess: (s) => { qc.setQueryData(["settings"], s); setNameDraft(null); toast("Name saved."); },
    onError: () => toast("Couldn't save that. Try again.", "error"),
  });
  const set = (id: string, k: keyof Row) => (e: { target: { value: string } }) =>
    setDraft((m) => ({ ...m, [id]: { ...(m[id] ?? empty()), [k]: e.target.value } }));

  const dirty = JSON.stringify(draft) !== savedJson;
  const persist = () => {
    // Rows left blank are simply not saved: the character falls back to SIFTA.
    const clean: Map = {};
    for (const [id, r] of Object.entries(draft)) {
      if (!r.provider.trim() && !r.model.trim() && !r.portrait.trim() && !r.ttsVoice.trim() && !r.label.trim()) continue;
      clean[id] = { provider: r.provider.trim(), model: r.model.trim(), label: r.label.trim(), portrait: r.portrait.trim(), ttsVoice: r.ttsVoice.trim() };
    }
    save.mutate({ hostedBrains: JSON.stringify(clean) });
  };

  return (
    <Section id="set-general-website" title="Website" desc="What each character answers on, on your public site. A character left blank falls back to Alice of SIFTA Free."
      action={<Button size="sm" variant="primary" disabled={!dirty || save.isPending} onClick={persist}>{save.isPending ? "Saving…" : "Save"}</Button>}>
      {/* The free lane a visitor may choose, and its name. This is the one
          string the whole site shows for it. */}
      <ListGroup className="mb-3">
        <ListRow label="The site's free lane" detail="Ours. A visitor may choose it, or bring their own key — never your models.">
          <div className="flex w-full min-w-0 gap-2">
            <Input value={nameDraft ?? freeName} onChange={(e) => setNameDraft(e.target.value)} aria-label="The free lane's name" maxLength={60} className="min-w-0 flex-1" />
            <Button size="sm" variant="primary" disabled={nameDraft === null || !nameDraft.trim() || saveName.isPending} onClick={() => saveName.mutate(nameDraft ?? freeName)}>
              {saveName.isPending ? "Saving…" : "Rename"}
            </Button>
          </div>
        </ListRow>
      </ListGroup>
      <QueryState loading={cast.isLoading || settings.isLoading} error={cast.isError ? cast.error : settings.isError ? settings.error : null}
        retrying={cast.isFetching} onRetry={() => { void cast.refetch(); void settings.refetch(); }} what="load the cast" />
      {!cast.isLoading && !cast.isError && (
        <ListGroup>
          {characters.map((c) => {
            const r = draft[c.id] ?? empty();
            return (
              <ListRow key={c.id} label={c.name} detail={`${c.desk} desk`}>
                <div className="grid w-full min-w-0 gap-2 sm:grid-cols-3">
                  <Select value={r.provider} onChange={set(c.id, "provider")} aria-label={`${c.name}'s provider`}>
                    <option value="">Alice of SIFTA Free (default)</option>
                    {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </Select>
                  <ModelSelect providerId={r.provider} value={r.model} onChange={set(c.id, "model")} label={`${c.name}'s model`} />
                  <Input value={r.label} onChange={set(c.id, "label")} placeholder="name visitors see" aria-label={`${c.name}'s model name`} maxLength={80} />
                  <Input value={r.portrait} onChange={set(c.id, "portrait")} placeholder="face: /portraits/name.png" aria-label={`${c.name}'s portrait URL`} maxLength={240} />
                  <Select value={r.ttsVoice} onChange={set(c.id, "ttsVoice")} aria-label={`${c.name}'s voice`}>
                    <option value="">Voice: from the card</option>
                    {voiceProfiles.map((v) => <option key={v.id} value={v.id}>{v.name || v.id}</option>)}
                  </Select>
                </div>
              </ListRow>
            );
          })}
        </ListGroup>
      )}
      <p className="mt-2 text-caption text-faint">
        The third field is the name the site shows for that model — for example, OpenCode answers on
        <span className="text-muted-strong"> OpenCode Cleopatra Free</span>. The vendor's own model name stays in Privacy and the terms.
      </p>
    </Section>
  );
}
