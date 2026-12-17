import { describe, expect, it, vi } from "vitest";
import { CHARACTER_LOOKS, characterLook, createFaceDriver, drawFace, type FaceInput, type FacePose } from "./orbFace";

const base: FaceInput = { dt: 1 / 60, low: 0, mid: 0, high: 0, all: 0, state: "speaking", mood: null, reduced: false };

/** A deterministic blink/gaze schedule: always the same random draws. */
const seeded = () => { let s = 42; return () => { s = (s * 1103515245 + 12345) % 2 ** 31; return s / 2 ** 31; }; };

const drive = (driver: ReturnType<typeof createFaceDriver>, input: FaceInput, secs: number) => {
  let pose: FacePose = driver.pose(input);
  for (let t = 0; t < secs; t += input.dt) pose = driver.pose(input);
  return pose;
};

describe("face driver: the mouth", () => {
  it("stays shut in silence and opens for a voice", () => {
    const silent = drive(createFaceDriver(seeded()), base, 1);
    expect(silent.mouthOpen).toBeLessThan(0.02);

    const loud = drive(createFaceDriver(seeded()), { ...base, low: 0.5, mid: 0.4, high: 0.3, all: 0.45 }, 1);
    expect(loud.mouthOpen).toBeGreaterThan(0.35);
  });

  it("keeps the mouth shut while the person talks, however loud the mic", () => {
    const loudMic = { ...base, state: "listening" as const, low: 0.7, mid: 0.6, high: 0.5, all: 0.65 };
    const pose = drive(createFaceDriver(seeded()), loudMic, 1);
    expect(pose.mouthOpen).toBeLessThan(0.02);
    expect(pose.mouthWidth).toBeCloseTo(1, 5);
  });

  it("releases slowly after the voice stops, so words do not snap shut", () => {
    const d = createFaceDriver(seeded());
    const open = drive(d, { ...base, low: 0.5, mid: 0.4, high: 0.3, all: 0.45 }, 1);
    const after = drive(d, base, 0.06); // one frame-ish of silence
    expect(after.mouthOpen).toBeGreaterThan(open.mouthOpen * 0.4);
    expect(drive(d, base, 1).mouthOpen).toBeLessThan(0.05);
  });

  it("gate off (default): behaves exactly as before", () => {
    const a = drive(createFaceDriver(seeded()), { ...base, low: 0.5, mid: 0.4, high: 0.3, all: 0.45 }, 1);
    const b = drive(createFaceDriver(seeded()), { ...base, low: 0.5, mid: 0.4, high: 0.3, all: 0.45, gate: false }, 1);
    expect(b.mouthOpen).toBeCloseTo(a.mouthOpen, 5);
  });

  it("gate on: a sustained silence closes the mouth faster than the default release", () => {
    const d = createFaceDriver(seeded());
    drive(d, { ...base, low: 0.5, mid: 0.4, high: 0.3, all: 0.45 }, 1);
    // 8 frames of silence with gate on
    let last = 0;
    for (let i = 0; i < 8; i++) last = drive(d, { ...base, gate: true, low: 0, mid: 0, high: 0, all: 0 }, 1 / 60).mouthOpen;
    expect(last).toBeLessThan(0.05);
  });

  it("gate on: a soft fricative (all ~0.2) is not clipped shut", () => {
    const p = drive(createFaceDriver(seeded()), { ...base, gate: true, low: 0.12, mid: 0.05, high: 0.35, all: 0.2 }, 1);
    expect(p.mouthOpen).toBeGreaterThan(0.1);
  });

  it("clamps the jaw on a hiss: high bands alone never gape", () => {
    const hiss = drive(createFaceDriver(seeded()), { ...base, low: 0.05, mid: 0.1, high: 0.8, all: 0.4 }, 1);
    expect(hiss.mouthOpen).toBeLessThan(0.2);
    expect(hiss.mouthWidth).toBeGreaterThan(1.2); // spread, not open
  });

  it("gives the agent's voice more mouth travel than the same bands on the mic side (QA)", () => {
    const bands = { low: 0.35, mid: 0.3, high: 0.2, all: 0.32 };
    const hers = drive(createFaceDriver(seeded()), { ...base, state: "speaking", ...bands }, 1);
    const yours = drive(createFaceDriver(seeded()), { ...base, state: "listening", ...bands }, 1);
    expect(hers.mouthOpen).toBeGreaterThan(yours.mouthOpen * 1.25);
  });

  it("moves during a backchannel hum: lips part a little and purse (QA)", () => {
    const quiet = drive(createFaceDriver(seeded()), { ...base, low: 0.13, mid: 0.02, high: 0.03, all: 0.04 }, 1);
    expect(quiet.mouthOpen).toBeGreaterThan(0.26); // floor, not the near-silent formula
    const strong = drive(createFaceDriver(seeded()), { ...base, low: 0.3, mid: 0.1, high: 0.04, all: 0.2 }, 1);
    expect(strong.mouthWidth).toBeLessThan(0.85); // pursed, not spread
  });

  it("attenuates the smile while speaking, so a grin never fights the word", () => {
    const quiet = drive(createFaceDriver(seeded()), { ...base, state: "idle", mood: "excited" }, 1);
    const talking = drive(createFaceDriver(seeded()), { ...base, mood: "excited", low: 0.6, mid: 0.5, high: 0.3, all: 0.55 }, 1);
    expect(talking.mouthOpen).toBeGreaterThan(0.4);
    expect(talking.smile).toBeLessThan(quiet.smile * 0.75);
  });
});

