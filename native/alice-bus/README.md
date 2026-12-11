# alice-bus — the event spine + sense aggregator

One local Unix socket (`~/.openlive/bus.sock`, newline-delimited JSON) that
every organ publishes to and reads from, so each sense is measured once and
every surface sees the same "now".

## Run

```bash
cargo build --release --manifest-path native/alice-bus/Cargo.toml
native/alice-bus/target/release/alice-bus all      # daemon + aggregator, one process (the launcher uses this)
native/alice-bus/target/release/alice-bus run      # daemon only
native/alice-bus/target/release/alice-bus senses   # aggregator only (frame.* → sense.*)
```

Both are optional. With no daemon, the agent's client
(`services/agent/src/bus.ts`) fails open and behaviour is unchanged.

Paths: `--sock` / `--log` flags, else `$ALICE_BUS_SOCK`, else
`$OPENLIVE_HOME/bus.sock`, else `~/.openlive/bus.sock`. Receipts land in
`bus.jsonl` beside the socket (64 MB rotation, pixel payloads omitted).

## Protocol

```
client → {"op":"pub","topic":"frame.camera","source":"agent","payload":{...}}
server → {"op":"ack","seq":12}
client → {"op":"sub","topics":["sense.*"]}        → replay, then live events
client → {"op":"latest","topics":["sense.view"]}  → {"op":"latest","events":[...]}
```

Events are stamped by the server: `{op,v,seq,ts,topic,source,payload}`.
Topic filters: exact, `*`, or trailing-`*` prefix (`frame.*`).

## Topics (v1)

| topic | publisher | payload |
|---|---|---|
| `frame.camera` / `frame.screen` | agent, per turn | mime, data (b64), phash?, motion? |
| `sense.view` | aggregator | source, phash, changed, moving |
| `sense.motion` | aggregator | source, moving (published on flip) |
| `sense.ocr` | aggregator | source, text, fingerprint (changed frames only, once per fingerprint) |
| `sense.face` | agent (device organ result) | source, count, ownerPresent, minDistance |

## CLI

`pub <topic> <json>` · `sub <topic...>` · `latest <topic...>` ·
`tail [-n N]` · `all` · `run` · `senses`
