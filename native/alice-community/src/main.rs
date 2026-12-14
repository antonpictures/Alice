//! alice-community CLI — browse, validate, pack and install community skills.
//!
//!   alice-community list [query...] [--tag T] [--category C] [--json] [--catalog URL|PATH]
//!   alice-community search <query...>            (alias for list with a query)
//!   alice-community info <name>
//!   alice-community validate <dir>
//!   alice-community pack <dir> --repo owner/repo --commit <sha> [--path skills/name]
//!                    [--author A] [--category C] [--tag a,b] [--license L] [--json]
//!   alice-community install <name> [--dest DIR] [--dry-run]
//!
//! The catalog defaults to $ALICE_COMMUNITY_CATALOG, else
//! https://stigmergicode.com/community/catalog.json. Installs land in
//! Alice's skills folder ($OPENLIVE_SKILLS_DIR, else $OPENLIVE_HOME/skills,
//! else ~/.openlive/skills) — the same folder the app reads user skills from.

use std::path::{Path, PathBuf};
use std::process::ExitCode;

use alice_community::{
    Catalog, CatalogEntry, default_dest_root, entry_problems, fetch_bytes, install_entry, load_catalog,
    pack_entry, search, validate_skill_dir,
};

const DEFAULT_CATALOG_URL: &str = "https://stigmergicode.com/community/catalog.json";
const CATALOG_CAP: usize = 4 * 1024 * 1024;

#[derive(Default)]
struct Opts {
    catalog: Option<String>,
    dest: Option<PathBuf>,
    json: bool,
    dry_run: bool,
    tag: String,
    category: String,
    repo: String,
    commit: String,
    path: String,
    base_url: String,
    author: String,
    license: String,
    tags: Vec<String>,
    positional: Vec<String>,
}

fn parse_args(args: &[String]) -> Result<Opts, String> {
    let mut o = Opts::default();
    let mut i = 0;
    while i < args.len() {
        let a = &args[i];
        let take = |i: &mut usize| -> Result<String, String> {
            *i += 1;
            args.get(*i).cloned().ok_or_else(|| format!("{a} needs a value"))
        };
        match a.as_str() {
            "--json" => o.json = true,
            "--dry-run" => o.dry_run = true,
            "--catalog" => o.catalog = Some(take(&mut i)?),
            "--dest" => o.dest = Some(PathBuf::from(take(&mut i)?)),
            "--tag" => {
                // One flag, two jobs: on `list` it is the tag filter, on
                // `pack` it is entry metadata (comma-separated allowed).
                let v = take(&mut i)?;
                if o.tag.is_empty() {
                    o.tag = v.clone();
                }
                o.tags.extend(v.split(',').map(|t| t.trim().to_string()).filter(|t| !t.is_empty()));
            }
            "--category" => {
                let v = take(&mut i)?;
                o.category = v;
            }
            "--repo" => o.repo = take(&mut i)?,
            "--commit" => o.commit = take(&mut i)?,
            "--path" => o.path = take(&mut i)?,
            "--base-url" => o.base_url = take(&mut i)?,
            "--author" => o.author = take(&mut i)?,
            "--license" => o.license = take(&mut i)?,
            other if other.starts_with('-') => return Err(format!("unknown flag {other}")),
            other => o.positional.push(other.to_string()),
        }
        i += 1;
    }
    Ok(o)
}

fn catalog_source(o: &Opts) -> String {
    if let Some(c) = &o.catalog {
        return c.clone();
    }
    if let Ok(v) = std::env::var("ALICE_COMMUNITY_CATALOG") {
        if !v.trim().is_empty() {
            return v;
        }
    }
    DEFAULT_CATALOG_URL.to_string()
}

fn load(o: &Opts) -> Result<Catalog, String> {
    let src = catalog_source(o);
    let text = if src.starts_with("http://") || src.starts_with("https://") {
        String::from_utf8_lossy(&fetch_bytes(&src, CATALOG_CAP)?).into_owned()
    } else {
        std::fs::read_to_string(&src).map_err(|e| format!("cannot read catalog {src}: {e}"))?
    };
    load_catalog(&text)
}

fn print_entry(e: &CatalogEntry) {
    println!("{}", e.name);
    if !e.description.is_empty() {
        println!("  {}", e.description);
    }
    let mut bits: Vec<String> = Vec::new();
    if !e.author.is_empty() {
        bits.push(format!("by {}", e.author));
    }
    if !e.category.is_empty() {
        bits.push(e.category.clone());
    }
    if !e.tags.is_empty() {
        bits.push(e.tags.join(", "));
    }
    if !e.license.is_empty() {
        bits.push(e.license.clone());
    }
    bits.push(format!("{} files @ {}", e.files.len(), &e.commit[..8.min(e.commit.len())]));
    println!("  {}", bits.join(" · "));
}

