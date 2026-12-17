#!/bin/zsh
# Installs the hosted pair (agent + web) under launchd on this Mac.
#
#   com.alice.hosted-agent  services/agent, OPENLIVE_PROFILE=hosted, own home
#   com.alice.hosted        apps/web (server.mjs), :3001, same home + secrets
#
# The website's Alice lives in the ONE home (repo data/ by default; see
# HOME_DIR below) — the same settings the desktop app writes. Secrets are generated once into
# ~/.alice/hosted/secrets.env (mode 600, outside the repo) and embedded in the
# launchd plists (also mode 600). Re-running keeps the same secrets.
#
# Point the domain at it afterwards (Cloudflare Tunnel hostname
# stigmergicoin.com -> http://localhost:3001); see ../../../../docs/HOSTED.md
# if present, else the tunnel config in ~/.cloudflared/config.yml.
set -eu

REPO="${0:A:h}/../../.."
REPO="${REPO:A}"
# One home everywhere: the website reads the desktop app's settings. Set
# OPENLIVE_HOME to point the hosted pair at another home; default is the
# repo's own data dir (the dev app's home).
HOME_DIR="${OPENLIVE_HOME:-$REPO/data}"
AGENT_PORT=47911
WEB_PORT=3001
NODE_BIN="$(command -v node)"
LOGS="$HOME/.sifta-logs"

mkdir -p "$HOME_DIR/auth" "$LOGS"
chmod 700 "$HOME/.alice" "$HOME_DIR"

SECRETS="$HOME_DIR/secrets.env"
if [[ ! -f "$SECRETS" ]]; then
  umask 077
  {
    print "AGENT_SECRET=$(openssl rand -hex 24)"
    print "AUTH_SECRET=$(openssl rand -hex 32)"
  } > "$SECRETS"
fi
chmod 600 "$SECRETS"
source "$SECRETS"

python3 - "$REPO" "$HOME_DIR" "$AGENT_PORT" "$WEB_PORT" "$NODE_BIN" "$LOGS" "$AGENT_SECRET" "$AUTH_SECRET" <<'PY'
import plistlib, sys, os
repo, home_dir, agent_port, web_port, node, logs, agent_secret, auth_secret = sys.argv[1:9]
agent_dir = os.path.join(repo, "services/agent")
web_dir = os.path.join(repo, "apps/web")
tsx_loader = os.path.join(repo, "node_modules/.pnpm/tsx@4.23.15/node_modules/tsx/dist/loader.mjs")
if not os.path.exists(tsx_loader):
    # Fall back to whatever tsx the agent service resolves.
    import glob
    hits = sorted(glob.glob(os.path.join(repo, "node_modules/.pnpm/tsx@*/node_modules/tsx/dist/loader.mjs")))
    tsx_loader = hits[-1] if hits else tsx_loader

def write(label, args, cwd, env):
    plist = {
        "Label": label,
        "ProgramArguments": args,
        "WorkingDirectory": cwd,
        "EnvironmentVariables": env,
        "RunAtLoad": True,
        "KeepAlive": True,
        "ThrottleInterval": 10,
        "StandardOutPath": os.path.join(logs, f"{label}.out.log"),
        "StandardErrorPath": os.path.join(logs, f"{label}.err.log"),
    }
    path = os.path.expanduser(f"~/Library/LaunchAgents/{label}.plist")
    with open(path, "wb") as f:
        plistlib.dump(plist, f)
    os.chmod(path, 0o600)
    print("wrote", path)

base_env = {
    "OPENLIVE_HOME": home_dir,
    "OPENLIVE_PROFILE": "hosted",
    "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
    # Google sign-in gate: only these addresses may hold a Google session
    # (without this, claimOrAllow falls back to first-sign-in-claims-owner).
    # Owner email signs in as the shared "local" namespace. Anonymous
    # visiting is minted by the proxy when ALICE_ALLOW_ANON=1.
    "ALICE_ALLOWED_EMAILS": os.environ.get("ALICE_ALLOWED_EMAILS", ""),
    "ALICE_OWNER_EMAIL": os.environ.get("ALICE_OWNER_EMAIL", ""),
    "ALICE_ALLOW_ANON": "1",
}
write("com.alice.hosted-agent",
      [node, "--import", tsx_loader, "src/server.ts"],
      agent_dir,
      {**base_env, "AGENT_PORT": agent_port, "AGENT_HOST": "127.0.0.1",
       "OPENLIVE_AGENT_SECRET": agent_secret})
write("com.alice.hosted",
      [node, "server.mjs"],
      web_dir,
      {**base_env, "ALICE_PROFILE": "hosted", "NEXT_PUBLIC_PROFILE": "hosted",
       "PORT": web_port, "HOST": "127.0.0.1", "AGENT_PORT": agent_port,
       "OPENLIVE_AGENT_SECRET": agent_secret, "ALICE_AUTH_SECRET": auth_secret,
       "NODE_ENV": "production"})
PY

UID_NUM="$(id -u)"
launchctl bootout "gui/$UID_NUM/com.alice.hosted-agent" 2>/dev/null || true
launchctl bootout "gui/$UID_NUM/com.alice.hosted" 2>/dev/null || true
launchctl bootstrap "gui/$UID_NUM" "$HOME/Library/LaunchAgents/com.alice.hosted-agent.plist"
launchctl bootstrap "gui/$UID_NUM" "$HOME/Library/LaunchAgents/com.alice.hosted.plist"
launchctl kickstart -k "gui/$UID_NUM/com.alice.hosted-agent"
launchctl kickstart -k "gui/$UID_NUM/com.alice.hosted"

echo "hosted agent  -> 127.0.0.1:$AGENT_PORT  (home $HOME_DIR)"
echo "hosted web    -> 127.0.0.1:$WEB_PORT"
echo "logs: $LOGS/com.alice.hosted*.log"
