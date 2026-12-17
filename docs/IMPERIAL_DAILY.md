# Imperial Daily — a newspaper you can call

Brainstorm recorded 2026-12-13. Status: proposal, not yet built.
Builds on the community skills catalog (`community/README.md`,
`native/alice-community`, `native/alice-web`).

## The idea in one line

Imperial Daily is a talking newspaper: a daily brief you can *call* and talk
to, staffed by a small cast of characters — Alice is editor-in-chief, not
the whole product. She needs some friends.

**Character.AI is the reference point** (founded 2021 by ex-Google LaMDA
researchers): users chat and voice-call millions of user-created characters;
the business is a freemium subscription (c.ai+, ~$10/mo) where voice calls
and priority are the paywall, and retention comes from ongoing
relationships and memory. The lessons worth stealing: characters are
content, voice is the differentiator, memory makes people stay. The
lessons worth avoiding: an unmoderated character free-for-all and
parasocial-companion positioning.

Imperial Daily's angle is different on purpose: not companions, *staff*.
Each character is a journalist with a desk and a byline. The product is
local-first (your machine, your model key, your memory), voice-first, and
editorial — the morning brief is a thing you discuss, not a feed you scroll.

## Domain map (verified in Cloudflare tunnel ingress, 2026-12-13)

| Domain | Routes to | Job |
|---|---|---|
| `stigmergicode.com` | alice-web `:8100`, public | Alice code + community skills catalog |
| `stigmergicoin.com` | hosted app `:3001`, sign-in gated | coin/finance desk |
| `imperialdaily.com` (+ `www`) | publication app `:3000` (`com.alice.imperialdaily`, hosted mode, Google sign-in wall) | Imperial Daily front door — live since 2026-12-13 |

No rebrand needed: Imperial Daily gets the name because it *is* the
publication; Alice becomes its best-known character.

## Why this is cheap to build: the engine already supports it

A "friend" is mostly content, not new machinery:

- **Name/persona**: Alice's name already follows a setting
  (`services/agent/src/prompt.ts`); a character is a named persona prompt.
- **Voice**: Kokoro (28 voices), Supertonic (10), Pocket TTS, and voice
  clone options already ship — one voice per character.
- **Memory**: per-character memory namespaces over the existing
  hash-chained ledger (`alice-memory`).
- **Skills**: each desk already has its discipline as a skill — `research`
  (fact-check with sources) is the checking desk, verbatim.
- **The paper itself**: `tools/news-report` turns a JSON brief into a
  typeset PDF. The same JSON is what a character reads aloud and argues
  about — "today's paper" as prompt context.
- **Distribution**: character packs can publish through the community
  catalog built for skills (a persona skill + character card), so other
  people can publish their own staffers the same way.

## The starting cast (3 friends + Alice)

| Character | Desk | Voice idea | Grounding |
|---|---|---|---|
| **Alice** | Editor-in-chief / anchor | her existing voice | the one users know; SIFTA ant |
| **Nicole** | Research desk — checks facts, cites sources | crisp, precise | bundled `research` skill |
| **Adam** | Markets desk — numbers, plain-spoken | dry, unhurried | stigmergicoin finance desk (renamed from Ledger 2026-12-13: the wallet brand owned that name; renamed from Ticker 2026-12-13) |
| **Flicks** | Culture desk — film/arts column | warm, opinionated | `flicks.imperialdaily.com` |

Later candidates: a Night Archivist ("what did we say yesterday?" — the
memory ledger as a character with a desk), a weather/agriculture voice for
the daily brief's last section. Faces come from `docs/AVATAR_NORA_RESEARCH.md`
path A (gaze/behaviour on the existing orb) — cheap, no lip-sync moonshot.

## The loops

0. **Get to know the caller (first call).** Before the paper, learn the
   person: name first, then what they do, then business. If `displayName`
   is unset or still a guest `Imperial Daily #n`, getting a real name is
   the goal of the first 2–3 minutes — asked *because she wants to
   register them* ("let me register you"), never as a form field, and
   used in the very next sentence. The camera comes later: if it's still
   off and untouched ~2–3 minutes in, one gentle invite to turn it on —
   a timed proactive turn, once per call, only once the conversation is
   warm, never at minute zero, and dropped the moment they decline.
   Intent is fixed, wording is the model's: same goal every time,
   different words every time ("I want to register you" is a reason she
   can give, not a line to read).
   - **What this needs (the one engine gap):** today `displayName` is
     only *read* at turn time (`session.ts` stamps it onto the owner's
     lines) and only *written* from Settings. When a caller says "my
     name is George" mid-call, nothing persists it — it's transcript
     text only, so the next call starts over. Close it with a
     conversation-level write (a "remember my name" capability or a
     turn-end extractor) into the `displayName` setting *and* the
     memory ledger, sanitized through `cleanDisplayName`
     (`packages/shared/src/identity.ts`), so every later call opens
     already knowing who this is. Guest numbers stay as they are until
     then: telling unregistered visitors apart is their only job.

