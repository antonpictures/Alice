//! The smallest Typst world that can compile the brief: the template is the
//! main source, the report is one more file beside it, and fonts come from
//! Typst's own set plus whatever is installed on this machine.

use std::path::PathBuf;

use anyhow::{anyhow, Result};
use typst::diag::{FileError, FileResult};
use typst::foundations::{Bytes, Datetime};
use typst::syntax::{FileId, Source};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World};
use typst_kit::fonts::FontStore;
use typst_layout::PagedDocument;
use typst_pdf::PdfOptions;

/// The name the template has inside the world. Its directory is the root, so
/// `json("report.json")` in the template resolves beside it.
const DATA: &str = "report.json";

struct ReportWorld {
    library: LazyHash<Library>,
    fonts: FontStore,
    main: FileId,
    source: Source,
    data: Vec<u8>,
}

impl ReportWorld {
    fn new(template: &str, data: &[u8]) -> Self {
        let source = Source::detached(template);
        let main = source.id();
        let mut fonts = FontStore::new();
        fonts.extend(typst_kit::fonts::embedded());
        fonts.extend(typst_kit::fonts::system());
        Self { library: LazyHash::new(Library::default()), fonts, main, source, data: data.to_vec() }
    }

    fn missing(id: FileId) -> FileError {
        FileError::NotFound(PathBuf::from(id.get().vpath().get_without_slash()))
    }
}

impl World for ReportWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }

    fn book(&self) -> &LazyHash<FontBook> {
        self.fonts.book()
    }

    fn main(&self) -> FileId {
        self.main
    }

    fn source(&self, id: FileId) -> FileResult<Source> {
        if id == self.main { Ok(self.source.clone()) } else { Err(Self::missing(id)) }
    }

    fn file(&self, id: FileId) -> FileResult<Bytes> {
        if id == self.main {
            Ok(Bytes::from_string(self.source.text().to_string()))
        } else if id.get().vpath().get_without_slash() == DATA {
            Ok(Bytes::new(self.data.clone()))
        } else {
            Err(Self::missing(id))
        }
    }

    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.font(index)
    }

    fn today(&self, _offset: Option<typst::foundations::Duration>) -> Option<Datetime> {
        None
    }
}

/// A written PDF and how many pages it holds.
pub struct Pdf {
    pub bytes: Vec<u8>,
    pub pages: usize,
}

/// Lay the template out and write it as a PDF.
pub fn compile(template: &str, data: &[u8]) -> Result<Pdf> {
    let world = ReportWorld::new(template, data);
    let warned = typst::compile::<PagedDocument>(&world);
    for warning in &warned.warnings {
        eprintln!("typst warning: {}", warning.message);
    }
    let errors = |errors: &[typst::diag::SourceDiagnostic]| {
        errors.iter().map(|e| e.message.to_string()).collect::<Vec<_>>().join("; ")
    };
    let document = warned.output.map_err(|e| anyhow!("typst could not lay out the report: {}", errors(&e)))?;
    let bytes = typst_pdf::pdf(&document, &PdfOptions::default())
        .map_err(|e| anyhow!("typst could not write the PDF: {}", errors(&e)))?;
    Ok(Pdf { bytes, pages: document.pages().len() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::report::Report;

    /// The documented report shape, through the real template, must make a PDF.
    #[test]
    fn the_fixture_makes_a_pdf() {
        let report: Report = serde_json::from_str(include_str!("../tests/fixture.json")).unwrap();
        let report = report.finish().unwrap();
        let data = serde_json::to_vec(&report).unwrap();
        let pdf = compile(include_str!("template.typ"), &data).unwrap();
        assert!(pdf.bytes.starts_with(b"%PDF"));
        assert!(pdf.pages >= 1);
    }
}
