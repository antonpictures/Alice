//! alice-web — the stigmergicoin.com front door, in one Rust binary.
//!
//! Serves the static home (Alice + the desk, one file) and proxies the finance
//! desk APIs (/api/*) through to the desk upstream. No framework, no database,
//! no build step: `tiny_http` for the wire, `ureq` for the upstream hop.
//!
//!   alice-web [--bind 127.0.0.1] [--port 8100] [--root /opt/homebrew/var/www]
//!             [--upstream http://127.0.0.1:3012] [--site stigmergicoin.com]
//!             [--catalog /path/to/community/catalog.json]
//!
//! `/community` is the skills catalog front door: a server-rendered index
//! (`/community?q=&tag=`), one page per skill (`/community/skill/<name>`,
//! SKILL.md fetched at the entry's pinned commit), and the raw catalog at
//! `/community/catalog.json` for the `alice-community` CLI. All three read
//! the same catalog file the CLI installs from — by default
//! `<root>/<site folder>/community/catalog.json`.
//!
//! Every knob is a flag or an env var (`ALICE_WEB_*`); defaults match the
//! launchd-managed Python server this replaces, so the swap is drop-in.
//!
//! The desktop app is NOT this server. Electron is a client; this binary is the
//! host. `app.stigmergicoin.com` (Phase 3: Google sign-in + per-tenant agents)
//! will mount under the same tunnel later — this front door stays untouched.

use serde::Serialize;
use std::collections::HashMap;
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::Arc;
use std::time::Duration;
use tiny_http::{Header, Method, Response, Server};

const DEFAULT_BIND: &str = "127.0.0.1";
const DEFAULT_PORT: u16 = 8100;
const DEFAULT_ROOT: &str = "/opt/homebrew/var/www";
const DEFAULT_SITE: &str = "stigmergicoin.com";
/// Desk upstream: the JSON the page's fetch() calls expect. Empty = no proxy,
/// /api/* answers 404 (the page degrades to its static fallbacks, by design).
const DEFAULT_UPSTREAM: &str = "";

/// Host → site folder, mirroring serve.py: both coin hosts map to one folder,
/// everything else to the code site. Kept tiny on purpose — one more host is
/// one more line here, never a config sprawl.
const HOSTS: &[(&str, &str)] = &[
    ("stigmergicoin.com", "stigmergicoin.com"),
    ("www.stigmergicoin.com", "stigmergicoin.com"),
    ("stigmergicode.com", "stigmergicode.com"),
    ("www.stigmergicode.com", "stigmergicode.com"),
];

#[derive(Debug, Clone)]
struct Config {
    bind: String,
    port: u16,
    root: PathBuf,
    site: String,
    upstream: Option<String>,
    /// Community catalog override; None = <root>/<site folder>/community/catalog.json.
    catalog: Option<PathBuf>,
}

impl Config {
    fn from_env_and_args() -> Self {
        let mut cfg = Config {
            bind: env_or("ALICE_WEB_BIND", DEFAULT_BIND),
            port: env_or("ALICE_WEB_PORT", &DEFAULT_PORT.to_string())
                .parse()
                .unwrap_or(DEFAULT_PORT),
            root: PathBuf::from(env_or("ALICE_WEB_ROOT", DEFAULT_ROOT)),
            site: env_or("ALICE_WEB_SITE", DEFAULT_SITE),
            upstream: {
                let u = env_or("ALICE_WEB_UPSTREAM", DEFAULT_UPSTREAM);
                (!u.trim().is_empty()).then(|| u.trim_end_matches('/').to_string())
            },
            catalog: {
                let c = env_or("ALICE_WEB_CATALOG", "");
                (!c.trim().is_empty()).then(|| PathBuf::from(c.trim()))
            },
        };
        let mut args = std::env::args().skip(1);
        while let Some(a) = args.next() {
            match a.as_str() {
                "--bind" => {
                    if let Some(v) = args.next() {
                        cfg.bind = v;
                    }
                }
                "--port" => {
                    if let Some(v) = args.next() {
                        cfg.port = v.parse().unwrap_or(cfg.port);
                    }
                }
                "--root" => {
                    if let Some(v) = args.next() {
                        cfg.root = PathBuf::from(v);
                    }
                }
                "--site" => {
                    if let Some(v) = args.next() {
                        cfg.site = v;
                    }
                }
                "--upstream" => {
                    if let Some(v) = args.next() {
                        let v = v.trim_end_matches('/');
                        cfg.upstream = if v.is_empty() { None } else { Some(v.to_string()) };
                    }
                }
                "--catalog" => {
                    if let Some(v) = args.next() {
                        cfg.catalog = Some(PathBuf::from(v));
                    }
                }
                "-h" | "--help" => {
                    println!(
                        "alice-web — stigmergicoin.com front door (Rust)\n\n\
                         --bind HOST      default {DEFAULT_BIND} ({envhint})\n\
                         --port N         default {DEFAULT_PORT}\n\
                         --root DIR       default {DEFAULT_ROOT}\n\
                         --site NAME      default site folder ({DEFAULT_SITE})\n\
                         --upstream URL   desk /api upstream, e.g. http://127.0.0.1:3012 (default: none)\n\
                         --catalog PATH   community catalog.json (default: <root>/<site>/community/catalog.json)",
                        envhint = "ALICE_WEB_* env overrides",
                    );
                    std::process::exit(0);
                }
                other => eprintln!("alice-web: ignoring unknown argument {other}"),
            }
        }
        cfg
    }
}

