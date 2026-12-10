//! Skills: plain SKILL.md folders the companion can list, match, read and
//! pull resources from — progressive disclosure in three cheap steps:
//! discovery (name + metadata only), activation (deterministic match of
//! the user's words against name/description/when_to_use), execution
//! (full SKILL.md or one bundled resource file, on demand).
//!
//! Roots, in order: $ALICE_SKILLS_ROOTS (colon-separated), then
//! <root>/.agents/skills, ~/.agents/skills, ~/.config/opencode/skills,
//! ~/.opencode/skills. Earlier roots win on duplicate names.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::confine;

const MAX_SKILL_CHARS: usize = 65_536;
const MAX_RESOURCE_BYTES: u64 = 262_144;
const MAX_LISTED: usize = 200;

#[derive(Debug, Clone, Serialize, Default)]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub when_to_use: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub allowed_tools: Vec<String>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub version: String,
}

#[derive(Debug, Deserialize)]
pub struct SkillReadArgs {
    pub name: String,
}

#[derive(Debug, Deserialize)]
pub struct SkillMatchArgs {
    pub query: String,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Debug, Deserialize)]
pub struct SkillResourceArgs {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct SkillReadResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SkillMatch {
    pub name: String,
    pub score: i64,
    pub description: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub when_to_use: String,
}

#[derive(Debug, Serialize)]
pub struct SkillMatchResult {
    pub ok: bool,
    pub matches: Vec<SkillMatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

pub fn skill_roots(workspace: &Path) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    if let Ok(extra) = std::env::var("ALICE_SKILLS_ROOTS") {
        for part in extra.split(':') {
            let p = part.trim();
            if !p.is_empty() {
                roots.push(PathBuf::from(p));
            }
        }
    }
    roots.push(workspace.join(".agents").join("skills"));
    if let Ok(home) = std::env::var("HOME") {
        let home = PathBuf::from(home);
        roots.push(home.join(".agents").join("skills"));
        roots.push(home.join(".config").join("opencode").join("skills"));
        roots.push(home.join(".opencode").join("skills"));
    }
    roots
}

fn unquote(s: &str) -> String {
    let t = s.trim();
    if (t.starts_with('"') && t.ends_with('"') && t.len() >= 2)
        || (t.starts_with('\'') && t.ends_with('\'') && t.len() >= 2)
    {
        t[1..t.len() - 1].trim().to_string()
    } else {
        t.to_string()
    }
}

/// Minimal YAML-frontmatter reader for the keys skills actually carry:
/// `key: value` lines, quoted values, block scalars (`>`/`|` with indented
/// continuation lines), and flow lists for allowed-tools.
fn parse_frontmatter(body: &str) -> SkillInfo {
    let mut info = SkillInfo::default();
    let mut in_block = false;
    let mut current_key: Option<String> = None;
    let mut folded = false; // current value is a block scalar: join continuation lines
    for raw in body.lines() {
        let line = raw.trim_end();
        if !in_block {
            if line.trim() == "---" {
                in_block = true;
            }
            continue;
        }
        if line.trim() == "---" {
            break;
        }
        let indented = line.starts_with(' ') || line.starts_with('\t');
        if indented {
            if folded {
                if let Some(key) = &current_key {
                    append_value(&mut info, key, line.trim());
                }
            }
            continue;
        }
        let Some((key, rest)) = line.split_once(':') else {
            current_key = None;
            folded = false;
            continue;
        };
        let key = key.trim().to_ascii_lowercase();
        let rest = rest.trim();
        folded = rest == ">" || rest == "|" || rest.is_empty();
        if !folded {
            append_value(&mut info, &key, rest);
        }
        current_key = Some(key);
    }
    info
}

fn append_value(info: &mut SkillInfo, key: &str, value: &str) {
    let v = unquote(value);
    match key {
        "description" => {
            if !info.description.is_empty() {
                info.description.push(' ');
            }
            info.description.push_str(&v);
        }
        "when_to_use" | "when_touse" | "when-to-use" => {
            if !info.when_to_use.is_empty() {
                info.when_to_use.push(' ');
            }
            info.when_to_use.push_str(&v);
        }
        "allowed_tools" | "allowed-tools" | "allowedtools" => {
            let inner = v.trim().trim_start_matches('[').trim_end_matches(']');
            for part in inner.split(|c: char| c == ',' || c.is_whitespace()) {
                let p = part.trim().trim_matches('"').trim_matches('\'');
                if !p.is_empty() && !info.allowed_tools.iter().any(|x| x == p) {
                    info.allowed_tools.push(p.to_string());
                }
            }
        }
        "version" => info.version = v,
        _ => {}
    }
}

fn cap240(s: &str) -> String {
    s.chars().take(240).collect()
}

/// Every skill folder (dir + parsed metadata), earlier roots winning.
fn scan(workspace: &Path) -> Vec<(SkillInfo, PathBuf)> {
    let mut out: Vec<(SkillInfo, PathBuf)> = Vec::new();
    for root in skill_roots(workspace) {
        let Ok(entries) = std::fs::read_dir(&root) else { continue };
        for entry in entries.flatten() {
            if out.len() >= MAX_LISTED {
                return out;
            }
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let Some(name) = path.file_name().map(|n| n.to_string_lossy().into_owned()) else {
                continue;
            };
            if out.iter().any(|(s, _)| s.name == name) {
                continue;
            }
            let Ok(body) = std::fs::read_to_string(path.join("SKILL.md")) else {
                continue;
            };
            let mut info = parse_frontmatter(&body);
            info.name = name;
            if info.description.is_empty() {
                // Fall back to the first heading, as older skills have no frontmatter.
                for line in body.lines() {
                    let t = line.trim();
                    if let Some(h) = t.strip_prefix("# ") {
                        info.description = cap240(h.trim());
                        break;
                    }
                }
            } else {
                info.description = cap240(&info.description);
            }
            info.when_to_use = cap240(&info.when_to_use);
            out.push((info, path));
        }
    }
    out
}

pub fn list_skills(workspace: &Path) -> Vec<SkillInfo> {
    scan(workspace).into_iter().map(|(info, _)| info).collect()
}

fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        && name != "."
        && name != ".."
}

