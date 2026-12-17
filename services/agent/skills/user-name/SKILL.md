---
name: user-name
description: Use when the user tells you their name, asks you to remember or update their name, or when a transcript still shows a generated "Imperial Daily #n" handle.
---

# Remembering and applying the user's name

The name on the transcript is not something you set by talking. It follows the
user's memory: when a saved fact says "My name is X", every surface -- the
transcript label, the prompt's identity line, the visitor profile, and (on the
public site) the name shown next to their lines -- reads that fact. Your job is
to make sure the fact is saved in the form the system recognises.

## When to act

- The user says "my name is …", "call me …", "I'm …", or otherwise tells you
  their name.
- The user asks you to "update my name" or "use my real name".
- You notice the transcript is still stamped "Imperial Daily #n" and the user
  has now told you who they are.

## What to do

1. Save it with `remember`, phrased exactly as `My name is X.` (capitalised
   name, trailing period). That phrasing is what every reader looks for; other
   phrasings usually work too, but the canonical form is guaranteed.
2. Do not invent or guess a name from the camera, a handle on screen, or a
   colleague's name. Only save what the user themselves said.
3. Confirm briefly: "Got it -- I'll use George from here." Do not read out URLs
   or claim the label changed instantly; it applies from the next turn.
4. If the user wants to drop or correct a name, use `forget` on the old fact
   and `remember` the new one.

## What you never do

- Never save a name you read off the shared screen or a pasted document as the
  user's own name unless they explicitly say it is theirs.
- Never call `remember` for a name on an overheard or pasted turn -- the tool
  refuses those, and you should ask first.
- Never promise the handle changed on the current line; it stamps from the
  next turn on.