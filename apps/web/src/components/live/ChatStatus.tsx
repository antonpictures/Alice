"use client";

import { linkClass } from "@/components/ui";
import { StatusDot } from "@/components/settings/common";
import { useChatReadiness } from "@/lib/live/chatReadiness";
import { cn } from "@/lib/cn";

// Whether a new call would start, said the way Flow's and Dictate's homes say
// theirs: Ready, or the one thing missing. Chat's home says it inline, under the
// dial (PhoneHome); this is the Settings > Chat line.

/** Settings > Chat's status line, where Flow and Dictate say whether they are on. */
export function ChatStatusLine({ id }: { id: string }) {
  const r = useChatReadiness();
  return (
    <p id={id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label">
      <StatusDot tone={r.gap ? "arc" : r.loading ? "muted" : "success"}>{r.gap ? `${r.tip}.` : r.loading ? "Checking…" : "Ready for a call."}</StatusDot>
      {r.gap && <button type="button" onClick={r.fix} className={cn(linkClass, "text-caption")}>{r.label}</button>}
    </p>
  );
}
