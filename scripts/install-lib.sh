# Names and helpers shared by install.sh and uninstall.sh. Sourced, never run.
# Written for the bash 3.2 that ships with macOS (no bash 4+ features).

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LAUNCHER="$SRC_DIR/scripts/launcher.sh"
CONFIG_FILE="$SRC_DIR/config.json"
OS="$(uname -s)"

SERVICE_NAME="ai-with-me"
LABEL="com.rok-root.ai-with-me"
APP_NAME="AI With Me"
PLIST_FILE="$HOME/Library/LaunchAgents/${LABEL}.plist"
SERVICE_DIR="$HOME/.config/systemd/user"
SERVICE_FILE="$SERVICE_DIR/${SERVICE_NAME}.service"

# The app this one grew out of. Its service would fight over the same port.
LEGACY_NAME="claude-with-me"
LEGACY_LABEL="com.rok-root.claude-with-me"
LEGACY_APP_NAME="Claude With Me"
LEGACY_PLIST="$HOME/Library/LaunchAgents/${LEGACY_LABEL}.plist"
LEGACY_UNIT="$SERVICE_DIR/${LEGACY_NAME}.service"

# ── Output ────────────────────────────────────────────────────────────────────

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
CYAN='\033[0;36m'
BOLD='\033[1m'
DIM='\033[2m'
NC='\033[0m'

info()    { echo -e "  ${BLUE}i${NC} $1"; }
success() { echo -e "  ${GREEN}✓${NC} $1"; }
warn()    { echo -e "  ${YELLOW}!${NC} $1" >&2; }
error()   { echo -e "  ${RED}✗${NC} $1" >&2; }

header() {
  echo ""
  echo -e "  ${BOLD}${CYAN}$1${NC}"
  echo -e "  ${DIM}$(printf '─%.0s' $(seq 1 50))${NC}"
}

subheader() {
  echo ""
  echo -e "  ${BOLD}${CYAN}$1${NC}"
  echo -e "  ${DIM}──────────────────────────────────────────────${NC}"
}

