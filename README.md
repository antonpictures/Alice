<div align="center">

<img src="assets/alice-ant.svg" alt="Alice — the SIFTA ant" width="112" height="112" />

# #SIFTA SuperIntelligence

### The Super Agent you can Call

Inference with a body: she hears you, sees your screen, remembers you,
answers out loud, and writes code with her own hands.

</div>

---

## The idea

A model on its own is a mind with no life. It has no ears, no mouth, no eyes,
no hands, and no memory of yesterday. Give it those and it stops being a
chat box and becomes something you can **call** — a Super Agent.

That is what this app is. Not a wrapper around an API: a body for inference.
The voice loop runs on your machine, the memory is yours, the hands are your
own shell, and the cast is a set of characters with desks and voices you can
bring onto the line while you talk.

## What a call actually is

Four things, and the code models them exactly:

```
LINE          the inference channel the whole call runs on
 └─ OPERATOR  the lead character who chairs it and whose credits pay
     ├─ CAST  the characters who can be brought in mid-call
     └─ TURNS who speaks next, routed deterministically
```

- **A line** is one channel for a whole call (`packages/shared/src/call-lines.ts`).
  Every character on the call is served by the same line. What changes between
  lines is who operates it, whose credits pay, and how fast or good it is. The
  cast does not change with the line.
- **The operator** is the character who greets and chairs.
- **The cast** is everyone else who can join (`services/agent/src/characters`).
- **Turns** decide who speaks next. The pick is a pure function, unit-tested
  with a table, so a call is deterministic before a single token is spent.

## The cast

Nine characters ship, each a folder with a `CHARACTER.md` — frontmatter for the
face, voice and brain, a body for the behaviour.

| Character | Desk | What they are |
|---|---|---|
| **Alice** | Host | The organism herself; hosts by default |
| **Maria** | Family | Warm, plain-spoken, keeps you honest |
| **Radius** | Inference | Clear, measured answers on `tycho-1.0` |
| **Cleopatra** | Coding | OpenCode, with a brain of her own (Iceman) |
| **Carlton** | Coding | Kiro, dry and easygoing |
| **SpaceX** | Coding | Cursor's Auto routing, the builder's desk |
| **Codex** | Coding | Codex Altman |
| **The Octocat** | Coding | GitHub Copilot |
| **Hermes** | Research | Solar SIFTA, the long-context desk |

Bring one in by name mid-call ("bring Carlton on") and the roster updates
itself. A guest speaks in their own voice on their own turns; the host never
answers for them.

## Lines you can run

| Line | Operator | Inference |
|---|---|---|
| Alice of SIFTA Free | Alice | local Ollama |
| Solar SIFTA Free | Hermes | OpenRouter |
| Jensen's Girlfriend Free | Maria | NVIDIA |
| Radius | Radius | `tycho-1.0` |
| Cleopatra OC Free | Cleopatra | her own brain (Iceman) |
| Carlton / Codex / SpaceX / Octocat | the agent | the bound CLI agent |

A CLI line has no model of its own: the agent binary you already installed is
the channel. Bring your own provider key and any line can run on it.

## On a call, she

- **Hears you.** Mic → VAD (Silero) → streaming STT → end-of-turn (Smart-Turn).
- **Sees.** Camera and screen frames go through `alice-vision` first: decoded at
  full resolution, EXIF stripped, text read. `alice-mirage` offers a second
  reading. A model that cannot take an image gets the reading, never a guess.
- **Answers out loud.** Streaming TTS in Kokoro, Supertonic, Pocket, Kitten or
  your own cloned voice; she starts speaking sentence by sentence while the
  reply is still being written.
- **Remembers.** History and memory live in your own store, not a vendor's.
- **Brings friends.** The cast rides on the same line; guests get their own turns.
- **Uses tools.** Web search, files, shell, skills, computer use.
- **Writes code.** A persistent allowlisted shell, a fuzzy edit ladder, a
  read-before-edit guard and a completeness tripwire. She proves it works
  before she says it's done.

Everything outside "your AI" runs locally: the voice loop, the vision
pre-processing, the memory, the tools.

## How it is built

```
mic ─▶ VAD ─▶ streaming STT ─▶ end-of-turn ─▶ your AI ─────────▶ streaming TTS ─▶ speaker
     (Silero)  (Whisper or      (Smart-Turn)  (BYO model, or a    (Kokoro / Supertonic /
               native engines)      ▲          coding agent over   Pocket / Kitten /
                camera / screen ────┘          ACP on local stdio) your cloned voice)
                frames (vision)
```

