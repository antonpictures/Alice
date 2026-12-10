"use client";

import { PhoneOff } from "lucide-react";
import { Button, Tooltip } from "@/components/ui";
import { isMac } from "@/lib/platform";

// The red hang-up: one click ends the call. No confirmation step; ⌘E does the
// same from the keyboard, so a stray click is undone by starting again anyway.
export function EndCallButton({ onEnd }: { onEnd: () => void }) {
  return (
    <Tooltip label="End call" keys={isMac ? "⌘E" : "Ctrl+E"}>
      <Button variant="destructive" icon size="lg" onClick={onEnd} aria-label="End call"
        className="w-14 [&_svg]:transition-transform [&_svg]:duration-spring [&_svg]:ease-spring enabled:hover:[&_svg]:-rotate-12">
        <PhoneOff />
      </Button>
    </Tooltip>
  );
}
