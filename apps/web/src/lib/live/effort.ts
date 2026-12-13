/** The steer on every reasoning/effort control. This is a SPOKEN call: thinking
 *  tokens are dead air before the first word, so the lowest setting the model
 *  supports is the right default and deeper effort is the exception. */
export const THINK_HINT = "Lower answers faster";

/** One name per effort level, wherever effort is offered: live voice, Settings
 *  and Flow's brain. "auto" is whatever the lowest level the model supports
 *  is, which is why it reads as "Lowest" rather than as a setting of its own. */
const EFFORT_NAMES: Record<string, string> = {
  auto: "Lowest", low: "Low", medium: "Medium", high: "High", xhigh: "Very high", max: "Maximum",
};
export const effortName = (effort: string): string =>
  EFFORT_NAMES[effort] ?? (effort ? effort[0]!.toUpperCase() + effort.slice(1) : "");
