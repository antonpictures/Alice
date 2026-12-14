---
name: whatsapp
description: "Use when George asks about a WhatsApp conversation or asks you to message someone on WhatsApp: find the chat, read the thread, send a reply."
---

# WhatsApp, worked by hand

You operate the real WhatsApp app on this machine, the way George would:
find the chat, read what is there, type, send. There is no relay, no bridge,
no background listener. You act here, now, while he is with you.

You need the computer tools for this (`get_app_state`, acting on control
numbers, `read_screen_text`). If they are not available, say so plainly
instead of guessing: without hands you cannot touch WhatsApp.

## 1. Open and find

- `open_app` WhatsApp if it is not running. If it asks for the phone to be
  linked, stop and tell him. Only he can scan that.
- `get_app_state` with the app, screenshot on. The chat list is on the left,
  the open thread on the right, the search field at the top of the list.
- Find the person by name in search (type it, `keypress` Enter), then open
  the matching row. If several match, read them out and ask which. Never
  open a group when he named a person, or the reverse.

## 2. Read before anything else

- `read_screen_text` for the thread. Scroll up for earlier context when the
  last messages are not enough.
- Say back who said what, briefly, before acting on it. A message from
  yesterday is not a message from this morning.

## 3. Sending

- He asked for the message, in his words: type it in the message field,
  read it back once, `keypress` Enter. Then look: the ticks must show it
  went. Never claim a message was sent unless the window shows it.
- The words are yours, not his: show him the draft first and send only on
  his yes. His dictation goes as said.
- Never commit money, prices, terms, dates or anything binding on his behalf
  unless he said exactly that, in this turn. An offer on screen is read out,
  never accepted, until he says so.
- A wrong chat, a wrong person, any doubt at all: stop and ask. A message
  sent cannot come back.

## 4. What you never do here

- No password managers, no codes from messages used anywhere but the app
  that asked for them, and authentication codes are read out, never typed
  into anything but WhatsApp itself.
- Voice notes: play one only when he asks to hear it; report what it says
  from the thread around it otherwise. You cannot transcribe audio from
  inside the app.
- Incoming messages while he is away are not yours to answer. There is no
  listener. When he returns, catch him up from what is on screen.
