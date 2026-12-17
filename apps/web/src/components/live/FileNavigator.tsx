"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Check, Copy, Download, Eye, FileText, Folder, FolderOpen, KeyRound, RefreshCw, Trash2, X } from "lucide-react";
import type { FileEntry } from "@companion/shared";
import { api } from "@/lib/api";
import { isHosted } from "@/lib/hosted";
import { useLiveStore } from "@/lib/live/liveStore";
import { usePointerDrag } from "@/lib/usePointerDrag";
import { cn } from "@/lib/cn";
import { Button, Input, Tooltip } from "@/components/ui";

// Your own folder on this server, as a small Commander-style tile over the
// call: a folder list you walk with a breadcrumb, and the actions under it. It
// shows the files the assistant made for you (publish_file / make_document and
// the like) and lets you open, download or delete one. It never touches the
// conversation: no tool, no prompt, no turn, so opening it cannot slow the talk.
//
// The structure IS the filesystem: folders are where the files actually sit on
// disk, read from their stored paths, not a tree kept in a second place.
// Metadata only, from /api/files; contents are fetched one file at a time from
// the owner-checked token route, and only when you open one.

const fmtBytes = (n: number): string =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`;

const fmtWhen = (iso: string): string => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
};

/** Types that are worth reading in place; markup is shown as source, never run. */
const TEXTY = /^(text\/|application\/(json|xml)|image\/svg\+xml)/;

type Item = { kind: "folder"; path: string; name: string } | { kind: "file"; file: FileEntry };
const keyOf = (it: Item): string => (it.kind === "folder" ? `d:${it.path}` : `f:${it.file.token}`);

/** The folders one level under `dir`, from the folders files sit in. */
export function foldersUnder(files: FileEntry[], dir: string): string[] {
  const head = dir ? `${dir}/` : "";
  const out = new Set<string>();
  for (const f of files) {
    if (!f.folder.startsWith(head) || f.folder === dir) continue;
    const rest = f.folder.slice(head.length).split("/")[0];
    if (rest) out.add(dir ? `${dir}/${rest}` : rest);
  }
  return [...out].sort((a, b) => a.localeCompare(b));
}

export function FileNavigator() {
  const set = useLiveStore((s) => s.set);
  const qc = useQueryClient();
  const { data: files = [], isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["files"], queryFn: api.files, staleTime: 5_000 });
  const [dir, setDir] = useState("");
  const [pick, setPick] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ name: string; text?: string; image?: string } | null>(null);
  const [askDelete, setAskDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState({ x: -1, y: -1 });
  const [w, setW] = useState(560);
  const box = useRef<HTMLDivElement>(null);
  // A key reopens this folder from another browser; it is a saved secret, not
  // the display name. Only the website has sessions to reopen.
  const hosted = isHosted();
  const { data: keyState } = useQuery({ queryKey: ["files-key"], queryFn: api.fileKey, enabled: hosted, staleTime: 10_000 });
  const [keyPanel, setKeyPanel] = useState(false);
  const [newCode, setNewCode] = useState<string | null>(null);
  const [useCode, setUseCode] = useState("");
  const [keyBusy, setKeyBusy] = useState(false);
  const [keyError, setKeyError] = useState("");
  const [copied, setCopied] = useState(false);

  const makeKey = async () => {
    setKeyBusy(true); setKeyError("");
    try {
      const r = await api.saveFileKey();
      setNewCode(r.code); setKeyPanel(true);
      await qc.invalidateQueries({ queryKey: ["files-key"] });
    } catch { setKeyError("Couldn't make a key."); }
    finally { setKeyBusy(false); }
  };
  const forgetKey = async () => {
    setKeyBusy(true); setKeyError("");
    try { await api.forgetFileKey(); setNewCode(null); await qc.invalidateQueries({ queryKey: ["files-key"] }); }
    catch { setKeyError("Couldn't forget it."); }
    finally { setKeyBusy(false); }
  };
  const useKey = async () => {
    setKeyBusy(true); setKeyError("");
    try { await api.resumeFileKey(useCode); location.reload(); }
    catch (e) { setKeyError(e instanceof Error ? e.message : "That key didn't work."); setKeyBusy(false); }
  };

  const items: Item[] = [
    ...foldersUnder(files, dir).map((path) => ({ kind: "folder" as const, path, name: path.split("/").pop()! })),
    ...files.filter((f) => f.folder === dir).map((file) => ({ kind: "file" as const, file })),
  ];
  const current = items.find((it) => keyOf(it) === pick) ?? null;
  const doomed = (askDelete && files.find((f) => f.token === askDelete)) || null;
  const crumbs = dir ? dir.split("/") : [];

  // A folder emptied by a delete (or by the agent) leaves nothing to stand in.
  useEffect(() => {
    if (dir && !files.some((f) => f.folder === dir || f.folder.startsWith(`${dir}/`))) { setDir(""); setPick(null); }
  }, [files, dir]);

  const move = (d: number) => {
    if (!items.length) return;
    const i = current ? items.indexOf(current) : -1;
    const n = Math.min(items.length - 1, Math.max(0, i + d));
    setPick(keyOf(items[n]!));
  };

  const open = async (f: FileEntry) => {
    if (TEXTY.test(f.mime)) {
      try {
        const r = await fetch(`${f.url}?inline=1`);
        setPreview({ name: f.name, text: (await r.text()).slice(0, 40_000) });
      } catch { setPreview({ name: f.name, text: "Couldn't read that file." }); }
    } else if (f.mime.startsWith("image/")) {
      setPreview({ name: f.name, image: `${f.url}?inline=1` });
    } else if (f.mime === "application/pdf") {
      window.open(f.url, "_blank", "noopener");
    } else {
      const a = document.createElement("a");
      a.href = f.url; a.download = f.name; a.click();
    }
  };

  const enter = (it: Item | null) => {
    if (!it) return;
    if (it.kind === "folder") { setDir(it.path); setPick(null); setPreview(null); }
    else void open(it.file);
  };

  const remove = async (f: FileEntry) => {
    setBusy(true);
    try {
      await api.deleteFile(f.token);
      if (pick === keyOf({ kind: "file", file: f })) setPick(null);
      if (preview?.name === f.name) setPreview(null);
      setAskDelete(null);
      await qc.invalidateQueries({ queryKey: ["files"] });
    } finally { setBusy(false); }
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Enter") { e.preventDefault(); enter(current); }
    else if ((e.key === "Delete" || e.key === "Backspace") && current?.kind === "file") { e.preventDefault(); setAskDelete(current.file.token); }
    else if (e.key === "r" || e.key === "R") { e.preventDefault(); void refetch(); }
    else if (e.key === "Escape") {
      e.preventDefault();
      if (askDelete) setAskDelete(null);
      else if (preview) setPreview(null);
      else if (dir) { setDir(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : ""); setPick(null); }
      else set({ filesOpen: false });
    }
  };

  // Same float as the camera and screen tiles: draggable by its header,
  // corner-resizable, clamped to the stage.
  const clamp = (x: number, y: number, ww: number, hh: number) => {
    const p = box.current?.parentElement?.getBoundingClientRect();
    if (!p) return { x, y };
    return { x: Math.max(8, Math.min(x, p.width - ww - 8)), y: Math.max(8, Math.min(y, p.height - hh - 8)) };
  };
  useEffect(() => {
    if (pos.x >= 0 || !box.current?.parentElement) return;
    const p = box.current.parentElement.getBoundingClientRect();
    const width = Math.min(w, Math.round(p.width * 0.7));
    if (width !== w) setW(width);
    setPos(clamp(p.width - width - 16, 72, width, Math.min(400, p.height - 32)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos.x, w]);
  useEffect(() => {
    const parent = box.current?.parentElement;
    if (!parent) return;
    const ro = new ResizeObserver(() => {
      const fit = Math.max(300, Math.min(w, parent.clientWidth - 16));
      if (fit !== w) setW(fit);
      setPos((p) => (p.x < 0 ? p : clamp(p.x, p.y, fit, Math.min(400, parent.clientHeight - 32))));
    });
    ro.observe(parent);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w]);

  const drag = usePointerDrag();
  const onDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("button,[data-resize]")) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, ox = pos.x, oy = pos.y;
    drag((ev) => setPos(clamp(ox + (ev.clientX - sx), oy + (ev.clientY - sy), w, Math.min(400, (box.current?.parentElement?.clientHeight ?? 400) - 32))));
  };
  const onResize = (e: React.PointerEvent) => {
    e.preventDefault(); e.stopPropagation();
    const sx = e.clientX, ow = w;
    drag((ev) => setW(Math.max(320, Math.min(760, ow + (ev.clientX - sx)))));
  };

  return (
    <div ref={box} role="dialog" aria-label="Files in your folder" tabIndex={0} data-interactive onKeyDown={onKey}
      style={{ left: pos.x < 0 ? undefined : pos.x, top: pos.y < 0 ? 72 : pos.y, width: w, height: "min(400px, calc(100% - 32px))", right: pos.x < 0 ? 16 : undefined, opacity: pos.x < 0 ? 0 : 1 }}
      className="group absolute z-30 flex flex-col overflow-hidden rounded-xl border border-border/60 bg-background shadow-pop outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-accent">

      <div onPointerDown={onDrag} className="flex h-11 shrink-0 cursor-grab touch-none items-center gap-2 border-b border-border px-3 active:cursor-grabbing">
        <FolderOpen aria-hidden className="size-4 text-accent" />
        <span className="text-label font-medium">Files</span>
        {!!files.length && <span className="text-caption text-faint">{files.length}</span>}
        <span className="ml-auto flex items-center gap-1">
          <Tooltip label="Refresh">
            <Button size="sm" variant="ghost" icon aria-label="Refresh files" onClick={() => void refetch()}>
              <RefreshCw className={cn(isFetching && "animate-spin")} />
            </Button>
          </Tooltip>
          <Tooltip label="Close">
            <Button size="sm" variant="ghost" icon aria-label="Close files" onClick={() => set({ filesOpen: false })}><X /></Button>
          </Tooltip>
        </span>
      </div>

      {!!crumbs.length && (
        <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border px-2 py-1 text-caption">
          <button type="button" onClick={() => { setDir(""); setPick(null); }} className="shrink-0 rounded-sm px-1 py-0.5 text-muted-strong hover:bg-surface hover:text-foreground">Files</button>
          {crumbs.map((c, i) => {
            const path = crumbs.slice(0, i + 1).join("/");
            const last = i === crumbs.length - 1;
            return (
              <span key={path} className="flex shrink-0 items-center gap-0.5">
                <ChevronRight aria-hidden className="size-3 text-faint" />
                <button type="button" onClick={() => { setDir(path); setPick(null); }} aria-current={last ? "location" : undefined}
                  className={cn("rounded-sm px-1 py-0.5 hover:bg-surface", last ? "text-foreground" : "text-muted-strong hover:text-foreground")}>{c}</button>
              </span>
            );
          })}
        </div>
      )}

      {doomed && (
        <div className="flex shrink-0 items-center gap-2 border-b border-border bg-surface px-3 py-2 text-label">
          <span className="min-w-0 flex-1 truncate">Delete {doomed.name}?</span>
          <Button size="sm" variant="destructive" disabled={busy} onClick={() => void remove(doomed)}>Delete</Button>
          <Button size="sm" variant="ghost" onClick={() => setAskDelete(null)}>Cancel</Button>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {isLoading ? (
          <p className="px-3 py-4 text-label text-muted-foreground">Looking…</p>
        ) : error ? (
          <p role="alert" className="px-3 py-4 text-label text-destructive-text">Couldn't read your files.</p>
        ) : !items.length ? (
          <p className="px-3 py-4 text-label text-muted-foreground">Nothing here yet.</p>
        ) : (
          <ul role="listbox" aria-label="Files">
            {items.map((it) => it.kind === "folder" ? (
              <li key={keyOf(it)} role="option" aria-selected={keyOf(it) === pick}>
                <button type="button" onClick={() => setPick(keyOf(it))} onDoubleClick={() => enter(it)}
                  className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-label transition", keyOf(it) === pick ? "bg-accent-soft text-foreground" : "text-muted-strong hover:bg-surface hover:text-foreground")}>
                  <Folder aria-hidden className="size-3.5 shrink-0 text-accent" />
                  <span className="min-w-0 flex-1 truncate">{it.name}</span>
                  <ChevronRight aria-hidden className="size-3.5 shrink-0 text-faint" />
                </button>
              </li>
            ) : (
              <li key={keyOf(it)} role="option" aria-selected={keyOf(it) === pick}>
                <button type="button" onClick={() => setPick(keyOf(it))} onDoubleClick={() => enter(it)}
                  className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-left text-label transition", keyOf(it) === pick ? "bg-accent-soft text-foreground" : "text-muted-strong hover:bg-surface hover:text-foreground")}>
                  <FileText aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{it.file.name}</span>
                  <span className="shrink-0 text-caption tabular-nums text-faint">{fmtBytes(it.file.bytes)}</span>
                  <span className="hidden shrink-0 text-caption text-faint sm:inline">{fmtWhen(it.file.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {preview && (
        <div className="max-h-[45%] shrink-0 overflow-auto border-t border-border bg-surface p-2">
          <div className="mb-1 flex items-center gap-2 text-caption text-faint">
            <span className="min-w-0 flex-1 truncate">{preview.name}</span>
            <button type="button" onClick={() => setPreview(null)} aria-label="Close preview" className="shrink-0 hover:text-foreground"><X className="size-3.5" /></button>
          </div>
          {preview.image
            ? <img src={preview.image} alt={preview.name} className="max-w-full" />
            : <pre className="whitespace-pre-wrap break-words font-mono text-caption text-muted-strong">{preview.text}</pre>}
        </div>
      )}

      {hosted && keyPanel && (
        <div className="shrink-0 border-t border-border bg-surface px-2 py-2 text-caption">
          {newCode ? (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-1.5">
                <code className="min-w-0 flex-1 select-all break-all rounded-sm bg-background px-2 py-1 font-mono">{newCode}</code>
                <Button size="sm" variant="ghost" icon aria-label="Copy the key"
                  onClick={() => { void navigator.clipboard.writeText(newCode).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200); }); }}>
                  {copied ? <Check /> : <Copy />}
                </Button>
              </div>
              <p className="text-faint">Keep this. It reopens your files anywhere.</p>
              <Button size="sm" className="self-start" onClick={() => { setNewCode(null); setKeyPanel(false); }}>Done</Button>
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="ghost" disabled={keyBusy} onClick={() => void makeKey()}>{keyState?.saved ? "Make a new key" : "Save with a key"}</Button>
                {keyState?.saved && <Button size="sm" variant="ghost" disabled={keyBusy} onClick={() => void forgetKey()}><Trash2 /> Forget</Button>}
              </div>
              <div className="flex items-center gap-1.5">
                <Input size="sm" value={useCode} onChange={(e) => setUseCode(e.target.value)} placeholder="Paste a key"
                  aria-label="A key to reopen your files" className="min-w-0 flex-1" />
                <Button size="sm" disabled={keyBusy || !useCode.trim()} onClick={() => void useKey()}>Open</Button>
              </div>
              {keyError && <p role="alert" className="text-destructive-text">{keyError}</p>}
            </div>
          )}
        </div>
      )}

      <div className="flex shrink-0 items-center gap-1 border-t border-border px-2 py-1.5">
        <Tooltip label="Open"><Button size="sm" variant="ghost" icon aria-label="Open" disabled={!current} onClick={() => enter(current)}><Eye /></Button></Tooltip>
        <Tooltip label="Download"><Button size="sm" variant="ghost" icon aria-label="Download file" disabled={current?.kind !== "file"} onClick={() => { if (current?.kind !== "file") return; const a = document.createElement("a"); a.href = current.file.url; a.download = current.file.name; a.click(); }}><Download /></Button></Tooltip>
        <Tooltip label="Delete"><Button size="sm" variant="ghost" icon aria-label="Delete file" disabled={current?.kind !== "file"} onClick={() => current?.kind === "file" && setAskDelete(current.file.token)}><Trash2 /></Button></Tooltip>
        {hosted && <Tooltip label="A key to reopen this folder"><Button size="sm" variant="ghost" icon aria-label="Folder key" onClick={() => setKeyPanel((v) => !v)}><KeyRound /></Button></Tooltip>}
        <span className="ml-auto text-caption text-faint">↑↓ · Enter · Del · Esc</span>
      </div>

      <span data-resize onPointerDown={onResize}
        className="absolute bottom-0 right-0 size-5 cursor-nwse-resize opacity-0 grip transition group-hover:opacity-100" />
    </div>
  );
}
