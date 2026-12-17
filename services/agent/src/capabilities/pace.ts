import type { Tool } from "./types.js";

// Speed as something the person can say out loud. The settle time after an
// action is the one knob Flow owns: the model's own thinking is the provider's.
// Session-scoped on purpose: "go faster" is about this run, not a setting they
// meant to keep for next week.

const obj = (properties: Record<string, unknown>, required: string[]) =>
  ({ type: "object", properties, required, additionalProperties: false });

export const PACE_TOOLS: Tool<{ mode: "default" | "fastest" }, { mode: string }>[] = [{
  name: "set_speed",
  group: "computer",
  available: (s) => !!s.pace,
  description: "Change how fast actions settle on this machine: \"fastest\" to move as quickly as possible, \"default\" for the careful pace that lets a page finish painting.",
  parameters: obj({ mode: { type: "string", enum: ["default", "fastest"], description: "The pace to run at from now on" } }, ["mode"]),
  promptGuidelines: ["When they say go faster, go as fast as you can, speed it up, or anything like it, call `set_speed` once with \"fastest\" and keep working. Go back to \"default\" only when they ask for a slower or more careful pace."],
  async execute(args, ctx) {
    const mode = args.mode === "fastest" ? "fastest" : "default";
    if (!ctx.pace) return { content: [{ type: "text", text: "This session has no speed to set." }], details: { mode: "default" } };
    ctx.pace.set(mode);
    return {
      content: [{ type: "text", text: mode === "fastest" ? "Going as fast as I can now." : "Back to the careful pace." }],
      details: { mode },
    };
  },
}];
