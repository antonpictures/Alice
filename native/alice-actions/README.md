# alice-actions

The companion's coding hands, in Rust: confined file effects, guarded
command runs, and skill loading for `services/agent/src/capabilities/actions.ts`.

## Operations (JSON stdin → JSON stdout)

```sh
alice-actions --root DIR delete      {"path":"Pong"}          # → .alice-trash/<ts>-Pong
alice-actions --root DIR move        {"from":"a.txt","to":"b.txt"}
alice-actions --root DIR mkdir       {"path":"src/models"}
alice-actions --root DIR run         {"argv":["cargo","test"],"cwd":"app","timeout_s":120}
alice-actions --root DIR skills_list {}
alice-actions --root DIR skill_read  {"name":"pong-making"}
alice-actions --root DIR skill_match {"query":"build a tiny pong game","limit":3}
alice-actions --root DIR skill_resource {"name":"pong-making","path":"templates/page.html"}
alice-actions --root DIR receipts       {}   # verify the hash chain
```

Exit 0 = ok (run reports its own exit code in JSON), 1 = refused/failed,
2 = usage/input error.

## Rules, enforced here (not in prompts)

- **Confinement**: every path must be relative and resolve inside `--root`,
  lexically and through symlinked ancestors. The TS layer fences too;
  this re-checks independently.
- **Delete is a move**: into `<root>/.alice-trash/<timestamp>-<name>`
  (falling back to `~/.alice-trash` when the root itself is unwritable,
  e.g. whole-computer mode at `/`). Nothing model-facing unlinks; undo is
  a rename back. Refuses the root itself, name collisions, and protected
  OS paths (`/System`, `/usr`, `/bin`, `/sbin`, `/etc`, `/dev`, …) even
  when the root is `/`.
- **Run has no shell**: argv array executed directly, allowlisted binaries
  only (`cargo rustc node pnpm npm npx python3 git ls echo cat pwd`),
  cwd confined to the root, kills at timeout (default 120s, max 600s),
  output capped at 32 KiB per stream.
- **Skills**: `SKILL.md` folders listed/read by name from, in order,
  `$ALICE_SKILLS_ROOTS`, `<root>/.agents/skills`, `~/.agents/skills`,
  `~/.config/opencode/skills`, `~/.opencode/skills`. Full frontmatter is
  parsed (`name`, `description` incl. block scalars, `when_to_use`,
  `allowed-tools`, `version`). `skill_match` ranks skills for a request
  by field-weighted, IDF-weighted token overlap over name + description +
  when_to_use (rare words outvote ubiquitous ones) — progressive
  disclosure: discovery is metadata-only, activation is this ranking,
  execution reads the body or one bundled resource
  (`skill_resource`, confined to the skill folder, 256 KiB text cap).
  Names are validated; symlink escapes out of a skills root are skipped,
  never served.

- **Receipts**: every mutating op (`delete`, `move`, `mkdir`, `run`) appends
  one hash-chained receipt `{ts, op, path, detail, ok, prev, hash}` to
  `~/.alice-receipts.jsonl` (override: `ALICE_RECEIPTS_DIR`). Appends are
  serialized so the chain never forks; `receipts` op verifies it end to end.
  This is the evidence layer the harness gate checks claims against.

## Verify

```sh
cargo test       # 17 unit tests (fsops, run, skills, receipts)
```

Build for the app: `cargo build --release` in this directory; the TS
bridge finds `target/release/alice-actions` (override: `ALICE_ACTIONS_BIN`).

## Whole-computer mode

Whole-computer mode is the default (`ALICE_FULL_COMPUTER=0` opts out;
the Desktop `Imperial Daily.command` launcher sets `=1`): the chat session's
fence is `/` and, with no folder picked,
its workspace is the home folder (so `Desktop/Pong` resolves like a
person says it; absolute paths work anywhere). Picking a folder moves
the relative start point; the fence stays `/`. Mutating hands unlock under that fence; Flow's
home fence stays excluded. System paths above remain refused in Rust,
and every mutating call still asks the user first (`confirm` lines).
