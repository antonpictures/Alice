// The orb's face: eyes, brows and a mouth drawn inside the glass, riding the
// voice bands the wave already reads. Pure geometry in two halves — a pose
// driver (state in, expression out, no canvas) and a draw function (pose onto
// a 2D context) — so the face is testable without a browser and the WebGL
// shader is never touched.
//
// The features are drawn shaded, not lined: sclera/iris/lids for the eyes and
// gradient lips (teeth and tongue on wide opens) for the mouth — the orb
// keeps its glass and rainbow, the face inside it reads as a face.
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

/** Ball diameter (CSS px) at and above which an orb grows a face. The owner
 *  wants the eyes everywhere — the Thinking pill, call history, top bar —
 *  so the threshold sits at favicon size; below it stays plain glass. */
export const ORB_FACE_MIN_SIZE = 12;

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

/** Draws the face inside the ball at (cx, cy) with radius r, clipped to the
 *  glass. `oval` is the glass's height/width ratio: the clip is the same oval
 *  the shader draws, while the features keep their own round proportions. */
export function drawFace(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, pose: FacePose, oval = 1) {
  if (!(r > 0)) return;
  const faceY = cy + pose.nod * r * 0.08;
  const eyeDX = r * 0.34, eyeY = faceY - r * 0.14;
  const eyeW = r * 0.2, eyeH = r * 0.105;
  const lid = clamp01(pose.lidOpen) * (1 - pose.blink);
  const line = Math.max(1.5, r * 0.038);
  const halfW = r * 0.17 * pose.mouthWidth;
  const my = faceY + r * 0.34;
  const openH = r * pose.mouthOpen * 0.12;

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, r / oval, r, 0, 0, Math.PI * 2);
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

  // Brows: short arcs above the eyes, raised or lowered flat by the mood — a
  // soft wide pass under a darker core, so they read as hair, not chalk.
  const browY = eyeY - eyeH - r * 0.12 - pose.browRaise * r * 0.07;
  const browW = eyeW * 1.2;
  for (const side of [-1, 1] as const) {
    const ex = cx + side * eyeDX;
    const innerX = ex - side * browW * 0.55, outerX = ex + side * browW * 0.55;
    const innerY = browY + pose.browTilt * r * 0.05;
    const browPath = () => {
      ctx.beginPath();
      ctx.moveTo(outerX, browY - pose.browTilt * r * 0.02);
      ctx.quadraticCurveTo(cx + side * eyeDX, browY - r * 0.035, innerX, innerY);
    };
    browPath();
    ctx.strokeStyle = "rgba(98,74,55,0.32)";
    ctx.lineWidth = line * 1.5;
    ctx.stroke();
    browPath();
    ctx.strokeStyle = "rgba(60,42,30,0.55)";
    ctx.lineWidth = line * 0.75;
    ctx.stroke();
  }

  // Eyes: shaded eyeballs — sclera gradient, a hazel iris with limbal
  // ring and catchlights that follows the gaze, lash line and lid crease. A
  // closing lid collapses the almond to a lash curve, like a blink: the same
  // signals as before (lidOpen, blink, gaze), a realistic finish.
  const gx = pose.gazeX * eyeW * 0.38, gy = pose.gazeY * eyeH * 0.5;
  for (const side of [-1, 1] as const) {
    const ex = cx + side * eyeDX;
    const w = eyeW * 0.78, h = Math.max(eyeH * Math.min(lid, 1.05), r * 0.012);
    const almond = () => {
      ctx.beginPath();
      ctx.moveTo(ex - w, eyeY);
      ctx.quadraticCurveTo(ex, eyeY - h * 1.15, ex + w, eyeY);
      ctx.quadraticCurveTo(ex, eyeY + h * 0.95, ex - w, eyeY);
      ctx.closePath();
    };
    if (lid < 0.22) {
      ctx.beginPath();
      ctx.moveTo(ex - w, eyeY);
      ctx.quadraticCurveTo(ex, eyeY + h * 0.85, ex + w, eyeY);
      ctx.strokeStyle = "rgba(48,34,30,0.65)";
      ctx.lineWidth = line * 0.7;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(ex - w * 0.8, eyeY + h * 0.25);
      ctx.quadraticCurveTo(ex, eyeY + h * 1.15, ex + w * 0.8, eyeY + h * 0.25);
      ctx.strokeStyle = "rgba(150,102,92,0.35)";
      ctx.lineWidth = line * 0.4;
      ctx.stroke();
      continue;
    }
    ctx.save();
    almond();
    const sclera = ctx.createLinearGradient(0, eyeY - h, 0, eyeY + h);
    sclera.addColorStop(0, "rgba(240,235,230,0.98)");
    sclera.addColorStop(0.55, "rgba(253,253,251,0.98)");
    sclera.addColorStop(1, "rgba(212,219,228,0.98)");
    ctx.fillStyle = sclera;
    ctx.fill();
    ctx.clip();
    const ix = ex + gx, iy = eyeY + gy;
    const ir = Math.max(Math.min(eyeH * 0.72, h * 0.78), r * 0.01);
    const iris = ctx.createRadialGradient(ix, iy, ir * 0.1, ix, iy, ir);
    iris.addColorStop(0, "#b08a5a");
    iris.addColorStop(0.55, "#85603c");
    iris.addColorStop(0.85, "#5a3d24");
    iris.addColorStop(1, "#382613");
    ctx.beginPath();
    ctx.arc(ix, iy, ir, 0, Math.PI * 2);
    ctx.fillStyle = iris;
    ctx.fill();
    ctx.strokeStyle = "rgba(240,220,180,0.22)";
    ctx.lineWidth = Math.max(0.6, ir * 0.05);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + 0.4;
      ctx.beginPath();
      ctx.moveTo(ix + Math.cos(a) * ir * 0.45, iy + Math.sin(a) * ir * 0.45);
      ctx.lineTo(ix + Math.cos(a) * ir * 0.88, iy + Math.sin(a) * ir * 0.88);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(ix, iy, ir * 0.44, 0, Math.PI * 2);
    ctx.fillStyle = "#0b0d0a";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix, iy, ir * 0.93, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(26,18,10,0.65)";
    ctx.lineWidth = Math.max(0.7, ir * 0.14);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ix - ir * 0.34, iy - ir * 0.38, ir * 0.17, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ix + ir * 0.3, iy + ir * 0.34, ir * 0.08, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.fill();
    const lidShadow = ctx.createLinearGradient(0, eyeY - h * 1.15, 0, eyeY + h * 0.2);
    lidShadow.addColorStop(0, "rgba(112,76,66,0.38)");
    lidShadow.addColorStop(1, "rgba(112,76,66,0)");
    ctx.fillStyle = lidShadow;
    ctx.fillRect(ex - w, eyeY - h * 1.2, w * 2, h * 1.4);
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(ex - w, eyeY);
    ctx.quadraticCurveTo(ex, eyeY - h * 1.15, ex + w, eyeY);
    ctx.strokeStyle = "rgba(48,34,30,0.6)";
    ctx.lineWidth = line * 0.62;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ex - w * 0.82, eyeY - h * 1.3);
    ctx.quadraticCurveTo(ex, eyeY - h * 1.64, ex + w * 0.82, eyeY - h * 1.3);
    ctx.strokeStyle = "rgba(122,84,72,0.28)";
    ctx.lineWidth = line * 0.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(ex - w * 0.85, eyeY + h * 0.18);
    ctx.quadraticCurveTo(ex, eyeY + h * 1.02, ex + w * 0.85, eyeY + h * 0.18);
    ctx.strokeStyle = "rgba(150,102,92,0.3)";
    ctx.lineWidth = line * 0.4;
    ctx.stroke();
  }

  // Mouth: shaded lips, not lines — a darker upper lip and a fuller lighter
  // lower one at rest; while speaking, a gradient lip body around a dark
  // cavity with teeth (and tongue on wide opens) inside. The smile's sag
  // survives only at the corners, so speech stays readable.
  const sag = r * (0.015 + pose.smile * 0.05);
  const left = cx - halfW, right = cx + halfW;
  if (pose.mouthOpen < 0.05) {
    const lipFull = r * 0.07 + Math.max(0, sag);
    const seamY = my + sag * 1.2 + lipFull * 0.28;
    const upper = ctx.createLinearGradient(0, my - r * 0.03, 0, my + lipFull * 0.4);
    upper.addColorStop(0, "rgba(158,84,80,0.92)");
    upper.addColorStop(1, "rgba(176,98,92,0.92)");
    ctx.beginPath();
    ctx.moveTo(left, my);
    ctx.quadraticCurveTo(cx - halfW * 0.4, my - r * 0.02, cx, my - r * 0.004);
    ctx.quadraticCurveTo(cx + halfW * 0.4, my - r * 0.02, right, my);
    ctx.quadraticCurveTo(cx, seamY, left, my);
    ctx.closePath();
    ctx.fillStyle = upper;
    ctx.fill();
    const lower = ctx.createLinearGradient(0, my, 0, my + lipFull * 1.4);
    lower.addColorStop(0, "rgba(196,122,110,0.95)");
    lower.addColorStop(1, "rgba(168,92,88,0.95)");
    ctx.beginPath();
    ctx.moveTo(left, my);
    ctx.quadraticCurveTo(cx, seamY, right, my);
    ctx.quadraticCurveTo(cx, my + sag * 1.2 + lipFull * 1.3, left, my);
    ctx.closePath();
    ctx.fillStyle = lower;
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(cx, my + sag * 1.2 + lipFull * 0.75, halfW * 0.42, lipFull * 0.3, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(255,220,205,0.20)";
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(left, my);
    ctx.quadraticCurveTo(cx, seamY, right, my);
    ctx.strokeStyle = "rgba(90,42,36,0.72)";
    ctx.lineWidth = line * 0.5;
    ctx.stroke();
    for (const x of [left, right]) {
      ctx.beginPath();
      ctx.arc(x, my, line * 0.32, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(96,48,42,0.35)";
      ctx.fill();
    }
  } else {
    const outer = () => {
      ctx.beginPath();
      ctx.moveTo(left, my);
      ctx.quadraticCurveTo(cx, my + sag + openH * 1.6, right, my);
      ctx.quadraticCurveTo(cx, my + sag * 0.3 + openH * 0.35, left, my);
      ctx.closePath();
    };
    const iw = halfW * 0.7;
    const cavity = () => {
      ctx.beginPath();
      ctx.moveTo(cx - iw, my + openH * 0.45);
      ctx.quadraticCurveTo(cx, my + sag * 0.3 + openH * 0.1, cx + iw, my + openH * 0.45);
      ctx.quadraticCurveTo(cx, my + sag + openH * 1.45, cx - iw, my + openH * 0.45);
      ctx.closePath();
    };
    outer();
    const lipBody = ctx.createLinearGradient(0, my - r * 0.01, 0, my + openH * 1.3);
    lipBody.addColorStop(0, "rgba(166,92,86,0.97)");
    lipBody.addColorStop(0.5, "rgba(146,76,78,0.97)");
    lipBody.addColorStop(1, "rgba(186,112,104,0.97)");
    ctx.fillStyle = lipBody;
    ctx.fill();
    cavity();
    const cavGrad = ctx.createLinearGradient(0, my, 0, my + openH * 1.5);
    cavGrad.addColorStop(0, "#3d1218");
    cavGrad.addColorStop(0.7, "#571a20");
    cavGrad.addColorStop(1, "#6e2a30");
    ctx.fillStyle = cavGrad;
    ctx.fill();
    if (pose.mouthOpen > 0.35) {
      ctx.save();
      cavity();
      ctx.clip();
      const teethH = openH * 0.34;
      const teeth = ctx.createLinearGradient(0, my, 0, my + teethH * 1.6);
      teeth.addColorStop(0, "#f6f1e8");
      teeth.addColorStop(1, "#ddd5c8");
      ctx.beginPath();
      ctx.moveTo(cx - iw * 0.92, my + openH * 0.16);
      ctx.quadraticCurveTo(cx, my + sag * 0.3 + openH * 0.02, cx + iw * 0.92, my + openH * 0.16);
      ctx.lineTo(cx + iw * 0.8, my + openH * 0.16 + teethH);
      ctx.quadraticCurveTo(cx, my + sag * 0.3 + openH * 0.02 + teethH * 1.35, cx - iw * 0.8, my + openH * 0.16 + teethH);
      ctx.closePath();
      ctx.fillStyle = teeth;
      ctx.fill();
      ctx.restore();
    }
    if (pose.mouthOpen > 0.55) {
      ctx.save();
      cavity();
      ctx.clip();
      ctx.beginPath();
      ctx.ellipse(cx, my + openH * 1.08 + sag, iw * 0.62, openH * 0.4, 0, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(182,102,100,0.9)";
      ctx.fill();
      ctx.restore();
    }
    outer();
    ctx.strokeStyle = "rgba(100,54,48,0.5)";
    ctx.lineWidth = line * 0.42;
    ctx.stroke();
  }

  ctx.restore();
}
