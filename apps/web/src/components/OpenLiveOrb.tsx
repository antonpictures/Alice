"use client";

import { useEffect, useRef } from "react";
import { createWaveOrb, micGate, voiceBands, WAVE_ORB_RADIUS, type WaveOrb, type WaveOrbMood, type WaveOrbState } from "@/lib/waveOrb";
import { ORB_FACE_MIN_SIZE } from "@/lib/orbFace";
import { keyPortrait } from "@/lib/portraitFrames";

// The OpenLive mark: a glass orb with a spectral wave inside (lib/waveOrb). ONE
// component everywhere: the live in-call and Flow orbs, the live home mark
// (`pulse`), and small static marks, which draw one frame and then cost nothing.
// Without a phase it is the logo (the `mark` state).
//
// Each state reads by colour and motion: listening rides YOUR mic, speaking
// rides the AGENT's voice, and only those two read audio at all. Big orbs also
// grow a face (lib/orbFace): the orb blinks, follows its mood, and its mouth
// rides the same voice bands as the wave.
export function OpenLiveOrb({ phase = "mark", mood = null, getLevels, getBands, size = 240, pulse = false, paused = false, face, portrait, portraits }: {
  phase?: WaveOrbState;
  mood?: WaveOrbMood | null;
  getLevels?: () => { mic: number; agent: number };
  getBands?: () => { mic: number[]; agent: number[] }; // per-octave-band energy → real spectrum
  size?: number;
  pulse?: boolean; // runs a mark with no getLevels live (the home heroes)
  paused?: boolean; // covered (by the call, Settings): holds its frame and draws nothing
  face?: boolean; // eyes and mouth inside the glass; defaults on at ORB_FACE_MIN_SIZE and up
  portrait?: string | null; // the floor-holder's photo; the orb cross-fades it over the drawn face
  portraits?: string[] | null; // their smile ladder (soft → brightest); overrides `portrait`
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const orb = useRef<WaveOrb | null>(null);
  const audio = useRef({ getLevels, getBands });
  audio.current = { getLevels, getBands };
  const animated = !!getLevels || pulse;
  // A face needs room to read; small marks and strip icons stay plain glass.
  const showFace = face ?? size >= ORB_FACE_MIN_SIZE;
  const listening = phase === "listening" || phase === "dictateListening";
  const voice = listening || phase === "speaking";

  useEffect(() => {
    const o = createWaveOrb(canvas.current!, { state: phase, still: !animated, face: showFace });
    orb.current = o;
    return () => { o.destroy(); orb.current = null; };
    // The live phase is applied by the effect below; recreating on it would restart the wave.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [animated]);

  useEffect(() => { orb.current?.setState(phase); }, [phase]);
  useEffect(() => { orb.current?.setMood(mood); }, [mood]);
  useEffect(() => { orb.current?.setFace(showFace); }, [showFace]);
  // The floor-holder's photo: loaded once per URL, handed to the orb to
  // cross-fade over the drawn face; cleared the moment they yield the floor.
  // The cut-out mask rides alongside by file convention (`carlton.png` looks
  // for `carlton-mask.png` beside it): drop the file in and the photo gains
  // its animated eyes and mouth with no code change. A missing mask is
  // silence, not an error — probed once per portrait, never retried.
  useEffect(() => {
    if (!portrait && !portraits?.length) { orb.current?.setPortrait(null); return; }
    let live = true;
    // The smile ladder, when the character has one: load every frame, key the
    // studio's black surround to transparency once, and hand the set over.
    const load = (url: string) => new Promise<CanvasImageSource | null>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(keyPortrait(img));
      img.onerror = () => resolve(null);
      img.src = url;
    });
    if (portraits?.length) {
      void Promise.all(portraits.map(load)).then((frames) => {
        const ready = frames.filter((f): f is CanvasImageSource => f !== null);
        if (!live || !ready.length) return;
        orb.current?.setPortraitFrames(ready);
      });
      return () => { live = false; };
    }
    const url = portrait!;
    void load(url).then((img) => {
      if (!live || !img) return;
      // The cut-out mask rides alongside by file convention (`carlton.png`
      // looks for `carlton-mask.png` beside it): drop the file in and the
      // photo gains its animated eyes and mouth with no code change. A
      // missing mask is silence, not an error — probed once, never retried.
      const maskUrl = url.replace(/(\.[a-z0-9]+)?([?#].*)?$/i, "-mask$1$2");
      if (maskUrl === url) { orb.current?.setPortrait(img); return; }
      const mask = new Image();
      mask.onload = () => { if (live) orb.current?.setPortrait(img, mask); };
      mask.onerror = () => { if (live) orb.current?.setPortrait(img); };
      mask.src = maskUrl;
    });
    return () => { live = false; };
  }, [portrait, portraits]);
  useEffect(() => { orb.current?.hold(paused); }, [paused, animated]);

  useEffect(() => {
    if (!voice || !animated) return;
    const gate = micGate();
    let raf = 0, last = 0;
    const read = (now: number) => {
      const { getLevels: levels, getBands: bands } = audio.current;
      const l = levels?.();
      // Level meters sit far below 1 even for a loud voice; these bring speech to full scale.
      const level = l ? (listening ? l.mic * 5 : l.agent * 6) : 0;
      const b = bands?.();
      const dt = last ? (now - last) / 1000 : 0;
      last = now;
      // The mic's raw level carries the room, which the gate takes out of its
      // bands, so with bands to read it would undo the gate.
      orb.current?.setBands(voiceBands(b && (listening ? gate(b.mic, dt) : b.agent), listening && b ? 0 : level));
      raf = requestAnimationFrame(read);
    };
    raf = requestAnimationFrame(read);
    return () => { cancelAnimationFrame(raf); orb.current?.setBands({}); };
  }, [voice, animated, listening]);

  // The canvas is wider than the ball to leave room for its glow; the negative
  // margin keeps the layout footprint at exactly `size`.
  const box = size / WAVE_ORB_RADIUS;
  return (
    <canvas ref={canvas} aria-hidden
      style={{ display: "block", width: box, height: box, margin: (size - box) / 2, pointerEvents: "none", flexShrink: 0 }} />
  );
}
