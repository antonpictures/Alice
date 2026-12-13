// The brief's page. Everything it says comes from report.json, which the Rust
// world serves beside this file; no report text is ever pasted into Typst.
#let data = json("report.json")
#let f(v, key, default: "") = if type(v) == dictionary { v.at(key, default: default) } else { default }

#set document(title: f(data, "title", default: "News brief"), author: "news-report")
#set page(
  paper: "a4",
  margin: (x: 2.1cm, top: 2.3cm, bottom: 2.2cm),
  footer: context [
    #set text(size: 7.5pt, fill: luma(140))
    #grid(
      columns: (1fr, auto),
      [News brief · #f(data, "date_short")],
      [#counter(page).display("1 / 1", both: true)],
    )
  ],
)
#set text(font: "Libertinus Serif", size: 10pt, lang: "en")
#set par(justify: true, leading: 0.62em)

// Masthead: what this is, what day, and a rule to sit the sections under.
#text(size: 8pt, fill: luma(120), tracking: 0.18em)[NEWS BRIEF]
#v(0.2em)
#text(size: 24pt, weight: "bold", tracking: -0.01em)[#f(data, "title")]
#v(0.15em)
#text(size: 10.5pt, fill: luma(110))[#f(data, "date")]
#v(0.7em)
#line(length: 100%, stroke: 0.6pt + luma(180))
#v(0.6em)

#let summary = f(data, "summary")
#if summary != "" [
  #block(width: 100%, fill: luma(247), radius: 3pt, inset: (x: 12pt, y: 9pt), above: 0em, below: 1.4em)[
    #set par(justify: true)
    #text(size: 9.5pt)[*In short.* #summary]
  ]
]

// A section heading with its hairline, kept with the item under it so a page
// break never leaves a heading alone at the bottom.
#let heading-block(section) = block(
  width: 100%,
  above: 1em,
  below: 0.35em,
)[
  #text(size: 13pt, weight: "bold")[#f(section, "heading")]
  #v(-0.3em)
  #line(length: 100%, stroke: 0.5pt + luma(200))
]

// One story: title and meta on one line, the body, then the source link.
#let item(it) = block(
  width: 100%,
  below: 1.1em,
  breakable: true,
)[
  #grid(
    columns: (1fr, auto),
    column-gutter: 1em,
    align: (left, right),
    [#text(size: 11pt, weight: "bold")[#f(it, "title")]],
    [#text(size: 7.8pt, fill: luma(130))[#f(it, "meta")]],
  )
  #v(0.15em)
  #f(it, "body")
  #let url = f(it, "url")
  #if url != "" [
    #v(0.1em)
    #link(url)[#text(size: 7.8pt, fill: rgb("#2f6fad"))[#url]]
  ]
]

#for section in data.sections [
  #let items = f(section, "items", default: ())
  #if items.len() > 0 [
    #block(breakable: false)[
      #heading-block(section)
      #item(items.at(0))
    ]
    #for it in items.slice(1, items.len()) [
      #item(it)
    ]
  ]
]

// A closing note, so every page makes clear where the words came from.
#v(0.6em)
#line(length: 100%, stroke: 0.5pt + luma(200))
#v(0.4em)
#text(size: 7.8pt, fill: luma(130))[Compiled from public sources on #f(data, "date"). Each item links to its original report.]
