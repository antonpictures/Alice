//! The community catalog: one JSON file listing every installable skill.
//!
//! Schema v1. An entry names a skill folder in a public repo at an exact
//! commit. `files` is the integrity manifest the installer verifies; an
//! entry without it installs `SKILL.md` only and says so.

use serde::{Deserialize, Serialize};

pub const CATALOG_SCHEMA: u32 = 1;
pub const SKILL_NAME_MAX: usize = 64;
pub const SKILL_DESCRIPTION_MAX: usize = 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Catalog {
    pub schema: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub generated_at: Option<String>,
    #[serde(default)]
    pub skills: Vec<CatalogEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogEntry {
    pub name: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub author: String,
    /// `owner/repo` or a full `https://github.com/owner/repo` URL.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub repo: String,
    /// Folder inside the repo holding SKILL.md ("" = repo root).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub path: String,
    /// Exact 40-hex commit the files are fetched and verified at.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub commit: String,
    /// Folder URL the files are fetched from, e.g.
    /// `https://stigmergicode.com/community/skills/research`. When set it
    /// wins over repo+commit (the repo may be private; the site is not).
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub base_url: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub license: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub category: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub files: Vec<CatalogFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogFile {
    /// Repo-relative-to-the-skill-folder path, POSIX separators ("SKILL.md",
    /// "scripts/run.sh").
    pub path: String,
    pub sha256: String,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub size: u64,
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

/// Why a skill name breaks the Agent Skills rule, or "" when it is fine.
/// Mirrors `skillNameProblem` in packages/shared/src/skills.ts exactly, so a
/// skill valid here is valid for the app's own loader.
pub fn name_problem(name: &str) -> &'static str {
    if name.is_empty() {
        return "give it a name";
    }
    if name.chars().count() > SKILL_NAME_MAX {
        return "a name is at most 64 characters";
    }
    if !name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return "use lowercase letters, digits and hyphens only";
    }
    if name.starts_with('-') || name.ends_with('-') {
        return "a name cannot start or end with a hyphen";
    }
    if name.contains("--") {
        return "a name cannot have two hyphens in a row";
    }
    ""
}

pub fn description_problem(description: &str) -> &'static str {
    if description.trim().is_empty() {
        return "describe what it does and when to use it";
    }
    if description.chars().count() > SKILL_DESCRIPTION_MAX {
        return "a description is at most 1024 characters";
    }
    ""
}

/// `owner/repo` from either spelling, or None when it is not a GitHub repo.
pub fn repo_slug(repo: &str) -> Option<String> {
    let s = repo.trim();
    let s = s
        .strip_prefix("https://github.com/")
        .or_else(|| s.strip_prefix("http://github.com/"))
        .unwrap_or(s);
    let s = s.trim_end_matches('/');
    let s = s.strip_suffix(".git").unwrap_or(s);
    let mut parts = s.split('/');
    let owner = parts.next()?;
    let name = parts.next()?;
    if parts.next().is_some() || owner.is_empty() || name.is_empty() {
        return None;
    }
    let seg = |v: &str| v.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    (seg(owner) && seg(name)).then(|| format!("{owner}/{name}"))
}

/// Why a hosted-folder URL is not fetchable, or "" when it is fine.
/// HTTPS anywhere; plain HTTP only to loopback (local tests and dev).
pub fn base_url_problem(url: &str) -> &'static str {
    if url.is_empty() {
        return "empty";
    }
    if let Some(rest) = url.strip_prefix("https://") {
        return if rest.is_empty() || rest.contains(' ') { "expected an https:// folder URL" } else { "" };
    }
    if let Some(rest) = url.strip_prefix("http://") {
        let loopback = rest.starts_with("127.0.0.1") || rest.starts_with("localhost");
        return if loopback { "" } else { "plain http is loopback-only; use https://" };
    }
    "expected an https:// folder URL"
}

/// A path inside a skill folder or repo: relative, POSIX, no traversal.
pub fn rel_path_problem(path: &str) -> &'static str {
    if path.is_empty() {
        return "empty path";
    }
    if path.starts_with('/') || path.contains('\\') || path.contains('\0') {
        return "path must be relative with forward slashes";
    }
    for seg in path.split('/') {
        if seg.is_empty() || seg == "." || seg == ".." {
            return "path must not contain `.` or `..` segments";
        }
    }
    ""
}

