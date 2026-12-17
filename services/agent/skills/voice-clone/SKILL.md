---
name: voice-clone
description: "Use when George gives a voice clip or asks to clone a voice into a named voice profile, or attach a voice to a character."
---

# Cloning a voice

A voice comes from one clean clip. You take the clip, keep 5 to 30 good
seconds of it, write down what it says, save it as a profile named after
the person, and point a character's card at that profile.

## The clip

- Best is one speaker, no music, no phone-line hiss, talking in sentences.
- Convert whatever arrived to 16-bit mono WAV at 24 kHz with ffmpeg:
  `ffmpeg -i in.m4a -ac 1 -ar 24000 -sample_fmt s16 out.wav`.
- Trim to the cleanest 15 to 25 seconds (use `-ss` and `-t`). Shorter than
  5 seconds is refused; past 30 seconds the reference drags.
- Transcribe it for the profile's transcript: on-device Whisper, or type what
  you clearly hear. The transcript has to match the audio or the clone
  sounds wrong.

## Consent

Cloning someone's voice needs their permission. George asking to clone his
own voice, or a voice he says he has permission for, is consent. Anyone else:
ask first and say so.

## Saving it

- In the app: Settings → Voice → Your voices, record or upload, check the
  transcript, save with the person's name.
- Or over the local API: `POST /api/voice/profiles` with
  `{ name, transcript, wavBase64, consent: true }`. The reply carries the
  profile `id`.
- The clone runs on this machine (Chatterbox-Turbo, MIT, via the local agent), nothing is
  uploaded.

## Attaching a voice to a character

A character's card (`characters/<id>/CHARACTER.md`) takes the profile id and
the engine that speaks it:

```
ttsVoice: <profile id>
ttsEngine: clone
```

The reply then speaks in that voice whenever the character holds the floor.
A stock voice id instead (like `am_michael`) needs no engine line; it plays
on the user's own engine. No engine line on a profile id means the clone
will not play. If the profile is gone, the reply falls back to the user's
own voice.
