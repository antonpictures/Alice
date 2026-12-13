import type { HistoryChat } from "@companion/shared";
import { featureUsed } from "@/lib/featureUse";
import { useUi } from "@/lib/uiStore";
import { setConversationBind, setConversationFolder, setConversationResume } from "./useLiveSession";
import type { AgentId } from "./liveClient";

// Opening a conversation, from the History drawer or Chat's home: reopen an
// OpenLive chat, or make a fresh one that loads the agent's own CLI session.
// Both surfaces land in the same place — agent and folder set on the chat — so
// the stage shows the right setup and pre-connects the agent either way.

/** Point the app at `c` and return the chat id now on screen. */
export function resumeHistoryChat(c: HistoryChat, cwd: string): string {
  let chatId = c.id;
  featureUsed(c.source === "external" ? "n_history_resume_cli_session" : "n_history_resume");
  if (c.source === "external") {
    useUi.getState().newConversation();
    chatId = useUi.getState().activeChatId;
    setConversationResume(chatId, c.resumeSessionId ?? c.id);
  } else {
    useUi.getState().resumeChat(chatId);
  }
  setConversationBind(chatId, (c.agentId ?? null) as AgentId | null);
  if (cwd) setConversationFolder(chatId, cwd);
  return chatId;
}
