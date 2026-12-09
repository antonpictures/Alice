# Talking Avatar prototype (scratch, not in OpenLive)

A realistic-3D-face experiment for OpenLive, using
`@interviewflowai/talking-avatar` 0.3.1 (MIT). The orb remains OpenLive's
default face; this prototype exists so George can judge a realistic human
face before any integration (see `docs/AVATAR_NORA_RESEARCH.md`, Path B).

## Run it (George's test)

```bash
cd scratch/talking-avatar-proto
npm install   # first time only
npm run dev   # http://127.0.0.1:5199/
```

Open that URL in a **foreground** browser tab (background tabs freeze
WebAudio/rAF and she'll look asleep — that's Chrome, not the avatar).
Buttons: *Speak sample line* (local macOS `say` voice), *Speak my audio
file…*, *Mic → her mouth*, female/male avatar swap, listening/thinking pose.

## Measured (2026-12-09, M5, headless Chrome + SwiftShader)

- Avatar loads and renders: realistic Rocketbox woman (and a man), blinking.
- `speak(sample.wav)`: lip-sync model drives Oculus viseme morphs — verified
  by frame pair (mouth closed → parted mid-word).
- Display fps: 60 (headless software GL; real GPU will be at least this).
- Bundle if integrated as-is: JS 1.15 MB / 350 kB gzip (three.js), female
  .glb 821 kB, male .glb 1.02 MB, viseme model 1.04 MB. All self-hosted from
  the npm package — no CDN, no cloud, no API key.
- Licence: package MIT; Rocketbox avatars MIT; pin in THIRD_PARTY_NOTICES
  when integrating.

## Integration notes for later (not done)

- **Lazy load**: three.js must `import()` only when avatar mode opens —
  never in the default bundle (small marks/orb stay light).
- **Audio ownership**: `speak()` plays audio itself; OpenLive's voiceEngine
  owns playback through its own AudioContext. The clean bridge is
  `attachStream()` fed from a `MediaStreamDestinationNode` on that same
  context (streamDelayMs ~150 default), or sentence-clip `speak()` if the
  pipeline ever batches per sentence. Barge-in must call `stopSpeaking()` /
  `detachStream()` on cancel.
- **Status mapping**: avatar's `setStatus("listening" | "thinking")` maps to
  OpenLive's WakeOrbState; speaking is detected by the package from audio.
- **Fallback**: any load/GL failure → orb. Avatar mode is opt-in only.
