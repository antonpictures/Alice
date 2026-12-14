# Alice community skills

Community skills are plain Agent Skills folders (`SKILL.md` + optional
scripts/references/assets) published for Alice. This folder holds the catalog
that ties them together:

- `catalog.json` — every installable skill, pinned and hashed (schema v1)
- Live at https://stigmergicode.com/community/ (pages by `alice-web`, the
  Rust front door in `native/alice-web`; files served from the site root)

Everything here is Rust: the `alice-community` crate (`native/alice-community`)
searches, validates, packs and installs; `alice-web` renders the public pages
from the same catalog. No accounts, no database, no server-side state.

## Install one

```sh
alice-community install <name>            # default catalog: stigmergicode.com/community/catalog.json
alice-community list [query...]           # browse/search the catalog
alice-community install <name> --dest DIR # somewhere other than ~/.openlive/skills
```

An install fetches every file at the entry's pinned source, verifies its
SHA-256 against the catalog manifest, and only then moves the folder into
Alice's skills folder (staged, then renamed — a failed install leaves
nothing behind, and an installed skill is never overwritten). Alice's normal
skill loader then picks it up like a skill you wrote yourself.

## Publish a skill

1. Write the folder: `SKILL.md` with `name` + `description` frontmatter
   (the description is what makes Alice load it, so say what it does *and
   when to use it*), plus any `scripts/`, `references/` or `assets/`.
2. Check it:

   ```sh
   alice-community validate path/to/my-skill
   ```

   This enforces the same name/description rules as the app and flags
   download-piped-into-a-shell patterns.
3. Pack the catalog entry (hashes every file):

   ```sh
   # Hosted on stigmergicoin.com (no public git repo needed):
   alice-community pack path/to/my-skill \
     --base-url https://stigmergicode.com/community/skills/my-skill \
     --author "Your name" --category Productivity --tag a,b

   # Or pinned to a public git commit:
   alice-community pack path/to/my-skill \
     --repo owner/repo --commit <full-40-char-sha> --path skills/my-skill
   ```
4. Host the folder at the base URL (for stigmergicoin.com:
   `/opt/homebrew/var/www/stigmergicode.com/community/skills/my-skill/`),
   add the entry to `catalog.json`, and copy the catalog to
   `/opt/homebrew/var/www/stigmergicode.com/community/catalog.json`.
   Entries are reviewed by a maintainer before they land — listing is not a
   security endorsement (see below).

Limits per entry: 500 files, 2 MiB per file, 16 MiB total. No symlinks.

## Entry schema (v1)

```jsonc
{
  "schema": 1,
  "generatedAt": "2026-12-13T00:00:00Z",
  "skills": [
    {
      "name": "my-skill",                    // folder name; lowercase/digits/hyphens, ≤64
      "description": "What + when. ≤1024 chars.",
      "author": "Your name",
      "base_url": "https://…/skills/my-skill",  // hosted folder (wins over repo)
      "repo": "owner/repo",                  // provenance / git source…
      "commit": "<40-char lowercase sha>",   // …pinned exactly, never a branch
      "path": "skills/my-skill",             // folder inside the repo
      "license": "MIT",
      "category": "Productivity",
      "tags": ["a", "b"],
      "files": [                             // integrity manifest (omit = SKILL.md only)
        { "path": "SKILL.md", "sha256": "…", "size": 1234 }
      ]
    }
  ]
}
```

## Security model — read this part

A community skill is text Alice loads on demand; its scripts never run by
themselves. Still: skills steer her behavior, so treat publishing like
publishing code.

- Every file is SHA-256-pinned in the catalog; a changed file fails install.
- `validate`/`pack` reject broken frontmatter and flag `curl | sh`-style
  patterns; install re-validates the fetched `SKILL.md` and repeats warnings.
- The catalog is validated whole (`load_catalog`): one bad entry fails the
  file. Names, paths and URLs are confined — no traversal, no symlinks out.
- Listing here is **not** a security audit or endorsement. Read a skill's
  files before installing it, exactly as you would a repo you clone.

## Deploying (maintainers)

```sh
# Static half (catalog + folders): the running alice-web serves these today.
cp community/catalog.json /opt/homebrew/var/www/stigmergicode.com/community/catalog.json
cp -R path/to/my-skill /opt/homebrew/var/www/stigmergicode.com/community/skills/my-skill

# Pretty pages (/community, /community/skill/<name>): rebuild alice-web in
# native/alice-web, copy the release binary over the launchd copy, restart:
#   cargo build --release --manifest-path native/alice-web/Cargo.toml
#   cp native/alice-web/target/release/alice-web \
#      /Users/ioanganton/Music/Imperial Daily/native/alice-web/target/release/alice-web
#   launchctl kickstart -k gui/$(id -u)/com.alice.sites
# No --catalog flag needed: the default is
# <www root>/stigmergicode.com/community/catalog.json.
```

Domain map (Cloudflare tunnel ingress, verified 2026-12-13): the community
lives on **stigmergicode.com**, which routes to alice-web (`:8100`) with no
sign-in gate — that's why the default catalog URL is there and installs work
anonymously. `stigmergicoin.com` routes to the gated hosted app (`:3001`),
and `imperialdaily.com` to the publication app (`:3000`); keep community
files out of those two. (A copy is also kept under the coin folder for
legacy links, but stigmergicode.com is canonical.)