/// The skill's real directory, only when it resolves inside its skills root.
fn skill_dir(workspace: &Path, name: &str) -> Option<PathBuf> {
    if !valid_name(name) {
        return None;
    }
    for root in skill_roots(workspace) {
        let Ok(real_root) = root.canonicalize() else { continue };
        let candidate = root.join(name);
        let Ok(real) = candidate.canonicalize() else { continue };
        if !real.is_dir() || (real != real_root && !real.starts_with(&real_root)) {
            continue;
        }
        if !real.join("SKILL.md").exists() {
            continue;
        }
        return Some(real);
    }
    None
}

pub fn read_skill(workspace: &Path, args: &SkillReadArgs) -> SkillReadResult {
    let fail = |e: String| SkillReadResult {
        ok: false,
        name: None,
        content: None,
        error: Some(e),
    };
    if !valid_name(&args.name) {
        return fail("bad skill name".into());
    }
    let Some(dir) = skill_dir(workspace, &args.name) else {
        return fail(format!(
            "no skill named '{}'; call skill_list to see what is available",
            args.name
        ));
    };
    match std::fs::read_to_string(dir.join("SKILL.md")) {
        Ok(body) => SkillReadResult {
            ok: true,
            name: Some(args.name.clone()),
            content: Some(body.chars().take(MAX_SKILL_CHARS).collect()),
            error: None,
        },
        Err(e) => fail(format!("could not read skill {}: {e}", args.name)),
    }
}

