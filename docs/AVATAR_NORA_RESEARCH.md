# Closer to Nora — research notes (2026-12-09)

Question: what new research/code gets Imperial Daily closer to Nora AI tech,
without breaking the working orb?

## What Nora actually is

Nora (and Emma) are personas from Nuance Labs (Seattle; three ex-Apple
researchers), launched Nov 2026 on **Nuplex**, a closed full-duplex
audio-visual foundation model: it listens, speaks and expresses in the same
moment, predicting next audio+video the way a language model predicts next
words. Faces/voices are built from filmed actress performances (Nora:
Brinda Dixit). Turn-taking is signalled with the eyes — she looks at you
while listening, averts her gaze while speaking, looks back at turn end.
No technical paper. A Nuplex Beta API exists behind sign-in (no public
price; you cannot upload your own face/voice; custom faces by arrangement;
biometric-data terms; region-restricted). **It cannot be replicated locally
from parts — only consumed as a cloud API if access is granted.**

## What changed since the last look (the old blockers, re-measured)

1. **Audio2Face → ARKit solver: SOLVED on paper, measured (QtMeshEditor
   #1019/#1067, Sep 2026).** NVIDIA ships `bs_skin.npz` with Mark's own
   ARKit-52 vertex deltas. Pipeline: audio → 301 coefficients (plain ONNX
   Runtime on Apple Silicon works, ~0.17 s/frame CPU; MLX Swift port in
   soniqo/speech-swift also exists) → PCA vertex reconstruction
   (`model_data.npz`) → bounded least-squares fit against the ARKit deltas
   → 52 weights. Weights are topology-independent, so no mesh-correspondence
   problem. 43/52 poses solver-active; brows/blinks/eye-look (9) are not
   predictable from audio — keep driving those ourselves.
   License: A2F weights = NVIDIA Open Model License (usable, NOTICE file
   required). **Audio2Emotion model = separate restrictive license — do
   not ship it; use default/manual emotion vectors.**
2. **Drop-in browser lip-sync matured.** `interviewflowai/talking-avatar`
   (MIT: SDK + 1 MB model + avatars + three.js renderer; model listens to
   audio, no phoneme timings needed; two built-in Rocketbox humans) and
   `three-vrm-lip-sync` (MFCC/uLipSync port for @pixiv/three-vrm) both run
   in-browser today.
3. **Google GNM Head (2026, Apache-2.0).** Parametric 3D head from real
   scans: 253 identity + 383 expression controls incl. eyes/teeth/tongue.
   Blender importer exports GLB morph targets. A demo
   (`majidmanzarpour/threejs-talking-avatar`) already drives a rigged GNM
   head in three.js from Kokoro phone timings, with a deterministic
   prosody layer (brows, gaze, head beats, affect, blinks) — the closest
   open Nora-behaviour stack found. Caveats: no hair/body/texture model
   yet; demo is a single-commit reference, not a production dependency;
   GNM's expression basis is its own, not ARKit-52.
4. **Photoreal 2D talking heads on Apple Silicon.**
   `Ampixa/talkinghead` (Apache-2.0): native CoreML ~36 ms/frame (~27 fps)
   on M4 Pro, ~1.7 GB peak memory, 169 MB download — fits this 24 GB M5.
   Its browser/WebGPU path is ~245 ms/frame (not realtime), so it would
   need a native sidecar. **Excluded:** AvatarVoice/AvatarForcing (needs
   32 GB; CC BY-NC = non-commercial), AVTR-1 (open weights incl. a
   listening-track stream, but CUDA/TensorRT only).

## Ranked paths for Imperial Daily (orb stays default/working throughout)

| Path | What | Effort/risk |
|---|---|---|
| **A. Nora behaviours on the orb** | Gaze aversion while speaking + look-back at turn end (Nuance's eye-contact turn signal), listening nods, brow beats. The perceived "alive" is mostly these cues, not lip perfection. | Hours, in `orbFace.ts`; zero new deps |
| **B. Drop-in 3D face prototype** | `talking-avatar` (MIT) in `scratch/`, behind a toggle; measure fps/look on this M5 before any integration. | 1–2 days prototype |
| **C. Photoreal photo face** | ampixa native CoreML sidecar: photo + TTS audio → 25 fps frames streamed to the stage. | Medium (sidecar + frame transport) |
| **D. Proper local build** | A2F (MLX Swift) → PCA+least-squares solver (new Rust crate — linear algebra, no renderer risk) → ARKit weights → ARKit-rigged avatar (GNM-derived GLB or VRM PerfectSync). Skip Audio2Emotion model; ship NVIDIA NOTICE. | The serious project; now feasible |
| **E. Nuplex API** | Try the beta API for the real Nora. Cloud, closed, biometric terms, no own-face upload. | Access/price unknown |

Recommendation: A now (pairs with the Listening sounds toggle George just
enabled), B as a scratch prototype next, D only if B proves a 3D face is
worth it. C if a photo-real face is the goal instead of a 3D avatar.
