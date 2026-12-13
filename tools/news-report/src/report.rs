//! The report, as data: what the PDF is made of.
//!
//! The Typst template reads this same shape as JSON, so every field here is
//! serialized with the names the template asks for. Nothing is escaped on the
//! way in: the text never becomes Typst source, only JSON that the template
//! reads with `json("report.json")`.

use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};

/// One news brief: a masthead, an optional summary, and sections of items.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Report {
    pub title: String,
    /// The long date, printed under the title, e.g. "Sunday, 13 December 2026".
    pub date: String,
    /// The short date, printed in the footer, e.g. "13 Dec 2026".
    #[serde(default)]
    pub date_short: String,
    #[serde(default)]
    pub summary: String,
    pub sections: Vec<Section>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Section {
    pub heading: String,
    pub items: Vec<Item>,
}

/// One story. `meta` is the quiet right-hand line (time, source); `url` is the
/// link printed under the body, dropped when empty.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub title: String,
    #[serde(default)]
    pub meta: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub url: String,
}

impl Report {
    /// Fill the defaults the template relies on and refuse a report that would
    /// print an empty page: no title, no sections, or a section with no items.
    pub fn finish(mut self) -> Result<Self> {
        self.title = self.title.trim().to_string();
        self.date = self.date.trim().to_string();
        if self.date_short.trim().is_empty() {
            self.date_short = self.date.clone();
        }
        if self.title.is_empty() {
            bail!("report has no title");
        }
        if self.date.is_empty() {
            bail!("report has no date");
        }
        if self.sections.is_empty() {
            bail!("report has no sections");
        }
        for section in &mut self.sections {
            section.heading = section.heading.trim().to_string();
            if section.heading.is_empty() {
                bail!("a section has no heading");
            }
            if section.items.is_empty() {
                bail!("section {:?} has no items", section.heading);
            }
            for item in &mut section.items {
                item.title = item.title.trim().to_string();
                if item.title.is_empty() {
                    bail!("an item in {:?} has no title", section.heading);
                }
            }
        }
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Report {
        serde_json::from_str(
            r#"{
                "title": "The day in brief",
                "date": "Sunday, 13 December 2026",
                "sections": [
                    { "heading": "World", "items": [ { "title": "One thing happened" } ] }
                ]
            }"#,
        )
        .unwrap()
    }

    #[test]
    fn defaults_fill_in() {
        let r = sample().finish().unwrap();
        assert_eq!(r.date_short, "Sunday, 13 December 2026");
        assert_eq!(r.sections[0].items[0].url, "");
    }

    #[test]
    fn empty_sections_are_refused() {
        let mut r = sample();
        r.sections.clear();
        assert!(r.finish().is_err());
    }

    #[test]
    fn a_section_without_items_is_refused() {
        let mut r = sample();
        r.sections[0].items.clear();
        assert!(r.finish().is_err());
    }

    #[test]
    fn an_item_without_a_title_is_refused() {
        let mut r = sample();
        r.sections[0].items[0].title = "  ".into();
        assert!(r.finish().is_err());
    }
}
