// What kind of move the owner's words are, decided in code before the brain
// answers. Humans classify the coming action within a few hundred ms
// (repair, bid, question) and answer *that*; a small model left to itself
// answers the screen instead. Conservative on purpose: only strong cues
// classify, everything else is a plain statement.

export type SpeechAct = "repair" | "bid" | "scene" | "visual_question" | "question" | "statement";

const REPAIR_OPENER = /^(no|nope|not that|that's not|that'?s not|i mean|i meant|i said|i'?m asking|i am asking|stop|wait|hold on)\b/i;
const REPAIR_ANYWHERE = /\b(i mean|i meant|i said|not what i|that'?s not what|i'?m asking (?:you|about)|i am asking (?:you|about)|make a correction|correction|wrong name|her name is|his name is)\b/i;
/** The owner says a description put the webcam and the screen in each other's
 *  places ("you mixed me and her"). That is a repair about the view itself,
 *  and the runner must remember it for the rest of the call. */
const VIEW_CORRECTION = /\b(?:you mixed|mixing up|mixed up)\b[^.!?]{0,50}\b(?:me|her|him|us|them|camera|screen)\b|\bthat'?s (?:a |the )?(?:screen(?: share)?|picture|photo|image)[^.!?]{0,40}\bnot (?:me|the camera|on camera)\b|\b(?:that|she|he|the woman|the person) is not (?:me|in the camera|on camera)\b|\bwrong (?:picture|image|source|person)\b|\bnot (?:the )?camera, (?:the )?screen\b/i;
// The owner saying what he is NOT: "no im not wearing glasses". A small vision
// model's own wrong claim stays in the history and gets re-read as fact, so the
// denial has to ride later turns like any other view correction.
const APPEARANCE_CORRECTION = /\bi(?:\s*m| am) not wearing\b|\bi don'?t (?:wear|have)\b[^.!?]{0,40}\b(?:glasses|goggles|sunglasses|hat|beard|watch|earbuds|headphones|makeup|mask)\b|\bi(?:\s*m| am) not (?:a )?(?:man|woman|person)\b|\bno,? (?:my )?(?:glasses|goggles|sunglasses|hat|beard|mask)\b|\bmy (?:glasses|goggles|sunglasses|hat|beard|mask) (?:are|is) (?:not|off)\b/i;
export const isViewCorrection = (text: string): boolean => VIEW_CORRECTION.test(text.trim()) || APPEARANCE_CORRECTION.test(text.trim());
const QUESTION_START = /^(what|why|how|when|where|who|whose|which|can|could|would|will|should|do|does|did|is|are|am|was|were|have|has)\b/i;
const VISUAL = /\b(see|seeing|look|looking|camera|screen|view|picture|photo|image|showing|describe|read|there|this|that|in front|post|account|handle|brand)\b/i;
const BID_CUE = /\b(love|like|feel|feeling|wow|beautiful|gorgeous|stunning|amazing|hard|yeah|yes|oh|ah|mhm|uh|god|perfect|sexy|hot)\b/i;
/** A first-person declaration of feeling or rhythm ("I feel amazing… I'm
 *  stroking hard, taking a break, then stroking again", "I don't dare to
 *  say…"): longer than a bid, and the answer is to stay in the scene with
 *  him — one plain sentence — not to summarize him from outside it. */
const SCENE_DECLARATION = /\b(?:i (?:feel|felt)|i'?m feeling|i don'?t dare to say|i(?:'?m| am)\s+(?:stroking|pacing|dancing|shaking|bouncing|rocking|moaning|breathing|edging|jerking|wanking|masturbating)\b|stroking (?:hard|slow|fast|again)\b|taking a break (?:and|then)\b|(?:i am|i'm|my)\b[^.]{0,40}\b(?:moaning|aroused|turned on)\b)\b/i;
/** Tempo words in a scene declaration: the rhythm he stated, to mirror. */
const RHYTHM = /\b(?:again|break|pause|pausing|slow\w*|steady|pace|pacing|stroking|rocking)\b/i;
/** Does this turn state a rhythm to pace with? */
export const rhythmCue = (text: string): boolean => RHYTHM.test(text);

export function classifySpeechAct(text: string, _prevAssistantText = ""): SpeechAct {
  const t = text.trim();
  if (!t) return "statement";
  const words = t.split(/\s+/).filter(Boolean);
  const question = /\?\s*$/.test(t) || QUESTION_START.test(t);
  if (isViewCorrection(t) || REPAIR_ANYWHERE.test(t)) return "repair";
  if (REPAIR_OPENER.test(t) && (words.length >= 2 || /\b(stop|wait)\b/i.test(t))) return "repair";
  if (question && VISUAL.test(t)) return "visual_question";
  if (question) return "question";
  if (SCENE_DECLARATION.test(t)) return "scene";
  if (words.length <= 6 && BID_CUE.test(t)) return "bid";
  return "statement";
}