describe("face driver: eyes, brows, gaze", () => {
  it("blinks on a jittered schedule and reopens", () => {
    const d = createFaceDriver(seeded());
    let sawBlink = false;
    for (let t = 0; t < 20; t += base.dt) {
      const p = d.pose(base);
      if (p.blink > 0.5) sawBlink = true;
    }
    expect(sawBlink).toBe(true);
  });

  it("reads the mood: tired is half-lidded, curious is wide and raised, serious is flat and slanted", () => {
    const tired = drive(createFaceDriver(seeded()), { ...base, state: "idle", mood: "tired" }, 1);
    const curious = drive(createFaceDriver(seeded()), { ...base, state: "idle", mood: "curious" }, 1);
    const serious = drive(createFaceDriver(seeded()), { ...base, state: "idle", mood: "serious" }, 1);
    expect(tired.lidOpen).toBeLessThan(0.55);
    expect(curious.lidOpen).toBeGreaterThan(1);
    expect(curious.browRaise).toBeGreaterThan(0.4);
    expect(serious.browRaise).toBeLessThan(-0.2);
    expect(serious.browTilt).toBeGreaterThan(0.4);
  });

  it("keeps eye contact like a conversation: averts while speaking, lands back on the listener at turn end", () => {
    const d = createFaceDriver(seeded());
    const speaking = drive(d, { ...base, low: 0.4, mid: 0.3, high: 0.2, all: 0.35 }, 1.5);
    expect(speaking.gazeX).toBeLessThan(-0.25); // averted to her left, first utterance
    expect(speaking.gazeY).toBeGreaterThan(0.15); // and down, gathering the thought
    const landed = drive(d, { ...base, state: "listening" }, 1.2);
    expect(Math.abs(landed.gazeX)).toBeLessThan(0.15); // back on you as the turn ends
  });

  it("glances back at the listener mid-speech, and averts to the other side next utterance", () => {
    const held = drive(createFaceDriver(seeded()), { ...base, low: 0.4, mid: 0.3, high: 0.2, all: 0.35 }, 1);
    const glancing = drive(createFaceDriver(seeded()), { ...base, low: 0.4, mid: 0.3, high: 0.2, all: 0.35 }, 2.55);
    expect(glancing.gazeX).toBeGreaterThan(held.gazeX + 0.15); // the glance-back window

    const d = createFaceDriver(seeded());
    drive(d, { ...base, low: 0.4, mid: 0.3, high: 0.2, all: 0.35 }, 1);
    drive(d, { ...base, state: "listening" }, 0.3);
    const second = drive(d, { ...base, low: 0.4, mid: 0.3, high: 0.2, all: 0.35 }, 1);
    expect(second.gazeX).toBeGreaterThan(0.2); // other side this time
  });

  it("looks up and away while thinking, at you while listening", () => {
    const thinking = drive(createFaceDriver(seeded()), { ...base, state: "thinking" }, 2);
    const listening = drive(createFaceDriver(seeded()), { ...base, state: "listening" }, 2);
    expect(thinking.gazeY).toBeLessThan(-0.2);
    expect(thinking.gazeX).toBeLessThan(0);
    expect(Math.abs(listening.gazeX)).toBeLessThan(0.1);
    expect(listening.gazeY).toBeGreaterThan(0);
  });

  it("reduced motion: still eyes, shut mouth, no blink, no nod, no threads", () => {
    const p = drive(createFaceDriver(seeded()), { ...base, reduced: true, low: 0.6, mid: 0.5, high: 0.4, all: 0.55, mood: "tired" }, 3);
    expect(p.mouthOpen).toBe(0);
    expect(p.blink).toBe(0);
    expect(p.nod).toBe(0);
    expect(p.energy).toBe(0);
    expect(p.still).toBe(true);
    expect(p.lidOpen).toBeCloseTo(0.45);
  });

  it("thread flow runs faster while speaking than idle", () => {
    const idle = drive(createFaceDriver(seeded()), { ...base, state: "idle" }, 2);
    const loud = drive(createFaceDriver(seeded()), { ...base, low: 0.5, mid: 0.4, high: 0.3, all: 0.5 }, 2);
    expect(loud.energy).toBeGreaterThan(0.3);
    expect(loud.flow).toBeGreaterThan(idle.flow * 1.5);
  });
});