1. **Morning brief call** — Alice (or today's duty editor) reads the
   Imperial Daily brief from `news-report` JSON; you interrupt with
   questions mid-story, she answers with sources.
2. **Call a desk** — put a question to Nicole (fact-check), Adam (markets),
   Flicks (what to watch). Each answers in character, from today's paper
   plus its own skill.
3. **Panel (later)** — two desks disagree on air. Needs multi-party turn
   handling in the live loop; deliberately last, not first.
4. **Evening recap** — the archivist summarizes what the paper said this
   morning vs. what actually happened.

## Phases (added to the community plan)

- **A. Cast as content.** Define Nicole/Adam/Flicks as persona skills +
  voice picks + memory namespaces + greetings, switchable in the app.
  No engine changes expected beyond a character switcher.
  Authoring shortcut (decided 2026-12-13): do NOT hand-reverse-engineer
  personas from sample messages per character (the Character.AI creator
  workflow). Each friend starts as a six-field character card — name,
  desk, voice, habits, one boundary, greeting — and one shared template
  expands the card into the persona section of the system prompt
  (role, behavioral rules, 2–3 example exchanges). The sample-analysis
  prompt (voice/tone, pacing, word choice, relationship dynamics →
  system prompt) is reserved for *importing* an existing character from
  pasted samples, where the model does the analysis and the human
  approves the generated card. Original cast = cards written directly;
  imported cast = samples → card → prompt, once each.
- **B. Paper in the prompt.** Feed the daily `news-report` JSON to the
  on-duty character; morning-brief call flow. Sources cited or it didn't
  happen (the `research` skill's rule).
- **C. Character packs in the catalog.** Convention: a catalog skill whose
  folder also carries a character card (name, voice, desk, greeting,
  memory scope). Publish the launch cast this way — dogfooding.
- **D. Faces.** Orb tint/gaze per character (Nora research path A).
  Talking-head work stays parked per that doc's ranking.
- **E. Hosted tier.** `app.stigmergicoin.com` (already Phase 3 in
  `alice-web`): accounts, hosted characters/voices, subscription —
  Character.AI's paywall shape, your local app stays free and open.

## Risks / rules

- **Curated cast first.** UGC characters mean moderation; a two-person
  company launches with staff, opens submissions only via the catalog
  review flow.
- **No real-person clones.** Original characters only; voice cloning needs
  documented consent (the Nora doc flags biometric-voice terms — read
  before touching voice cloning; Chatterbox-Turbo (MIT) is the engine).
- **Accuracy is the brand.** A newspaper that hallucinates is done;
  every desk cites sources, Nicole's whole job is saying "unverified."
- **Intent over script.** Nothing user-facing is a canned line. The
  prompt carries intent and context (learn the name, learn their work,
  invite the camera once, warmly); the model carries the words, so the
  same goal sounds different every call. A robotic script is a bug even
  when the words are right.
- **HF key is optional.** Not needed for any phase above (voices/models
  are local; HF tokens are for Hub hosting or inference fallback later).
  When minted, fine-grained read-only, stored in a password manager.

## Open decisions

1. Launch cast: Nicole + Adam first, Flicks third? (Names/voices final 2026-12-13: Vera→Nicole, Ticker→Adam.)
2. Does each character get separate memory by default, or one shared
   newsroom memory with per-desk notebooks?
3. Morning brief: user-triggered call, or scheduled at a set time?
5. Anonymous web access (decided + built 2026-12-13): minted id per visitor, no Google wall; Google links the id and keeps chats/memory/files; per-visitor names, memory, and files; 20 free turns/day anon, 200 signed in; waiting line with the three doors (wait / own key / run it yourself); files served owner-checked; anonymous data forgotten after 30 idle days.
4. Registered name: one shared `displayName` every desk knows (it lands
   on the owner's lines regardless of who answers), or learned per
   character — and does the first-call camera invite belong to Alice
   only, or to whichever desk takes the first call?