/// Everything wrong with one catalog entry (empty = installable).
pub fn entry_problems(e: &CatalogEntry) -> Vec<String> {
    let mut out = Vec::new();
    if let Some(p) = nonempty(name_problem(&e.name)) {
        out.push(format!("name: {p}"));
    }
    if let Some(p) = nonempty(description_problem(&e.description)) {
        out.push(format!("description: {p}"));
    }
    let hosted = base_url_problem(&e.base_url).is_empty();
    if !e.base_url.is_empty() && !hosted {
        out.push(format!("base_url: {}", base_url_problem(&e.base_url)));
    }
    if !hosted {
        if repo_slug(&e.repo).is_none() {
            out.push("repo: expected owner/repo or a github.com URL".into());
        }
        let is_commit = e.commit.len() == 40 && e.commit.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
        if !is_commit {
            out.push("commit: expected a full 40-character lowercase commit SHA".into());
        }
    } else if !e.commit.is_empty() {
        // Provenance only: still must look like a commit when recorded.
        let is_commit = e.commit.len() == 40 && e.commit.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
        if !is_commit {
            out.push("commit: expected a full 40-character lowercase commit SHA".into());
        }
    }
    if !e.path.is_empty() {
        if let Some(p) = nonempty(rel_path_problem(&e.path)) {
            out.push(format!("path: {p}"));
        }
    }
    let mut seen: Vec<&str> = Vec::new();
    for f in &e.files {
        if let Some(p) = nonempty(rel_path_problem(&f.path)) {
            out.push(format!("file {}: {p}", f.path));
        }
        if seen.contains(&f.path.as_str()) {
            out.push(format!("file {}: listed twice", f.path));
        }
        seen.push(&f.path);
        let hash_ok = f.sha256.len() == 64
            && f.sha256.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase());
        if !hash_ok {
            out.push(format!("file {}: sha256 must be 64 lowercase hex characters", f.path));
        }
    }
    out
}

fn nonempty(p: &'static str) -> Option<&'static str> {
    (!p.is_empty()).then_some(p)
}

/// Parse and fully validate a catalog. One bad entry fails the whole file:
/// a catalog Alice cannot trust entry-by-entry is not half-trusted.
pub fn load_catalog(text: &str) -> Result<Catalog, String> {
    let cat: Catalog = serde_json::from_str(text).map_err(|e| format!("catalog is not valid JSON: {e}"))?;
    if cat.schema != CATALOG_SCHEMA {
        return Err(format!("catalog schema {} is not supported (this build reads schema {CATALOG_SCHEMA})", cat.schema));
    }
    let mut problems = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for e in &cat.skills {
        if seen.contains(&e.name.as_str()) {
            problems.push(format!("{}: listed twice", e.name));
        }
        seen.push(&e.name);
        for p in entry_problems(e) {
            problems.push(format!("{}: {p}", e.name));
        }
    }
    if !problems.is_empty() {
        return Err(format!("catalog has {} problem{}:\n  {}", problems.len(), plural(problems.len()), problems.join("\n  ")));
    }
    Ok(cat)
}

fn plural(n: usize) -> &'static str {
    if n == 1 { "" } else { "s" }
}