describe("drawFace", () => {
  const stubCtx = () => {
    const calls: string[] = [];
    const ctx = {
      save: vi.fn(() => calls.push("save")), restore: vi.fn(() => calls.push("restore")),
      beginPath: vi.fn(), closePath: vi.fn(), clip: vi.fn(),
      moveTo: vi.fn(), quadraticCurveTo: vi.fn(), ellipse: vi.fn(), fillRect: vi.fn(), lineTo: vi.fn(),
      arc: vi.fn(() => calls.push("arc")), fill: vi.fn(() => calls.push("fill")), stroke: vi.fn(() => calls.push("stroke")),
      createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      setLineDash: vi.fn(),
      lineCap: "", lineJoin: "", strokeStyle: "", fillStyle: "", lineWidth: 0, lineDashOffset: 0,
    };
    return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, raw: ctx };
  };

  const neutral: FacePose = { lidOpen: 0.92, blink: 0, browRaise: 0, browTilt: 0, smile: 0.3, mouthOpen: 0, mouthWidth: 1, gazeX: 0, gazeY: 0, nod: 0, energy: 0, flow: 0, still: false };

  it("draws shaded brows, eyes and lips inside a clip, and restores the context", () => {
    const { ctx, calls, raw } = stubCtx();
    drawFace(ctx, 100, 100, 80, neutral);
    expect(raw.clip).toHaveBeenCalled();
    expect(raw.createRadialGradient).toHaveBeenCalled(); // irises
    expect(calls.filter((c) => c === "stroke").length).toBeGreaterThanOrEqual(10); // brows, lashes, seams
    expect(calls.filter((c) => c === "fill").length).toBeGreaterThanOrEqual(10); // sclera, iris, pupil, lips
    expect(calls.at(-1)).toBe("restore");
  });

  it("opens layered lips while speaking (body, cavity, teeth, tongue) and blinds the eyes on a blink", () => {
    const { ctx, calls, raw } = stubCtx();
    drawFace(ctx, 100, 100, 80, { ...neutral, mouthOpen: 0.8, blink: 1 });
    // No iris while blinking: the eyes are lid lines now.
    expect(raw.createRadialGradient).not.toHaveBeenCalled();
    expect(calls.filter((c) => c === "fill").length).toBeGreaterThanOrEqual(4);
  });

  it("draws no orbital rings around the eyes or the mouth", () => {
    const { ctx, raw } = stubCtx();
    drawFace(ctx, 100, 100, 80, { ...neutral, energy: 0.8, flow: 2 });
    expect(raw.setLineDash).not.toHaveBeenCalled();
  });

  it("a character look draws its own props on top of the same face", () => {
    const plain = stubCtx();
    drawFace(plain.ctx, 100, 100, 80, neutral);
    const themed = stubCtx();
    drawFace(themed.ctx, 100, 100, 80, neutral, 1, CHARACTER_LOOKS.inception!);
    const strokes = (s: ReturnType<typeof stubCtx>) => s.raw.stroke.mock.calls.length;
    expect(strokes(themed)).toBeGreaterThan(strokes(plain)); // circlet + hair + earrings on top
    expect(themed.raw.ellipse.mock.calls.length).toBeGreaterThan(plain.raw.ellipse.mock.calls.length);
  });

  it("does nothing for a degenerate radius", () => {
    const { ctx, raw } = stubCtx();
    drawFace(ctx, 100, 100, 0, neutral);
    expect(raw.beginPath).not.toHaveBeenCalled();
  });
});

describe("character looks", () => {
  it("matches a card id to its look and leaves the rest plain", () => {
    expect(characterLook("provider-inception")).toBe(CHARACTER_LOOKS.inception);
    expect(characterLook("codex")).toBeNull();
    expect(characterLook(null)).toBeNull();
  });
});
