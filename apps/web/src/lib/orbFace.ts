// The orb's face: eyes, brows and a mouth drawn inside the glass, riding the
// voice bands the wave already reads. Pure geometry in two halves — a pose
// driver (state in, expression out, no canvas) and a draw function (pose onto
// a 2D context) — so the face is testable without a browser and the WebGL
// shader is never touched.
//
// The mouth follows the bands, not phonemes: low-band energy opens the jaw,
// high-band energy spreads the lips, and a high-dominant moment (a hiss) is
// clamped shut so the orb never screams "AH" at an "sss". Smoothing is
// asymmetric like the wave's own bands: fast attack so closures land, slow
// release so vowels do not snap. Mood drives the upper face at full weight
// and the mouth's smile is attenuated while speaking, so a grin never fights
// the shape the voice needs. The eyes keep a conversation rhythm: on the
// listener while her turn is coming, averted to alternating sides while she
// speaks with a brief glance back every few seconds, and back on the
// listener as her turn ends. Around the features, dashed energy threads
// travel in rings — the orb's wave gathers at the eyes and mouth — brightening
// and hurrying with the voice.

import type { WaveOrbMood, WaveOrbState } from "./waveOrb";

/** Ball diameter (CSS px) at and above which an orb grows a face. Below it the
 *  brand marks stay plain glass: at 26 px a face is mush. */
export const ORB_FACE_MIN_SIZE = 80;

export interface FacePose {
  /** Eye openness before the blink, ~0.45 (tired) to ~1.1 (wide). */
  lidOpen: number;
  /** 0 = open, 1 = shut this frame. */
  blink: number;
  /** -1 lowered (serious) to 1 raised (curious). */
  browRaise: number;
  /** Inner brow ends down, 0..1: the serious slant. */
  browTilt: number;
  /** -1 frown to 1 grin. Already attenuated while the mouth is speaking. */
  smile: number;
  /** Jaw aperture, 0 closed to 1 wide open. */
  mouthOpen: number;
  /** Mouth width multiplier around 1: spread lips widen, round lips narrow. */
  mouthWidth: number;
  /** Pupil wander, -1..1 each axis (y up is negative). */
  gazeX: number;
  gazeY: number;
  /** Micro-nod, -1..1: the whole face dips as the orb "listens". */
  nod: number;
  /** Smoothed voice energy, 0..1: how alive the thread rings around the face are. */
  energy: number;
  /** Travel phase for those rings, in seconds of flow; runs faster while speaking. */
  flow: number;
  /** Reduced motion or a still draw: no travelling threads, no blink, no nod. */
  still: boolean;
}

export interface FaceInput {
  dt: number;
  low: number;
  mid: number;
  high: number;
  all: number;
  state: WaveOrbState;
  mood: WaveOrbMood | null;
  reduced: boolean;
}

