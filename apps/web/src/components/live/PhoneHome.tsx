"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MessagesSquare, Mic, PanelLeft, Phone, Search, Settings2, Video } from "lucide-react";
import { agentLabel, isAgentId, type HistoryChat } from "@companion/shared";
import { api } from "@/lib/api";
import { SETTINGS_KEYS } from "@/lib/platform";
import { isHosted } from "@/lib/hosted";
import { useUi } from "@/lib/uiStore";
import { useLiveStore } from "@/lib/live/liveStore";
import { useDevices } from "@/lib/live/devices";
import { useChatReadiness } from "@/lib/live/chatReadiness";
import { flattenHistory, groupHistory, relativeTime, spanLabel } from "@/lib/historyList";
import { matchesRecents, orderRecents, recentsTitle, recentsWhere, RECENTS_SORT } from "@/lib/live/recents";
import { resumeHistoryChat } from "@/lib/live/resumeHistory";
import { useHistoryOverrides } from "@/lib/historyOverrides";
import { usePendingDeletes } from "@/lib/deferredDelete";
import { useDefaultAgentPending } from "@/components/settings/WhoAnswers";
import { OpenLiveMark } from "@/components/OpenLiveMark";
import { OpenLiveOrb } from "@/components/OpenLiveOrb";
import { AgentIcon } from "./AgentIcon";
import { AgentSelect } from "./AgentControls";
import { CameraPreview, DeviceSelect, MicMeter } from "./LiveStage";
import { Button, Input, Segmented, Tooltip, groupLabel } from "@/components/ui";
import { cn } from "@/lib/cn";

// Chat's home, as a phone: the one act (dial) on top with the microphone,
// camera and brain it will use, then the calls already made, newest first.
// Pressing one calls it back. Hanging up returns here, so a call never has a
// home of its own to get lost in.
//
// Three bands, top to bottom: who you are calling (a title bar, not a hero),
// the dial card, and the recents. Nothing is behind a second screen: the only
// thing that ever leaves this screen is the call itself.

// Rows drawn before "Show more": a long history still opens at once.
const PAGE = 60;

/** Granting access renames the devices, and useDevices re-reads them on the
 *  browser's devicechange, so the previews have nothing to do here. */
const granted = () => {};

