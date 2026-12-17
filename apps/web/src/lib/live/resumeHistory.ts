import type { HistoryChat } from "@companion/shared";
import { featureUsed } from "@/lib/featureUse";
import { useUi } from "@/lib/uiStore";
import { useLiveStore } from "./liveStore";
import { setConversationBind, setConversationFolder, setConversationResume } from "./useLiveSession";
import type { AgentId } from "./liveClient";

// Opening a conversation, from the History drawer or Chat's home: reopen an
// Imperial Daily chat, or make a fresh one that loads the agent's own CLI session.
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

/** Resume `c` and dial at once: the stage starts the call itself unless something
 *  needs the person first (a key, a sign-in, a refused mic) — then the lobby
 *  opens and says which. The one opener for every surface that resumes a call
 *  (Chat's home, the History drawer), so none of them can drift into merely
 *  opening the stage and leaving the person to press Start. */
export function dialHistoryChat(c: HistoryChat, cwd: string): string {
  // Resuming mid-call switches conversations, which ends the call via the
  // keyed dock's teardown — hang up explicitly first so the dial below
  // can't race the old call still reading active (see ThreadPill).
  useLiveStore.getState().hangUp?.();
  const chatId = resumeHistoryChat(c, cwd);
  useUi.getState().setAutoStart(true);
  useUi.getState().setLiveOpen(true);
  return chatId;
}
