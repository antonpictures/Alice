//! alice-actions — the companion's hands, in Rust.
//!
//! The TypeScript tool layer owns conversation, approval and display; every
//! filesystem/command effect goes through this crate so the rules live in
//! one compiled place:
//! - every path is confined to an explicit root (lexical + symlink fences,
//!   re-checked here even though the caller fences too)
//! - delete never unlinks: it moves into `<root>/.alice-trash/`
//! - run executes an argv array directly (no shell), allowlisted binaries
//!   only, timeout + output caps
//! - skills are plain SKILL.md files under known roots, read by name

pub mod edit;
pub mod fsops;
pub mod receipts;
pub mod run;
pub mod skills;

pub use receipts::*;

use std::path::{Component, Path, PathBuf};

/// Resolve `rel` (must be relative) under `root`, or refuse if it escapes —
/// lexically (`..`, absolute) or through a symlinked ancestor.
pub fn confine(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        return Err("absolute paths are not allowed; give a path relative to the folder".into());
    }
    let base = root
        .canonicalize()
        .map_err(|e| format!("folder {} is not available: {e}", root.display()))?;
    let mut out = base.clone();
    for comp in rel_path.components() {
        match comp {
            Component::CurDir => {}
            Component::Normal(part) => out.push(part),
            Component::ParentDir => {
                if !out.pop() || !out.starts_with(&base) {
                    return Err("that path escapes the folder".into());
                }
            }
            Component::RootDir | Component::Prefix(_) => {
                return Err("absolute paths are not allowed".into())
            }
        }
    }
    if out != base && !out.starts_with(&base) {
        return Err("that path escapes the folder".into());
    }
    // Symlink fence: deepest existing ancestor must resolve inside base.
    let mut probe = out.clone();
    while !probe.exists() {
        if !probe.pop() {
            break;
        }
    }
    if probe.exists() {
        let real = probe
            .canonicalize()
            .map_err(|e| format!("cannot resolve path: {e}"))?;
        if real != base && !real.starts_with(&base) {
            return Err("that path escapes the folder through a link".into());
        }
    }
    Ok(out)
}

pub fn rel_display(root: &Path, abs: &Path) -> String {
    let base = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    abs.strip_prefix(&base)
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| abs.display().to_string())
}
