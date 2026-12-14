//! Installing a catalog entry: fetch every file at the pinned commit,
//! verify it against the manifest, then move the folder into place.
//!
//! The write is staged (`.install-<name>-…` inside the skills folder) and
//! renamed in one step, so a failure halfway leaves nothing a scan would
//! pick up — the same rule as the local importer in
//! `services/agent/src/skills/import.ts`. An existing skill of the same name
//! is never overwritten.

use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::catalog::{CatalogEntry, entry_problems, rel_path_problem, repo_slug};
use crate::skill::{
    MAX_FILE_BYTES, MAX_FILES, MAX_TOTAL_BYTES, sha256_hex, validate_skill_text,
};

#[derive(Debug, Clone, Serialize)]
pub struct InstallReport {
    pub name: String,
    pub dest: PathBuf,
    pub files: usize,
    pub bytes: u64,
    pub warnings: Vec<String>,
}

/// Fetch one URL's bytes, refusing anything over `cap`. Network errors are
/// strings fit for a terminal.
pub fn fetch_bytes(url: &str, cap: usize) -> Result<Vec<u8>, String> {
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .timeout_connect(Duration::from_secs(10))
        .build();
    let resp = agent.get(url).call().map_err(|e| format!("fetch {url}: {e}"))?;
    let mut buf = Vec::new();
    resp.into_reader()
        .take((cap as u64).saturating_add(1))
        .read_to_end(&mut buf)
        .map_err(|e| format!("read {url}: {e}"))?;
    if buf.len() > cap {
        return Err(format!("{url} is over the {cap}-byte limit"));
    }
    Ok(buf)
}

/// The fetch URL for `rel` inside an entry. A hosted `base_url` (the skill
/// folder's own URL, typically on stigmergicoin.com) wins; otherwise the
/// file is read from GitHub raw at the entry's pinned commit.
pub fn raw_url(entry: &CatalogEntry, rel: &str) -> Result<String, String> {
    if !entry.base_url.is_empty() {
        return Ok(format!("{}/{}", entry.base_url.trim_end_matches('/'), rel));
    }
    let slug = repo_slug(&entry.repo).ok_or_else(|| format!("{}: bad repo `{}`", entry.name, entry.repo))?;
    let mut url = format!("https://raw.githubusercontent.com/{slug}/{}/", entry.commit);
    if !entry.path.is_empty() {
        url.push_str(entry.path.trim_matches('/'));
        url.push('/');
    }
    url.push_str(rel);
    Ok(url)
}