/// One bundled resource file (references/, templates/, scripts/…) from a
/// skill folder, confined to that folder and size-capped.
pub fn read_resource(workspace: &Path, args: &SkillResourceArgs) -> SkillReadResult {
    let fail = |e: String| SkillReadResult {
        ok: false,
        name: None,
        content: None,
        error: Some(e),
    };
    if !valid_name(&args.name) {
        return fail("bad skill name".into());
    }
    let Some(dir) = skill_dir(workspace, &args.name) else {
        return fail(format!(
            "no skill named '{}'; call skill_list to see what is available",
            args.name
        ));
    };
    let target = match confine(&dir, &args.path) {
        Ok(p) => p,
        Err(e) => return fail(e),
    };
    let meta = match std::fs::metadata(&target) {
        Ok(m) => m,
        Err(_) => return fail(format!("no such resource in skill {}: {}", args.name, args.path)),
    };
    if !meta.is_file() {
        return fail(format!("not a file: {}", args.path));
    }
    if meta.len() > MAX_RESOURCE_BYTES {
        return fail(format!(
            "resource {} is too large ({} bytes, max {})",
            args.path,
            meta.len(),
            MAX_RESOURCE_BYTES
        ));
    }
    let bytes = match std::fs::read(&target) {
        Ok(b) => b,
        Err(e) => return fail(format!("could not read resource: {e}")),
    };
    if bytes.iter().take(8192).any(|b| *b == 0) {
        return fail("that resource is binary, not text".into());
    }
    let text = match String::from_utf8(bytes) {
        Ok(t) => t,
        Err(_) => return fail("that resource is not UTF-8 text".into()),
    };
    SkillReadResult {
        ok: true,
        name: Some(args.name.clone()),
        content: Some(text.chars().take(MAX_SKILL_CHARS).collect()),
        error: None,
    }
}

const STOPWORDS: [&str; 16] = [
    "the", "and", "for", "with", "this", "that", "from", "into", "your", "when", "what", "how",
    "can", "you", "please", "are",
];

fn tokens(text: &str) -> HashSet<String> {
    text.to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 3 && !STOPWORDS.contains(w))
        .map(str::to_string)
        .collect()
}

