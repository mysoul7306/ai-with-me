#!/usr/bin/env bash
# Removes the auto-start service registered by scripts/install.sh.
# Your data and settings are left in place (listed at the end).
set -euo pipefail

# Names and paths of the service, and the check of who made an app bundle.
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
CLI_WORK_DIR=""

case "$OS" in
  Darwin)
    CLI_WORK_DIR="$HOME/Library/Caches/ai-with-me"

    # Stop and remove LaunchAgent
    launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
    if [ -f "$PLIST_FILE" ]; then
      rm "$PLIST_FILE"
      echo "LaunchAgent removed."
    else
      echo "LaunchAgent not found."
    fi

    # Old Login Item cleanup. System Events triggers a macOS Automation
    # (TCC) prompt, so only ask it when the pre-Ventura login item store
    # mentions the app, or when AWM_REMOVE_LOGIN_ITEM=1 is set.
    LOGIN_ITEM_STORE="$HOME/Library/Application Support/com.apple.backgroundtaskmanagementagent/backgrounditems.btm"
    if [ "${AWM_REMOVE_LOGIN_ITEM:-0}" = "1" ] || { [ -f "$LOGIN_ITEM_STORE" ] && grep -aqF "$APP_NAME" "$LOGIN_ITEM_STORE"; }; then
      osascript -e 'on run argv' \
        -e 'tell application "System Events" to delete login item (item 1 of argv)' \
        -e 'end run' "$APP_NAME" >/dev/null 2>&1 || true
      echo "Old Login Item removed (if it existed)."
    fi

    # The installer uses /Applications, or ~/Applications when that is not writable.
    for dir in "/Applications" "$HOME/Applications"; do
      app="$dir/${APP_NAME}.app"
      [ -d "$app" ] || continue
      # Only the bundle install.sh made, never another app of the same name.
      if ! bundle_has_id "$app" "$LABEL"; then
        echo "Left alone: $app (its bundle id is not $LABEL, so install.sh did not make it)."
      elif rm -rf "$app" 2>/dev/null; then
        echo "App bundle removed: $app"
      else
        echo "Could not remove $app (permission denied); delete it in Finder."
      fi
    done
    ;;
  Linux)
    CLI_WORK_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/ai-with-me"
    if [ -f "$SERVICE_FILE" ]; then
      systemctl --user disable --now "$SERVICE_NAME" 2>/dev/null || true
      rm "$SERVICE_FILE"
      systemctl --user daemon-reload 2>/dev/null || true
      echo "systemd service removed."
    else
      echo "systemd service not found."
    fi
    echo ""
    echo "install.sh enabled lingering for your user (services run without a login)."
    echo "If nothing else needs it: loginctl disable-linger \"${USER:-$(id -un)}\""
    ;;
  *)
    echo "Unsupported OS: $OS (nothing registered to remove)."
    ;;
esac

echo ""
echo "ai-with-me service uninstalled."
echo ""
echo "Left in place (delete them yourself if you no longer need them):"
echo "  $SRC_DIR/config.json   your settings"
echo "  $SRC_DIR/cache/        generated cards"
echo "  $SRC_DIR/logs/         server logs"
if [ -n "$CLI_WORK_DIR" ]; then
  echo "  $CLI_WORK_DIR/   empty folder the AI CLI was run from"
fi
echo "  Keys this app may have written to claude-mem's settings.json"
echo "  (~/.claude-mem, or CLAUDE_MEM_DATA_DIR if you moved the data):"
echo "    CLAUDE_MEM_EXCLUDED_PROJECTS       (only if claudeMem.excludedProjects was set)"
echo "    CLAUDE_MEM_FILE_READ_GATE_ENABLED  (\"false\" if claudeMem.disableReadCache was true)"
echo "  These keys belong to claude-mem and keep working without this app."
