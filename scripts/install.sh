#!/usr/bin/env bash
# ai-with-me installer: dependencies, config.json, and an auto-start
# service (macOS LaunchAgent + .app wrapper, or a Linux systemd user unit).
# Written for the bash 3.2 that ships with macOS (no bash 4+ features).
#
# This file is the flow; the steps are in the files sourced below.
set -euo pipefail

# Follow a link to this script, so the files next to the real one are found.
SELF="$0"
while [ -L "$SELF" ]; do
  LINK_TARGET="$(readlink "$SELF")"
  case "$LINK_TARGET" in
    /*) SELF="$LINK_TARGET" ;;
    *)  SELF="$(dirname "$SELF")/$LINK_TARGET" ;;
  esac
done
SCRIPTS_DIR="$(cd "$(dirname "$SELF")" && pwd)"
# shellcheck source=install-lib.sh
. "$SCRIPTS_DIR/install-lib.sh"
# shellcheck source=install-config.sh
. "$SCRIPTS_DIR/install-config.sh"
# shellcheck source=install-service.sh
. "$SCRIPTS_DIR/install-service.sh"

# For tests only (src/config.js). The service does not get it, so the
# installer must not look at another folder's config.json either.
unset AI_WITH_ME_DATA_DIR

SERVICE_REGISTERED=false

print_summary() {
  local url_host
  case "$HOST" in
    127.0.0.1|localhost|::1|0.0.0.0|::) url_host="localhost" ;;
    *:*) url_host="[$HOST]" ;;
    *) url_host="$HOST" ;;
  esac

  if [ "$SERVICE_REGISTERED" = "true" ]; then
    banner "$GREEN" "ai-with-me is installed and running!"
  else
    banner "$YELLOW" "ai-with-me is set up, but not started"
  fi
  echo ""
  echo -e "  ${BOLD}Journey:${NC}  http://${url_host}:${PORT}"
  echo -e "  ${BOLD}Cards:${NC}    $CLI_NAME"
  echo -e "  ${BOLD}Source:${NC}   $SRC_DIR"
  echo -e "  ${BOLD}Config:${NC}   $CONFIG_FILE"
  echo -e "  ${BOLD}Logs:${NC}     $SRC_DIR/logs/"
  echo ""
  case "$HOST" in
    0.0.0.0|::) warn "host=$HOST exposes the Journey to your network with no authentication." ;;
  esac
  if [ "$SERVICE_REGISTERED" = "true" ]; then
    if [ -n "$BUN_PIN" ]; then
      echo -e "  ${DIM}The service runs $BUN_PIN. Re-run this installer if you move Bun.${NC}"
    else
      echo -e "  ${DIM}Bun is resolved through mise at every start; upgrades need no reinstall.${NC}"
    fi
  fi
  echo ""
}

banner "$CYAN" "ai-with-me installer"

header "Step 1/4 — Detecting Bun"
choose_bun

header "Step 2/4 — Installing dependencies"
install_dependencies

header "Step 3/4 — Configuration"
configure
load_settings
build_service_path
collect_service_env

header "Step 4/4 — Registering service"
mkdir -p "$SRC_DIR/logs" "$SRC_DIR/cache"
chmod +x "$LAUNCHER"
case "$OS" in
  Darwin) register_macos ;;
  Linux)  register_linux ;;
  *)
    warn "Unsupported OS: $OS"
    port_is_free || true
    info "You can run manually: bun server.js"
    ;;
esac

print_summary
