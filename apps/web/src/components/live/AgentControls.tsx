"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { AntIcon } from "@/components/AntIcon";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { agentLabel, isAgentId } from "@companion/shared";
import { api, type AgentStatus } from "@/lib/api";
import { BUILTIN_PROVIDERS } from "@companion/harness/registry";
import { toast } from "@/lib/toast";
import { useApiModeChoice } from "@/lib/live/useApiModeChoice";
import { agentState, API_KEY, CODING_AGENT } from "@/components/settings/WhoAnswers";
import { useLiveStore } from "@/lib/live/liveStore";
import { setConversationBind } from "@/lib/live/useLiveSession";
import type { AgentId } from "@/lib/live/liveClient";
import { AgentIcon } from "./AgentIcon";
import { OpenLiveOrb } from "@/components/OpenLiveOrb";
import { ModalVoiceInput } from "./ModalVoiceInput";
import { AskLine } from "./AskLine";
import { useUi } from "@/lib/uiStore";
import { usePresence } from "@/lib/usePopIn";
import { useFocusTrap } from "@/lib/useFocusTrap";
import { isHosted } from "@/lib/hosted";
import { cn } from "@/lib/cn";
import { Button, groupLabel, menuItem, menuPanel, MenuCheck, useMenu, pill, sidePanel } from "@/components/ui";

// Hydration-safe: false on the server + first client render (SSR markup matches),
// true only after mount inside the Electron app — so the -webkit-app-region class
// never flips during hydration. AgentSelect renders in the SSR'd landing hero.
function useNoDrag(): string {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => { setDesktop(typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent)); }, []);
  return desktop ? "[-webkit-app-region:no-drag]" : "";
}

/** What Chat can talk to, in the two groups every "who answers" place uses:
 *  the API key, then the coding agents set up on this machine, then one line
 *  for those that are not. Agents hidden in Settings stay out, but the bound
 *  one is always listed, so an old conversation still shows what it talks to. */
function useTalkTo(boundAgent: AgentId | null, enabled = true) {
  const { data: rows } = useQuery({ queryKey: ["agents"], queryFn: api.agents, enabled });
  const shown = (rows ?? []).filter((r): r is AgentStatus & { id: AgentId } => isAgentId(r.id) && (!r.hidden || r.id === boundAgent));
  // Before the probe answers, the bound agent is all that is known.
  const agents: { id: AgentId; label: string; state?: string }[] = rows
    ? shown.filter((r) => r.installed || r.id === boundAgent).map((r) => ({ id: r.id, label: r.label, state: agentState(r).text }))
    : boundAgent ? [{ id: boundAgent, label: agentLabel(boundAgent) }] : [];
  return { agents, missing: shown.filter((r) => !r.installed && r.id !== boundAgent), loaded: !!rows };
}

/** Top-bar selector: what THIS conversation talks to: your API key or a coding
 *  agent (Claude Code / Codex / Cursor). Persisted per conversation. The menu
 *  flips above the trigger when there is no room below — a selector low on the
 *  screen (the lobby's) used to open off the bottom edge and be unreachable.
 *  `pending` while the default it shows is still being read, so it never says
 *  the API key meanwhile. */