fn env_or(key: &str, fallback: &str) -> String {
    std::env::var(key).ok().filter(|v| !v.trim().is_empty()).unwrap_or_else(|| fallback.to_string())
}

fn main() -> ExitCode {
    let cfg = Arc::new(Config::from_env_and_args());
    let addr = format!("{}:{}", cfg.bind, cfg.port);
    let server = match Server::http(&addr) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("alice-web: cannot listen on {addr}: {e}");
            return ExitCode::from(1);
        }
    };
    eprintln!(
        "alice-web: http://{addr} root={} site={} upstream={}",
        cfg.root.display(),
        cfg.site,
        cfg.upstream.as_deref().unwrap_or("(none — /api 404s, page falls back)"),
    );

    for req in server.incoming_requests() {
        if req.method() == &Method::Options {
            let _ = req.respond(
                Response::empty(204)
                    .with_header(cors_header())
                    .with_header(Header::from_bytes(&b"Access-Control-Allow-Methods"[..], &b"GET, POST, OPTIONS"[..]).unwrap()),
            );
            continue;
        }
        match handle(&cfg, req) {
            Ok(()) => {}
            Err(e) => {
                // handle()/:serve_file consumed the request only after reading
                // a file; a read failure reaches here with it still owned by
                // the caller frame — but respond() takes ownership, so the
                // 500 can only be written by the frame that still holds it.
                // Logging is the honest fallback: the connection closes.
                eprintln!("alice-web: {e}");
            }
        }
    }
    ExitCode::SUCCESS
}

fn handle(cfg: &Config, req: tiny_http::Request) -> Result<(), String> {
    let url = req.url().to_string();
    let (path, query) = match url.split_once('?') {
        Some((p, q)) => (p.to_string(), Some(q.to_string())),
        None => (url.clone(), None),
    };
    let path = percent_decode(&path);

    // The community catalog lives outside /api (that prefix is the desk
    // proxy's) and renders from the catalog file, not the static folder.
    match community_route(&path) {
        CommunityRoute::Index => return community_index(cfg, req, query.as_deref()),
        CommunityRoute::Catalog => {
            let folder = site_folder(&host_header(&req), cfg);
            let file = catalog_path(cfg, &folder);
            return match file.canonicalize() {
                Ok(p) if p.is_file() => serve_file(req, &p),
                _ => {
                    let _ = req.respond(json_response(404, &ApiError { error: "no community catalog yet" }));
                    Ok(())
                }
            };
        }
        CommunityRoute::Skill(name) => return community_skill(cfg, req, &name),
        CommunityRoute::None => {}
    }

    if path.starts_with("/api/") {
        return proxy_api(cfg, req, &path, query.as_deref());
    }

    // Static file, confined to the site folder for this Host.
    let host = host_header(&req);
    let folder = site_folder(&host, cfg);
    let rel = path.trim_start_matches('/');
    let rel = if rel.is_empty() { "index.html" } else { rel };
    let file = safe_join(&cfg.root.join(&folder), rel);
    match file {
        Some(p) if p.is_file() => serve_file(req, &p),
        Some(_) => {
            let _ = req.respond(Response::from_string("not found").with_status_code(404).with_header(no_sniff()));
            Ok(())
        }
        None => {
            let _ = req.respond(Response::from_string("bad path").with_status_code(400).with_header(no_sniff()));
            Ok(())
        }
    }
}

