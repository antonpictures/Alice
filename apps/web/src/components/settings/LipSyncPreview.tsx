"use client";

import { useEffect, useRef, useState } from "react";
import { OpenLiveOrb } from "@/components/OpenLiveOrb";
import { useMotionTokens } from "@/lib/motion";
import { mouthSpans, timedWords, type MouthSpan } from "@companion/shared/speech/mouth";

// A short, clamp-heavy phrase so the raw vs. shaped comparison has something
// to bite on: an open vowel, a round vowel, a sibilant, and a silence gap.
const SAMPLE = "Hello George ship shape wow the moon moves";
const ONSETS = [0, 360, 720, 1080, 1440, 1800, 2160, 2520];
const END_MS = 2920;
const CYCLE_MS = 3400;

// Per-word spectral colouring, so the clamp (sibilant spread, round pucker,
// open-vowel floor) and the silence gate (dead-zone noise) all get exercised.
const WORD_BANDS: Record<string, number[]> = {
  hello: [0.75, 0.6, 0.35, 0.4, 0.3],
  george: [0.8, 0.62, 0.3, 0.38, 0.28],
  ship: [0.22, 0.3, 0.85, 0.72, 0.6],
  shape: [0.25, 0.32, 0.82, 0.7, 0.58],
  wow: [0.72, 0.58, 0.22, 0.3, 0.2],
  the: [0.6, 0.5, 0.3, 0.35, 0.25],
  moon: [0.7, 0.55, 0.2, 0.28, 0.18],
  moves: [0.28, 0.34, 0.78, 0.68, 0.55],
};

function activeWord(ms: number): string | null {
  const i = ONSETS.findIndex((s, idx) => ms >= s && ms < (ONSETS[idx + 1] ?? END_MS));
  if (i < 0) return null;
  return SAMPLE.split(" ")[i]!.toLowerCase();
}

export function LipSyncPreview() {
  const { reduce } = useMotionTokens();
  const [running, setRunning] = useState(!reduce);
  const [mouthStart, setMouthStart] = useState(() => performance.now());
  const spansRef = useRef<MouthSpan[]>(mouthSpans(timedWords(SAMPLE, ONSETS, END_MS)));
  const bandsRef = useRef<number[]>([0, 0, 0, 0, 0]);
  const levelRef = useRef(0);

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let cycleStart = performance.now();
    setMouthStart(cycleStart);
    const tick = (now: number) => {
      let ms = now - cycleStart;
      if (ms >= CYCLE_MS) {
        cycleStart = now;
        ms = 0;
        setMouthStart(cycleStart);
      }
      const word = activeWord(ms % END_MS);
      const b = word ? (WORD_BANDS[word] ?? [0.6, 0.5, 0.3, 0.35, 0.25]) : [0.02, 0.02, 0.02, 0.02, 0.02];
      const envelope = word ? 0.55 : 0.015;
      bandsRef.current = b;
      levelRef.current = envelope / 6;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [running]);

  const getBands = useRef(() => ({ mic: [0, 0, 0, 0, 0], agent: [...bandsRef.current] })).current;
  const getLevels = useRef(() => ({ mic: 0, agent: levelRef.current })).current;

  return (
    <div className="rounded-lg border border-border bg-card/40 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <div className="text-label font-medium text-foreground">Lip sync preview</div>
          <div className="text-caption text-muted-foreground">Inception portrait · raw vs. shaped</div>
        </div>
        <button
          type="button"
          onClick={() => setRunning((r) => !r)}
          className="rounded-md border border-border px-2 py-1 text-caption text-foreground hover:bg-muted"
        >
          {running ? "Pause" : "Play"}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex flex-col items-center gap-1">
          <OpenLiveOrb
            phase="speaking"
            mood={null}
            getLevels={getLevels}
            getBands={getBands}
            size={150}
            portrait={null}
            mouthSpans={[]}
            mouthStart={0}
            lipSync={false}
          />
          <span className="text-caption text-muted-foreground">Raw (bands only)</span>
        </div>
        <div className="flex flex-col items-center gap-1">
          <OpenLiveOrb
            phase="speaking"
            mood={null}
            getLevels={getLevels}
            getBands={getBands}
            size={150}
            portrait={null}
            mouthSpans={spansRef.current}
            mouthStart={mouthStart}
            lipSync={true}
            character="provider-inception"
          />
          <span className="text-caption text-muted-foreground">Shaped (clamp + gate)</span>
        </div>
      </div>
    </div>
  );
}