The turn goes over a warm local WebSocket to the agent server, which either
streams a provider reply or drives your coding agent's ACP adapter as a child
process. `packages/harness` holds the provider-neutral adapters; `packages/shared`
is the wire contract both sides agree on; `packages/db` is the store under
`~/.openlive` (encrypted keys, settings, chats, connectors).

### The Rust organs

TypeScript stays wherever it still wins. A piece moves to Rust only when the
measurement says it does ([docs/RUST_PORT.md](docs/RUST_PORT.md)).

| Crate | Status | What it does |
|---|---|---|
| `alice-vision` | wired | image routing: decode, downscale, strip EXIF, OCR, describe, blind fallback |
| `alice-mirage` | addon | a 51M-param second reading of a scene, object or text, via Cactus (dlopen, no Python) |
| `alice-bus` | wired | one local spine — a Unix socket of JSON lines, so every organ sees the same now |
| `alice-say` | addon | reply-path guards: speech-act classification, reactions, ReplyGuard |
| `alice-harness` | wired | model-aware prompt profiles, the output gate, the world-in-text snapshot, the grader |
| `alice-shell` | wired | one zsh per session behind a 0600 socket: allowlisted commands, a cwd that survives, every run receipted |
| `alice-actions` | wired | confined file ops, allowlisted command runs, skill loading |
| `alice-memory` | built, unwired | hash-chained append-only memory ledger with a semantic-recall scaffold |
| `alice-play` | built, unwired | the play reflex: read a game by palette, act at frame rate, no model in the keypress path |
| `alice-governor` | built, unwired | fail-closed mutation governor for self-patching (Ed25519 reviewer allowlist) |
| `alice-evals` | tooling | the pure compute cores of the eval tools |
| `ol-dsp` | tooling | the measured WASM proof for the speechStats audio kernel |
| `ol-input` | addon | desktop input: global key, typing at the cursor, accessibility reads, screenshot, OCR, pointer and keyboard |
| `openlive-cu` | addon | computer-use helper the agent drives over a local socket, its own app so its OS grants are its own |
| `alice-web` | separate | static front door and finance desk for stigmergicoin.com; not part of the app |

`addon` compiles with `pnpm native:build`. `wired` means the app calls it when
its executable is on disk and quietly falls back when it is not. `built, unwired`
means it compiles and has tests, but no path the app runs reaches it yet.

## Get started

```bash
pnpm install
pnpm native:build     # ol-input, openlive-cu, alice-say, alice-mirage
pnpm desktop:dev      # web + agent servers, then the app window
```

Or run it in a browser while developing:

```bash
pnpm dev              # then open localhost:3000
```

The first call asks before the voice models download from Hugging Face, with
their size, and caches them after that. Paste a model key, or pick the coding
agent you already use (install and sign in from Settings → Agents), and start
a call.

Verify a change before claiming it:

```bash
pnpm test
pnpm typecheck
```

## Repo layout

```
apps/desktop     Electron shell: spawns the local servers, media permissions,
                 window, tray and notifications
apps/web         Next.js UI, the on-device voice engine (src/lib/live/*), /api routes
services/agent   Hono + ws: the /live WebSocket, the ACP agent driver, voice
                 cloning, the built-in provider turn loop
packages/shared  agent registry (single source of agent identity), wire protocol, types
packages/harness provider-neutral model adapters, live model listing, cost/effort
packages/db      the store under ~/.openlive: encrypted keys, settings, chats, connectors
native/          the Rust organs, tabulated above
tools/           evals behind the root scripts: voice:*, voiceprint:eval,
                 addressee:*, converse:eval
docs/            ARCHITECTURE, CHAT, DESIGN, PRIVACY, TELEMETRY, RUST_PORT
```

For how the pieces fit together, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
For what moved to Rust and what measurably did not, see
[docs/RUST_PORT.md](docs/RUST_PORT.md).

## Privacy

The voice loop, the vision pre-processing, the memory and the tools run on your
machine. Your keys are encrypted in your own store. What leaves is only what you
choose to send to the model you chose. See [docs/PRIVACY.md](docs/PRIVACY.md).

## License

[MIT](LICENSE). Use it, change it, ship it, and keep the [NOTICE](NOTICE)
with it. The libraries bundled in each installer, with their licenses, are
listed in its `THIRD_PARTY_LICENSES.txt`, generated at build time; code adapted
from other projects is credited in [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES).