/// Which community route a path is. Anything else falls through to the
/// desk proxy and the static folder exactly as before.
enum CommunityRoute {
    None,
    Index,
    Catalog,
    Skill(String),
}

fn community_route(path: &str) -> CommunityRoute {
    if path == "/community" || path == "/community/" {
        return CommunityRoute::Index;
    }
    if path == "/community/catalog.json" {
        return CommunityRoute::Catalog;
    }
    if let Some(name) = path.strip_prefix("/community/skill/") {
        // One segment only, and a legal skill name: no traversal, no nesting.
        if !name.is_empty()
            && !name.contains('/')
            && alice_community::name_problem(name).is_empty()
        {
            return CommunityRoute::Skill(name.to_string());
        }
    }
    CommunityRoute::None
}

fn catalog_path(cfg: &Config, folder: &str) -> PathBuf {
    match &cfg.catalog {
        Some(p) => p.clone(),
        None => cfg.root.join(folder).join("community").join("catalog.json"),
    }
}

fn load_community(cfg: &Config, folder: &str) -> Result<alice_community::Catalog, String> {
    let file = catalog_path(cfg, folder);
    let text = std::fs::read_to_string(&file)
        .map_err(|_| format!("no community catalog at {}", file.display()))?;
    alice_community::load_catalog(&text)
}

fn community_index(cfg: &Config, req: tiny_http::Request, query: Option<&str>) -> Result<(), String> {
    let folder = site_folder(&host_header(&req), cfg);
    let params = parse_query(query.unwrap_or(""));
    let q = params.get("q").cloned().unwrap_or_default();
    let tag = params.get("tag").cloned().unwrap_or_default();
    match load_community(cfg, &folder) {
        Ok(cat) => {
            let _ = req.respond(html_response(200, &render_index(&cat, &q, &tag)));
        }
        Err(e) if e.starts_with("no community catalog") => {
            let _ = req.respond(html_response(404, &page_shell("Community skills", "<h1>Community skills</h1><p>No catalog has been published here yet.</p>")));
        }
        Err(e) => {
            let _ = req.respond(html_response(500, &page_shell("Community skills", &format!("<h1>Community skills</h1><p>The catalog on this server did not validate:</p><pre>{}</pre>", html_escape(&e)))));
        }
    }
    Ok(())
}

fn community_skill(cfg: &Config, req: tiny_http::Request, name: &str) -> Result<(), String> {
    let folder = site_folder(&host_header(&req), cfg);
    let cat = match load_community(cfg, &folder) {
        Ok(c) => c,
        Err(e) => {
            let _ = req.respond(html_response(404, &page_shell("Alice community", &format!("<h1>{}</h1><pre>{}</pre>", html_escape(name), html_escape(&e)))));
            return Ok(());
        }
    };
    let Some(entry) = cat.skills.iter().find(|s| s.name == name) else {
        let _ = req.respond(html_response(404, &page_shell("Alice community", &format!("<h1>{}</h1><p>Not in the community catalog.</p><p><a href=\"/community\">← all community skills</a></p>", html_escape(name)))));
        return Ok(());
    };
    // SKILL.md at the pinned commit, bounded like every other fetch here.
    let fetched = alice_community::raw_url(entry, "SKILL.md")
        .and_then(|u| alice_community::fetch_bytes(&u, 256 * 1024));
    let (skill_text, fetch_error) = match fetched {
        Ok(b) => (Some(String::from_utf8_lossy(&b).into_owned()), None),
        Err(e) => (None, Some(e)),
    };
    let _ = req.respond(html_response(200, &render_skill(entry, skill_text.as_deref(), fetch_error.as_deref())));
    Ok(())
}

