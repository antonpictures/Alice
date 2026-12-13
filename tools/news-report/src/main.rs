//! `news-report`: a news brief in JSON, typeset into a PDF by Typst, in Rust.
//!
//! The brief is data, not markup: see `tests/fixture.json` for the shape. The
//! Typst template (`src/template.typ`) reads it as JSON, so no report text is
//! ever interpolated into Typst source.

mod report;
mod world;

use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result};
use clap::Parser;

use report::Report;

/// Turn a news brief in JSON into a typeset PDF.
#[derive(Debug, Parser)]
#[command(version, about)]
struct Args {
    /// The report to typeset, as JSON.
    input: PathBuf,
    /// Where the PDF goes.
    #[arg(short, long, default_value = "report.pdf")]
    out: PathBuf,
    /// Also write the Typst source beside the PDF, for editing.
    #[arg(long)]
    keep_typ: bool,
}

/// The page itself. It is a constant, not a format string: all the text comes
/// from the report.
const TEMPLATE: &str = include_str!("template.typ");

fn main() -> Result<()> {
    let args = Args::parse();
    let raw = fs::read(&args.input)
        .with_context(|| format!("cannot read {}", args.input.display()))?;
    let report: Report = serde_json::from_slice(&raw)
        .with_context(|| format!("{} is not a report", args.input.display()))?;
    let report = report.finish()?;
    let data = serde_json::to_vec(&report)?;

    if let Some(dir) = args.out.parent().filter(|d| !d.as_os_str().is_empty()) {
        fs::create_dir_all(dir)?;
    }
    let pdf = world::compile(TEMPLATE, &data)?;
    fs::write(&args.out, &pdf.bytes)
        .with_context(|| format!("cannot write {}", args.out.display()))?;
    if args.keep_typ {
        fs::write(args.out.with_extension("typ"), TEMPLATE)?;
    }
    println!("{} page{} → {}", pdf.pages, if pdf.pages == 1 { "" } else { "s" }, args.out.display());
    Ok(())
}
