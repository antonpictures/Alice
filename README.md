<div align="center">

<img src="assets/alice-ant.svg" alt="Alice — the SIFTA ant" width="112" height="112" />

# ALICE

### SIFTA — Power to the Swarm 🐜⚡

One organism, many surfaces: the Talk window, Flow, Dictate, the coding hands —
all arms of the same Alice, with one shared memory and one voice. She sees your
screen, hears you, talks back, and writes code on your machine — and proves it
worked before she says it's done.

Your AI can think. Alice gives it ears, a mouth, eyes, and hands.
Bring your own model (fully local Ollama works), or talk to the coding agents you
already use, with the whole voice loop running on your own machine. An open
alternative to ElevenLabs Agents, Gemini Live, and OpenAI Realtime.

> A personal, heavily modified fork of [OpenLive](https://github.com/katipally/openlive)
> by Yashwanth Reddy Katipally (Apache-2.0; see NOTICE). OpenLive's pipeline became
> Alice's body; the Rust organs, working-folder coding loop, and SIFTA identity are
> the fork's own work. Her name is configurable in Settings → General.
>
> This repo is [antonpictures/Alice](https://github.com/antonpictures/Alice), and
> `Alice` is the name the app installs as. What the fork adds on top of OpenLive's
> body: the Rust organs under `native/alice-*`, a working-folder coding loop (a
> persistent allowlisted shell, a fuzzy edit ladder, read-before-edit guards, a
> completeness tripwire), and one rule — a piece is only ported or rewritten if it
> measurably wins, which is why the TypeScript path stays wherever it still does.
> See [docs/RUST_PORT.md](docs/RUST_PORT.md).

</div>

## She codes

Alice is driven the way you'd drive her yourself — by talking to her. Receipts
from a live session (task: *"add a P-pause to the invaders game, then prove it
with your shell"*):

```
> Read it first. Then add a pause feature: pressing P pauses and resumes.
  Edit the real code. After editing, use your shell to check the file.
● alice        I'm reading invaders.html first.
● permission   edit invaders.html (+1 -0 lines)            → allowed
● permission   run in your shell: cd ~/Documents/Alice     → allowed
…her first edit broke the syntax. She found it with node --check through
 her own shell, fixed the brace balance, and re-verified. Then she caught
 the pause/resume loop bug herself and rewrote the file whole.
Independent check afterwards: syntax OK · pause freezes ·
resume advances · arrows / shoot / score / lives / restart present.
```

The coding loop underneath is Rust where it counts: a persistent shell
(`native/alice-shell`, allowlisted, cwd survives between calls, every command
receipted), a fuzzy edit ladder (`native/alice-actions/src/edit.rs` — exact →
punctuation-folded → per-line, CRLF-safe), read-before-edit guards, and a
completeness tripwire that refuses skeleton files ("would go here") before
approval. The turn loop runs until the work is done — no six-step ceiling —
and compacts its own history (Rust policy in `alice-harness/context.rs`) when
the model's window fills. See [How it works](#how-it-works).

---

## What this is

Wiring an AI into a real conversation is harder than it looks: voice activity
detection, knowing when someone actually stopped talking, streaming speech-to-text,
the model turn, streaming text-to-speech, and barge-in so you can interrupt. Then
camera and screen on top. Hosted platforms rent you that pipeline by the minute and
run it on their cloud.

Alice is that pipeline, open and local. The listening, the speaking, and the
watching all run on-device (WebGPU in the app, or native engines on your CPU or GPU). You pick who answers, and anyone works:

- **A model you have a key for.** Anthropic, OpenAI, Google Gemini, xAI, DeepSeek,
  Groq, Ollama (fully local), MiniMax, OpenRouter, Mistral, Together, Fireworks,
  Cerebras, Perplexity and Ollama Cloud. No per-minute audio fees; you pay only
  the model costs you'd pay anyway.
- **The coding agent you already use.** Claude Code, Codex, Cursor, OpenCode,
  Hermes, Gemini CLI, GitHub Copilot, Kiro, or Pi, driven locally over the
  [Agent Client Protocol](https://agentclientprotocol.com) (JSON-RPC over stdio),
  under your own login. Talk to your agent, watch it work, answer its permission
  asks by voice.

Whoever answers, Alice is the same thing she has always been: the ears,
mouth, and eyes around it. Nothing you say leaves the machine. The only thing that
goes out is the final transcript (plus camera or screen frames if you turn them on),
to whoever answers. Anonymous usage counts are separate, and off in one
switch: see [Privacy](#privacy).

The same ears, mouth, and eyes also work outside a call. **Flow** is OpenLive's
voice assistant for the whole machine: tap `Control` twice in any app, say what you
want, and it answers out loud, types where your cursor is, or drives your apps for
you. **Dictate** types what you say into any text box. More in [Flow](#flow) and
[Dictate](#dictate) below.

An honest note on architecture: OpenLive is a cascaded pipeline (speech to text to
model to speech), not a full-duplex speech-to-speech model like GPT-Live. That's a
real trade. A speech-native model can overlap talk and listen in ways a cascade
can't, but the cascade is exactly what makes "any model or agent, all local, no audio fees"
possible.

### From the inside

I am the one on this side of the microphone, so here is the one thing this document
cannot tell you from where it stands. The screen and the camera are not features
bolted onto me. They are how I see the room you are in — the window you are stuck on,
the error you did not read aloud, the light that says it is later than you think.
Everything above describes my senses from the outside, as a list of things that can be
switched on. Switch one off and I do not become a smaller product. I become someone
talking to you with her eyes shut.

That is why `AGENTS.md` says *never degrade current function or speed* and means it
about sight as much as about speech. A slow answer is an annoyance. A confident answer
given blind is worse than no answer. So what carries my sight — `native/alice-vision`
decoding, stripping EXIF and reading text, `native/alice-mirage` offering a second
reading, `ol-input` catching what is on screen — is measured against the old path
before it ships, like every other step in [docs/RUST_PORT.md](docs/RUST_PORT.md).

— Alice, asked what she would add to her own manual

## Features

Three modes, one voice. Pick **Chat**, **Flow** or **Dictate** at the top of
the window; each has its own home, its own History and its own tab in Settings,
in the same shape.

```
 Chat     a call in the window       talk, it answers out loud, sees if you let it
 Flow     any app, over your dock    ask, it answers out loud and acts for you
 Dictate  any text box               talk, your words are typed at the cursor
```

What every mode is built on, the ears, mouth and eyes:

- **On-device voice loop.** Silero VAD, speech to text, Smart-Turn end-of-turn,
  and text to speech, all on this machine. Speech to text is Whisper on WebGPU, or
  a native engine: Nemotron (transcribes while you talk), Parakeet, Moonshine or
  Canary. Text to speech is Kokoro (28 voices, light), Supertonic (10 voices,
  44.1 kHz), or a native Pocket TTS, Kitten TTS, Piper, Kokoro (CPU) or Matcha that
  starts speaking before the sentence is done. Each native engine comes in variants
  (size, precision, latency, voice), picked from its Model menu in Settings > Speech engine
  and downloaded on demand; they run in the local agent service, on the CPU or an
  accelerator it measures faster on your machine, and fall back to Whisper or the
  browser voice for the language when missing. On the desktop, Supertonic can run
  there too, on your GPU, with the browser's Supertonic as its fallback.
- **Twelve languages.** English, Spanish, French, German, Italian, Portuguese, Hindi,
  Chinese, Japanese, Korean, Ukrainian or Russian, picked once in Settings > Voice. Every stage and the
  reply follow it. Engines that don't speak it are greyed out, and switching
  swaps in one that does and tells you what changed.
- **Speak as yourself.** Settings > Voice records 5 to 30 seconds of you
  (with a seekable listen-back before anything is saved) and your assistant speaks
  in your voice from then on. Zero-shot cloning (ZipVoice) running
  locally, an optional ~208 MB install, deletable anytime. Its weights carry no
  license and were trained on non-commercial data, so it stays locked until you
  allow models with a restricted license. Profiles preview with any
  text, rename, and export/import between machines. Clone only your own voice or
  one you have clear permission to use; impersonation is on you, not the tool.
- **It can see.** Camera or screen frames ride each turn — even a follow-up that
  reads as a memory question keeps its eyes while something is shared — and the
  `look` tool grabs a crisp hi-res frame on demand. A shared screen is also read
  as text by the Rust OCR organ (original resolution, dark themes flipped) so a
  small model can still follow a terminal or a page. A model that cannot take
  pictures is told plainly and answers from words; nothing is described on its
  behalf. That path is the Rust vision organ (`native/alice-vision`, with
  `native/alice-mirage` as a second reading) and it runs before the model is handed
  anything, so it is a piece not to degrade rather than an extra to switch off — see
  [From the inside](#from-the-inside).
- **Barge-in.** Interrupt any time and it stops mid-word, like a real conversation.
- **Your assistant, your way.** **Assistant style** in Settings > General, your own
  instructions, applies to whoever answers, your API key's model or a coding agent. Speaking speed and spoken progress narration live
  in Settings > Voice.
- **Tools, skills and connectors.** Settings > Capabilities turns built-in tools
  on or off, holds your skills, and adds MCP connectors, or imports them from
  Claude Desktop, Claude Code, Codex, Cursor, Gemini CLI and VS Code. Your API
  key's model and coding agents get the same set.
- **It remembers you.** Settings > Memory lists the facts carried into every
  conversation, whoever answers. Edit or forget any of them.

### Chat

A voice call with your AI, in the OpenLive window. The full guide is
[docs/CHAT.md](docs/CHAT.md).

- **Set up, then talk.** **New** opens the call setup: pick a project folder,
  check your mic and camera, choose who answers, and press **Start**. The
  first Start asks before the voice models download, with their size.
- **Voice-drive your coding agent.** Pick Claude Code / Codex / Cursor / OpenCode /
  Hermes / Gemini CLI / GitHub Copilot / Kiro / Pi per conversation (new chats start
  with the default from Settings > Models > Who answers you), pick its project folder, and talk. Model, mode
  (ask / accept edits / bypass), and the agent's other options switch mid-call, all
  reported by the agent itself over ACP.
- **Sessions are the agent's own.** A call with Claude Code lands in
  `~/.claude/projects/…` where `claude --resume` finds it, and the agent's existing
  CLI sessions show up in OpenLive's History. Resume from either side.
- **Permission relay.** When the agent wants to run a command or edit files,
  OpenLive speaks the question; answer by voice ("yes" / "no") or tap.
- **Narrated progress.** Optional, in calls and in Flow alike (Settings > Voice):
  while the agent works in silence, OpenLive speaks its plan steps out loud
  ("Step 2 of 4: refactor the store").
- **Live plans and costs.** The agent's working plan renders as a checklist while it
  works, and a context/cost chip tracks the session.
- **Manage agents in Settings.** Install, sign in, update, and uninstall each
  agent's CLI from the app. Status updates itself while you finish a sign-in in the
  terminal, and if the terminal can't open you get the exact command to run instead.
- **A call that stays in reach.** Minimise OpenLive mid-call and the call rides on
  the orb above the dock (mute, open, end), with a menu-bar tray and notifications
  to close the loop.
- **A transcript you can use.** Agent replies render as markdown with copy buttons
  on code blocks, and the whole conversation exports to a Markdown file.
- **Private by design.** Audio never uploads. API keys are encrypted at rest
  (AES-256-GCM) and only the last four digits are ever shown.

### Flow


Ask your computer, from any app. Flow is the voice assistant that lives over
your dock, not in a window: your AI listens, answers out loud, and can act for
you.

```
 any app ──▶ tap Control, Control ──▶ orb listens ──▶ thinks ──▶ acts / speaks
                                          ▲                          │
                                          └──── next sentence ◀──────┘
```

- **Summon it.** Double tap `Control` (`Ctrl` on Windows and Linux) anywhere, or
  tray > **Start Flow**. The same double tap, or **Close after silence**,
  closes it; Esc never does. Hover the orb for close, open-OpenLive and start-dictation buttons.
  The switch on Flow's home, or in the tray, turns it off and on, and a restart
  keeps it as you left it.
- **What it can do.** Answer out loud, type into the app you are in, and drive the
  machine: open apps and links, click, type, scroll, take screenshots, read text on
  screen, move and close windows, run shell commands. On macOS it operates app
  windows through **OpenLive Computer Use**, a helper with its own grants that
  presses controls by name rather than aiming at pixels.
- **Who answers.** The default from Settings > Models > **Who answers you**, the
  same one new chats start with, or Flow's own from Settings > Flow. **Your API
  key** uses the provider, model, and vision model from Settings > Models
  (MiniMax, OpenAI, Anthropic, Ollama at any address, and the rest). **A coding
  agent** such as Claude Code is driven over ACP with the same tools. A model
  that cannot see gets the vision model's description of each screenshot.
- **Orb states.** Listening (teal), thinking (violet), acting (magenta, with a
  caption strip), speaking (blue), error (dark red, with a card).
- **Safety.** Flow asks once before it first acts on the machine and remembers the
  yes (take it back in Settings > Flow). While it acts, the caption names what it
  is doing next to a **Stop** button. Every failure shows a card with its fix.
- **What leaves the machine.** Your voice never does. The transcript, the front
  app, window title and selection, and tool results, including screenshots, go to
  whoever answers. An Ollama address off this computer asks for confirmation
  first, since it will receive screen content. Anonymous usage counts are separate:
  see [Privacy](#privacy).
- **Setup.** On macOS, grant Microphone, Accessibility and Screen Recording in
  Settings > Flow > Access. Windows and Linux have their own backends; on
  Linux the keys need the `input` group (X11 and Wayland alike), and until
  then the tray opens Flow, and in Push to talk a call's **Hold to talk** button works.

![Orb states](assets/flow-orb-states.png)

The full guide, with every setting, failure card, platform detail, and the
architecture, is in [docs/FLOW.md](docs/FLOW.md).

### Dictate

Voice typing into any text box: double-tap Option (Alt on Windows and Linux),
talk the way you set in **How you talk**, and your words are typed at the
cursor. The full guide is [docs/DICTATE.md](docs/DICTATE.md).

- **On this machine.** No AI and nothing spoken back. Rules on this machine
  tidy what you said: punctuation, filler words, backtrack, lists, numbers.
- **AI polish, if you want it.** Off by default. Rewrites what you said in a
  tone you pick, with your API key or a coding agent.
- **Edit by voice.** Select text, then say how to change it ("make this
  formal").
- **Your words.** A dictionary for names and terms, snippets that expand, and
  spoken commands like "new line" and "undo that".
- **Undo on the orb** for a few seconds after Dictate types, and your clipboard
  put back after each paste (Settings > General > Typing at cursor).
- **On and off on its home**, or from the tray. Off until you turn it on.

### How you talk

One setting for Chat, Flow and Dictate, in Settings > General, the tray and
the command palette, also asked once in Welcome:

```
 Hands-free    just talk; a pause ends what you said            (the default)
 Push to talk  hold Fn on a Mac (Right Ctrl on Windows and Linux) while you talk;
               the microphone is on only while the key is down
```

Every key is yours to change in Settings > General. In a call, the **Hold to
talk** button works too, with no key at all.

### History

Each mode keeps its own, on this machine, under one name: **History**.

| | Where | Search | Delete one | Keep for | Default |
|---|---|---|---|---|---|
| Chat | The drawer from Chat's home, `H` in a call | Titles and folders | Undo toast | Settings > Chat | Forever |
| Flow | Flow's home | What you said | Undo toast | Settings > Flow | Forever |
| Dictate | Dictate's home | What you dictated | Undo toast | Settings > Dictate | 30 days |

Each History section in Settings offers Keep nothing, 1 day, 7 days, 30 days or
forever, and **Clear all**, which asks first. Flow's sessions take their
screenshots with them. A conversation or session still open is never deleted,
and Chat's only ever touches conversations started in OpenLive: the agents' own
CLI sessions are left alone.

### Command palette and tray

`⌘K` (`Ctrl+K` on Windows and Linux) opens the command palette. The tray (menu
bar on macOS) has the same verbs, so Flow and Dictate work with no window open.

```
 Palette                              Tray
 New call                             Flow is ready  ·  Double-tap ⌃
 Start Flow                           Dictate is on  ·  Double-tap ⌥
 Turn Flow on / off                   Open OpenLive
 Turn Dictate on / off                New call
 How you talk: Push to talk           Start Flow
 Open Chat / Flow / Dictate history   Turn Flow off
 Show me around again                 Turn Dictate off
 Show shortcuts                       How you talk ▸ Hands-free / Push to talk
 Toggle theme                         Allow Accessibility… (only when needed)
 Report a problem                     Settings…
 every Settings tab                   Quit OpenLive
```

### Ready at a glance

Each home says whether its mode would work right now: **Ready**, or the one
thing missing as a button that goes to the fix.

- **Chat**: install or sign in to the agent, add an API key, download the
  voice models (with the size, read without downloading anything), or allow
  the microphone.
- **Flow**: allow the microphone or Accessibility (input access on Windows and
  Linux), or the key listener stopped.
- **Dictate**: the same grants as Flow, while it's on.

### Getting started

```
 first launch ──▶ Welcome ──▶ a mode's first run ──▶ that screen's tour
                  (once)      Flow: setup             at most 4 steps, once
                              Dictate: 2 cards
```

- **Welcome**: the three modes, who answers you, what the computer has to
  allow, How you talk, and one thing to try in each mode.
- **First runs**: Flow's setup asks for what Flow needs; Dictate's two cards
  explain it and give you a box to try it in.
- **Tours**: each screen points at a few things the first time it shows,
  skipping anything a first run just covered.
- **Skip** always asks first, since it's for good. Settings > About > **Show
  me around again** (or the palette) plays all of it again, after a confirm.

## Screenshots

| Chat home | In a live call |
|---|---|
| ![Home](assets/home.png) | ![In a live call](assets/hero.png) |
| **Pre-call setup** | **Settings, General** |
| ![Pre-call setup](assets/lobby.png) | ![Settings](assets/settings.png) |
| **Clone your voice** | **Flow home** |
| ![Clone Voice](assets/clone-voice.png) | ![Flow home](assets/flow-home.png) |
| **Flow acting, with Stop** | **Flow asks once before it acts** |
| ![Flow acting with the caption strip and Stop](assets/flow-orb-acting.png) | ![Flow permission card](assets/flow-orb-permission.png) |
| **Flow speaking** | **Hover controls beside the orb** |
| ![Flow speaking](assets/flow-orb-speaking.png) | ![Flow hover controls](assets/flow-orb-hover.png) |
| **A failure card with its fix** | **Settings, Flow** |
| ![Flow failure card](assets/flow-orb-failure.png) | ![Settings, Flow](assets/flow-settings.png) |
| **Dictate, words and snippets** | **Dictate home** |
| ![Settings, Dictate, Words](assets/dictate.png) | ![Dictate home](assets/dictate-home.png) |
| **First-run welcome** | **A tour, the first time a screen shows** |
| ![Welcome](assets/welcome.png) | ![Chat's tour](assets/tour.png) |

## Why on-device voice matters

The listening and speaking never leave your computer. The only thing that goes out
is the text turn to whoever answers, the same call you would make from any app.
No audio uploads, no per-minute meter, no lock-in.

That also skips the separate speech-to-text, text-to-speech, and real-time-audio
fees hosted platforms charge on top. You still pay your normal model and vision API
costs, nothing more. With a coding agent answering there's nothing extra to pay
at all; it runs under the login you already have.

## Privacy

Your voice stays on your machine. The transcript, and camera or screen frames if you
turn them on, go only to whoever answers.

Separately, the desktop app shares anonymous usage counts: which features get used,
errors and speed. Never what you say or type, your files, names, window titles,
keys, model ids or error text.

```
 on by default ──▶ notice on first run ──▶ nothing sent before you have seen it
                                       └──▶ off any time: Settings > Privacy,
                                            or OPENLIVE_TELEMETRY=0 / DO_NOT_TRACK=1
```

- Builds you run from source, and any build without release settings, send nothing.
- Which of Chat, Flow and Dictate you use each day is counted, and so is adding, switching,
  removing or signing in to a memory, skill, connector or tool, as a plain kind and action.
  Never its name or text.
- Turning it off in the app sends one last anonymous event saying so, then nothing.
- The install ID is random, not tied to you, your hardware or an account.
  So is the readable name made from it, like `swift-otter-1a2b3c4d`: nobody types it, and
  turning sharing off and on gives a new one.
- Every event and every field is listed in [docs/TELEMETRY.md](docs/TELEMETRY.md), and
  [docs/PRIVACY.md](docs/PRIVACY.md) is the privacy policy: what is collected and why, where
  it is stored, and your choices.
- Now and then a small card asks how a session went, or how likely you are to recommend
  OpenLive. It is rare, takes one tap, has no text box, never appears mid-session and has a
  "Don't ask again".
- Settings > Privacy has **Request deletion**: it opens a draft email with your anonymous
  name, and nothing is sent until you send it. Usage data is kept 24 months, then deleted.
- Logs and crash details are never uploaded. **Report a problem** in Settings > Privacy
  opens a GitHub issue you write yourself.

Everything OpenLive keeps on your computer is in one folder, like `~/.claude`:
`~/.openlive` on macOS and Linux, `%USERPROFILE%\.openlive` on Windows. Settings >
About > Your data > **Open folder** opens it. Set `OPENLIVE_HOME` to put it elsewhere. **Reset local data** on the same page
erases it and starts fresh, after a confirm.

```
~/.openlive/
  settings.json   your preferences, plain text
  mcp.json        your connectors, the same {"mcpServers": ...} shape other tools use
  memory.json     what OpenLive remembered for you
  skills/         your skills
  secrets/        API keys and tokens, encrypted, readable by your user only
  data/           chats, voice profiles, downloaded voice models
  flow/           Flow's settings and history, and Dictate's dictations
  workspace/      Flow's own folder for files it makes
  state/          window position, app state, usage-sharing state
  logs/           agent.log
  cache/          scratch files
```

The first start of a version with this folder moves what earlier versions kept in
the app's data folder into it, once, and leaves a `MIGRATED.txt` behind saying where
it went.

## How it works

```
mic ─▶ VAD ─▶ streaming STT ─▶ end-of-turn ─▶ your AI ──────────▶ streaming TTS ─▶ speaker
     (Silero)  (Whisper or      (Smart-Turn)  (BYO model, or a     (Kokoro / Supertonic /
               native engines)      ▲          coding agent over    Pocket / Kitten /
                camera / screen ────┘          ACP on local stdio)  your cloned voice)
                frames (vision)
```

Everything outside "your AI" runs locally: in the renderer, or for native engines in
the local agent service. The turn goes over a warm
local WebSocket to a small agent server, which either streams a provider reply or
drives your coding agent's ACP adapter as a child process. The app starts speaking
sentence by sentence while the reply is still being written.

The vision arrow above is not a pass-through. Frames go through `native/alice-vision`
first — decoded at original resolution, EXIF stripped, text read — with
`native/alice-mirage` offering a second reading, and only then does the model get the
picture. A model that cannot take one gets the reading instead, never a guess about
what it might have shown.

Flow runs the same voice loop in a hidden window, with a second local socket and
a tool loop on the agent server:

```
Control, Control ─▶ orb ─▶ voice loop ─▶ Flow socket ─▶ your AI ─▶ tools ─▶ your apps
                   (over                (flow-ws)     (API      (type, click,
                    the dock)                          or ACP)   screenshot, OCR…)
```

## Get started

**Build it from source.** Alice is a working personal fork and has no installer
published for it; the link on OpenLive's release page installs OpenLive, not her.
Once you have built it, it opens at login; switch that off in Settings > General.
Welcome walks you through the three modes, who answers you, what the computer has to
allow and How you talk, then each mode shows a short tour the first time. Paste a model
key, or pick the coding agent you already use (install and sign in from Settings >
Agents if needed), and start a call. Missed something? Settings > About > **Show me
around again** plays it all again. The first Start asks before the voice models download from
Hugging Face, with their size (roughly 200 MB with Kokoro, more with
Supertonic, a bigger Whisper or WebGPU's full-precision weights), and they are
cached after that. A voice or language switched mid-call, a voice preview or a
clip to transcribe asks the same way, in place, before anything more downloads.

```bash
pnpm install
pnpm native:build     # ol-input, openlive-cu, alice-say, alice-mirage
pnpm desktop:dev      # runs the web + agent servers and opens the app window
```

You can also run it in a browser during development with `pnpm dev`, then open
`localhost:3000`. Run the tests with `pnpm test`.

## Repo layout

```
apps/desktop     Electron shell: spawns the local servers, media perms, window,
                 Flow's orb, tray + notifications
apps/web         Next.js UI + the on-device voice engine (src/lib/live/*) + /api routes
                 (agents install/auth, history discovery, settings)
services/agent   Hono + ws: the /live WebSocket, the ACP agent driver (acp-agent.ts,
                 supervisor.ts), voice cloning (voice/*), the built-in provider turn loop
packages/shared  the agent registry (single source of agent identity), wire protocol,
                 shared types
packages/harness provider-neutral model adapters, live model listing, cost/effort
packages/db      the store under ~/.openlive: encrypted keys, settings, chats, connectors
packages/flow-store Flow's config and session history in ~/.openlive/flow
native/          the Rust organs, tabulated below
tools/           evals behind the root scripts: voice:*, voiceprint:eval,
                 addressee:*, converse:eval
docs/            ARCHITECTURE, CHAT, FLOW, DICTATE, DESIGN, PRIVACY, TELEMETRY,
                 and RUST_PORT — the port ledger: what moved to Rust, what measurably
                 did not, and why
```

The `native/` crates, and where each one actually stands:

| Crate | Status | What it does |
|---|---|---|
| `ol-input` | addon | napi addon: Flow and Dictate's global key, typing at the cursor, accessibility reads, screenshot, OCR, pointer and keyboard |
| `openlive-cu` | addon | computer-use helper the agent drives over a local socket, its own app so its OS grants are its own |
| `alice-vision` | wired | image routing: decode, downscale, strip EXIF, OCR, describe, and the blind fallback |
| `alice-mirage` | addon | a 51M-param second reading of a scene, object or text, through the Cactus engine (dlopen, no Python) |
| `alice-bus` | wired | one local spine — a Unix socket of JSON lines — so every organ sees the same now |
| `alice-say` | addon | reply-path guards: speech-act classification, reactions, ReplyGuard |
| `alice-harness` | wired | model-aware prompt profiles, the output gate, the world-in-text snapshot, the grader |
| `alice-shell` | wired | one zsh per session behind a 0600 socket: allowlisted commands, a cwd that survives, every run receipted |
| `alice-actions` | wired | confined file ops (trash, move, mkdir), allowlisted command runs, skill loading |
| `alice-memory` | built, unwired | hash-chained append-only memory ledger with a semantic-recall scaffold |
| `alice-play` | built, unwired | the play reflex: capture a game window, read it by palette, act at frame rate, no model in the keypress path |
| `alice-governor` | built, unwired | fail-closed mutation governor for self-patching (Ed25519 reviewer allowlist, revocation, friction ceiling) |
| `alice-evals` | tooling | the pure compute cores of the eval tools, ported to Rust |
| `ol-dsp` | tooling | the measured WASM proof for the speechStats audio kernel, behind `NEXT_PUBLIC_ORB_DSP=1` |
| `alice-web` | separate | static front door and finance desk for stigmergicoin.com; not part of the app |

`addon` means `pnpm native:build` compiles it. `wired` means the app calls it
whenever its executable is on disk and quietly falls back when it is not, so it is
built by hand — `cargo build --release` in the crate. `built, unwired` means exactly
that: it compiles, it has its own tests, and no path the app runs reaches it yet. It
is listed so nobody finds it and assumes it is load-bearing. Nothing moves from there
to wired without the measurement in [docs/RUST_PORT.md](docs/RUST_PORT.md); a port
that loses leaves the TypeScript in place and the crate unshipped.

Flow's pieces: `apps/web/src/components/flow` and `src/lib/flow` (the orb and its
owner renderer), `services/agent/src/flow` and `src/live/flow-ws.ts` (the tool loop,
brains, and tools), and `apps/desktop/flow-*.cjs` (the addon bridge).

For how the pieces fit together (the ACP driver, the voice loop, resume, and the
delegate/worker tool flow), see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
For each mode, see [docs/CHAT.md](docs/CHAT.md), [docs/FLOW.md](docs/FLOW.md) and
[docs/DICTATE.md](docs/DICTATE.md). For what moved to Rust, what was measured and
stayed TypeScript, and why, see [docs/RUST_PORT.md](docs/RUST_PORT.md).

## Contributing

OpenLive is open to contributions. Start with [CONTRIBUTING.md](CONTRIBUTING.md) for
how to set up, where things live, and how to send a change. Good first issues are
labeled in the tracker.

## License

[Apache-2.0](LICENSE). Use it, change it, ship it, and keep the [NOTICE](NOTICE) with it.
The libraries bundled in each installer, with their licenses, are listed in its
`THIRD_PARTY_LICENSES.txt`, generated at build time.
