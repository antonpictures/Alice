//! Confined filesystem effects: delete (to trash), move, mkdir.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::{confine, rel_display};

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

fn timestamp_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Delete = move into `<root>/.alice-trash/<ts>-<name>`. Nothing is unlinked
/// by a model-facing op; undo is a rename back.
pub fn delete(root: &Path, args: &DeleteArgs) -> FsResult {
    let target = match confine(root, &args.path) {
        Ok(p) => p,
        Err(e) => return err_result(e),
    };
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
    let trash_dir = base.join(".alice-trash");
    if let Err(e) = std::fs::create_dir_all(&trash_dir) {
        return err_result(format!("cannot create trash folder: {e}"));
    }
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
    match std::fs::rename(&target, &dest) {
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
    let from = match confine(root, &args.from) {
        Ok(p) => p,
        Err(e) => return err_result(e),
    };
    let to = match confine(root, &args.to) {
        Ok(p) => p,
        Err(e) => return err_result(e),
    };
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
    match std::fs::rename(&from, &to) {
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
    match std::fs::create_dir_all(&target) {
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
