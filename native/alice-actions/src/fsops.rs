//! Confined filesystem effects: delete (to trash), move, mkdir.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::{confine, receipts, rel_display};

#[derive(Debug, Deserialize)]
pub struct DeleteArgs {
    pub path: String,
}

#[derive(Debug, Deserialize)]
pub struct MoveArgs {
    pub from: String,
    pub to: String,
}

#[derive(Debug, Deserialize)]
pub struct MkdirArgs {
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct FsResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trashed: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_dir: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

fn err_result(e: String) -> FsResult {
    FsResult {
        ok: false,
        trashed: None,
        is_dir: None,
        error: Some(e),
    }
}

/// OS system areas stay out of reach even in whole-computer mode (root `/`):
/// she works everywhere the user owns, never in the OS itself.
const PROTECTED_PREFIXES: [&str; 10] = [
    "/System/",
    "/usr/",
    "/bin/",
    "/sbin/",
    "/etc/",
    "/private/etc/",
    "/private/var/db/",
    "/var/db/",
    "/dev/",
    "/proc/",
];

pub(crate) fn is_protected(p: &Path) -> bool {
    let s = p.to_string_lossy();
    PROTECTED_PREFIXES.iter().any(|pre| s.starts_with(pre))
}

/// The path as the OS sees it: deepest existing ancestor canonicalized
/// (symlinks resolved) with the not-yet-existing remainder re-appended.
fn resolved_for_check(abs: &Path) -> std::path::PathBuf {
    let mut probe = abs.to_path_buf();
    let mut rest: Vec<std::ffi::OsString> = Vec::new();
    while !probe.exists() {
        match probe.file_name() {
            Some(name) => {
                rest.push(name.to_os_string());
                probe.pop();
            }
            None => break,
        }
    }
    let mut out = probe.canonicalize().unwrap_or(probe);
    for part in rest.iter().rev() {
        out.push(part);
    }
    out
}

fn protected_refusal(abs: &Path) -> Option<String> {
    if is_protected(abs) || is_protected(&resolved_for_check(abs)) {
        Some(format!(
            "refusing: {} is a protected system path",
            abs.display()
        ))
    } else {
        None
    }
}

/// `<root>/.alice-trash`, falling back to `~/.alice-trash` when the root
/// itself is not writable (whole-computer mode at `/`).
fn trash_dir_for(base: &Path) -> Result<std::path::PathBuf, String> {
    let primary = base.join(".alice-trash");
    match std::fs::create_dir_all(&primary) {
        Ok(()) => return Ok(primary),
        Err(_) => {}
    }
    if let Ok(home) = std::env::var("HOME") {
        let fallback = Path::new(&home).join(".alice-trash");
        return std::fs::create_dir_all(&fallback)
            .map(|()| fallback)
            .map_err(|e| format!("cannot create a trash folder: {e}"));
    }
    Err("cannot create a trash folder".into())
}

fn timestamp_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Resolve a path that may not exist verbatim: speech can never produce a
/// trailing space, but folders can have one ("DELETE ME "). If the exact
/// path is missing, look in its parent for an entry whose name differs only
/// by surrounding whitespace or case, and use that.
fn resolve_existing(root: &Path, rel: &str) -> Result<std::path::PathBuf, String> {
    let target = confine(root, rel)?;
    if target.exists() {
        return Ok(target);
    }
    let parent = target
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| root.to_path_buf());
    let want = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if let Ok(entries) = std::fs::read_dir(&parent) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.trim() == want.trim() || name.eq_ignore_ascii_case(&want) {
                return Ok(entry.path());
            }
        }
    }
    Ok(target)
}

/// Delete = move into `<root>/.alice-trash/<ts>-<name>`. Nothing is unlinked
/// by a model-facing op; undo is a rename back.
pub fn delete(root: &Path, args: &DeleteArgs) -> FsResult {
    let target = match resolve_existing(root, &args.path) {
        Ok(p) => p,
        Err(e) => return err_result(e),
    };
    if let Some(e) = protected_refusal(&target) {
        return err_result(e);
    }
    let base = match root.canonicalize() {
        Ok(b) => b,
        Err(e) => return err_result(format!("folder unavailable: {e}")),
    };
    if target == base {
        return err_result("refusing to delete the folder itself".into());
    }
    if !target.exists() {
        return err_result(format!("no such file or folder: {}", args.path));
    }
    let is_dir = target.is_dir();
    let trash_dir = match trash_dir_for(&base) {
        Ok(d) => d,
        Err(e) => return err_result(e),
    };
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "item".into());
    let mut dest = trash_dir.join(format!("{}-{}", timestamp_secs(), name));
    let mut n = 1;
    while dest.exists() {
        dest = trash_dir.join(format!("{}-{}-{}", timestamp_secs(), name, n));
        n += 1;
    }
    let outcome = std::fs::rename(&target, &dest);
    let ok = outcome.is_ok();
    if ok {
        receipts::record("delete", Some(args.path.clone()), Some(rel_display(root, &dest)), ok);
    } else {
        receipts::record("delete", Some(args.path.clone()), None, ok);
    }
    match outcome {
        Ok(()) => FsResult {
            ok: true,
            trashed: Some(rel_display(root, &dest)),
            is_dir: Some(is_dir),
            error: None,
        },
        Err(e) => err_result(format!("could not move {} to trash: {e}", args.path)),
    }
}