export function PhoneHome({ assistantName, version, onNewCall, onOpenSettings }: {
  assistantName: string;
  version: string | null;
  /** Dial: start the call at once when nothing needs the person, else open the setup that says what does. */
  onNewCall: (opts?: { dial?: boolean }) => void;
  onOpenSettings: () => void;
}) {
  const sort = useUi((s) => s.recentsSort);
  const setSort = useUi((s) => s.setRecentsSort);
  const filter = useUi((s) => s.sessionsFilter);
  const hiddenExternal = useUi((s) => s.hiddenExternal);
  const defaultPending = useDefaultAgentPending();
  const micId = useLiveStore((s) => s.micId);
  const camId = useLiveStore((s) => s.camId);
  const readiness = useChatReadiness();
  const titles = useHistoryOverrides((st) => st.titles);
  const pendingDeletes = usePendingDeletes((st) => st.keys);
  const { mics, cams } = useDevices();
  const root = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE);
  // The camera and the meter only open when asked: a home screen that lights the
  // camera at launch is a home screen nobody trusts. Granting access also names
  // the devices (a label is empty until then), and `useDevices` re-reads them.
  const [check, setCheck] = useState(false);

  const { data: workspaces = [], isLoading, error } = useQuery({ queryKey: ["history", "v2"], queryFn: () => api.history() });

  const now = new Date();
  const hidden = useMemo(() => new Set(hiddenExternal), [hiddenExternal]);
  const rows = useMemo(() => {
    const all = flattenHistory(workspaces).filter(({ chat }) =>
      !pendingDeletes.has(`chat:${chat.id}`)
      && (filter === "all" || chat.source !== "external")
      && !(chat.source === "external" && hidden.has(`${chat.agentId ?? ""}:${chat.resumeSessionId ?? chat.id}`)),
    );
    return orderRecents(all, sort, titles).filter((r) => matchesRecents(r, query, titles));
  }, [workspaces, pendingDeletes, filter, hidden, sort, titles, query]);

  useEffect(() => setLimit(PAGE), [query, sort, filter]);

  const dial = (c: HistoryChat, cwd: string) => {
    resumeHistoryChat(c, cwd);
    useUi.getState().setAutoStart(true);
    useUi.getState().setLiveOpen(true);
  };
  const newCall = () => onNewCall({ dial: true });

  // ↑ and ↓ walk the dial and the calls, in the order the screen stacks them, so
  // the list is usable without reaching for the mouse. Only once focus is already
  // in the list, so arrows still do what they do everywhere else.
  const walk = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = [...(root.current?.querySelectorAll<HTMLElement>("[data-dial]:not(:disabled)") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = items[at + (e.key === "ArrowDown" ? 1 : -1)];
    if (at < 0 || !next) return;
    e.preventDefault();
    next.focus();
  };

  const shown = rows.slice(0, limit);
  const groups = sort === "date" ? groupHistory(shown, now) : [{ label: "", rows: shown }];

  return (
    <div ref={root} onKeyDown={walk} className="mx-auto flex min-h-dvh w-full max-w-[36rem] flex-col px-5 pb-4 pt-12">
      {/* The mark and the name are a title bar: this home is a list, not a greeting. */}
      <header className="flex items-center gap-3 pb-6">
        <OpenLiveMark size={36} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h1 className="truncate text-title-lg font-semibold tracking-tight text-foreground">{assistantName}</h1>
          <p className="truncate text-caption text-muted-foreground">The superintelligence you can call.</p>
        </div>
        <div className="flex items-center gap-1">
          <Tooltip label="History: rename, delete, and the agents' own CLI sessions">
            <Button variant="ghost" size="md" icon onClick={() => useUi.getState().setHistoryOpen(true)} aria-label="History"><PanelLeft /></Button>
          </Tooltip>
          <Tooltip label="Settings" keys={SETTINGS_KEYS}>
            <Button variant="ghost" size="md" icon onClick={onOpenSettings} aria-label="Settings"><Settings2 /></Button>
          </Tooltip>
        </div>
      </header>

      {/* The dial card: one way to start, and the three things the call will use. */}
      <section aria-label="New call" data-tour="new" className="rounded-xl border border-hairline bg-card p-2 shadow-card">
        <div className="flex items-center gap-2 px-1">
          <Button variant="call" size="md" data-dial onClick={newCall} className="gap-2 px-4 text-callout">
            <Phone aria-hidden /> New Call
          </Button>

          {/* The one thing a call still needs, said here rather than on a screen of
              its own. Pressing it fixes it; hovering says why it is needed. */}
          {!readiness.loading && readiness.gap ? (
            <Tooltip label={readiness.tip} className="min-w-0 flex-1">
              <button type="button" data-tour="chat-status" onClick={readiness.fix}
                className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full px-2 py-1.5 text-left text-label text-arc-text transition hover:bg-arc-soft">
                <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-arc" />
                <span className="min-w-0 truncate">{readiness.label}</span>
              </button>
            </Tooltip>
          ) : (
            !readiness.loading && <span data-tour="chat-status" className="ml-auto pr-1 text-caption text-faint">Ready to call</span>
          )}
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-hairline px-1 pt-2">
          <div className="min-w-0 flex-[1_1_8rem]">
            <DeviceSelect icon={Mic} opts={mics} value={micId ?? ""} onChange={(id) => useLiveStore.setState({ micId: id || undefined })} />
          </div>
          <div className="min-w-0 flex-[1_1_8rem]">
            <DeviceSelect icon={Video} opts={cams} value={camId ?? ""} onChange={(id) => useLiveStore.setState({ camId: id })} />
          </div>
          {!isHosted() && (
            <span className="flex shrink-0 items-center" data-tour="talk-to">
              <AgentSelect up pending={defaultPending} />
            </span>
          )}
          <Tooltip label={check ? "Close the camera and the mic level" : "Try the camera and the mic level, without calling"}>
            <Button variant="ghost" size="sm" onClick={() => setCheck((v) => !v)} aria-pressed={check}>
              {check ? "Hide" : "Test"}
            </Button>
          </Tooltip>
        </div>

        {check && (
          <div className="animate-fade-in mt-2 flex items-center gap-3 border-t border-hairline px-1 pt-2">
            <div className="w-28 shrink-0">
              <CameraPreview camId={camId} onGranted={granted} />
            </div>
            <div className="flex min-w-0 max-w-64 flex-1 flex-col gap-2">
              <span className="text-micro text-faint">Microphone level</span>
              <MicMeter micId={micId} onGranted={granted} />
            </div>
          </div>
        )}
      </section>

      {/* Recents: every call, the way a phone lists them. New Call is the row
          above this list, so pressing ↑ Enter dials and ↓ Enter resumes. */}
      <section aria-label="Recents" data-tour="resume" className="mt-8 flex flex-col">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pb-2">
          <div className="flex items-baseline gap-2">
            <h2 className={groupLabel}>Recents</h2>
            {rows.length > 0 && <span className="text-caption tabular-nums text-faint">{rows.length}</span>}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Segmented label="Sort recents" size="sm" value={sort} onChange={setSort}
              options={RECENTS_SORT.map((o) => ({ id: o.id, label: o.label, title: o.title }))} />
            <Input type="search" size="sm" icon={<Search />} value={query} spellCheck={false}
              onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search calls"
              className="w-28 sm:w-36" />
          </div>
        </div>

        {isLoading && <SkeletonRows />}
        {error && <p className="px-2 py-6 text-label text-muted-foreground">Couldn&apos;t read your calls.</p>}
        {!isLoading && !error && shown.length === 0 && (
          <div className="animate-fade-in flex flex-col items-center gap-1 px-6 pb-4 pt-12 text-center">
            <MessagesSquare className="mb-1 size-5 text-faint" aria-hidden />
            <p className="break-words text-body text-muted-strong">
              {query.trim() ? <>Nothing matches &ldquo;{query.trim()}&rdquo;.</> : "No calls yet."}
            </p>
            {!query.trim() && <p className="max-w-xs text-caption text-muted-foreground">Start one above and it lands here, newest first.</p>}
          </div>
        )}

        {groups.map((g) => (
          <div key={g.label || "rows"}>
            {g.label && <h3 className={cn("px-2 pb-1 pt-4", groupLabel)}>{g.label}</h3>}
            {g.rows.map(({ chat, cwd }) => (
              <CallRow key={chat.id} chat={chat} cwd={cwd} now={now} title={recentsTitle(chat, titles)} onDial={() => dial(chat, cwd)} />
            ))}
          </div>
        ))}

        {rows.length > limit && (
          <Button variant="ghost" size="sm" className="mt-2 self-start" onClick={() => setLimit((n) => n + PAGE)}>Show more</Button>
        )}
      </section>

      <footer className="mt-auto flex shrink-0 items-center justify-center pt-10 text-caption text-faint">
        <span>built by #SIFTA{version ? ` · v${version}` : ""}</span>
      </footer>
    </div>
  );
}

