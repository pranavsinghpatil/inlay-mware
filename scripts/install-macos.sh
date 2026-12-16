#!/bin/sh
# Inlay installer for macOS: no clone, no npm install (Inlay has no runtime dependencies).
#   curl -fsSL https://raw.githubusercontent.com/pranavsinghpatil/inlay-mware/main/scripts/install-macos.sh | sh
# Options (environment): INLAY_REF=<branch or tag> (default main), INLAY_PORT (default 8787),
#   INLAY_SKIP_CODEX=1, INLAY_SKIP_CLAUDE=1 to leave agent configuration untouched.
# Uninstall: sh install-macos.sh --uninstall
set -eu

REPO="pranavsinghpatil/inlay-mware"
REF="${INLAY_REF:-main}"
PORT="${INLAY_PORT:-8787}"
HOME_DIR="$HOME/.inlay"
APP_DIR="$HOME_DIR/app"
LABEL="dev.inlay.proxy"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
DOMAIN="gui/$(id -u)"

say() { printf '%s\n' "inlay: $*"; }
fail() { printf '%s\n' "inlay: error: $*" >&2; exit 1; }

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  launchctl bootout "$DOMAIN/dev.inlay.sync" 2>/dev/null || true
  rm -f "$PLIST" "$HOME/Library/LaunchAgents/dev.inlay.sync.plist"
  say "service and sync removed. History in $HOME_DIR/history is kept."
  say "Restore agent settings from the .inlay-backup files next to ~/.codex/config.toml and ~/.claude/settings.json if needed."
  exit 0
fi

[ "$(uname -s)" = "Darwin" ] || fail "this installer is for macOS"

NODE="$(command -v node || true)"
[ -n "$NODE" ] || fail "Node.js 22.15 or newer is required. Install it with: brew install node"
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=15)?0:1)' \
  || fail "Node.js $("$NODE" -v) is too old; 22.15 or newer is required (brew upgrade node)"

# 1. Download the source snapshot and keep only what the runtime needs.
say "downloading $REPO@$REF"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/$REF" -o "$TMP/src.tgz" || fail "download failed for ref $REF"
mkdir "$TMP/x"
tar -xzf "$TMP/src.tgz" -C "$TMP/x"
SRC="$(find "$TMP/x" -mindepth 1 -maxdepth 1 -type d | head -n 1)"
[ -f "$SRC/src/server.ts" ] || fail "downloaded archive does not contain src/server.ts"
STAMP="$(date +%Y%m%d%H%M%S)"
TARGET="$APP_DIR/$STAMP"
mkdir -p "$TARGET" "$HOME_DIR/history" "$HOME_DIR/logs"
cp -R "$SRC/src" "$SRC/package.json" "$TARGET/"
[ -d "$SRC/assets" ] && cp -R "$SRC/assets" "$TARGET/"
if [ -d "$SRC/scripts/token-profile" ]; then mkdir -p "$TARGET/scripts" && cp -R "$SRC/scripts/token-profile" "$TARGET/scripts/"; fi
ln -sfn "$TARGET" "$APP_DIR/current"
say "installed to $TARGET"

# 2. Login service (starts at login, restarts if it exits).
mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array>
    <string>$NODE</string><string>--experimental-strip-types</string><string>$APP_DIR/current/src/server.ts</string>
  </array>
  <key>EnvironmentVariables</key><dict>
    <key>INLAY_HOST</key><string>127.0.0.1</string>
    <key>INLAY_PORT</key><string>$PORT</string>
    <key>INLAY_UPSTREAM_BASE_URL</key><string>https://chatgpt.com/backend-api/codex</string>
    <key>INLAY_OBSERVATION</key><string>structural</string>
    <key>INLAY_RECURRENCE_PROBE</key><string>exact-item</string>
    <key>INLAY_SEMANTIC_INSPECTION</key><string>off</string>
    <key>INLAY_TIMELINE</key><string>off</string>
    <key>INLAY_HISTORY_DIR</key><string>$HOME_DIR/history</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME_DIR/logs/inlay.log</string>
  <key>StandardErrorPath</key><string>$HOME_DIR/logs/inlay.log</string>
</dict></plist>
EOF
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
sleep 1
launchctl bootstrap "$DOMAIN" "$PLIST" || fail "launchctl could not load $PLIST"

i=0
until curl -fs "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; do
  i=$((i + 1)); [ "$i" -ge 20 ] && fail "Inlay did not answer on port $PORT; see $HOME_DIR/logs/inlay.log"
  sleep 1
done
say "running on http://127.0.0.1:$PORT (dashboard: /dashboard)"

# 3. Point the agents at Inlay, keeping a backup of each file changed.
if [ "${INLAY_SKIP_CODEX:-}" != "1" ]; then
  "$NODE" - "$HOME/.codex/config.toml" "$PORT" <<'EOF'
