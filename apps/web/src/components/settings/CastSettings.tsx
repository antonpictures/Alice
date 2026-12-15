"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { Button, Input, Textarea, ListGroup, ListRow } from "@/components/ui";
import { Section } from "./Section";
import { field, panel, QueryState } from "./common";
import { HOST_ID } from "@/lib/characters";

// Admin: the cast a call can bring in. v1 is create only — one card folder
// per character, same shape as a bundled one, and the call bar picks it up
// without a restart.

const slug = (s: string) => s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

export function CastSettings() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["characters"], queryFn: () => api.characters(), retry: 1 });
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", desk: "", description: "", voice: "", greeting: "", body: "", id: "", ttsVoice: "", portrait: "", brainProvider: "", brainModel: "", credit: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const id = form.id.trim() ? slug(form.id) : slug(form.name);
  const canSave = !!form.name.trim() && form.body.trim().length >= 40 && !busy;

  const save = async () => {
    setBusy(true);
    try {
      const r = await fetch("/api/characters", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...form, id }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
      toast(`${form.name.trim()} joined the cast.`);
      setForm({ name: "", desk: "", description: "", voice: "", greeting: "", body: "", id: "", ttsVoice: "", portrait: "", brainProvider: "", brainModel: "", credit: "" });
      setOpen(false);
      await qc.invalidateQueries({ queryKey: ["characters"] });
    } catch (e) {
      toast(`Couldn't add that character: ${e instanceof Error ? e.message : String(e)}`, "error");
    } finally { setBusy(false); }
  };

  const cast = q.data?.characters ?? [];
  return (
    <Section id="set-chat-cast" title="Cast" desc="Who a call can bring in. Tap Add in the call bar to invite them."
      action={<Button size="sm" onClick={() => setOpen((v) => !v)} aria-expanded={open}>{open ? "Close" : "New character"}</Button>}>
      {open && (
        <div className={panel + " mb-3"}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className={field}>Name
              <Input value={form.name} onChange={set("name")} placeholder="Carlton" maxLength={60} />
            </label>
            <label className={field}>Desk
              <Input value={form.desk} onChange={set("desk")} placeholder="Technology" maxLength={40} />
            </label>
            <label className={field + " sm:col-span-2"}>One line about them
              <Input value={form.description} onChange={set("description")} placeholder="Technology desk — explains AI and gadgets in plain words." maxLength={240} />
            </label>
            <label className={field}>Voice, in words
              <Input value={form.voice} onChange={set("voice")} placeholder="male, low and easygoing; unhurried, dry humor" maxLength={240} />
            </label>
            <label className={field}>Greeting
              <Input value={form.greeting} onChange={set("greeting")} placeholder="Carlton, tech desk. What are we figuring out?" maxLength={240} />
            </label>
            <label className={field + " sm:col-span-2"}>Who they are (behavior)
              <Textarea rows={4} value={form.body} onChange={set("body")} placeholder="You are Carlton, the technology desk of the Imperial Daily. You explain AI, gadgets and how things work in plain words the person can act on…" />
            </label>
            <label className={field}>Id (optional)
              <Input value={form.id} onChange={set("id")} placeholder={id || "carlton"} maxLength={40} />
            </label>
            <label className={field}>Voice id (optional)
              <Input value={form.ttsVoice} onChange={set("ttsVoice")} placeholder="a cloned voice profile id, or leave blank" maxLength={80} />
            </label>
            <label className={field + " sm:col-span-2"}>Portrait (optional)
              <Input value={form.portrait} onChange={set("portrait")} placeholder="/portraits/carlton.png" maxLength={240} />
            </label>
            <label className={field}>Brain provider (optional)
              <Input value={form.brainProvider} onChange={set("brainProvider")} placeholder="opencode-go" maxLength={80} />
            </label>
            <label className={field}>Brain model (optional)
              <Input value={form.brainModel} onChange={set("brainModel")} placeholder="iceman-contributor-free" maxLength={120} />
            </label>
            <label className={field + " sm:col-span-2"}>Credit (optional)
              <Input value={form.credit} onChange={set("credit")} placeholder="Cleopatra portrait — Tiffany Rothman" maxLength={240} />
            </label>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="primary" size="sm" disabled={!canSave} onClick={() => void save()}>{busy ? "Saving…" : "Add to cast"}</Button>
            <span className="text-caption text-faint">Writes one card for them. Edit it later in the repo.</span>
          </div>
        </div>
      )}
      <QueryState loading={q.isLoading} error={q.isError ? q.error : null} retrying={q.isFetching} onRetry={() => void q.refetch()} what="load the cast" />
      {!q.isLoading && !q.isError && (
        <ListGroup>
          {cast.map((c) => (
            <ListRow key={c.id} label={c.name} detail={c.id === HOST_ID ? "Hosts the call" : `${c.desk} desk${c.brainProvider && c.brainModel ? ` · brain ${c.brainProvider}/${c.brainModel}` : ""}${c.credit ? ` · ${c.credit}` : ""}`} />
          ))}
        </ListGroup>
      )}
    </Section>
  );
}
