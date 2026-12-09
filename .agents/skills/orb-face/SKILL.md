# Skill: orb face

Use when touching the avatar face: eyes, lips, blinking, gaze, or orb
rotation. Files: `apps/web/src/lib/orbFace.ts` (pose driver + all shaded
eye/lip drawing), `apps/web/src/lib/waveOrb.ts` (WebGL2 shader + 2D canvas
pass), `apps/web/src/components/OpenLiveOrb.tsx` (`face` prop).

Traps, learned the hard way:

- The face draws **into the orb's existing 2D canvas pass** after
  `drawImage` (`waveOrb.ts`). The WebGL shader is only rotated
  (`uFaceRot`, 90° vertical behind the face orbs) — never replaced.
- Tuning is constants in `orbFace.ts` (alpha, geometry, iris hue). The
  shipped look: sclera gradient, hazel iris with limbal ring/streaks/
  catchlights, lid shadow; lips have a gradient body at rest and
  cavity + teeth + tongue when open. Change numbers, not structure,
  unless asked.
- Mouth travel is ~45% stronger on agent voice than user voice, and hums/
  backchannels ("mm-hmm") must move the mouth too. Eye contact: avert
  while speaking, glance back ~3.2 s, land on the listener.
- One shared WebGL2 context per page; frames are copied into each orb's
  2D canvas. `WaveOrbMood` (warm|playful|serious|curious|tired|excited)
  drives expression.

Verify: `pnpm test` (orb/lint suites), then a real call — realistic
eyes/lips, hum movement, eye-contact cycle — reported by George.