fn render_index(cat: &alice_community::Catalog, q: &str, tag: &str) -> String {
    let found = alice_community::search(cat, q, tag, "");
    let mut body = String::from("<h1>Community skills</h1>\n");
    body.push_str("<p>Skills people publish for Alice — the local voice agent. \
                   Install one with <code>alice-community install &lt;name&gt;</code>; \
                   it lands in Alice&rsquo;s own skills folder, verified against this catalog&rsquo;s hashes.</p>\n");
    body.push_str(&format!(
        "<form method=\"get\" action=\"/community\"><input name=\"q\" value=\"{}\" placeholder=\"Search skills\" /> \
         <input name=\"tag\" value=\"{}\" placeholder=\"Tag\" /> <button type=\"submit\">Search</button></form>\n",
        html_escape(q), html_escape(tag)
    ));
    if found.is_empty() {
        body.push_str("<p>No skills match.</p>\n");
    }
    body.push_str("<ul class=\"skills\">\n");
    for e in &found {
        let mut meta: Vec<String> = Vec::new();
        if !e.author.is_empty() {
            meta.push(html_escape(&e.author));
        }
        if !e.category.is_empty() {
            meta.push(html_escape(&e.category));
        }
        if !e.tags.is_empty() {
            meta.push(html_escape(&e.tags.join(", ")));
        }
        if !e.license.is_empty() {
            meta.push(html_escape(&e.license));
        }
        if e.commit.is_empty() {
            meta.push(format!("{} files · hosted", e.files.len()));
        } else {
            meta.push(format!("{} files @ {}", e.files.len(), html_escape(&e.commit[..8.min(e.commit.len())])));
        }
        body.push_str(&format!(
            "<li><a class=\"name\" href=\"/community/skill/{}\">{}</a> <span class=\"meta\">{}</span><br />{}</li>\n",
            html_escape(&e.name), html_escape(&e.name), meta.join(" · "), html_escape(&e.description)
        ));
    }
    body.push_str("</ul>\n<p><a href=\"/community/catalog.json\">catalog.json</a></p>");
    page_shell("Community skills — Alice", &body)
}

fn render_skill(
    e: &alice_community::CatalogEntry,
    skill_text: Option<&str>,
    fetch_error: Option<&str>,
) -> String {
    let mut body = format!("<p><a href=\"/community\">← all community skills</a></p>\n<h1>{}</h1>\n<p>{}</p>\n",
        html_escape(&e.name), html_escape(&e.description));
    let mut rows = String::new();
    let row = |k: &str, v: &str, rows: &mut String| {
        if !v.is_empty() {
            rows.push_str(&format!("<tr><th>{}</th><td>{}</td></tr>\n", html_escape(k), html_escape(v)));
        }
    };
    row("Author", &e.author, &mut rows);
    row("Category", &e.category, &mut rows);
    row("Tags", &e.tags.join(", "), &mut rows);
    row("License", &e.license, &mut rows);
    row("Hosted at", &e.base_url, &mut rows);
    row("Repo", &e.repo, &mut rows);
    row("Commit", &e.commit, &mut rows);
    if !e.path.is_empty() {
        row("Path in repo", &e.path, &mut rows);
    }
    body.push_str(&format!("<table>{}</table>\n", rows));
    body.push_str(&format!("<p>Install into Alice:</p><pre>alice-community install {}</pre>\n", html_escape(&e.name)));
    if !e.files.is_empty() {
        body.push_str("<h2>Files in this release</h2>\n<ul>\n");
        for f in &e.files {
            body.push_str(&format!("<li><code>{}</code> · {} bytes · sha256 <code>{}…</code></li>\n",
                html_escape(&f.path), f.size, html_escape(&f.sha256[..12.min(f.sha256.len())])));
        }
        body.push_str("</ul>\n");
    }
    body.push_str("<h2>SKILL.md</h2>\n");
    match (skill_text, fetch_error) {
        (Some(t), _) => body.push_str(&format!("<pre class=\"skill\">{}</pre>\n", html_escape(t))),
        (None, Some(err)) => body.push_str(&format!("<p>Could not fetch SKILL.md at the pinned commit: {}</p>\n", html_escape(err))),
        (None, None) => body.push_str("<p>SKILL.md not fetched.</p>\n"),
    }
    body.push_str("<p>Community skills are published by third parties and load as instructions on your own machine. \
                   Review the files above before installing — listing here is not a security endorsement.</p>");
    page_shell(&format!("{} — Alice community", e.name), &body)
}

const PAGE_CSS: &str = "body{background:#0b0b0c;color:#e8e8e8;font:16px/1.5 ui-monospace,Menlo,monospace;margin:2rem auto;max-width:44rem;padding:0 1rem} \
a{color:#ff8c3a} h1{font-size:1.4rem} .meta{color:#9a9a9a;font-size:.85rem} ul.skills{list-style:none;padding:0} \
ul.skills li{border-top:1px solid #2a2a2e;padding:.75rem 0} .name{font-weight:700} pre{background:#141416;border:1px solid #2a2a2e; \
padding:1rem;overflow-x:auto;white-space:pre-wrap} table{border-collapse:collapse} th{text-align:left;padding-right:1rem;color:#9a9a9a} \
input,button{background:#141416;color:#e8e8e8;border:1px solid #2a2a2e;padding:.35rem .5rem;font:inherit}";

