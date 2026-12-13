//! alice-community — the community skills catalog for Alice, in Rust.
//!
//! A community skill is a plain Agent Skills folder (`SKILL.md` with `name` +
//! `description` frontmatter, plus optional scripts/references/assets) living
//! in a public git repo. The catalog (`community/catalog.json` in the Alice
//! repo, served at stigmergicoin.com/community/catalog.json) lists entries
//! pinned to an exact commit with a SHA-256 manifest of every file, so an
//! install is verifiable before anything touches disk.
//!
//! This crate is the engine: catalog parsing/search, publish-side validation
//! and packing, and the installer. `alice-web` renders the public pages from
//! the same catalog; the `alice-community` binary is the CLI. Nothing here
//! runs community code: files are fetched as text, hashed, and written into
//! Alice's own skills folder, where the existing skill loader picks them up
//! like any skill the user wrote themselves.

pub mod catalog;
pub mod install;
pub mod skill;

pub use catalog::{Catalog, CatalogEntry, CatalogFile, entry_problems, load_catalog, name_problem, search};
pub use install::{InstallReport, default_dest_root, fetch_bytes, install_entry, raw_url};
pub use skill::{PackedFile, SkillMeta, Validation, pack_entry, scan_dir, sha256_hex, validate_skill_dir, validate_skill_text};
