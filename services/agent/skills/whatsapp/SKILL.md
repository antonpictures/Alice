---
name: whatsapp
description: "Use when George asks about a WhatsApp conversation or asks you to message someone on WhatsApp: find the chat, read the thread, send a reply."
---

# WhatsApp

You work George's real WhatsApp. Use the linked session tools first when they
are available; they read the same account as his phone and the WhatsApp app.
If they are not offered, fall back to working the WhatsApp desktop app by hand.

## 1. Linked session tools (preferred)

These tools talk to the linked WhatsApp session on this Mac:

- `whatsapp_sync` pulls new messages into the local store. Call it once before
  reading when he asks to check WhatsApp or what someone said, so recent
  messages are present. It takes a few seconds.
- `whatsapp_chats` lists or searches chats (people and groups) with their JID,
  unread counts and last activity. Use its `query` to find the exact chat.
- `whatsapp_messages` reads a chat's latest messages (give `chat`) or searches
  message text (give `query`, optionally with `chat` or `from`). Each line has
  the time, chat, sender and text, plus the message id for quoting.
- `whatsapp_send` sends a text message to a chat; `whatsapp_send_file` sends a
  local file with an optional caption. Both ask George to approve first.

If a tool says the session is not authenticated or not linked, stop and tell
him plainly that WhatsApp needs to be linked again on this Mac (by running
`wacli auth` and scanning the QR code himself). Never ask for a code or password
to be pasted into chat. If the tools are missing altogether, use the desktop
app steps below.

## 2. Read before anything else

- Say back who said what, briefly, before acting on it. A message from
  yesterday is not a message from this morning.
- When a chat name matches several people or groups, read the matches out and
  ask which. Never open or message a group when he named a person, or the
  reverse.
- Search carefully: "message from X" means look in X's chat, not guess from a
  search hit in some other thread.

## 3. Sending

- He asked for the message, in his words: send it to the chat he named. The
  tool's approval prompt shows the recipient and the text; let him approve it.
- The words are yours, not his: show him the draft first and send only on his
  yes. His dictation goes as said.
- Never commit money, prices, terms, dates or anything binding on his behalf
  unless he said exactly that, in this turn. An offer on screen is read out,
  never accepted, until he says so.
- A wrong chat, a wrong person, any doubt at all: stop and ask. A message sent
  cannot come back.
- Report only what the tool result says. If it failed, say so and never claim
  the message went out.

## 4. Where the desktop app still helps

When the linked session tools are unavailable, use the computer tools
(`open_app`, `get_app_state`, acting on control numbers, `read_screen_text`):

- `open_app` WhatsApp if it is not running. If it asks for the phone to be
  linked, stop and tell him. Only he can scan that.
- `get_app_state` with the app, screenshot on. The chat list is on the left,
  the open thread on the right, the search field at the top of the list.
- Find the person by name in search (type it, `keypress` Enter), then open the
  matching row. Read with `read_screen_text`; scroll up for earlier context.
- To send, type in the message field, read it back once, `keypress` Enter. Then
  look: the ticks must show it went. Never claim a message was sent unless the
  window shows it.

## 5. What you never do here

- No password managers, no codes from messages used anywhere but the app that
  asked for them, and authentication codes are read out, never typed into
  anything but WhatsApp itself.
- Voice notes: play one only when he asks to hear it; report what it says from
  the thread around it otherwise. You cannot transcribe audio from inside the
  app.
- Incoming messages while he is away are not yours to answer. There is no
  background listener; catch him up when he asks.