pub fn move_path(root: &Path, args: &MoveArgs) -> FsResult {
    let from = match resolve_existing(root, &args.from) {
        Ok(p) => p,
        Err(e) => return err_result(e),
    };
    let to = match confine(root, &args.to) {
        Ok(p) => p,
        Err(e) => return err_result(e),
    };
    if let Some(e) = protected_refusal(&from).or_else(|| protected_refusal(&to)) {
        return err_result(e);
    }
    if !from.exists() {
        return err_result(format!("no such file or folder: {}", args.from));
    }
    if to.exists() {
        return err_result(format!("destination already exists: {}", args.to));
    }
    let is_dir = from.is_dir();
    if let Some(parent) = to.parent() {
        if let Err(e) = std::fs::create_dir_all(parent) {
            return err_result(format!("cannot create destination folder: {e}"));
        }
    }
    let outcome = std::fs::rename(&from, &to);
    let ok = outcome.is_ok();
    receipts::record("move", Some(args.from.clone()), Some(args.to.clone()), ok);
    match outcome {
        Ok(()) => FsResult {
            ok: true,
            trashed: None,
            is_dir: Some(is_dir),
            error: None,
        },
        Err(e) => err_result(format!("could not move {}: {e}", args.from)),
    }
}

pub fn mkdir(root: &Path, args: &MkdirArgs) -> FsResult {
    let target = match confine(root, &args.path) {
        Ok(p) => p,
        Err(e) => return err_result(e),
    };
    if let Some(e) = protected_refusal(&target) {
        return err_result(e);
    }
    let outcome = std::fs::create_dir_all(&target);
    let ok = outcome.is_ok();
    receipts::record("mkdir", Some(args.path.clone()), None, ok);
    match outcome {
        Ok(()) => FsResult {
            ok: true,
            trashed: None,
            is_dir: Some(true),
            error: None,
        },
        Err(e) => err_result(format!("could not create folder {}: {e}", args.path)),
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::PathBuf;

    pub struct TempRoot(pub PathBuf);
    impl TempRoot {
        pub fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "alice-actions-{}-{}-{}",
                tag,
                std::process::id(),
                timestamp_secs()
            ));
            std::fs::create_dir_all(&dir).expect("tempdir");
            TempRoot(dir)
        }
    }
    impl Drop for TempRoot {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn delete_moves_file_to_trash_not_unlink() {
        let t = TempRoot::new("delete");
        std::fs::write(t.0.join("pong.html"), "<html/>").unwrap();
        let r = delete(&t.0, &DeleteArgs { path: "pong.html".into() });
        assert!(r.ok, "{:?}", r.error);
        assert!(!t.0.join("pong.html").exists());
        let trashed = r.trashed.expect("trash path");
        assert!(trashed.starts_with(".alice-trash/"), "{trashed}");
        assert!(t.0.join(&trashed).exists());
    }

    #[test]
    fn delete_finds_trailing_space_name_from_speech() {
        let t = TempRoot::new("trailingspace");
        std::fs::create_dir_all(t.0.join("DELETE ME ")).unwrap();
        std::fs::write(t.0.join("DELETE ME /note.txt"), "x").unwrap();
        // Speech can never produce the trailing space; the hands must still find it.
        let r = delete(&t.0, &DeleteArgs { path: "DELETE ME".into() });
        assert!(r.ok, "{:?}", r.error);
        assert!(!t.0.join("DELETE ME ").exists());
    }

    #[test]
    fn delete_folder_and_escape_refused() {
        let t = TempRoot::new("delfolder");
        std::fs::create_dir_all(t.0.join("Pong")).unwrap();
        std::fs::write(t.0.join("Pong/index.html"), "x").unwrap();
        let r = delete(&t.0, &DeleteArgs { path: "Pong".into() });
        assert!(r.ok && r.is_dir == Some(true), "{:?}", r.error);
        let esc = delete(&t.0, &DeleteArgs { path: "../outside.txt".into() });
        assert!(!esc.ok);
        let abs = delete(&t.0, &DeleteArgs { path: "/etc/passwd".into() });
        assert!(!abs.ok);
    }

    #[test]
    fn move_and_mkdir_roundtrip() {
        let t = TempRoot::new("move");
        std::fs::write(t.0.join("a.txt"), "hi").unwrap();
        let r = mkdir(&t.0, &MkdirArgs { path: "sub/deep".into() });
        assert!(r.ok, "{:?}", r.error);
        let r = move_path(
            &t.0,
            &MoveArgs { from: "a.txt".into(), to: "sub/deep/b.txt".into() },
        );
        assert!(r.ok, "{:?}", r.error);
        assert_eq!(std::fs::read_to_string(t.0.join("sub/deep/b.txt")).unwrap(), "hi");
        let clash = move_path(
            &t.0,
            &MoveArgs { from: "sub/deep/b.txt".into(), to: "sub/deep/b.txt".into() },
        );
        assert!(!clash.ok);
    }

    #[test]
    fn protected_system_paths_refused_even_at_root() {
        let r = delete(Path::new("/"), &DeleteArgs { path: "etc/passwd".into() });
        assert!(!r.ok);
        assert!(r.error.unwrap().contains("protected"), "must name the protection");
        let r = mkdir(Path::new("/"), &MkdirArgs { path: "usr/local/x".into() });
        assert!(!r.ok);
    }

    #[test]
    fn symlink_escape_refused() {
        let t = TempRoot::new("linkroot");
        let outside = TempRoot::new("linkoutside");
        std::fs::write(outside.0.join("secret.txt"), "s").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(outside.0.join("secret.txt"), t.0.join("link.txt")).unwrap();
        let r = delete(&t.0, &DeleteArgs { path: "link.txt".into() });
        assert!(!r.ok, "symlink escape must be refused: {:?}", r.error);
    }
}
