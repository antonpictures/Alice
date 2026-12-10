//! Skills: plain SKILL.md folders the companion can list and read, then
//! follow — the same shape coding agents use. Roots, in order:
//! $ALICE_SKILLS_ROOTS (colon-separated), then <root>/.agents/skills,
//! ~/.agents/skills, ~/.config/opencode/skills, ~/.opencode/skills.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

const MAX_SKILL_CHARS: usize = 65_536;
const MAX_LISTED: usize = 200;

#[derive(Debug, Serialize)]
pub struct SkillInfo {
    pub name: String,
    pub description: String,
}

#[derive(Debug, Deserialize)]
pub struct SkillReadArgs {
    pub name: String,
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

fn description_of(body: &str) -> String {
    let mut heading = String::new();
    let mut lines = body.lines();
    for _ in 0..60 {
        let Some(line) = lines.next() else { break };
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("description:") {
            let d = rest.trim().trim_matches('"').trim_matches('\'').trim();
            if d == "|" || d == ">" || d.is_empty() {
                // Block scalar: the description is the next non-empty line.
                for next in lines.by_ref() {
                    let n = next.trim();
                    if !n.is_empty() {
                        return n.trim_matches('"').trim().chars().take(240).collect();
                    }
                }
                break;
            }
            return d.chars().take(240).collect();
        }
        if heading.is_empty() && t.starts_with("# ") {
            heading = t.trim_start_matches("# ").trim().chars().take(240).collect();
        }
    }
    heading
}

pub fn list_skills(workspace: &Path) -> Vec<SkillInfo> {
    let mut out: Vec<SkillInfo> = Vec::new();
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
            if out.iter().any(|s: &SkillInfo| s.name == name) {
                continue; // earlier root wins
            }
            let skill_md = path.join("SKILL.md");
            let description = match std::fs::read_to_string(&skill_md) {
                Ok(body) => description_of(&body),
                Err(_) => continue,
            };
            out.push(SkillInfo { name, description });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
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
    for root in skill_roots(workspace) {
        let candidate = root.join(&args.name).join("SKILL.md");
        let Ok(real_root) = root.canonicalize() else { continue };
        let Ok(real) = candidate.canonicalize() else { continue };
        if real != real_root && !real.starts_with(&real_root) {
            continue; // symlink pointing out of the skills root: skip, never serve
        }
        return match std::fs::read_to_string(&real) {
            Ok(body) => SkillReadResult {
                ok: true,
                name: Some(args.name.clone()),
                content: Some(body.chars().take(MAX_SKILL_CHARS).collect()),
                error: None,
            },
            Err(e) => fail(format!("could not read skill {}: {e}", args.name)),
        };
    }
    fail(format!(
        "no skill named '{}'; call skill_list to see what is available",
        args.name
    ))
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
