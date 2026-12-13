# news-report

A news brief in JSON, typeset into a PDF by [Typst](https://typst.app), in Rust.

```sh
cargo run -- examples/brief-2026-12-13.json --out report.pdf
```

Options: `-o/--out` where the PDF goes (default `report.pdf`), `--keep-typ` also
writes the Typst source beside it.

## The brief

The input is data, never markup. Every field is optional except `title`,
`date` and at least one section with one item; `date_short` falls back to
`date`. See [`examples/brief-2026-12-13.json`](examples/brief-2026-12-13.json)
for a full one, and [`tests/fixture.json`](tests/fixture.json) for the smallest.

```json
{
  "title": "The day in brief",
  "date": "Sunday, 13 December 2026",
  "date_short": "13 Dec 2026",
  "summary": "One short paragraph under the masthead.",
  "sections": [
    {
      "heading": "World",
      "items": [
        { "title": "A story", "meta": "09:40 · Example Wire", "body": "Prose.", "url": "https://example.com" }
      ]
    }
  ]
}
```

`meta` is the quiet right-hand line (time, source); `url` is printed as a link
under the body and dropped when empty.

## How it works

- `src/report.rs` is the brief as data, with the defaults and the checks.
- `src/template.typ` is the page. It reads the report with `json("report.json")`,
  so report text is never interpolated into Typst source.
- `src/world.rs` is a minimal Typst `World`: the template as the main source,
  the report as one more file beside it, and fonts from Typst's embedded set
  plus the system's. `typst::compile` lays it out, `typst-pdf` writes the PDF.

The whole pipeline is pure Rust: no browser, no external `typst` binary.

## Tests

```sh
cargo test
```

The fixture test runs the documented JSON shape through the real template and
checks that a PDF comes out.