# banner COLOR TITLE: a box with the (ASCII) title centered in it.
banner() {
  local color="$1" title="$2" width=46 left right
  left=$(( (width - ${#title}) / 2 ))
  right=$(( width - ${#title} - left ))
  echo ""
  echo -e "  ${BOLD}${color}╔$(printf '═%.0s' $(seq 1 "$width"))╗${NC}"
  echo -e "  ${BOLD}${color}║$(printf '%*s' "$left" '')${title}$(printf '%*s' "$right" '')║${NC}"
  echo -e "  ${BOLD}${color}╚$(printf '═%.0s' $(seq 1 "$width"))╝${NC}"
}

# ── Questions ─────────────────────────────────────────────────────────────────

prompt_yn() {
  local msg="$1" default="${2:-Y}" ans=""
  if [ "$default" = "Y" ]; then
    read -rp "  > $msg [Y/n]: " ans || ans=""
    [ -z "$ans" ] || [[ "$ans" =~ ^[Yy] ]]
  else
    read -rp "  > $msg [y/N]: " ans || ans=""
    [[ "$ans" =~ ^[Yy] ]]
  fi
}

# For questions about someone's existing setup: Enter still means yes, but a
# closed stdin (cron, CI, </dev/null) is nobody answering, and that means no.
prompt_yn_answered() {
  local ans="" eof=false
  read -rp "  > $1 [Y/n]: " ans || eof=true
  if [ "$eof" = "true" ] && [ -z "$ans" ]; then
    echo ""
    info "No answer (input is closed): taken as no."
    return 1
  fi
  [ -z "$ans" ] || [[ "$ans" =~ ^[Yy] ]]
}

# prompt_value LABEL DESCRIPTION [DEFAULT] [REQUIRED=false] [REGEX] [HINT]
# Everything shown to the user goes to stderr; only the value is printed on
# stdout, so callers can capture it with "$(prompt_value ...)".
# (read -p already writes its prompt to stderr.)
prompt_value() {
  local label="$1" desc="$2" default="${3:-}" required="${4:-false}" pattern="${5:-}" hint="${6:-}"
  local value=""
  {
    echo ""
    echo -e "  ${BOLD}${label}${NC}"
    echo -e "  ${DIM}${desc}${NC}"
  } >&2
  while true; do
    local eof=false
    if [ -n "$default" ]; then
      read -rp "  > [$default]: " value || eof=true
      value="${value:-$default}"
    else
      read -rp "  > " value || eof=true
    fi
    if [ -z "$value" ]; then
      [ "$required" = "true" ] || break
      warn "This field is required. Please enter a value."
    elif [ -n "$pattern" ] && ! [[ "$value" =~ $pattern ]]; then
      warn "${hint:-Invalid value, please try again.}"
    else
      break
    fi
    if [ "$eof" = "true" ]; then
      error "No more input for $label (stdin closed)."
      return 1
    fi
  done
  printf '%s\n' "$value"
}

# ── Escaping ──────────────────────────────────────────────────────────────────

# Escape &, <, > for values placed inside plist <string> elements.
xml_escape() {
  printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'
}

# systemd unit values: % starts a specifier everywhere; inside a quoted
# ExecStart= also escape \ " and $ (variable expansion); inside a quoted
# Environment= escape \ and " (no $ expansion there).
systemd_exec_quote() {
  printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g' -e 's/\$/$$/g')"
}
systemd_env_quote() {
  printf '"%s"' "$(printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g' -e 's/%/%%/g')"
}
systemd_path() {
  printf '%s' "$1" | sed -e 's/%/%%/g'
}

# ── Installed services (this app's and claude-with-me's) ─────────────────────

plist_value() {  # FILE KEYPATH
  # PlistBuddy prints some of its errors on stdout; only a success is a value.
  local value
  if [ -f "$1" ] && value="$(/usr/libexec/PlistBuddy -c "Print $2" "$1" 2>/dev/null)"; then
    printf '%s\n' "$value"
  fi
}

# An app name is not proof of who made the bundle; its identifier is.
bundle_has_id() {  # APP ID
  [ "$(plist_value "$1/Contents/Info.plist" ':CFBundleIdentifier')" = "$2" ]
}

# An environment value in a systemd unit: written by the installer (quoted and
# escaped), or by hand (bare).
unit_env_value() {  # FILE NAME
  local value
  [ -f "$1" ] || return 0
  value="$(sed -n "s/^Environment=\"$2=\\(.*\\)\"\$/\\1/p" "$1" | tail -1)"
  if [ -n "$value" ]; then
    printf '%s\n' "$value" | sed -e 's/%%/%/g' -e 's/\\"/"/g' -e 's/\\\\/\\/g'
  else
    sed -n "s/^Environment=$2=\\(.*\\)\$/\\1/p" "$1" | tail -1
  fi
}

# An environment value of the service installed before, or nothing. This app's
# own service goes first, then claude-with-me's.
previous_env_value() {  # NAME
  local value=""
  if [ "$OS" = "Darwin" ]; then
    value="$(plist_value "$PLIST_FILE" ":EnvironmentVariables:$1")"
    [ -n "$value" ] || value="$(plist_value "$LEGACY_PLIST" ":EnvironmentVariables:$1")"
  else
    value="$(unit_env_value "$SERVICE_FILE" "$1")"
    [ -n "$value" ] || value="$(unit_env_value "$LEGACY_UNIT" "$1")"
  fi
  printf '%s\n' "$value"
}

# The folder claude-with-me was installed from, or nothing.
legacy_source_dir() {
  if [ "$OS" = "Darwin" ]; then
    plist_value "$LEGACY_PLIST" ':WorkingDirectory'
  elif [ -f "$LEGACY_UNIT" ]; then
    sed -n 's/^WorkingDirectory=\(.*\)$/\1/p' "$LEGACY_UNIT" | tail -1 | sed -e 's/%%/%/g'
  fi
}

launchd_loaded() { launchctl print "gui/$(id -u)/$1" >/dev/null 2>&1; }

# bootout can return before launchd has torn the job down, and a bootstrap
# issued in that window fails, so wait for the job to disappear.
launchd_unload() {
  launchctl bootout "gui/$(id -u)/$1" 2>/dev/null || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    launchd_loaded "$1" || return 0
    sleep 1
  done
  return 1
}

systemd_ready() {
  command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1
}

# Old Login Item cleanup. Talking to System Events triggers a macOS Automation
# (TCC) prompt, so only do it when the pre-Ventura login item store mentions
# the app, or when asked with AWM_REMOVE_LOGIN_ITEM=1.
remove_login_item() {
  local store="$HOME/Library/Application Support/com.apple.backgroundtaskmanagementagent/backgrounditems.btm"
  if [ "${AWM_REMOVE_LOGIN_ITEM:-0}" = "1" ] || { [ -f "$store" ] && grep -aqF "$1" "$store"; }; then
    osascript -e 'on run argv' \
      -e 'tell application "System Events" to delete login item (item 1 of argv)' \
      -e 'end run' "$1" >/dev/null 2>&1 || true
    info "Removed the old Login Item \"$1\" (if it existed)."
  fi
}

# ── Port and health checks (Bun is always here; curl and lsof may not be) ────

# Succeeds when something accepts connections on PORT. Both loopback families
# are tried: http://localhost may open either one in a browser.
port_in_use() {
  "$BUN_CMD" -e '
    const net = require("net");
    const [, port, ...hosts] = process.argv;
    const accepts = (host) => new Promise((resolve) => {
      const socket = net.connect({ host, port: Number(port) });
      const finish = (open) => { socket.destroy(); resolve(open); };
      socket.setTimeout(2000, () => finish(false));
      socket.once("connect", () => finish(true));
      socket.once("error", () => finish(false));
    });
    Promise.all(hosts.map(accepts)).then((open) => process.exit(open.includes(true) ? 0 : 1));
  ' "$PORT" 127.0.0.1 ::1 "$PROBE_HOST"
}

port_owner() {
  local pid=""
  if command -v lsof >/dev/null 2>&1; then
    pid="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | grep -m1 -E "^[0-9]+$" || true)"
  fi
  if [ -n "$pid" ]; then
    printf '%s (pid %s)\n' "$(ps -o comm= -p "$pid" 2>/dev/null || echo "a process")" "$pid"
  else
    echo "another program"
  fi
}

# Warns and fails when the port is taken. A service that was just stopped may
# need a moment to let go of it.
port_is_free() {
  for _ in 1 2 3 4 5; do
    port_in_use || return 0
    sleep 1
  done
  warn "Port $PORT is already in use by $(port_owner)."
  if [ "$LEGACY_KEPT" = "true" ]; then warn "That may be the claude-with-me service you kept."; fi
  info "ai-with-me cannot start there: stop that program, or change \"port\" in config.json."
  return 1
}

# A service registered on a taken port would only be restarted over and over.
require_free_port() {
  if ! port_is_free; then
    error "Service not registered. Run this installer again once the port is free."
    exit 1
  fi
}

# ready = this app answers, other = something else does, down = nothing does.
# Only /api/config of ai-with-me has a "narrator". Proxy variables are dropped
# because the request must stay on this machine.
probe_server() {
  env -u HTTP_PROXY -u http_proxy -u ALL_PROXY -u all_proxy "$BUN_CMD" -e '
    const [, host, port] = process.argv;
    const name = host.includes(":") ? `[${host}]` : host;
    fetch(`http://${name}:${port}/api/config`, { signal: AbortSignal.timeout(3000) })
      .then((res) => res.json().then((body) => (body?.narrator ? "ready" : "other"), () => "other"), () => "down")
      .then((state) => { console.log(state); process.exit(0); });
  ' "$PROBE_HOST" "$PORT" 2>/dev/null || echo "down"
}

# A registered service is not a running one: wait until the app itself answers.
confirm_running() {
  local state="down"
  info "Waiting for the server to answer..."
  for _ in $(seq 1 30); do
    state="$(probe_server)"
    if [ "$state" = "ready" ]; then
      success "ai-with-me answers on port $PORT."
      return 0
    fi
    sleep 1
  done
  if [ "$state" = "other" ]; then
    error "Port $PORT is answered by another program, not by ai-with-me."
  else
    error "The service is registered, but ai-with-me does not answer on port $PORT."
  fi
  info "The reason is in the logs:"
  echo "    tail -n 30 \"$SRC_DIR/logs/stderr.log\" \"$SRC_DIR/logs/stdout.log\""
  info "Fix it and run this installer again, or remove the service with ./scripts/uninstall.sh"
  exit 1
}
