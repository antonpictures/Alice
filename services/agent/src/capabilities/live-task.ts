import type { Tool } from "./types.js";

// A task that repeats while Flow stays open: a clock's seconds hand, a progress
// bar, anything the screen keeps changing under you. Each tick is a fresh look
// and a fresh instruction, so the model sees what is there NOW instead of what
// was there when it started. It is bounded on purpose: a loop with no end is a
// stuck Flow, and the person may walk away.

const obj = (properties: Record<string, unknown>, required: string[]) =>
  ({ type: "object", properties, required, additionalProperties: false });

export const LIVE_TASK_TOOLS: Tool[] = [
  {
    name: "set_live_task",
    group: "computer",
    available: (s) => !!s.liveTask,
    description: "Keep doing something on a schedule while Flow stays open: every few seconds take a fresh look and carry out one short instruction, until stopped. For things that change with time: moving a clock's seconds hand, watching a bar fill, keeping a score up to date.",
    parameters: obj({
      every_seconds: { type: "number", description: "How often to look and act, 1-60 (default 2)" },
      instruction: { type: "string", description: "One short thing to do each time, written to yourself: 'look at the clock and move the seconds hand to the right place'" },
      minutes: { type: "number", description: "How long to keep it up, 1-10 (default 5)" },
    }, ["instruction"]),
    promptGuidelines: [
      "`set_live_task` is for what changes while you watch, not for finishing a job: a task that ends after its steps is a normal run, not a live task.",
      "Each tick starts from a fresh screenshot. Do the one instruction, briefly, and do not narrate every tick.",
      "Stop it with `stop_live_task` as soon as they ask, or once the thing it follows has finished.",
    ],
    async execute(args: { every_seconds?: number; instruction: string; minutes?: number }, ctx) {
      const instruction = String(args.instruction ?? "").trim().slice(0, 400);
      if (!instruction) return { content: [{ type: "text", text: "A live task needs an instruction." }], details: null };
      const everyMs = Math.round(Math.min(60, Math.max(1, Number(args.every_seconds) || 2)) * 1000);
      const minutes = Math.min(10, Math.max(1, Number(args.minutes) || 5));
      const out = ctx.liveTask?.start({ everyMs, instruction, minutes }) ?? "This session cannot keep a live task running.";
      return { content: [{ type: "text", text: out }], details: { everyMs, minutes } };
    },
  },
  {
    name: "stop_live_task",
    group: "computer",
    available: (s) => !!s.liveTask,
    description: "Stop the task set by set_live_task. Do this the moment they ask, or when the thing it was following is done.",
    parameters: obj({}, []),
    async execute(_args, ctx) {
      const out = ctx.liveTask?.stop() ?? "There is no live task here.";
      return { content: [{ type: "text", text: out }], details: null };
    },
  },
];