fn page_shell(title: &str, body: &str) -> String {
    format!(
        "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\" />\
         <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\
         <title>{}</title><style>{}</style></head><body>{}</body></html>\n",
        html_escape(title), PAGE_CSS, body
    )
}

fn html_response(status: u16, body: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    let bytes = body.as_bytes().to_vec();
    let len = bytes.len();
    Response::from_data(bytes)
        .with_status_code(status)
        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"text/html; charset=utf-8"[..]).unwrap())
        .with_header(Header::from_bytes(&b"Content-Length"[..], len.to_string().as_bytes()).unwrap())
        .with_header(no_sniff())
        .with_header(cors_header())
}

fn html_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

fn parse_query(query: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        out.insert(
            percent_decode(&k.replace('+', " ")),
            percent_decode(&v.replace('+', " ")),
        );
    }
    out
}

fn proxy_api(cfg: &Config, mut req: tiny_http::Request, path: &str, query: Option<&str>) -> Result<(), String> {
    let Some(base) = &cfg.upstream else {
        let _ = req.respond(json_response(404, &ApiError { error: "desk upstream not configured" }));
        return Ok(());
    };
    let mut target = format!("{base}{path}");
    if let Some(q) = query {
        if !q.is_empty() {
            target.push('?');
            target.push_str(q);
        }
    }
    // One agent per request with a hard timeout: a stuck desk must never hold
    // a visitor's page open, and the page already tolerates failure.
    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(20))
        .build();
    let mut body: Vec<u8> = Vec::new();
    let _ = req.as_reader().read_to_end(&mut body);

    let method = req.method().clone();
    let result = match method {
        Method::Get => agent.get(&target).call(),
        Method::Post => agent.post(&target).send_bytes(&body),
        Method::Put => agent.put(&target).send_bytes(&body),
        Method::Delete => agent.delete(&target).call(),
        _ => {
            let _ = req.respond(json_response(405, &ApiError { error: "method not allowed" }));
            return Ok(());
        }
    };
    match result {
        Ok(resp) => {
            let status = resp.status();
            let bytes = read_body(resp);
            let _ = req.respond(bytes_response(status, bytes, "application/json"));
            Ok(())
        }
        Err(ureq::Error::Status(code, resp)) => {
            let bytes = read_body(resp);
            let _ = req.respond(bytes_response(code, bytes, "application/json"));
            Ok(())
        }
        Err(_) => {
            let _ = req.respond(json_response(502, &ApiError { error: "desk upstream unreachable" }));
            Ok(())
        }
    }
}

fn read_body(resp: ureq::Response) -> Vec<u8> {
    let mut buf = Vec::new();
    resp.into_reader().read_to_end(&mut buf).ok();
    buf
}

fn serve_file(req: tiny_http::Request, path: &Path) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|e| format!("read {}: {e}", path.display()))?;
    let mime = mime_for(path);
    let _ = req.respond(bytes_response(200, bytes, mime));
    Ok(())
}

fn bytes_response(status: u16, bytes: Vec<u8>, mime: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    let len = bytes.len();
    Response::from_data(bytes)
        .with_status_code(status)
        .with_header(Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()).unwrap())
        .with_header(Header::from_bytes(&b"Content-Length"[..], len.to_string().as_bytes()).unwrap())
        .with_header(no_sniff())
        .with_header(cors_header())
        .with_header(Header::from_bytes(&b"Cache-Control"[..], &b"public, max-age=60"[..]).unwrap())
}

fn json_response(status: u16, body: &impl Serialize) -> Response<std::io::Cursor<Vec<u8>>> {
    let s = serde_json::to_string(body).unwrap_or_else(|_| "{}".into());
    Response::from_string(s)
        .with_status_code(status)
        .with_header(Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]).unwrap())
        .with_header(no_sniff())
        .with_header(cors_header())
}

fn no_sniff() -> Header {
    Header::from_bytes(&b"X-Content-Type-Options"[..], &b"nosniff"[..]).unwrap()
}

fn cors_header() -> Header {
    Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap()
}

fn host_header(req: &tiny_http::Request) -> String {
    req.headers()
        .iter()
        .find(|h| h.field.as_str().as_str().eq_ignore_ascii_case("host"))
        .map(|h| h.value.as_str().split(':').next().unwrap_or("").trim().to_ascii_lowercase())
        .unwrap_or_default()
}

