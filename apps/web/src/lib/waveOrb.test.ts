import { describe, expect, it } from "vitest";
import { advancePhase, drawPortrait, glassBody, lin, MARK_POSE, micGate, mixFrame, portraitCover, rainbowLinear, srgb, TARGETS, transitionTo, voiceBands, WAVE_ORB_RADIUS, WAVE_ORB_STATES } from "./waveOrb";

describe("wave orb colour", () => {
  it("round-trips sRGB through linear light", () => {
    for (let v = 0; v <= 1; v += 0.05) expect(srgb(lin(v))).toBeCloseTo(v, 9);
  });

  it("mixes in linear light, so black to white passes a bright middle, not sRGB grey", () => {
    const black = { n: [], c: [0, 0, 0] }, white = { n: [], c: [1, 1, 1] };
    expect(srgb(mixFrame(black, white, 0.5).c[0]!)).toBeCloseTo(0.7354, 3);
  });

  it("has six colours and every parameter for each state", () => {
    for (const name of Object.keys(WAVE_ORB_STATES) as (keyof typeof WAVE_ORB_STATES)[]) {
      expect(TARGETS[name].c).toHaveLength(18);
      expect(TARGETS[name].n.every(Number.isFinite)).toBe(true);
    }
  });

  it("tints the glass body deep in the state's own hue, lit toward the upper-left", () => {
    const body = (name: keyof typeof WAVE_ORB_STATES, lift = 1) => glassBody(TARGETS[name].c.map(srgb), lift);
    for (const name of Object.keys(WAVE_ORB_STATES) as (keyof typeof WAVE_ORB_STATES)[]) {
      const lit = body(name), shadow = body(name, 0);
      // Deep, so the threads keep their contrast, yet never the old near-black.
      expect(Math.max(...lit)).toBeLessThan(0.4);
      expect(Math.max(...lit)).toBeGreaterThan(0.1);
      lit.forEach((v, k) => expect(v).toBeGreaterThan(shadow[k]!));
    }
    const [r, g, b] = body("listening");
    expect(g).toBeGreaterThan(r! * 2);
    expect(b).toBeGreaterThan(r! * 2);
    const [tr, tg, tb] = body("thinking");
    expect(tb).toBeGreaterThan(tg!);
    expect(tr).toBeGreaterThan(tg!);
  });
});

describe("wave orb transitions", () => {
  it("snaps into working states and settles into the rest", () => {
    const into = transitionTo("speaking", false), out = transitionTo("idle", false);
    expect(into.dur).toBe(360);
    expect(into.ease(0.5)).toBeCloseTo(0.875);
    expect(out.dur).toBe(650);
    expect(out.ease(0.5)).toBeCloseTo(0.5);
    expect(transitionTo("speaking", true).dur).toBe(300);
  });

  it("starts an interrupted transition from what is on screen", () => {
    const shown = mixFrame(TARGETS.idle, TARGETS.thinking, 0.4);
    const next = mixFrame(shown, TARGETS.error, 0);
    expect(next).toEqual(shown);
    mixFrame(shown, TARGETS.error, 1).n.forEach((v, i) => expect(v).toBeCloseTo(TARGETS.error.n[i]!, 12));
  });
});

describe("the mark", () => {
  it("is the speaking orb at half pace, humming a steady voice in place of audio, breathing", () => {
    const { mark, speaking } = TARGETS;
    expect(mark.c).toEqual(speaking.c);
    const differ = mark.n.map((v, i) => (v === speaking.n[i] ? -1 : i)).filter((i) => i >= 0);
    expect(differ).toHaveLength(3); // speed, breathe and hum; audio included, it answers the hum
    expect(WAVE_ORB_STATES.mark.speed).toBe(WAVE_ORB_STATES.speaking.speed / 2);
    expect(WAVE_ORB_STATES.mark.hum).toBeGreaterThan(0);
    expect(WAVE_ORB_STATES.mark.breathe).toBeGreaterThan(0);
  });

  it("rests on a real frame of the speaking wave, and holds it with no time passing", () => {
    const w = new Array(11).fill(0);
    advancePhase(w, 37.961);
    w.forEach((v, i) => expect(MARK_POSE[i]).toBeCloseTo(v, 2));
    // Drift at half a turn: the crest, sin(x + drift), rises on the left and falls on the right.
    expect(MARK_POSE[3]).toBeCloseTo(Math.PI, 2);
    const still = [...MARK_POSE];
    advancePhase(still, 0);
    expect(still).toEqual(MARK_POSE);
  });

  it("glides into any other state rather than snapping", () => {
    expect(transitionTo("idle", false).dur).toBe(650);
    const half = mixFrame(TARGETS.mark, TARGETS.idle, 0.5);
    half.n.forEach((v, i) => expect(v).toBeCloseTo((TARGETS.mark.n[i]! + TARGETS.idle.n[i]!) / 2, 12));
  });
});

