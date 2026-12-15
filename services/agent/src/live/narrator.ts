import type { Emit } from "../capabilities/types.js";
import type { SseEvent } from "@companion/shared";

// Spoken progress for a voice turn — kept CLEAN and agent-agnostic. Two pieces:
//
//   1. wrapEmitWithNarration — long tool runs are dead air in a voice call, so this
//      voices ONE short status line ("Still reading through the files.", "Step 2 of
//      4 — …") when a tool has run a while and nothing else is being said. It rides
//      the out-of-band `say` channel: the client VOICES it but never writes it to the
//      transcript, and it NEVER speaks a raw tool title / shell command (the old bug).
//
//   2. createCommentaryGate — an agent narrates its work as ordinary reply text
//      ("I'm checking the Snake logic now") on the same channel as its final answer.
//      This gate speaks the opening line and the FINAL answer, and reroutes the
//      mid-work commentary between tool calls to the (unspoken) reasoning channel —
//      so speech is just what's intended, for every agent, not a play-by-play.
//
// Guards on the status line: fires 1.5s into a tool call, only if no reply text has
// streamed since that tool started, at most 4 lines a turn, at least 8s apart, never
// after abort.

const ARM_MS = 1500;
const MIN_GAP_MS = 8000;
const MAX_LINES = 4;

// ACP tool-call kind → a clean, spoken status line. Mirrors the client's KIND_META
// verbs but phrased as a standalone "still working" cue. Never the raw command.
const KIND_LINE: Record<string, string> = {
  read: "Still reading through the files.",
  edit: "Making some changes.",
  delete: "Cleaning a few files up.",
  move: "Moving some files around.",
  search: "Still searching.",
  execute: "Running a command.",
  think: "Still thinking it through.",
  fetch: "Looking that up.",
  other: "Still working on it.",
};

/** Narration is ON unless the user explicitly turned it off ("0"). The legacy
 *  values ("" = never touched, "1" = explicitly on) both mean enabled. */
export const narrationEnabled = (v: string | undefined | null): boolean => v !== "0";

export function wrapEmitWithNarration(emit: Emit, signal: AbortSignal): Emit {
  let todos: { text: string; done: boolean }[] = [];
  let textSinceToolStart = false;
  let lastLineAt = 0;
  let lines = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const line = (kind?: string): string => {
    // A live plan reads best as "where are we" — speak the next open step.
    const undone = todos.findIndex((t) => !t.done);
    if (undone >= 0) return `Step ${undone + 1} of ${todos.length} — ${todos[undone]!.text.replace(/\.$/, "")}.`;
    return KIND_LINE[kind ?? "other"] ?? "Still working on it.";
  };

  return async (e) => {
    if (e.type === "text_delta") { textSinceToolStart = true; clearTimeout(timer); }
    if (e.type === "todos") todos = e.items;
    // Legacy tool_start (built-in brain) and rich acp_tool_call both arm the timer.
    if (e.type === "tool_start" || e.type === "acp_tool_call") {
      textSinceToolStart = false;
      clearTimeout(timer);
      const kind = e.type === "acp_tool_call" ? e.call.kind : undefined;
      timer = setTimeout(() => {
        if (signal.aborted || textSinceToolStart || lines >= MAX_LINES || Date.now() - lastLineAt < MIN_GAP_MS) return;
        lines++; lastLineAt = Date.now();
        // `say`: voiced out-of-band by the client, NEVER folded into the reply.
        void emit({ type: "say", text: line(kind) });
      }, ARM_MS);
      if (typeof timer.unref === "function") timer.unref();
    }
    await emit(e);
  };
}

/** How planning narration opens, for an agent that writes its reasoning as
 *  ordinary reply text ("The user says "bring Carlton on" — likely a
 *  character…"). Deliberately narrow: a natural opening line ("Let me take a
 *  look", "Here's what I found") must still be spoken. */
const PLANNING_OPEN: readonly RegExp[] = [
  /^(?:the user|the owner)\b[^.!?\n]{0,60}\b(?:says|asks|wants|said|is asking|is reinforcing|has|just)\b/i,
  /^(?:okay|ok|alright|hmm|well)?[,.!]?\s*(?:i see that|i need to|i should (?:check|look|analy[sz]e)|let me (?:search|check) for the tool)/i,
  /^(?:considering|following instructions|being clear|thinking process|thought process|analy[sz]e the request|determine (?:context|the output|the response)|execution plan|initial draft|self[-\s]correction|final check)\b/i,
];