/// Alice's own skills folder: where her loader reads user skills from.
/// Mirrors `layout().skills` in packages/shared/src/home/index.mjs:
/// $OPENLIVE_SKILLS_DIR, else $OPENLIVE_HOME/skills, else ~/.openlive/skills.
pub fn default_dest_root() -> PathBuf {
    if let Ok(v) = std::env::var("OPENLIVE_SKILLS_DIR") {
        if !v.trim().is_empty() {
            return PathBuf::from(v);
        }
    }
    if let Ok(v) = std::env::var("OPENLIVE_HOME") {
        if !v.trim().is_empty() {
            return PathBuf::from(v).join("skills");
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
    PathBuf::from(home).join(".openlive").join("skills")
}

/// Fetch, verify and install `entry` under `dest_root`.
///
/// `fetch` maps a URL to bytes (production: `fetch_bytes`; tests: a fixture),
/// so the whole verify-and-write path is exercised offline.
pub fn install_entry(
    entry: &CatalogEntry,
    dest_root: &Path,
    fetch: &(dyn Fn(&str) -> Result<Vec<u8>, String> + Sync),
) -> Result<InstallReport, String> {
    let problems = entry_problems(entry);
    if !problems.is_empty() {
        return Err(format!("{} is not installable:\n  {}", entry.name, problems.join("\n  ")));
    }
    let manifest_only = entry.files.is_empty();
    let want: Vec<(String, Option<String>)> = if manifest_only {
        vec![("SKILL.md".to_string(), None)]
    } else {
        entry.files.iter().map(|f| (f.path.clone(), Some(f.sha256.clone()))).collect()
    };
    if want.len() > MAX_FILES {
        return Err(format!("{} lists {} files; the limit is {MAX_FILES}", entry.name, want.len()));
    }
    if !want.iter().any(|(p, _)| p == "SKILL.md") {
        return Err(format!("{} has no SKILL.md in its file manifest", entry.name));
    }

    let dest = dest_root.join(&entry.name);
    if dest.exists() {
        return Err(format!("{} is already installed at {}; remove it first to reinstall", entry.name, dest.display()));
    }

    let mut fetched: Vec<(String, Vec<u8>)> = Vec::new();
    let mut total: u64 = 0;
    for (rel, hash) in &want {
        let url = raw_url(entry, rel)?;
        let bytes = fetch(&url)?;
        if bytes.len() as u64 > MAX_FILE_BYTES {
            return Err(format!("{rel} is {} bytes; the limit is {MAX_FILE_BYTES}", bytes.len()));
        }
        total += bytes.len() as u64;
        if total > MAX_TOTAL_BYTES {
            return Err(format!("{} is over the {MAX_TOTAL_BYTES}-byte total limit", entry.name));
        }
        if let Some(h) = hash {
            let got = sha256_hex(&bytes);
            if &got != h {
                return Err(format!("{rel} failed its SHA-256 check (catalog says {h}, fetched {got}); nothing installed"));
            }
        }
        fetched.push((rel.clone(), bytes));
    }

    let skill_text = fetched
        .iter()
        .find(|(p, _)| p == "SKILL.md")
        .map(|(_, b)| String::from_utf8_lossy(b).into_owned())
        .unwrap_or_default();
    let v = validate_skill_text(&skill_text, &entry.name);
    if !v.problems.is_empty() {
        return Err(format!("{}'s SKILL.md does not validate:\n  {}", entry.name, v.problems.join("\n  ")));
    }
    let mut warnings = v.warnings;
    if manifest_only {
        warnings.push("catalog entry has no file manifest; only SKILL.md was installed".into());
    }

    std::fs::create_dir_all(dest_root).map_err(|e| format!("cannot create {}: {e}", dest_root.display()))?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let staging = dest_root.join(format!(".install-{}-{}-{stamp}", entry.name, std::process::id()));
    let staged = (|| -> Result<(), String> {
        for (rel, bytes) in &fetched {
            let rp = rel_path_problem(rel);
            if !rp.is_empty() {
                return Err(format!("{rel}: {rp}"));
            }
            let target = staging.join(rel);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).map_err(|e| format!("cannot create {}: {e}", parent.display()))?;
            }
            std::fs::write(&target, bytes).map_err(|e| format!("cannot write {}: {e}", target.display()))?;
        }
        std::fs::rename(&staging, &dest).map_err(|e| {
            format!("cannot move {} into place at {}: {e}", staging.display(), dest.display())
        })
    })();
    if let Err(e) = staged {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(e);
    }
    Ok(InstallReport {
        name: entry.name.clone(),
        dest,
        files: fetched.len(),
        bytes: total,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::CatalogFile;

    fn test_entry() -> CatalogEntry {
        CatalogEntry {
            name: "tidy-skill".into(),
            description: "Tidies things.".into(),
            author: "Tester".into(),
            repo: "owner/repo".into(),
            path: "skills/tidy-skill".into(),
            commit: "c".repeat(40),
            base_url: String::new(),
            license: "MIT".into(),
            category: "Widgets".into(),
            tags: vec![],
            files: vec![
                CatalogFile { path: "SKILL.md".into(), sha256: sha256_hex(SKILL_BODY.as_bytes()), size: SKILL_BODY.len() as u64 },
                CatalogFile { path: "notes.md".into(), sha256: sha256_hex(b"notes"), size: 5 },
            ],
        }
    }

    const SKILL_BODY: &str = "---\nname: tidy-skill\ndescription: Tidies things.\n---\n# Tidy\nsteps";

    fn fixture_fetch(url: &str) -> Result<Vec<u8>, String> {
        if url.ends_with("/SKILL.md") {
            Ok(SKILL_BODY.as_bytes().to_vec())
        } else if url.ends_with("/notes.md") {
            Ok(b"notes".to_vec())
        } else {
            Err(format!("unexpected url {url}"))
        }
    }

    fn tempdir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alice-community-inst-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn raw_url_pins_the_commit() {
        let e = test_entry();
        assert_eq!(
            raw_url(&e, "SKILL.md").unwrap(),
            format!("https://raw.githubusercontent.com/owner/repo/{}/skills/tidy-skill/SKILL.md", "c".repeat(40))
        );
        let mut root = test_entry();
        root.path = String::new();
        assert!(raw_url(&root, "SKILL.md").unwrap().ends_with(&format!("/{}/SKILL.md", "c".repeat(40))));
    }

    #[test]
    fn hosted_base_url_wins_over_repo_raw_url() {
        let mut e = test_entry();
        e.base_url = "https://stigmergicode.com/community/skills/tidy-skill/".into();
        assert_eq!(
            raw_url(&e, "SKILL.md").unwrap(),
            "https://stigmergicode.com/community/skills/tidy-skill/SKILL.md"
        );
    }

    #[test]
    fn install_writes_verified_files_and_refuses_reinstall() {
        let root = tempdir("happy");
        let dest_root = root.join("skills");
        let e = test_entry();
        let r = install_entry(&e, &dest_root, &fixture_fetch).unwrap();
        assert_eq!(r.files, 2);
        assert_eq!(std::fs::read_to_string(dest_root.join("tidy-skill/SKILL.md")).unwrap(), SKILL_BODY);
        assert_eq!(std::fs::read_to_string(dest_root.join("tidy-skill/notes.md")).unwrap(), "notes");
        let again = install_entry(&e, &dest_root, &fixture_fetch).unwrap_err();
        assert!(again.contains("already installed"), "{again}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn hash_mismatch_installs_nothing() {
        let root = tempdir("hash");
        let dest_root = root.join("skills");
        let mut e = test_entry();
        e.files[1].sha256 = "0".repeat(64);
        let err = install_entry(&e, &dest_root, &fixture_fetch).unwrap_err();
        assert!(err.contains("SHA-256"), "{err}");
        assert!(!dest_root.join("tidy-skill").exists());
        // No staging leftovers either.
        let leftovers = match std::fs::read_dir(&dest_root) {
            Ok(rd) => rd
                .flatten()
                .filter(|en| en.file_name().to_string_lossy().starts_with(".install-"))
                .count(),
            Err(_) => 0,
        };
        assert_eq!(leftovers, 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn traversal_in_manifest_is_refused_before_fetch() {
        let root = tempdir("trav");
        let mut e = test_entry();
        e.files.push(CatalogFile { path: "../escape.md".into(), sha256: "0".repeat(64), size: 1 });
        let err = install_entry(&e, &root, &fixture_fetch).unwrap_err();
        assert!(err.contains("path"), "{err}");
        assert!(!root.join("escape.md").exists());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn manifest_less_entry_installs_skill_md_only_with_a_warning() {
        let root = tempdir("bare");
        let dest_root = root.join("skills");
        let mut e = test_entry();
        e.files = vec![];
        let r = install_entry(&e, &dest_root, &fixture_fetch).unwrap();
        assert_eq!(r.files, 1);
        assert!(r.warnings.iter().any(|w| w.contains("no file manifest")), "{:?}", r.warnings);
        assert!(dest_root.join("tidy-skill/SKILL.md").is_file());
        assert!(!dest_root.join("tidy-skill/notes.md").exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
