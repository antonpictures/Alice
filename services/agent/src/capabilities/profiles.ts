import type { LanguageCode } from "@companion/shared";
import { buildCompactLivePrompt, buildLivePrompt, withLanguage } from "../prompt.js";
import { buildFlowPrompt } from "../flow/prompt.js";
import { askEach, consentApprove, type ConsentOpts } from "./approval.js";
import type { Ordering } from "./registry.js";
import type { Approve, Tool } from "./types.js";

/**
 * How a mode uses the one tool set. A profile never takes a tool away: what a
 * session can run is decided by what it can reach.
 *
 * Chat talks it through: a spoken answer and a thread, short turns, history and
 * a workspace for context, and a question before each action that changes
 * something. Flow does it in place: it types where the user is or acts on the
 * screen, runs long, reads the app in front for context, and took its one
 * permission up front.
 */
export interface Profile<Host> extends Ordering {
  readonly name: "chat" | "flow";
  /** The API brain's system prompt. Each available tool adds its own lines. */
  prompt(tools: readonly Tool[], lang?: LanguageCode, workspace?: string | null, owner?: string): string;
  /** The same prompt compressed for a window too small to carry the full one
   *  plus the tool schemas. Optional: a profile without it falls back to the
   *  full prompt. */
  compactPrompt?(tools: readonly Tool[], lang?: LanguageCode, workspace?: string | null, owner?: string): string;
  /** The approval policy, built on what the session asks the user with. */
  approval(host: Host): Approve;
}

/** Asks the user a yes or no question; resolves true for a yes. */
export type Ask = (question: string, signal: AbortSignal) => Promise<boolean>;

/** The live voice turn's core tool set: kept when the loaded window cannot
 *  carry every schema (a local model at 8192 ctx). `delegate` first — it is
 *  how a blind-to-the-web brain searches without owning the web tools. */
export const CORE_LIVE_TOOL_NAMES = ["delegate", "look", "open_url", "remember", "forget", "update_todos", "screenshot"] as const;

export const CHAT: Profile<Ask> = {
  name: "chat",
  order: ["delegate", "update_todos", "remember", "forget", "publish_file", "make_document", "look", "clipboard_read", "clipboard_write", "open_url", "list_dir", "read_file", "write_file", "edit_file", "delete_path", "move_path", "make_dir", "run_command", "run_shell", "skill_list", "skill_read", "skill_match", "skill_resource"],
  prompt: (tools, lang, workspace, owner) => withLanguage(buildLivePrompt(tools, workspace, owner), lang),
  compactPrompt: (_tools, lang, workspace, owner) => withLanguage(buildCompactLivePrompt(workspace, owner), lang),
  approval: askEach,
};

export const FLOW: Profile<ConsentOpts> = {
  name: "flow",
  order: ["insert_text", "read_selection", "clipboard_read", "clipboard_write", "get_context", "set_dictation"],
  prompt: (tools, lang) => buildFlowPrompt({ tools, lang }),
  approval: consentApprove,
};