const fs = require("fs"), path = require("path");
const [file, port] = process.argv.slice(2);
const block = `[model_providers.inlay]\nbase_url = "http://127.0.0.1:${port}/v1"\nname = "Inlay local"\nrequires_openai_auth = true\nsupports_websockets = false\nwire_api = "responses"\n`;
let s = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
const before = s;
// Top-level keys must precede the first [table].
const firstTable = s.search(/^\[/m);
const head = firstTable === -1 ? s : s.slice(0, firstTable);
const rest = firstTable === -1 ? "" : s.slice(firstTable);
const line = 'model_provider = "inlay"';
const newHead = /^model_provider\s*=.*$/m.test(head) ? head.replace(/^model_provider\s*=.*$/m, line) : line + "\n" + head;
s = newHead + rest;
if (!/^\[model_providers\.inlay\]/m.test(s)) s = s.replace(/\n*$/, "\n\n") + block;
if (s !== before) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (before) fs.writeFileSync(file + ".inlay-backup", before);
  fs.writeFileSync(file, s);
  console.log("inlay: Codex now routes through Inlay (" + file + ")");
} else console.log("inlay: Codex already routes through Inlay");
EOF
fi

if [ "${INLAY_SKIP_CLAUDE:-}" != "1" ]; then
  "$NODE" - "$HOME/.claude/settings.json" "$PORT" <<'EOF'
const fs = require("fs"), path = require("path");
const [file, port] = process.argv.slice(2);
const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
let j;
try { j = before.trim() ? JSON.parse(before) : {}; }
catch { console.log("inlay: " + file + " is not valid JSON; left unchanged. Set env.ANTHROPIC_BASE_URL yourself."); process.exit(0); }
const url = `http://127.0.0.1:${port}`;
if ((j.env ?? {}).ANTHROPIC_BASE_URL === url) { console.log("inlay: Claude Code already routes through Inlay"); process.exit(0); }
j.env = { ...(j.env ?? {}), ANTHROPIC_BASE_URL: url };
fs.mkdirSync(path.dirname(file), { recursive: true });
if (before) fs.writeFileSync(file + ".inlay-backup", before);
fs.writeFileSync(file, JSON.stringify(j, null, 2) + "\n");
console.log("inlay: Claude Code now routes through Inlay (" + file + ")");
EOF
fi

# 4. Optional content-free sync to Google Drive (or INLAY_SYNC_DIR): hourly copy of the
#    history archive and a daily counts-only profile of past Codex sessions. No raw logs are copied.
SYNC_LABEL="dev.inlay.sync"
SYNC_PLIST="$HOME/Library/LaunchAgents/$SYNC_LABEL.plist"
SYNC_ROOT="${INLAY_SYNC_DIR:-}"
if [ -z "$SYNC_ROOT" ]; then
  for d in "$HOME"/Library/CloudStorage/GoogleDrive-*/"My Drive"; do [ -d "$d" ] && SYNC_ROOT="$d/Inlay" && break; done
fi
if [ "${INLAY_SKIP_SYNC:-}" = "1" ] || [ -z "$SYNC_ROOT" ]; then
  say "sync skipped (no Google Drive folder found; set INLAY_SYNC_DIR to choose one)"
else
  DEST="$SYNC_ROOT/${INLAY_MACHINE:-mac}"
  cat > "$HOME_DIR/sync.sh" <<EOF
#!/bin/sh
# Inlay content-free sync. Written by install-macos.sh.
set -u
DEST="$DEST"
mkdir -p "\$DEST/history" "\$DEST/profiles" || exit 1
rsync -a --exclude '*.lock' "$HOME_DIR/history/" "\$DEST/history/"
STAMP="$HOME_DIR/.profile-stamp"
if [ -d "$HOME/.codex/sessions" ] && { [ ! -f "\$STAMP" ] || [ \$(( \$(date +%s) - \$(stat -f %m "\$STAMP") )) -gt 86400 ]; }; then
  for p in codex-sessions codex-reread; do
    "$NODE" --max-old-space-size=4096 "$APP_DIR/current/scripts/token-profile/\$p.mjs" "$HOME/.codex/sessions" > "$HOME_DIR/\$p.json.tmp" \\
      && mv "$HOME_DIR/\$p.json.tmp" "\$DEST/profiles/\$p.json"
  done
  touch "\$STAMP"
fi
date -u +%Y-%m-%dT%H:%M:%SZ > "\$DEST/last-sync.txt"
EOF
  chmod +x "$HOME_DIR/sync.sh"
  rm -f "$HOME_DIR/.profile-stamp"
  cat > "$SYNC_PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SYNC_LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>$HOME_DIR/sync.sh</string></array>
  <key>StartInterval</key><integer>3600</integer>
  <key>StandardOutPath</key><string>$HOME_DIR/logs/sync.log</string>
  <key>StandardErrorPath</key><string>$HOME_DIR/logs/sync.log</string>
</dict></plist>
EOF
  say "first sync to $DEST (profiling past Codex sessions may take a minute)"
  if /bin/sh "$HOME_DIR/sync.sh"; then say "first sync done"; else say "first sync failed; see output above"; fi
  launchctl bootout "$DOMAIN/$SYNC_LABEL" 2>/dev/null || true
  launchctl bootstrap "$DOMAIN" "$SYNC_PLIST" || say "could not schedule hourly sync"
  say "hourly sync scheduled"
fi

say "done. New Codex and Claude Code sessions are observed; already-open sessions are not."