/// Filter by free text (name/description/author/tags/category), an exact tag
/// and an exact category. Empty filters match everything. Sorted by name.
pub fn search(catalog: &Catalog, query: &str, tag: &str, category: &str) -> Vec<CatalogEntry> {
    let q = query.trim().to_ascii_lowercase();
    let tag = tag.trim().to_ascii_lowercase();
    let category = category.trim().to_ascii_lowercase();
    let mut out: Vec<CatalogEntry> = catalog
        .skills
        .iter()
        .filter(|e| {
            if !category.is_empty() && e.category.to_ascii_lowercase() != category {
                return false;
            }
            if !tag.is_empty() && !e.tags.iter().any(|t| t.to_ascii_lowercase() == tag) {
                return false;
            }
            if q.is_empty() {
                return true;
            }
            let hay = format!("{} {} {} {} {}", e.name, e.description, e.author, e.category, e.tags.join(" ")).to_ascii_lowercase();
            q.split_whitespace().all(|w| hay.contains(w))
        })
        .cloned()
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(name: &str) -> CatalogEntry {
        CatalogEntry {
            name: name.into(),
            description: "Does a thing.".into(),
            author: "Tester".into(),
            repo: "owner/repo".into(),
            path: "skills/thing".into(),
            commit: "a".repeat(40),
            base_url: String::new(),
            license: "MIT".into(),
            category: "Widgets".into(),
            tags: vec!["demo".into()],
            files: vec![],
        }
    }

    #[test]
    fn name_rule_matches_the_app_loader() {
        assert_eq!(name_problem("meeting-notes"), "");
        assert_eq!(name_problem("a"), "");
        assert!(!name_problem("").is_empty());
        assert!(!name_problem(&"x".repeat(65)).is_empty());
        assert!(!name_problem("MixedCase").is_empty());
        assert!(!name_problem("under_score").is_empty());
        assert!(!name_problem("-leading").is_empty());
        assert!(!name_problem("trailing-").is_empty());
        assert!(!name_problem("double--hyphen").is_empty());
    }

    #[test]
    fn repo_slug_accepts_both_spellings() {
        assert_eq!(repo_slug("owner/repo").as_deref(), Some("owner/repo"));
        assert_eq!(repo_slug("https://github.com/owner/repo").as_deref(), Some("owner/repo"));
        assert_eq!(repo_slug("https://github.com/owner/repo.git").as_deref(), Some("owner/repo"));
        assert_eq!(repo_slug("https://github.com/owner/repo/").as_deref(), Some("owner/repo"));
        assert!(repo_slug("just-a-name").is_none());
        assert!(repo_slug("https://gitlab.com/owner/repo").is_none());
        assert!(repo_slug("owner/repo/extra").is_none());
    }

    #[test]
    fn entry_problems_catch_unpinned_and_traversal() {
        let mut e = entry("ok-skill");
        assert!(entry_problems(&e).is_empty(), "{:?}", entry_problems(&e));
        e.commit = "main".into();
        assert!(entry_problems(&e).iter().any(|p| p.contains("commit")));
        let mut e = entry("ok-skill");
        e.path = "../outside".into();
        assert!(entry_problems(&e).iter().any(|p| p.contains("path")));
        let mut e = entry("ok-skill");
        e.files = vec![CatalogFile { path: "SKILL.md".into(), sha256: "xyz".into(), size: 3 }];
        assert!(entry_problems(&e).iter().any(|p| p.contains("sha256")));
    }

    #[test]
    fn hosted_entry_needs_no_repo_but_http_is_loopback_only() {
        let mut e = entry("hosted-skill");
        e.repo = String::new();
        e.commit = String::new();
        e.base_url = "https://stigmergicode.com/community/skills/hosted-skill".into();
        assert!(entry_problems(&e).is_empty(), "{:?}", entry_problems(&e));
        e.base_url = "http://example.com/skills/hosted-skill".into();
        assert!(entry_problems(&e).iter().any(|p| p.contains("base_url")), "{:?}", entry_problems(&e));
        e.base_url = "http://127.0.0.1:18101/skills/hosted-skill".into();
        assert!(entry_problems(&e).is_empty(), "{:?}", entry_problems(&e));
    }

    #[test]
    fn load_catalog_rejects_duplicates_and_bad_schema() {
        let good = serde_json::json!({ "schema": 1, "skills": [entry("one-skill")] });
        assert!(load_catalog(&good.to_string()).is_ok());
        let dup = serde_json::json!({ "schema": 1, "skills": [entry("one-skill"), entry("one-skill")] });
        assert!(load_catalog(&dup.to_string()).unwrap_err().contains("listed twice"));
        let v9 = serde_json::json!({ "schema": 9, "skills": [] });
        assert!(load_catalog(&v9.to_string()).unwrap_err().contains("schema 9"));
    }

    #[test]
    fn search_filters_by_words_tag_and_category() {
        let cat = Catalog {
            schema: 1,
            generated_at: None,
            skills: vec![
                entry("meeting-notes"),
                CatalogEntry { description: "Timers and reminders.".into(), tags: vec!["time".into()], ..entry("clock") },
            ],
        };
        assert_eq!(search(&cat, "", "", "").len(), 2);
        let m = search(&cat, "meeting", "", "");
        assert_eq!(m.len(), 1);
        assert_eq!(m[0].name, "meeting-notes");
        assert_eq!(search(&cat, "", "time", "").len(), 1);
        assert_eq!(search(&cat, "", "", "widgets").len(), 2);
        assert!(search(&cat, "quantum flux", "", "").is_empty());
    }
}