fn run() -> Result<(), String> {
    let mut args = std::env::args().skip(1);
    let cmd = args.next().ok_or_else(usage)?;
    let rest: Vec<String> = args.collect();
    let o = parse_args(&rest)?;

    match cmd.as_str() {
        "list" | "search" => {
            let cat = load(&o)?;
            let query = o.positional.join(" ");
            // On `list`, `--tag` filters; the pack-side tag list doubles as
            // the filter only when a single --tag was given with no pack cmd.
            let tag_filter = if matches!(cmd.as_str(), "list") { o.tag.clone() } else { String::new() };
            let found = search(&cat, &query, &tag_filter, &o.category);
            if o.json {
                println!("{}", serde_json::to_string_pretty(&found).map_err(|e| e.to_string())?);
            } else if found.is_empty() {
                println!("no community skills match");
            } else {
                for e in &found {
                    print_entry(e);
                }
                println!("{} skill{} · catalog: {}", found.len(), if found.len() == 1 { "" } else { "s" }, catalog_source(&o));
            }
            Ok(())
        }
        "info" => {
            let name = o.positional.first().ok_or("info needs a skill name")?;
            let cat = load(&o)?;
            let e = cat.skills.iter().find(|s| &s.name == name).ok_or_else(|| format!("no community skill named {name}"))?;
            if o.json {
                println!("{}", serde_json::to_string_pretty(e).map_err(|err| err.to_string())?);
            } else {
                print_entry(e);
                if !e.base_url.is_empty() {
                    println!("  hosted at {}", e.base_url);
                } else if !e.repo.is_empty() {
                    println!("  repo {} @ {}", e.repo, e.commit);
                }
                if !e.path.is_empty() {
                    println!("  path {}", e.path);
                }
                for f in &e.files {
                    println!("  {}  {} bytes  sha256 {}", f.path, f.size, &f.sha256[..12.min(f.sha256.len())]);
                }
            }
            Ok(())
        }
        "validate" => {
            let dir = o.positional.first().ok_or("validate needs a skill folder")?;
            let (meta, v) = validate_skill_dir(Path::new(dir))?;
            if o.json {
                println!("{}", serde_json::json!({ "name": meta.name, "description": meta.description, "problems": v.problems, "warnings": v.warnings }).to_string());
            } else {
                for w in &v.warnings {
                    eprintln!("warning: {w}");
                }
                if v.problems.is_empty() {
                    println!("{}: valid{}", meta.name, if v.warnings.is_empty() { String::new() } else { format!(" ({} warning{})", v.warnings.len(), if v.warnings.len() == 1 { "" } else { "s" }) });
                } else {
                    for p in &v.problems {
                        eprintln!("problem: {p}");
                    }
                    return Err(format!("{}: {} problem{}", meta.name, v.problems.len(), if v.problems.len() == 1 { "" } else { "s" }));
                }
            }
            if !v.problems.is_empty() {
                return Err("skill does not validate".into());
            }
            Ok(())
        }
        "pack" => {
            let dir = o.positional.first().ok_or("pack needs a skill folder")?;
            if o.base_url.is_empty() && (o.repo.is_empty() || o.commit.is_empty()) {
                return Err("pack needs --repo owner/repo and --commit <full-sha>, or a --base-url to host the folder at".into());
            }
            let repo_path = if o.path.is_empty() {
                Path::new(dir)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default()
            } else {
                o.path.clone()
            };
            let (_, v) = validate_skill_dir(Path::new(dir))?;
            for w in &v.warnings {
                eprintln!("warning: {w}");
            }
            let e = pack_entry(Path::new(dir), &o.repo, &o.commit, &repo_path, &o.base_url, &o.author, &o.category, &o.tags, &o.license)?;
            let problems = entry_problems(&e);
            if !problems.is_empty() {
                return Err(format!("packed entry is invalid:\n  {}", problems.join("\n  ")));
            }
            println!("{}", serde_json::to_string_pretty(&e).map_err(|err| err.to_string())?);
            Ok(())
        }
        "install" => {
            let name = o.positional.first().ok_or("install needs a skill name")?;
            let cat = load(&o)?;
            let e = cat.skills.iter().find(|s| &s.name == name).ok_or_else(|| format!("no community skill named {name}"))?.clone();
            let dest_root = o.dest.clone().unwrap_or_else(default_dest_root);
            if o.dry_run {
                println!("would install {} ({} files) from {} @ {} into {}", e.name, e.files.len(), e.repo, &e.commit[..8.min(e.commit.len())], dest_root.join(&e.name).display());
                return Ok(());
            }
            let fetch = |url: &str| fetch_bytes(url, 2 * 1024 * 1024);
            match install_entry(&e, &dest_root, &fetch) {
                Ok(r) => {
                    for w in &r.warnings {
                        eprintln!("warning: {w}");
                    }
                    if o.json {
                        println!("{}", serde_json::to_string(&r).map_err(|err| err.to_string())?);
                    } else {
                        println!("installed {} ({} files, {} bytes) at {}", r.name, r.files, r.bytes, r.dest.display());
                    }
                    Ok(())
                }
                Err(err) => Err(err),
            }
        }
        "-h" | "--help" | "help" => {
            print!("{}", usage_text());
            Ok(())
        }
        other => Err(format!("unknown command {other}\n{}", usage_text())),
    }
}

fn usage() -> String {
    usage_text().to_string()
}

fn usage_text() -> &'static str {
    "alice-community — browse, validate, pack and install community skills\n\n\
     alice-community list [query...] [--tag T] [--category C] [--json] [--catalog URL|PATH]\n\
     alice-community info <name> [--catalog URL|PATH]\n\
     alice-community validate <dir>\n\
     alice-community pack <dir> --repo owner/repo --commit <sha> | --base-url https://host/skills/name\n\
                      [--path skills/name] [--author A] [--category C] [--tag a,b] [--license L]\n\
     alice-community install <name> [--dest DIR] [--dry-run] [--json]\n"
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("alice-community: {e}");
            ExitCode::from(1)
        }
    }
}