export interface FaceDriver {
  pose(input: FaceInput): FacePose;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** One exponential step toward a target: `attack` tau closing in, `release` tau letting go. */
const spring = (cur: number, target: number, dt: number, attack: number, release: number) =>
  cur + (target - cur) * (1 - Math.exp(-dt / (target > cur ? attack : release)));

const NEUTRAL = { lid: 0.92, brow: 0, tilt: 0, smile: 0.14 };
const MOOD_FACE: Record<WaveOrbMood, typeof NEUTRAL> = {
  warm: { lid: 0.92, brow: 0.18, tilt: 0.05, smile: 0.45 },
  playful: { lid: 0.98, brow: 0.3, tilt: 0.2, smile: 0.65 },
  serious: { lid: 0.85, brow: -0.35, tilt: 0.6, smile: -0.05 },
  curious: { lid: 1.05, brow: 0.65, tilt: 0, smile: 0.18 },
  tired: { lid: 0.45, brow: -0.08, tilt: 0.1, smile: -0.12 },
  excited: { lid: 1.08, brow: 0.45, tilt: 0, smile: 0.75 },
};

/** A face that blinks, wanders, listens and talks. `rng` is injectable so tests are deterministic. */
export function createFaceDriver(rng: () => number = Math.random): FaceDriver {
  let clock = 0;
  let lid = NEUTRAL.lid, brow = 0, tilt = 0, smile = NEUTRAL.smile;
  let mouthOpen = 0, mouthWidth = 1;
  let gazeX = 0, gazeY = 0, gazeTX = 0, gazeTY = 0, gazeUntil = 0;
  // Eye-contact cycle while speaking: avert to one side per utterance, glance
  // back every few seconds, and return to the listener at the turn's end.
  let prevState = "", speakClock = 0, avertSide = -1, utterances = 0;
  let energy = 0, flow = 0;
  let nextBlink = 1.2 + rng() * 2, blinkStart = -1;
  const BLINK_DUR = 0.22;

  const wander = () => {
    gazeTX = (rng() * 2 - 1) * 0.55;
    gazeTY = (rng() * 2 - 1) * 0.35;
    gazeUntil = clock + 2.5 + rng() * 2;
  };

  return {
    pose({ dt, low, mid, high, all, state, mood, reduced }: FaceInput): FacePose {
      clock += dt;
      const m = mood ? MOOD_FACE[mood] : NEUTRAL;
      const listening = state === "listening" || state === "dictateListening";
      const speaking = state === "speaking" || state === "dictateProcessing";

      // Mouth from the bands. Silence (or a state that never sends bands) closes
      // it; a high-dominant hiss clamps the jaw so loud fricatives do not gape.
      // The agent's own voice gets extra travel (QA: when SHE speaks the mouth
      // must move more; the user's mic side already reads well at unity), and a
      // backchannel "hmm" — low band humming, highs quiet — parts the lips a
      // little and purses them instead of sitting perfectly still.
      const voice = clamp01(all);
      const speakGain = speaking ? 1.45 : 1;
      let openTarget = reduced || voice < 0.03 ? 0 : clamp01((low * 1.1 + mid * 0.35 + all * 0.2) * speakGain);
      if (high > 0.18 && high > low * 1.7) openTarget = Math.min(openTarget, 0.16);
      const hum = speaking && voice >= 0.03 && low > 0.12 && high <= 0.12;
      if (hum) openTarget = Math.max(openTarget, 0.3);
      mouthOpen = reduced ? 0 : spring(mouthOpen, openTarget, dt, 0.045, 0.12);
      let widthTarget = clamp(1 + high * 0.55 - low * 0.18, 0.55, 1.55);
      if (hum) widthTarget = Math.min(widthTarget, 0.78);
      mouthWidth = reduced ? 1 : spring(mouthWidth, widthTarget, dt, 0.08, 0.08);

      // Upper face takes the mood in full; the smile gives way while speaking.
      const smileTarget = m.smile * (1 - 0.7 * mouthOpen) * (state === "thinking" ? 0.3 : 1);
      const tau = (v: number, t: number, k: number) => v + (t - v) * (1 - Math.exp(-dt / k));
      lid = tau(lid, m.lid * (state === "off" ? 0.35 : 1), 0.3);
      brow = tau(brow, m.brow + (state === "thinking" ? 0.25 : 0), 0.3);
      tilt = tau(tilt, m.tilt, 0.3);
      smile = tau(smile, state === "error" ? -0.4 : smileTarget, 0.3);

      // Blink on a jittered schedule; reduced motion keeps the eyes still.
      let blink = 0;
      if (!reduced) {
        if (blinkStart < 0 && clock >= nextBlink) blinkStart = clock;
        if (blinkStart >= 0) {
          const p = (clock - blinkStart) / BLINK_DUR;
          if (p >= 1) { blinkStart = -1; nextBlink = clock + 2.4 + rng() * 2.8; }
          else blink = Math.sin(Math.PI * p);
        }
      }

      // Gaze: thinking looks up and away, listening looks at you, the rest wander.
      // While SHE speaks the eyes avert to one side (alternating per utterance)
      // with a brief glance back every ~3.2 s — the eye-contact rhythm Nuance
      // uses for turn-taking — and land back on the listener as the turn ends.
      if (speaking && prevState !== state) { speakClock = 0; avertSide = utterances++ % 2 === 0 ? -1 : 1; }
      if (speaking) speakClock += dt;
      prevState = state;
      if (reduced) { gazeTX = 0; gazeTY = 0; }
      else if (state === "thinking") { gazeTX = -0.45; gazeTY = -0.5; }
      else if (speaking) {
        const phase = speakClock % 3.2;
        if (phase >= 2.2 && phase < 2.9) { gazeTX = 0; gazeTY = 0.1; }
        else { gazeTX = avertSide * 0.55; gazeTY = 0.35; }
      }
      else if (listening) { gazeTX = 0; gazeTY = 0.15; }
      else if (clock >= gazeUntil) wander();
      gazeX = tau(gazeX, gazeTX, 0.45);
      gazeY = tau(gazeY, gazeTY, 0.45);

      const nod = reduced ? 0 : listening ? 0.04 * Math.sin(clock * 0.9)
        : speaking && voice < 0.03 ? 0.03 * Math.sin(clock * 0.8) : 0;

      // Thread energy follows the voice with a slower release than the mouth,
      // and the flow phase runs at the voice's pace: idle drift, speech hurry.
      energy = reduced ? 0 : spring(energy, voice, dt, 0.12, 0.3);
      if (!reduced) flow += dt * (1 + energy * 5);

      return {
        lidOpen: reduced ? m.lid : lid,
        blink: reduced ? 0 : blink,
        browRaise: brow, browTilt: tilt, smile,
        mouthOpen, mouthWidth, gazeX, gazeY, nod,
        energy, flow, still: reduced,
      };
    },
  };
}

/** Draws the face inside the ball at (cx, cy) with radius r, clipped to the glass. */
export function drawFace(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, pose: FacePose) {
  if (!(r > 0)) return;
  const faceY = cy + pose.nod * r * 0.08;
  const eyeDX = r * 0.34, eyeY = faceY - r * 0.14;
  const eyeW = r * 0.17, eyeH = r * 0.085;
  const lid = clamp01(pose.lidOpen) * (1 - pose.blink);
  const line = Math.max(1.5, r * 0.038);
  const halfW = r * 0.17 * pose.mouthWidth;
  const my = faceY + r * 0.34;
  const openH = r * pose.mouthOpen * 0.12;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Energy threads: dashed rings travelling around the eyes and the mouth,
  // counter-rotating per side, brighter and faster as the voice speaks. They
  // sit behind the features and under the glass clip, at thread alpha, so the
  // face reads through them. Still draws (reduced motion) skip them entirely.
  if (!pose.still) {
    const alpha = 0.1 + pose.energy * 0.32;
    ctx.strokeStyle = `rgba(190,224,255,${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(1, r * 0.018);
    const ring = (x: number, y: number, rx: number, ry: number, dir: number, phase: number) => {
      ctx.setLineDash([rx * 0.55, rx * 0.42]);
      ctx.lineDashOffset = phase + dir * pose.flow * rx * 0.09;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    };
    for (const side of [-1, 1] as const) {
      const ex = cx + side * eyeDX;
      ring(ex, eyeY, eyeW * 1.45, eyeH * 2.3 + r * 0.015, side, 0);
      ring(ex, eyeY, eyeW * 2.05, eyeH * 3.4 + r * 0.03, -side, eyeW * 0.7);
    }
    ring(cx, my + openH * 0.5, halfW * 1.5, Math.max(openH * 1.9, r * 0.09), 1, halfW * 0.3);
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
  }

  // Brows: short arcs above the eyes, raised or lowered flat by the mood.
  const browY = eyeY - eyeH - r * 0.12 - pose.browRaise * r * 0.07;
  const browW = eyeW * 1.2;
  ctx.strokeStyle = "rgba(238,246,255,0.68)";
  ctx.lineWidth = line;
  for (const side of [-1, 1] as const) {
    const ex = cx + side * eyeDX;
    const innerX = ex - side * browW * 0.55, outerX = ex + side * browW * 0.55;
    const innerY = browY + pose.browTilt * r * 0.05;
    ctx.beginPath();
    ctx.moveTo(outerX, browY - pose.browTilt * r * 0.02);
    ctx.quadraticCurveTo(cx + side * eyeDX, browY - r * 0.035, innerX, innerY);
    ctx.stroke();
  }

  // Eyes: lit almonds with a pupil that follows the gaze; a closing lid
  // collapses the almond to a curved line, like a blink.
  const gx = pose.gazeX * eyeW * 0.38, gy = pose.gazeY * eyeH * 0.5;
  for (const side of [-1, 1] as const) {
    const ex = cx + side * eyeDX;
    if (lid < 0.22) {
      ctx.beginPath();
      ctx.moveTo(ex - eyeW * 0.7, eyeY);
      ctx.quadraticCurveTo(ex, eyeY + eyeH * 0.55, ex + eyeW * 0.7, eyeY);
      ctx.strokeStyle = "rgba(240,248,255,0.85)";
      ctx.lineWidth = line;
      ctx.stroke();
      continue;
    }
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(ex, eyeY, eyeW * 0.72, Math.max(eyeH * lid, r * 0.012), 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(240,248,255,0.88)";
    ctx.fill();
    ctx.clip();
    ctx.beginPath();
    ctx.ellipse(ex + gx, eyeY + gy, eyeW * 0.3, eyeH * 0.52 * lid, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(10,16,28,0.9)";
    ctx.fill();
    ctx.restore();
  }

  // Mouth: a smile arc at rest, a soft dark opening while speaking. The
  // smile's sag survives only at the corners, so speech stays readable.
  const sag = r * (0.015 + pose.smile * 0.05);
  if (pose.mouthOpen < 0.05) {
    ctx.beginPath();
    ctx.moveTo(cx - halfW, my);
    ctx.quadraticCurveTo(cx, my + sag * 2, cx + halfW, my);
    ctx.strokeStyle = "rgba(240,248,255,0.8)";
    ctx.lineWidth = line;
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.moveTo(cx - halfW, my);
    ctx.quadraticCurveTo(cx, my + sag + openH * 1.6, cx + halfW, my);
    ctx.quadraticCurveTo(cx, my + sag * 0.3 + openH * 0.35, cx - halfW, my);
    ctx.closePath();
    ctx.fillStyle = "rgba(10,16,28,0.45)";
    ctx.fill();
    ctx.strokeStyle = "rgba(240,248,255,0.75)";
    ctx.lineWidth = line * 0.8;
    ctx.stroke();
  }

  ctx.restore();
}