/** One call: who answered, what it was about, when, and how long. The whole row
 *  dials, and the handset appears on hover or focus so a press is never a guess. */
function CallRow({ chat, cwd, now, title, onDial }: {
  chat: HistoryChat; cwd: string; now: Date; title: string; onDial: () => void;
}) {
  const span = spanLabel(chat.createdAt, chat.updatedAt);
  const external = chat.source === "external";
  return (
    <div className="group/row relative flex items-center rounded-lg transition-colors after:absolute after:bottom-0 after:left-[3.125rem] after:right-2 after:h-px after:bg-hairline last:after:hidden hover:bg-foreground/[0.05] focus-within:bg-foreground/[0.05] active:bg-foreground/[0.08]">
      <button type="button" data-dial onClick={onDial} aria-label={`Call back ${title} — ${recentsWhere(cwd, agentLabel(chat.agentId), external)}, ${relativeTime(chat.updatedAt, now)}`}
        className="flex min-w-0 flex-1 items-center gap-2.5 py-2 pl-2 pr-1 text-left">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground/[0.06]">
          {chat.agentId && isAgentId(chat.agentId) ? <AgentIcon id={chat.agentId} className="size-3.5" /> : <OpenLiveOrb size={18} />}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <Tooltip label={title} truncated>
            <span data-truncates className="truncate text-body font-medium text-foreground">{title}</span>
          </Tooltip>
          <Tooltip label={cwd || "No folder"}>
            <span className="truncate text-caption text-muted-foreground">{recentsWhere(cwd, agentLabel(chat.agentId), external)}</span>
          </Tooltip>
        </span>
        <span className="flex shrink-0 flex-col items-end pl-2 text-caption tabular-nums text-muted-foreground">
          <span>{relativeTime(chat.updatedAt, now)}</span>
          {span && <span className="text-faint">{span}</span>}
        </span>
      </button>
      <span aria-hidden className="grid w-7 shrink-0 place-items-center pr-1.5 text-muted-foreground opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-within/row:opacity-100">
        <Phone className="size-3.5" />
      </span>
    </div>
  );
}

/** Row-shaped placeholders while the list loads, holding the rows' height so nothing jumps. */
function SkeletonRows() {
  return (
    <div role="status" className="ol-skeleton">
      <span className="sr-only">Loading calls</span>
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} aria-hidden className="flex min-h-12 items-center gap-2.5 px-2 py-1.5">
          <span className="size-8 shrink-0 rounded-full bg-foreground/[0.06]" />
          <span className="flex min-w-0 flex-1 flex-col gap-1.5">
            <span className="h-2.5 w-2/3 rounded-full bg-foreground/[0.07]" />
            <span className="h-2 w-1/3 rounded-full bg-foreground/[0.05]" />
          </span>
        </div>
      ))}
    </div>
  );
}