export function AgentSelect({ pending = false }: { up?: boolean; pending?: boolean }) {
  const activeChatId = useUi((s) => s.activeChatId);
  const boundAgent = useLiveStore((s) => s.boundAgent);
  const openSettingsTab = useUi((s) => s.openSettingsTab);
  const qc = useQueryClient();
  const { data: providers = [] } = useQuery({ queryKey: ["providers"], queryFn: api.providers });
  const saveChoice = useMutation({
    mutationFn: (b: Record<string, string>) => api.updateSettings(b),
    // A provider and its model are one choice: clearing liveModel lets that
    // provider's recommended model apply instead of a stale id from the old one.
    onSuccess: (s) => { qc.setQueryData(["settings"], s); void qc.invalidateQueries({ queryKey: ["models"] }); },
    onError: () => toast("Couldn’t save that choice. Try again."),
  });
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const noDrag = useNoDrag();
  const { open, mounted, requestClose, toggle } = useMenu(ref, menuRef);
  const [up, setUp] = useState(false);
  // Where it opens from, not a guess: below when there is room, above otherwise.
  useEffect(() => {
    if (!mounted) return;
    const r = ref.current?.getBoundingClientRect();
    if (r) setUp(window.innerHeight - r.bottom < 280 && r.top > window.innerHeight - r.bottom);
  }, [mounted]);
  // The probe runs the person's login shell, so it waits for the menu to open.
  const { agents, missing, loaded } = useTalkTo(boundAgent, mounted);
  // A line is named as the character it is (Codex Altman Free), the CLI as
  // its detail: the cast card is the name people know, the agent is what runs.
  const cast = useLiveStore((s) => s.cast);
  const lineName = (id: AgentId, fallback: string) => cast.find((c) => c.id === id)?.name?.trim() || fallback;
  const choice = useApiModeChoice();
  const hosted = isHosted();
  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: api.settings, enabled: mounted });
  const freeName = (settings?.siteFreeName ?? "").trim() || "Alice of SIFTA Free";
  // The call line this thread runs on: every character is served by it.
  const lines = useLiveStore((s) => s.lines);
  const activeLine = useLiveStore((s) => s.activeLine);
  const sendLine = useLiveStore((s) => s.sendLine);
  const currentLine = lines?.find((l) => l.id === activeLine)?.name;
  const label = pending ? "\u2026" : boundAgent ? agentLabel(boundAgent) : hosted ? (currentLine ?? freeName) : API_KEY;
  const pick = (id: AgentId | null) => { if (activeChatId) setConversationBind(activeChatId, id); requestClose(); };

  return (
    <div ref={ref} className={cn("relative", noDrag)}>
      <button type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={open} aria-label={`Who answers: ${label}`}
        className={cn(pill, "max-w-full gap-2 pl-1")}>
        <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-foreground/[0.06]">
          {pending ? null : boundAgent ? <AgentIcon id={boundAgent} className="size-3.5" /> : <OpenLiveOrb size={16} />}
        </span>
        <span data-chip-label className="min-w-0 truncate">{label}</span>
        <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground transition", open && "rotate-180")} />
      </button>
      {mounted && (
        <div ref={menuRef} role="menu" aria-label="Who answers" className={cn("openlive-scroll absolute left-0 z-overlay max-h-[min(24rem,60vh)] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto text-left", up ? "bottom-full mb-1.5" : "mt-1.5", menuPanel)}>
          {/* The call lines: one inference channel per call, for every character
              on it. Picking a line is the whole switch. */}
          {!!lines?.length && (
            <div role="group" aria-label="Call line">
              <p aria-hidden className={cn("px-2.5 pb-1 pt-1.5", groupLabel)}>Call line</p>
              {lines.map((l) => (
                <Item key={l.id} checked={l.id === activeLine} onClick={() => { sendLine?.(l.id); requestClose(); }}
                  icon={<AntIcon className="size-4 text-muted-foreground" />} name={l.name}
                  detail={l.hasBrain ? "Our inference" : "Its agent answers"} />
              ))}
            </div>
          )}
          <div role="group" aria-label={API_KEY}>
            <p aria-hidden className={cn("px-2.5 pb-1 pt-1.5", groupLabel)}>{API_KEY}</p>
            <Item checked={!boundAgent} onClick={() => pick(null)} icon={<OpenLiveOrb size={16} />} name={choice.loading ? "\u2026" : hosted ? freeName : choice.providerName}
              detail={hosted ? "Free \u00b7 provided by us" : choice.loading ? undefined : choice.usable ? `Ready \u00b7 ${choice.model}` : "No key yet"} />
            {/* Every *other* provider with a key, right here: switching inference mid-call
                is one tap, not a trip to Settings. The settings provider is already
                shown as the row above, so it is not repeated. */}
            {providers.filter((p) => p.hasKey && p.kind !== choice.providerId).map((p) => {
              const info = BUILTIN_PROVIDERS.find((b) => b.id === p.kind);
              const on = !boundAgent && p.kind === choice.providerId;
              return (
                <Item key={p.id} checked={on} icon={<AntIcon className="size-4 text-muted-foreground" />} name={info?.name ?? p.kind}
                  detail={on ? "In use" : "Switch to this key"}
                  onClick={() => { saveChoice.mutate({ liveProviderId: p.kind, liveModel: "" }); requestClose(); }} />
              );
            })}
            <button type="button" role="menuitem" onClick={() => { requestClose(); openSettingsTab("models"); }} className={cn(menuItem, "text-caption text-muted-foreground")}>
              <span className="min-w-0 flex-1">Add or replace a key</span>
              <span className="shrink-0 font-medium text-link-foreground">Settings &rsaquo;</span>
            </button>
          </div>
          <div role="group" aria-label={CODING_AGENT}>
            <p aria-hidden className={cn("px-2.5 pb-1 pt-3", groupLabel)}>{CODING_AGENT}</p>
            {agents.map((a) => (
              <Item key={a.id} checked={a.id === boundAgent} onClick={() => pick(a.id)} icon={<AgentIcon id={a.id} className="size-4" />}
                name={lineName(a.id, a.label)} detail={[a.label, a.state].filter(Boolean).join(" · ")} />
            ))}
            {loaded && !agents.length && <p className="px-2.5 py-1.5 text-caption text-muted-foreground">None is set up on this machine yet.</p>}
            {!loaded && <p className="px-2.5 py-1.5 text-caption text-muted-foreground">Looking for coding agents&hellip;</p>}
            {(!!missing.length || (loaded && !agents.length)) && (
              <button type="button" role="menuitem" onClick={() => { requestClose(); openSettingsTab("agents"); }} className={cn(menuItem, "text-caption text-muted-foreground")}>
                <span className="min-w-0 flex-1 break-words">
                  {missing.length ? `Not set up: ${missing.slice(0, 2).map((a) => a.label).join(", ")}${missing.length > 2 ? `,\u00a0+${missing.length - 2}` : ""}` : "Install one"}
                </span>
                <span className="shrink-0 font-medium text-link-foreground">Set up in Agents &rsaquo;</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Item({ checked, onClick, icon, name, detail }: { checked: boolean; onClick: () => void; icon: React.ReactNode; name: string; detail?: string }) {
  return (
    <button type="button" role="menuitemradio" aria-checked={checked} onClick={onClick} className={cn(menuItem, "text-body text-foreground")}>
      <span className="grid size-4 shrink-0 place-items-center">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate">{name}</span>
        {detail && <span className="block truncate text-caption text-muted-foreground">{detail}</span>}
      </span>
      {checked && <MenuCheck />}
    </button>
  );
}

/** Seconds until the server's auto-deny, ticking once a second. Null without a
 *  deadline (older server) or once it has passed. */
function useCountdown(expiresAt?: number): number | null {
  const [left, setLeft] = useState(() => (expiresAt ? Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)) : null));
  useEffect(() => {
    if (!expiresAt) { setLeft(null); return; }
    const tick = () => setLeft(Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [expiresAt]);
  return left;
}

/** Overlay shown when a bound agent asks permission (run a command, edit files).
 *  The question is also spoken; answer by tapping a chip OR saying yes/no. An
 *  unanswered ask auto-denies server-side — the countdown makes that visible. */
export function PermissionPrompt({ answerPermission }: { answerPermission: (optionId: string) => void }) {
  const live = useLiveStore((s) => s.permission);
  const rootRef = useRef<HTMLDivElement>(null);
  const open = !!live;
  // Retain the last ask through the exit fade (it's null the instant it's answered).
  const last = useRef(live);
  if (live) last.current = live;
  const permission = live ?? last.current;
  const left = useCountdown(permission?.expiresAt);
  const mounted = usePresence(rootRef, open);
  const titleId = useId();
  // Esc is a "no": the conservative answer, never an approval.
  const reject = permission?.options.find((o) => o.id === "deny" || o.kind?.startsWith("reject"));
  useFocusTrap(rootRef, mounted, () => { if (live && reject) answerPermission(reject.id); });
  if (!mounted || !permission) return null;
  const firstAllow = permission.options.findIndex((o) => o.id !== "deny" && !o.kind?.startsWith("reject"));
  const mmss = left != null ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}` : null;
  return (
    // A real centered modal: the agent is blocked on this answer, so it owns the
    // stage. Dim backdrop (no click-through — an approval needs an explicit
    // answer), card centered in the main view. z-modal keeps it above Settings if
    // that's open mid-call (else the ask renders behind it and auto-denies).
    <div ref={rootRef} className="ol-over-settings fixed inset-0 z-modal grid place-items-center scrim px-4">
      <div role="dialog" aria-modal="true" aria-labelledby={titleId} className={cn(sidePanel(true), "animate-modal-in w-full max-w-md gap-3 p-4")}>
        <AskLine id={titleId} question={permission.question} />
        <ModalVoiceInput hint="Say “yes” to allow, or “no” to reject" />
        <div className="flex flex-wrap justify-end gap-2">
          {permission.options.map((o, i) => (
            <Button key={o.id} size="sm" onClick={() => answerPermission(o.id)}
              variant={o.id === "deny" || o.kind?.startsWith("reject") ? "ghost" : i === firstAllow ? "primary" : "secondary"}>
              {o.label}
            </Button>
          ))}
        </div>
        {mmss && <p className="text-center text-caption text-faint">
          <span className={cn("tabular-nums", (left ?? 0) <= 30 && "text-danger")}>Auto-deny in {mmss}.</span>
        </p>}
      </div>
    </div>
  );
}
