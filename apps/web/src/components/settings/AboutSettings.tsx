"use client";

import { useQuery } from "@tanstack/react-query";
import { FolderOpen, Trash2 } from "lucide-react";
import { OpenLiveMark } from "@/components/OpenLiveMark";
import { bridge, isDesktop } from "@/lib/platform";
import { toast } from "@/lib/toast";
import { useAppVersion } from "@/lib/useAppVersion";
import { cn } from "@/lib/cn";
import { Section } from "./Section";
import { card, OneLine } from "./common";
import { Button, ListGroup, ListRow } from "@/components/ui";

// lucide-react 1.0 dropped its brand icons; each link row brings its own mark.

export function AboutSettings() {
  const version = useAppVersion();
  return (
    <div className="flex flex-col gap-7">
      <div className={cn(card, "flex-row items-center gap-3 p-card-x")}>
        <OpenLiveMark size={34} />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="break-words text-body font-semibold text-foreground">Alice {version && <span className="font-normal text-muted-foreground">v{version}</span>}</p>
          <OneLine text="The superintelligence you can call. Built by SIFTA." className="text-label text-muted-foreground" />
        </div>
      </div>

      <YourData />
    </div>
  );
}

/** Where everything Imperial Daily keeps lives, and the way to start over. */
function YourData() {
  const home = useQuery({ queryKey: ["openlive-home"], queryFn: async () => {
    const r = await fetch("/api/home", { cache: "no-store" });
    if (!r.ok) throw new Error("Couldn't read the folder.");
    return ((await r.json()) as { home: string }).home;
  }, staleTime: Infinity });
  return (
    <Section id="set-about-data" title="Your data" desc="Install the Desktop app to get the Chats, memory, settings, skills and logs, all on your machine.">
      <ListGroup>
        <ListRow label="Imperial Daily folder" detail={home.error ? home.error.message : <span className="break-all font-mono">{home.data ?? "\u2026"}</span>}>
          {isDesktop && bridge && (
            <Button size="sm" onClick={() => void bridge?.("open_home").then((r) => { if (r !== "Opened.") toast(r); })}>
              <FolderOpen aria-hidden /> Open folder
            </Button>
          )}
        </ListRow>
        <ListRow label="Reset local data" detail={resetData ? "Erase everything here and start fresh" : "The desktop app does this: it stops Imperial Daily first. Here, stop it and empty the folder"}>
          <Button size="sm" variant="destructive" disabled={!resetData} onClick={() => void resetData?.().then((r) => { if (r?.error) toast(r.error); })}>
            <Trash2 aria-hidden /> Reset local data&hellip;
          </Button>
        </ListRow>
      </ListGroup>
    </Section>
  );
}

/** Desktop only: main asks in a native dialog, then erases the folder and this app's
 *  browser storage and restarts. Resolves only when it does not go ahead. */
const resetData = typeof window !== "undefined"
  ? (window as unknown as { openlive?: { resetData?: () => Promise<{ error?: string; cancelled?: boolean }> } }).openlive?.resetData
  : undefined;