/// Activation: rank skills by request overlap, weighted by field (name and
/// when_to_use beat description) and by rarity across the catalog (IDF, so
/// "pong"/"game" outvote ubiquitous words like "build"/"client").
/// Deterministic, no model call.
pub fn match_skills(workspace: &Path, args: &SkillMatchArgs) -> SkillMatchResult {
    let limit = args.limit.unwrap_or(3).clamp(1, 10);
    let query_tokens = tokens(&args.query);
    let query_lower = args.query.to_ascii_lowercase();
    if query_tokens.is_empty() {
        return SkillMatchResult { ok: true, matches: Vec::new(), error: None };
    }
    let entries: Vec<(SkillInfo, HashSet<String>, HashSet<String>, HashSet<String>)> = scan(workspace)
        .into_iter()
        .map(|(info, _dir)| {
            let n = tokens(&info.name.replace('-', " "));
            let d = tokens(&info.description);
            let w = tokens(&info.when_to_use);
            (info, n, d, w)
        })
        .collect();
    let total = entries.len().max(1) as f64;
    let mut df: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    for (_, n, d, w) in &entries {
        let mut union: HashSet<String> = n.clone();
        union.extend(d.iter().cloned());
        union.extend(w.iter().cloned());
        for t in &union {
            *df.entry(t.clone()).or_default() += 1;
        }
    }
    let idf = |t: &str| -> f64 {
        let hits = df.get(t).copied().unwrap_or(0) as f64;
        ((total + 1.0) / (hits + 1.0)).ln() + 1.0
    };
    let weighted = |set: &HashSet<String>| -> f64 {
        query_tokens.intersection(set).map(|t| idf(t)).sum()
    };
    let mut scored: Vec<SkillMatch> = Vec::new();
    for (info, name_tokens, desc_tokens, when_tokens) in &entries {
        let mut score = 3.0 * weighted(name_tokens)
            + 2.0 * weighted(desc_tokens)
            + 3.0 * weighted(when_tokens);
        let spaced_name = info.name.replace('-', " ").replace('_', " ");
        if query_lower.contains(&spaced_name) {
            score += 6.0;
        }
        if score > 0.0 {
            scored.push(SkillMatch {
                name: info.name.clone(),
                score: (score * 10.0).round() as i64,
                description: info.description.clone(),
                when_to_use: info.when_to_use.clone(),
            });
        }
    }
    scored.sort_by(|a, b| b.score.cmp(&a.score).then(a.name.cmp(&b.name)));
    scored.truncate(limit);
    SkillMatchResult { ok: true, matches: scored, error: None }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsops::tests::TempRoot;

    fn fixture(root: &Path, name: &str, body: &str) {
        let dir = root.join(".agents/skills").join(name);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("SKILL.md"), body).unwrap();
    }

    #[test]
    fn lists_and_reads_workspace_skills() {
        let t = TempRoot::new("skills");
        fixture(&t.0, "pong-making", "---\ndescription: Build a tiny game fast\n---\n# Pong\nbody");
        fixture(&t.0, "plain-one", "# Just a heading\nsteps");
        fixture(
            &t.0,
            "name-first",
            "---\nname: name-first\ndescription: Frontmatter after name\n---\nbody",
        );
        let list = list_skills(&t.0);
        let names: Vec<&str> = list.iter().map(|s| s.name.as_str()).collect();
        assert!(names.contains(&"pong-making"), "{names:?}");
        assert_eq!(
            list.iter().find(|s| s.name == "pong-making").unwrap().description,
            "Build a tiny game fast"
        );
        assert_eq!(
            list.iter().find(|s| s.name == "name-first").unwrap().description,
            "Frontmatter after name"
        );
        let r = read_skill(&t.0, &SkillReadArgs { name: "pong-making".into() });
        assert!(r.ok, "{:?}", r.error);
        assert!(r.content.unwrap().contains("# Pong"));
    }

    #[test]
    fn block_scalar_and_when_to_use_parse() {
        let body = "---\nname: x\ndescription: >\n  Line one here\n  line two here\nwhen_to_use: when a game is asked for\nallowed-tools: [write_file, run_command]\nversion: 1.2\n---\nbody";
        let info = parse_frontmatter(body);
        assert_eq!(info.description, "Line one here line two here");
        assert_eq!(info.when_to_use, "when a game is asked for");
        assert_eq!(info.allowed_tools, vec!["write_file", "run_command"]);
        assert_eq!(info.version, "1.2");
    }

    #[test]
    fn match_ranks_by_request_words() {
        let t = TempRoot::new("skillmatch");
        fixture(
            &t.0,
            "pong-making",
            "---\ndescription: Build a tiny game fast\nwhen_to_use: making a small playable game demo\n---\n# Pong",
        );
        fixture(
            &t.0,
            "tax-reporting",
            "---\ndescription: Quarterly tax filings and receipts\nwhen_to_use: tax season paperwork\n---\nbody",
        );
        let m = match_skills(
            &t.0,
            &SkillMatchArgs { query: "build a tiny pong game for a client demo".into(), limit: None },
        );
        assert!(m.ok);
        assert_eq!(m.matches[0].name, "pong-making");
        let none = match_skills(
            &t.0,
            &SkillMatchArgs { query: "zzz qqq unrelated words".into(), limit: Some(3) },
        );
        assert!(none.matches.is_empty(), "{:?}", none.matches);
        let one = match_skills(
            &t.0,
            &SkillMatchArgs { query: "tiny game".into(), limit: Some(1) },
        );
        assert_eq!(one.matches.len(), 1);
    }

    #[test]
    fn resource_reads_inside_skill_and_refuses_escape() {
        let t = TempRoot::new("skillres");
        fixture(&t.0, "pong-making", "---\ndescription: games\n---\n# Pong");
        let dir = t.0.join(".agents/skills/pong-making");
        std::fs::create_dir_all(dir.join("templates")).unwrap();
        std::fs::write(dir.join("templates/page.html"), "<html>hi</html>").unwrap();
        let r = read_resource(
            &t.0,
            &SkillResourceArgs { name: "pong-making".into(), path: "templates/page.html".into() },
        );
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(r.content.unwrap(), "<html>hi</html>");
        for bad in ["../SKILL.md", "../../etc/passwd", "/etc/passwd"] {
            let r = read_resource(
                &t.0,
                &SkillResourceArgs { name: "pong-making".into(), path: bad.into() },
            );
            assert!(!r.ok, "{bad:?} must be refused");
        }
    }

    #[test]
    fn bad_names_and_missing_skills_refused() {
        let t = TempRoot::new("skillbad");
        for name in ["../secret", "a/b", "", "..", "a\\b"] {
            let r = read_skill(&t.0, &SkillReadArgs { name: name.into() });
            assert!(!r.ok, "{name:?} must be refused");
        }
        let r = read_skill(&t.0, &SkillReadArgs { name: "nope".into() });
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("skill_list"));
    }
}