describe("rainbowLinear", () => {
  it("is a full six-colour palette in range, and the hue actually wheels", () => {
    const now = rainbowLinear(0);
    expect(now).toHaveLength(18);
    expect([...now].every((v) => v >= 0 && v <= 1 && Number.isFinite(v))).toBe(true);
    // Adjacent slots are different hues, not one flat fill (red shares its peak; green parts them).
    expect(now[1]).not.toBeCloseTo(now[4]!);
    const later = rainbowLinear(3);
    expect([...later].some((v, i) => Math.abs(v - now[i]!) > 0.05)).toBe(true);
    // A full 8 s turn lands back where it started.
    const cycle = rainbowLinear(8);
    now.forEach((v, i) => expect(cycle[i]).toBeCloseTo(v, 6));
  });

  it("keeps the highlight near-white while the body colours stay vivid", () => {
    const rb = rainbowLinear(1.3);
    const hi = [rb[12]!, rb[13]!, rb[14]!];
    expect(Math.min(...hi)).toBeGreaterThan(0.5);
    expect(Math.max(rb[0]!, rb[1]!, rb[2]!)).toBeGreaterThan(0.5);
  });
});

describe("voiceBands", () => {
  it("folds five octave bands into low, mid, high and an overall level", () => {
    expect(voiceBands([0.2, 0.4, 0.5, 0.6, 0.8], 0)).toEqual({ low: expect.closeTo(0.3), mid: 0.5, high: expect.closeTo(0.7), all: expect.closeTo(0.5) });
  });

  it("lets a louder level meter lift the overall level", () => {
    expect(voiceBands([0.1, 0.1, 0.1, 0.1, 0.1], 0.9).all).toBe(0.9);
  });

  it("drives every band from the level when there is no spectrum", () => {
    expect(voiceBands(undefined, 0.4)).toEqual({ low: 0.4, mid: 0.4, high: 0.4, all: 0.4 });
    expect(voiceBands([], 0)).toEqual({ low: 0, mid: 0, high: 0, all: 0 });
  });

  it("treats missing bands as silence", () => {
    expect(voiceBands([1], 0)).toEqual({ low: 0.5, mid: 0, high: 0, all: 0.2 });
  });
});

describe("advancePhase", () => {
  const RATES = [0.37, 0.51, 0.73, 2.4, 1.9, 1.3, 3.2, 0.62, 0.41, 0.23];

  it("stays bounded and matches the unwrapped wave after days of running", () => {
    const w = new Array(11).fill(0);
    let phase = 0;
    const step = 1.35 / 60; // thinking speed at 60 fps
    for (let i = 0; i < 3 * 24 * 3600 * 60; i += 997) {
      advancePhase(w, step * 997);
      phase += step * 997;
    }
    RATES.forEach((r, i) => {
      expect(w[i]).toBeGreaterThanOrEqual(0);
      expect(w[i]).toBeLessThan(2 * Math.PI);
      expect(Math.sin(w[i])).toBeCloseTo(Math.sin(phase * r), 6);
      expect(Math.cos(w[i])).toBeCloseTo(Math.cos(phase * r), 6);
    });
    expect(w[10]).toBeCloseTo((phase * 0.35) % 1, 6);
  });

  it("never jumps across a wrap", () => {
    const w = new Array(11).fill(0);
    w[3] = 2 * Math.PI - 1e-4;
    const before = Math.sin(w[3]);
    advancePhase(w, 1e-3);
    expect(w[3]).toBeLessThan(0.01);
    expect(Math.abs(Math.sin(w[3]) - before)).toBeLessThan(0.01);
  });
});

describe("WAVE_ORB_RADIUS", () => {
  it("leaves room for the brightest glow, off the widest contour, to fade out before the canvas edge", () => {
    const glow = Math.max(...Object.values(WAVE_ORB_STATES).map((s) => ("edgeGlow" in s ? s.edgeGlow : 0)));
    const edge = 1 / WAVE_ORB_RADIUS - 1.09; // ball radii past the widest contour
    expect(glow * Math.exp(-edge * 8.8) * 255).toBeLessThanOrEqual(1);
    expect(WAVE_ORB_RADIUS).toBeGreaterThan(0.5);
  });
});