/** The opening is planning, not speech. Pure, so it is unit-tested. */
export const opensAsPlanning = (head: string): boolean => {
  const t = head.trimStart().replace(/^[*_#>\s]+/, "");
  return PLANNING_OPEN.some((re) => re.test(t));
};

/** Drop paragraphs that repeat word for word (an agent printing the same
 *  stretch twice). Only an exact repeat is removed, so real repetition
 *  survives. */
export function dedupeParagraphs(text: string): string {
  const paras = text.split(/\n\s*\n/);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of paras) {
    const key = p.trim();
    if (!key) { out.push(p); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out.join("\n\n");
}

/** The commentary gate. Speech should be the opening line + the final answer only —
 *  not the running play-by-play. So: before the first tool of the turn, reply text is
 *  spoken as it streams (a natural "let me take a look"); after the first tool, reply
 *  text is BUFFERED — each stretch that's followed by another tool is flushed to the
 *  (unspoken) reasoning channel as mid-work commentary, and whatever remains at the
 *  end (`flush()`) is the final answer, spoken. Agent-agnostic: it only reshapes the
 *  text stream, so it works the same for every coding agent and the built-in brain.
 *
 *  The opening line is HELD until it can be classified: an agent's first paragraph
 *  is often its plan ("The user says… Let me search for the tool"), which belongs in
 *  the reasoning channel, never in the reply. Everything before the first tool then
 *  follows that verdict.
 *
 *  `flush()` is called by the session after the agent's turn resolves (a normal ACP
 *  turn's `done` is sent out-of-band, so the gate can't rely on seeing it). It no-ops
 *  after abort, so a barged-in turn never voices a stale buffered answer. */
export function createCommentaryGate(inner: Emit, signal: AbortSignal): { emit: Emit; flush: () => Promise<void> } {
  let sawTool = false;
  let buf = "";
  /** A planning-classified opening held back instead of dropped: if the turn
   *  never calls a tool, it WAS the whole reply (Kiro answering conversationally
   *  with "I need to…" — silently swallowed before this buffer existed). A tool
   *  arriving discards it as pre-tool narration, as before. */
  let planBuf = "";
  /** The unclassified opening, held until it is long enough to judge. */
  let head = "";
  let opening: "unknown" | "speech" | "planning" = "unknown";
  const flushBufAs = async (type: "reasoning_delta" | "text_delta") => {
    const text = type === "text_delta" ? dedupeParagraphs(buf) : buf;
    buf = "";
    if (text.trim() && !signal.aborted) await inner({ type, text } as SseEvent);
  };
  /** Decide the opening once; "hold" while it is still too short to tell. */
  const judge = (force = false): "hold" | "speech" | "planning" => {
    if (opening !== "unknown") return opening;
    if (opensAsPlanning(head)) return "planning";
    // A planning opener is short ("The user says"), so hold the first few
    // words rather than speaking them and rewriting the reply afterwards.
    if (!force && head.trim().length < 24 && !/[.!?\n]/.test(head)) return "hold";
    return "speech";
  };
  const releaseHead = async () => {
    const verdict = judge(true);
    const text = head;
    head = "";
    if (verdict === "hold" || !text) return;
    opening = verdict;
    if (verdict === "planning") { planBuf += text; return; } // held, not dropped — see planBuf
    await inner({ type: "text_delta", text } as SseEvent);
  };
  return {
    emit: async (e) => {
      if (e.type === "text_delta") {
        if (sawTool) { buf += e.text; return; }          // mid/late reply — hold until classified
        if (opening === "planning") { if (!sawTool) planBuf += e.text; return; } // held — see planBuf
        if (opening === "speech") return void (await inner(e));
        head += e.text;
        const verdict = judge();
        if (verdict === "hold") return;
        opening = verdict;
        const held = head;
        head = "";
        if (verdict === "planning") { planBuf += held; return; } // held — see planBuf
        return void (await inner({ ...e, text: held } as SseEvent));
      }
      if (e.type === "tool_start" || e.type === "acp_tool_call") {
        await releaseHead();                             // text before this tool was commentary
        await flushBufAs("reasoning_delta");
        planBuf = "";                                    // pre-tool plan narration: unspoken, by design
        sawTool = true;
      }
      await inner(e);
    },
    flush: async () => {
      await releaseHead();
      // No tool ever arrived: the held planning opening was the whole reply
      // (a conversational turn the classifier took for a plan) — voice it
      // as the answer instead of leaving the turn silent.
      if (!sawTool && planBuf.trim()) {
        const text = dedupeParagraphs(planBuf);
        planBuf = "";
        if (!signal.aborted) await inner({ type: "text_delta", text } as SseEvent);
      }
      await flushBufAs("text_delta"); // whatever's left after the last tool = the answer
    },
  };
}
