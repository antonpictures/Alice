# Ask Alice — Chrome side panel

Alice inside Chrome, modelled on the attach menu Google just shipped for
Gemini in Chrome — with her own organs underneath instead of a cloud:

| Gemini in Chrome | Ask Alice |
|---|---|
| Current tab shared | **Current tab** ✓ — title, URL, selected text, and a screenshot of the tab ride on every ask (toggle in the attach menu) |
| Select from screen | **Select from screen** — drag a rectangle on the page; the cropped area attaches |
| Upload files | **Upload files** — images attach as pictures; text files ride as text |
| Personal Intelligence | **Personal Intelligence** — her memory of you (the same shared memory the Talk window uses) rides along; toggle it off per-ask |
| Skills › | **Skills ›** — her real skill list from the agent's `/skills` route; picking one rides on your next message |
| “Ask about selected text” | appears as a removable chip whenever you have text selected |
| Voice | Talk to her in the app (Flow/Talk window) — the panel is the typed twin |

Where Gemini's panel ends at the browser, hers doesn't: she can also act on
the machine (files, shell, apps) through the same tool loop, with permission
asks rendered right in the panel.

## Install (unpacked, dev)

1. Start Alice: `~/Desktop/OpenLive.command` (agent on `ws://127.0.0.1:47833`).
2. Chrome → `chrome://extensions` → enable **Developer mode** →
   **Load unpacked** → pick this `extensions/ask-alice` folder.
3. Click the ant toolbar icon (or press `Alt+A`) — the panel opens on the
   current tab.

## Connection

Defaults to `ws://127.0.0.1:47833`. If your agent runs with
`OPENLIVE_AGENT_SECRET` set, put the same token in the panel's ⚙ settings
(it rides as `?token=` on the socket and `x-openlive-secret` on `/skills`).

The agent trusts `chrome-extension://` origins on loopback
(`live/ws.ts` `loopbackOrigin`) and answers Private-Network-Access asks on
the handshake, so the panel connects the same way the Talk window does.

## Privacy

Everything stays on this machine: the socket is loopback, captures never
leave except to the model *you* configured for Alice. Tab sharing and
personal context are per-ask toggles, off means off.