describe("micGate", () => {
  const room = [0.62, 0.55, 0.3, 0.1, 0.01];
  const settle = (gate: ReturnType<typeof micGate>, secs: number) => {
    let out: number[] = [];
    for (let t = 0; t < secs; t += 1 / 60) out = gate(room.map((v) => v + 0.02 * Math.sin(t * 13)), 1 / 60);
    return out;
  };

  it("reads a quiet room as silence, even one the mic opened on ramping up", () => {
    const gate = micGate();
    gate([0, 0, 0, 0, 0], 1 / 60);
    gate([0.45, 0.09, 0, 0, 0], 1 / 60);
    expect(Math.max(...settle(gate, 2))).toBe(0);
  });

  it("lifts speech above the room to most of full scale", () => {
    const gate = micGate();
    settle(gate, 2);
    const speech = gate(room.map((v) => v + 0.3), 1 / 60);
    expect(voiceBands(speech, 0).all).toBeGreaterThan(0.6);
  });

  it("still hears the end of a long sentence", () => {
    const gate = micGate();
    settle(gate, 2);
    let out: number[] = [];
    for (let t = 0; t < 1.5; t += 1 / 60) out = gate(room.map((v) => v + 0.3), 1 / 60);
    expect(voiceBands(out, 0).all).toBeGreaterThan(0.3);
  });

  it("gives an analyser that has not filled yet as silence", () => {
    expect(micGate()([0, 0, 0, 0, 0], 1 / 60)).toEqual([0, 0, 0, 0, 0]);
  });
});

describe("portraitCover", () => {
  it("fills the oval without stretching: the long side fits, the short side overflows", () => {
    // Carlton's photo (703x956) into the oval at r=80: narrow side fits exactly.
    const c = portraitCover(100, 100, 80 / 1.18, 80, 703, 956);
    expect(c.dw).toBeCloseTo(2 * (80 / 1.18), 6);
    expect(c.dh).toBeGreaterThan(160);
    // Aspect preserved, centred.
    expect(c.dw / c.dh).toBeCloseTo(703 / 956, 9);
    expect(c.dx + c.dw / 2).toBeCloseTo(100, 9);
    expect(c.dy + c.dh / 2).toBeCloseTo(100, 9);
  });

  it("a wide image fits by height instead", () => {
    const c = portraitCover(0, 0, 50, 80, 400, 100);
    expect(c.dh).toBeCloseTo(160, 6);
    expect(c.dw).toBeGreaterThan(100);
  });
});

describe("drawPortrait", () => {
  const stubCtx = () => {
    const calls: string[] = [];
    const ctx = {
      save: () => calls.push("save"), restore: () => calls.push("restore"),
      beginPath: () => {}, clip: () => calls.push("clip"),
      ellipse: (...a: number[]) => calls.push(`ellipse ${a[2].toFixed(2)}x${a[3].toFixed(2)}`),
      drawImage: () => calls.push("draw"),
      globalAlpha: 1,
    };
    let gco = "source-over";
    Object.defineProperty(ctx, "globalCompositeOperation", {
      get: () => gco, set: (v: string) => { gco = v; calls.push(`gco ${v}`); },
    });
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, raw: ctx };
  };

  it("clips to the glass oval and honours the fade alpha", () => {
    const { ctx, calls, raw } = stubCtx();
    drawPortrait(ctx, 100, 100, 80, { naturalWidth: 703, naturalHeight: 956 } as unknown as CanvasImageSource, 0.5, null, 1.18);
    expect(calls).toEqual(["save", "ellipse 67.80x80.00", "clip", "draw", "restore"]);
    expect(raw.globalAlpha).toBeCloseTo(0.5, 9);
  });

  it("never punches the live canvas with the mask, so the hole stays transparent", () => {
    const { ctx, calls } = stubCtx();
    const img = { naturalWidth: 703, naturalHeight: 956 } as unknown as CanvasImageSource;
    drawPortrait(ctx, 100, 100, 80, img, 1, img);
    // The cut-out is composited offscreen: the caller's canvas only ever sees
    // the finished portrait (a destination-out here would erase the animated
    // mouth and the orb glass beneath the photo).
    expect(calls).toEqual(["save", "ellipse 67.80x80.00", "clip", "draw", "restore"]);
  });
});
