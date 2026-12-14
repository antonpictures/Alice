"use client";

import { useQuery } from "@tanstack/react-query";
import { MessagesSquare } from "lucide-react";
import { api } from "@/lib/api";
import { chatOnScreen, useUi } from "@/lib/uiStore";
import { setConversationBind } from "@/lib/live/useLiveSession";
import type { AgentId } from "@/lib/live/liveClient";
import { useDefaultAgent } from "@/components/settings/WhoAnswers";
import { Button, Tooltip, pill } from "@/components/ui";
import { cn } from "@/lib/cn";
import type { HistoryChat } from "@companion/shared";

// The conversation you are in, always on screen. Opens History; + starts a
// fresh thread. A new thread has no history row until it has said something,
// and its name is set from your first message.

const titleOf = (chats: { chats: HistoryChat[] }[], id: string): string | null => {
  for (const ws of chats) for (const c of ws.chats) if (c.id === id) return c.title || null;
  return null;
};

export function ThreadPill({ className }: { className?: string }) {
  const activeChatId = useUi((s) => s.activeChatId);
  const onScreen = useUi(chatOnScreen);
  const toggleHistory = useUi((s) => s.toggleHistory);
  const defaultAgent = useDefaultAgent();
  const { data: workspaces = [] } = useQuery({
    queryKey: ["history", "v2", "pill", onScreen],
    queryFn: () => api.history(onScreen),
    refetchInterval: 5_000,
    staleTime: 0,
  });
  const title = titleOf(workspaces, activeChatId) ?? "New conversation";

  const newChat = () => {
    const ui = useUi.getState();
    ui.newConversation();
    setConversationBind(ui.activeChatId, (defaultAgent ?? null) as AgentId | null);
    // A new call dials straight in; changing the conversation also ends any
    // call that was running (the dock is keyed by chat).
    ui.setAutoStart(true);
    ui.setLiveOpen(true);
  };

  return (
    <span className={cn("flex min-w-0 items-center gap-1", className)}>
      <Tooltip label={title} truncated>
        <button type="button" onClick={toggleHistory} aria-label={`Conversation: ${title}. Open conversations`}
          className={cn(pill, "min-w-0 max-w-[18rem] truncate font-medium hover:text-foreground")}>
          <MessagesSquare aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate">{title}</span>
        </button>
      </Tooltip>
      <Tooltip label="New call">
        <Button variant="call" size="sm" onClick={newChat} aria-label="New call">New Call</Button>
      </Tooltip>
    </span>
  );
}