fn site_folder(host: &str, cfg: &Config) -> String {
    for (h, folder) in HOSTS {
        if h == &host {
            return folder.to_string();
        }
    }
    cfg.site.clone()
}

/// Join `rel` onto `base`, refusing anything that escapes: no `..`, no absolute
/// components, no symlinked escape past the root. The page's links are plain
/// relative paths; a traversal here would be a hole in the front door.
fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    // Both sides canonicalized before any arithmetic: a root under a
    // symlinked prefix (/tmp → /private/tmp) must not false-positive as an
    // escape, and a symlinked file inside the root must not false-negative
    // as contained. The returned path is anchored on the canonical base so
    // the caller reads exactly the path that was approved.
    let canon_base = base.canonicalize().ok()?;
    let mut out = canon_base.clone();
    for part in rel.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return None;
        }
        out.push(part);
    }
    let canon = out.canonicalize().unwrap_or_else(|_| out.clone());
    if canon.starts_with(&canon_base) {
        Some(canon)
    } else {
        None
    }
}

fn mime_for(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("txt") => "text/plain; charset=utf-8",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        _ => "application/octet-stream",
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Serialize)]
struct ApiError {
    error: &'static str,
}

/// The host map, exposed for tests and for `alice-web --help` readers.
pub fn known_hosts() -> HashMap<&'static str, &'static str> {
    HOSTS.iter().copied().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_decode_handles_spaces_and_keeps_slashes() {
        assert_eq!(percent_decode("/a%20b/c%2Fd"), "/a b/c/d");
        assert_eq!(percent_decode("/plain"), "/plain");
        assert_eq!(percent_decode("/100%"), "/100%");
    }

    #[test]
    fn safe_join_refuses_traversal() {
        let base = std::env::temp_dir();
        assert!(safe_join(&base, "../etc/passwd").is_none());
        let ok = safe_join(&base, "index.html").unwrap();
        assert!(ok.ends_with("index.html"));
    }

    #[test]
    fn mime_mapping_covers_the_site() {
        assert_eq!(mime_for(Path::new("x.html")), "text/html; charset=utf-8");
        assert_eq!(mime_for(Path::new("x.css")), "text/css; charset=utf-8");
        assert_eq!(mime_for(Path::new("x.png")), "image/png");
        assert_eq!(mime_for(Path::new("x.unknown")), "application/octet-stream");
    }

    #[test]
    fn community_routes_are_exact() {
        assert!(matches!(community_route("/community"), CommunityRoute::Index));
        assert!(matches!(community_route("/community/"), CommunityRoute::Index));
        assert!(matches!(community_route("/community/catalog.json"), CommunityRoute::Catalog));
        assert!(matches!(community_route("/community/skill/research"), CommunityRoute::Skill(_)));
        assert!(matches!(community_route("/community/skill/../secret"), CommunityRoute::None));
        assert!(matches!(community_route("/community/skill/a/b"), CommunityRoute::None));
        assert!(matches!(community_route("/community/skill/Bad_Name"), CommunityRoute::None));
        assert!(matches!(community_route("/api/community"), CommunityRoute::None));
        assert!(matches!(community_route("/"), CommunityRoute::None));
    }

    #[test]
    fn html_escape_and_query_parse() {
        assert_eq!(html_escape("<a href=\"x\">&'"), "&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
        let q = parse_query("q=hello+world&tag=a%20b&empty");
        assert_eq!(q.get("q").unwrap(), "hello world");
        assert_eq!(q.get("tag").unwrap(), "a b");
        assert_eq!(q.get("empty").unwrap(), "");
    }

    #[test]
    fn index_render_escapes_and_links() {
        let cat: alice_community::Catalog = serde_json::from_str(
            r#"{"schema":1,"skills":[{"name":"evil-skill","description":"<script>x</script>","repo":"o/r","commit":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}]}"#,
        )
        .unwrap();
        let html = render_index(&cat, "", "");
        assert!(!html.contains("<script>x</script>"), "{html}");
        assert!(html.contains("&lt;script&gt;"));
        assert!(html.contains("/community/skill/evil-skill"));
        assert!(html.contains("alice-community install"));
        assert!(render_index(&cat, "nomatch", "").contains("No skills match"));
    }

    #[test]
    fn host_map_covers_both_sites() {
        let m = known_hosts();
        assert_eq!(m["stigmergicoin.com"], "stigmergicoin.com");
        assert_eq!(m["www.stigmergicode.com"], "stigmergicode.com");
    }
}
