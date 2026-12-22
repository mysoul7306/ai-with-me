# Installer step 4: what the service needs from this shell, the hand-over from
# claude-with-me, and the registration itself. Sourced by install.sh after
# install-lib.sh and install-config.sh, never run.

# ── Service PATH ──────────────────────────────────────────────────────────────
# launchd and systemd start the service with a minimal PATH. The server needs
# the CLI that writes the cards (and, when that is a node script, node).

SERVICE_PATH=""
path_add() {
  local d="$1"
  [ -n "$d" ] && [ -d "$d" ] || return 0
  case ":$SERVICE_PATH:" in *":$d:"*) return 0 ;; esac
  SERVICE_PATH="${SERVICE_PATH:+$SERVICE_PATH:}$d"
}

# The node a CLI file runs on. Prints nothing when it needs none, and "node"
# when it needs one that is not on PATH.
node_for() {
  local file="$1" first_line="" node=""
  IFS= read -r first_line < "$file" 2>/dev/null || true
  case "$first_line" in
    '#!'*'env '*node*) node="node" ;;
    '#!'*node*)        node="${first_line#\#!}"; node="${node# }"; node="${node%% *}" ;;
    # pnpm and some package managers wrap the script in a shell file.
    '#!'*sh*)          if grep -qw node "$file" 2>/dev/null; then node="node"; fi ;;
  esac
  if [ "$node" = "node" ]; then node="$(type -P node 2>/dev/null || echo node)"; fi
  printf '%s\n' "$node"
}

build_service_path() {
  local cli_resolved="" cli_real node_bin d
  case "$CLI_COMMAND" in
    */*) if [ -e "$CLI_COMMAND" ]; then cli_resolved="$CLI_COMMAND"; fi ;;
    *)   cli_resolved="$(find_cli "$CLI_COMMAND" || true)" ;;
  esac

  if [ -n "$cli_resolved" ]; then
    cli_real="$("$BUN_CMD" -e 'console.log(require("fs").realpathSync(process.argv[1]))' "$cli_resolved" 2>/dev/null || echo "$cli_resolved")"
    node_bin="$(node_for "$cli_real")"
    case "$node_bin" in
      "")  ;;
      */*) path_add "$(dirname "$node_bin")" ;;
      *)   warn "$CLI_NAME ($cli_real) runs on node, but node was not found on PATH." ;;
    esac
    path_add "$(dirname "$cli_resolved")"
  else
    warn "$CLI_NAME (\"$CLI_COMMAND\") was not found. The cards show an error until it is installed,"
    warn "or until generator.cli / generator.command in config.json point to another one (now: $CLI_ID)."
  fi

  path_add "$BUN_BIN_DIR"
  for d in /opt/homebrew/bin /usr/local/bin "$HOME/.bun/bin" "$HOME/.local/bin" /usr/bin /bin /usr/sbin /sbin; do
    path_add "$d"
  done
}

# ── Service environment ───────────────────────────────────────────────────────
# A folder moved by environment variable is invisible to a service unless it is
# written into the service definition. One NAME=VALUE per line.

SERVICE_ENV=""
CARRIED_VALUE=""

# Adds NAME to SERVICE_ENV from this shell, or from the service installed
# before when a re-run comes from a shell without it. Sets CARRIED_VALUE, and
# succeeds when the value is an old one that was kept.
carry_env() {
  local name="$1" kept=false
  CARRIED_VALUE="${!name:-}"
  if [ -z "$CARRIED_VALUE" ]; then
    CARRIED_VALUE="$(previous_env_value "$name")"
    kept=true
  fi
  [ -n "$CARRIED_VALUE" ] || return 1
  case "$CARRIED_VALUE" in
    *$'\n'*)
      warn "$name contains a line break and cannot be passed to the service."
      CARRIED_VALUE=""
      return 1 ;;
  esac
  SERVICE_ENV="${SERVICE_ENV}${name}=${CARRIED_VALUE}"$'\n'
  if [ "$kept" = "false" ]; then
    info "$name is set; the service will use $CARRIED_VALUE"
    return 1
  fi
  info "$name is not set in this shell; keeping the existing service's value: $CARRIED_VALUE"
}

collect_service_env() {
  local names name
  if carry_env CLAUDE_MEM_DATA_DIR; then
    info "(run ./scripts/uninstall.sh first if the service should go back to ~/.claude-mem)"
    if [ ! -f "$CARRIED_VALUE/claude-mem.db" ]; then
      warn "No claude-mem.db in that directory. If claude-mem's data has moved, re-run with CLAUDE_MEM_DATA_DIR set to the new place."
    fi
  fi
  names="$(generator_env_names "$CLI_ID" configDirEnv)"
  for name in $names; do
    if carry_env "$name"; then
      info "(run ./scripts/uninstall.sh first if $CLI_NAME should go back to its default folder)"
    fi
  done
}

# An API key that only exists in this shell works here and not in the service.
# Names only: a key never goes to the screen or into a service definition.
warn_unseen_api_keys() {
  local names name found=""
  names="$(generator_env_names "$CLI_ID" apiKeyEnv)"
  for name in $names; do
    if [ -n "${!name:-}" ]; then found="${found:+$found, }$name"; fi
  done
  [ -n "$found" ] || return 0
  warn "Set in this shell, but not visible to the service: $found"
  warn "This installer never copies keys. For the cards, log in with $CLI_NAME itself or put the key in its own settings."
}

# ── Hand-over from claude-with-me ─────────────────────────────────────────────
# The old service is only stopped at first. Its registration and app bundle are
# removed after the new server has answered; until then a failure can go back.

LEGACY_KEPT=false         # the user said no to replacing it
LEGACY_PENDING=false      # stopped by us, not removed yet
LEGACY_WAS_RUNNING=false
NEW_TOUCHED=false         # this run has begun to change the ai-with-me service
NEW_WAS_RUNNING=false     # an earlier ai-with-me was running when it did
NEW_DEFINITION_WRITTEN=false
DEFINITION_FILE=""        # the plist or unit this run writes
PREVIOUS_DEFINITION=""    # a copy of the one that was there before, if any

legacy_installed() {
  case "$OS" in
    Darwin) [ -f "$LEGACY_PLIST" ] || launchd_loaded "$LEGACY_LABEL" ;;
    Linux)  [ -f "$LEGACY_UNIT" ] ;;
    *)      return 1 ;;
  esac
}

legacy_running() {
  if [ "$OS" = "Darwin" ]; then
    launchd_loaded "$LEGACY_LABEL"
  else
    case "$(systemctl --user is-active "$LEGACY_NAME" 2>/dev/null || true)" in
      active|activating|reloading) return 0 ;;
      *) return 1 ;;
    esac
  fi
}

legacy_start_command() {
  if [ "$OS" = "Darwin" ]; then
    printf 'launchctl bootstrap gui/%s "%s"\n' "$(id -u)" "$LEGACY_PLIST"
  else
    printf 'systemctl --user start %s\n' "$LEGACY_NAME"
  fi
}

stop_legacy() {
  if legacy_running; then LEGACY_WAS_RUNNING=true; fi
  LEGACY_PENDING=true
  # The signal traps start here, not earlier: there are no questions after this
  # point, and bash 3.2 does not leave a `read` for a trapped Ctrl-C.
  trap restore_legacy EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  trap 'exit 129' HUP
  if [ "$OS" = "Darwin" ]; then
    launchd_unload "$LEGACY_LABEL" || warn "launchd still lists $LEGACY_LABEL; it may need a moment or a logout."
  else
    systemctl --user stop "$LEGACY_NAME" 2>/dev/null || warn "systemd could not stop $LEGACY_NAME."
  fi
  info "claude-with-me is stopped. It is removed once ai-with-me answers."
}

# Runs inside the EXIT trap, where a bare `return` would give back the status
# from before the trap: every return here names its status.
start_legacy() {
  local attempt
  if [ "$OS" != "Darwin" ]; then
    if systemctl --user start "$LEGACY_NAME" 2>/dev/null; then return 0; else return 1; fi
  fi
  [ -f "$LEGACY_PLIST" ] || return 1
  for attempt in 1 2 3 4 5; do
    if launchctl bootstrap "gui/$(id -u)" "$LEGACY_PLIST" 2>/dev/null; then return 0; fi
    if [ "$attempt" -lt 5 ]; then sleep 2; fi
  done
  launchd_loaded "$LEGACY_LABEL"
}

# While claude-with-me waits to be removed, the definition this run is about to
# write is remembered, so a failed hand-over can put the previous one back.
remember_definition() {
  [ "$LEGACY_PENDING" = "true" ] || return 0
  DEFINITION_FILE="$1"
  PREVIOUS_DEFINITION=""
  if [ -f "$1" ]; then
    PREVIOUS_DEFINITION="$(mktemp "${TMPDIR:-/tmp}/awm-previous.XXXXXX")" || PREVIOUS_DEFINITION=""
    if [ -n "$PREVIOUS_DEFINITION" ]; then cp -p "$1" "$PREVIOUS_DEFINITION" || PREVIOUS_DEFINITION=""; fi
  fi
  NEW_DEFINITION_WRITTEN=true
}

forget_definition() {
  if [ -n "$PREVIOUS_DEFINITION" ]; then rm -f "$PREVIOUS_DEFINITION"; fi
  PREVIOUS_DEFINITION=""
  NEW_DEFINITION_WRITTEN=false
}

# The functions from here to restore_legacy run inside the EXIT trap (set +e).

# The previous definition back in its place, or none where there was none: a
# definition left behind would start ai-with-me next to claude-with-me at the
# next login.
restore_definition() {
  [ "$NEW_DEFINITION_WRITTEN" = "true" ] || return 0
  if [ -n "$PREVIOUS_DEFINITION" ] && [ -f "$PREVIOUS_DEFINITION" ]; then
    cp -p "$PREVIOUS_DEFINITION" "$DEFINITION_FILE"
  else
    rm -f "$DEFINITION_FILE"
  fi
  forget_definition
  return 0
}

new_service_active() {
  if [ "$OS" = "Darwin" ]; then
    if launchd_loaded "$LABEL"; then return 0; else return 1; fi
  fi
  case "$(systemctl --user is-active "$SERVICE_NAME" 2>/dev/null || true)" in
    active|activating|reloading) return 0 ;;
    *) return 1 ;;
  esac
}

# Takes back what this run did to the ai-with-me service, so that
# claude-with-me can have its port again. 1 = the new service is still there.
withdraw_new_service() {
  [ "$NEW_TOUCHED" = "true" ] || return 0
  local had_previous=false
  if [ -n "$PREVIOUS_DEFINITION" ]; then had_previous=true; fi
  if [ "$OS" = "Darwin" ]; then
    launchd_unload "$LABEL" || return 1
  else
    systemctl --user stop "$SERVICE_NAME" 2>/dev/null
    if new_service_active; then return 1; fi
    if [ "$had_previous" != "true" ]; then systemctl --user disable "$SERVICE_NAME" 2>/dev/null; fi
  fi
  restore_definition
  if [ "$OS" != "Darwin" ]; then systemctl --user daemon-reload 2>/dev/null; fi
  if [ "$NEW_WAS_RUNNING" = "true" ] && [ "$had_previous" = "true" ]; then
    if [ "$OS" = "Darwin" ]; then
      launchctl bootstrap "gui/$(id -u)" "$PLIST_FILE" 2>/dev/null || warn "The earlier ai-with-me service could not be started again."
    else
      systemctl --user start "$SERVICE_NAME" 2>/dev/null || warn "The earlier ai-with-me service could not be started again."
    fi
  fi
  return 0
}

# EXIT trap: the installer ended before the old service was removed. It does
# not call exit, so the exit status stays the one the installer ended with.
restore_legacy() {
  set +e
  [ "$LEGACY_PENDING" = "true" ] || return 0
  LEGACY_PENDING=false
  trap ':' INT TERM HUP
  local wrote="$NEW_DEFINITION_WRITTEN"
  if ! withdraw_new_service; then
    # Starting claude-with-me now would set two services against each other.
    warn "claude-with-me is stopped, but still installed: nothing of it was removed."
    info "The new service could not be taken back, so both start at your next login."
    info "To go back to claude-with-me now:"
    echo "    \"$SRC_DIR/scripts/uninstall.sh\""
    echo "    $(legacy_start_command)"
    return 0
  fi
  if [ "$wrote" = "true" ]; then info "The ai-with-me service of this run was taken back."; fi
  if [ "$LEGACY_WAS_RUNNING" != "true" ]; then
    info "claude-with-me was not running and is still installed. Start it with:"
    echo "    $(legacy_start_command)"
  elif start_legacy; then
    info "claude-with-me was started again; nothing of it was removed."
  else
    error "claude-with-me could not be started again. It is still installed; start it with:"
    echo "    $(legacy_start_command)"
  fi
  return 0
}

ask_legacy_replacement() {
  legacy_installed || return 0
  warn "The older claude-with-me is installed on this machine as a service."
  info "Both would run side by side, and on the same port only one of them can start."
  if [ -n "$LEGACY_DIR" ]; then info "Its folder ($LEGACY_DIR) with config and cache is not touched."; fi
  if prompt_yn_answered "Stop it and remove its service registration?"; then
    stop_legacy
  else
    LEGACY_KEPT=true
    warn "Left as it is. If it uses port $PORT as well, ai-with-me cannot start."
  fi
}

remove_legacy_macos() {
  local dir app
  rm -f "$LEGACY_PLIST" || warn "Could not remove $LEGACY_PLIST; delete it, or it starts again at your next login."
  for dir in "/Applications" "$HOME/Applications"; do
    app="$dir/${LEGACY_APP_NAME}.app"
    # Only the bundle that installer made, never another app of the same name.
    if bundle_has_id "$app" "$LEGACY_LABEL"; then
      rm -rf "$app" 2>/dev/null || warn "Could not remove $app; delete it in Finder."
    fi
  done
  remove_login_item "$LEGACY_APP_NAME"
}

remove_legacy_linux() {
  systemctl --user disable --now "$LEGACY_NAME" 2>/dev/null || true
  rm -f "$LEGACY_UNIT" "$SERVICE_DIR/default.target.wants/${LEGACY_NAME}.service" \
    || warn "Could not remove $LEGACY_UNIT; delete it, or it starts again at your next login."
  systemctl --user daemon-reload || true
}

# Called after confirm_running: the new server answers, so the old one can go.
finish_legacy_replacement() {
  [ "$LEGACY_PENDING" = "true" ] || return 0
  LEGACY_PENDING=false
  forget_definition
  if [ "$OS" = "Darwin" ]; then remove_legacy_macos; else remove_legacy_linux; fi
  success "claude-with-me service removed."
}

# ── macOS ─────────────────────────────────────────────────────────────────────

# Sets APP_PATH. Runs before anything is stopped, because it may end the
# installation: a bundle of the same name that is not ours is never written to.
choose_app_path() {
  local dir app
  for dir in "/Applications" "$HOME/Applications"; do
    if [ "$dir" = "/Applications" ] && [ ! -w "$dir" ]; then
      info "/Applications is not writable; using $HOME/Applications"
      continue
    fi
    app="$dir/${APP_NAME}.app"
    if { [ -e "$app" ] || [ -L "$app" ]; } && ! bundle_has_id "$app" "$LABEL"; then
      warn "$app was not made by this installer (its bundle id is not $LABEL). Leaving it alone."
      continue
    fi
    APP_PATH="$app"
    return 0
  done
  error "There is no free place for the app bundle. Move or rename that app and run this installer again."
  exit 1
}

write_info_plist() {
  local version
  version="$(xml_escape "$APP_VERSION")"
  cat > "$APP_PATH/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key>
    <string>${APP_NAME}</string>
    <key>CFBundleDisplayName</key>
    <string>${APP_NAME}</string>
    <key>CFBundleIdentifier</key>
    <string>${LABEL}</string>
    <key>CFBundleVersion</key>
    <string>${version}</string>
    <key>CFBundleShortVersionString</key>
    <string>${version}</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleExecutable</key>
    <string>${SERVICE_NAME}</string>
    <key>CFBundleIconFile</key>
    <string>AppIcon</string>
    <key>LSUIElement</key>
    <true/>
    <key>LSBackgroundOnly</key>
    <true/>
</dict>
</plist>
PLIST
}

write_app_bundle() {
  local macos="$APP_PATH/Contents/MacOS" resources="$APP_PATH/Contents/Resources"
  mkdir -p "$macos" "$resources"
  write_info_plist

  # Launcher wrapper (delegates to scripts/launcher.sh). Values are shell-quoted.
  {
    echo '#!/bin/bash'
    echo '# Generated by scripts/install.sh. Re-run the installer to regenerate.'
    if [ -n "$BUN_PIN" ]; then printf 'export AWM_BUN=%q\n' "$BUN_PIN"; fi
    printf 'exec %q\n' "$LAUNCHER"
  } > "$macos/$SERVICE_NAME"
  chmod +x "$macos/$SERVICE_NAME"

  if [ -f "$SRC_DIR/public/AppIcon.icns" ]; then
    cp "$SRC_DIR/public/AppIcon.icns" "$resources/AppIcon.icns"
  fi
}

# SERVICE_ENV as plist entries, each starting on its own line.
plist_env_entries() {
  local line
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    printf '\n        <key>%s</key>\n        <string>%s</string>' "${line%%=*}" "$(xml_escape "${line#*=}")"
  done <<< "$SERVICE_ENV"
}

write_launch_agent() {
  local exec_path src service_path home
  exec_path="$(xml_escape "$APP_PATH/Contents/MacOS/$SERVICE_NAME")"
  src="$(xml_escape "$SRC_DIR")"
  service_path="$(xml_escape "$SERVICE_PATH")"
  home="$(xml_escape "$HOME")"
  mkdir -p "$HOME/Library/LaunchAgents"
  cat > "$PLIST_FILE" <<LPLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <key>ProgramArguments</key>
    <array>
        <string>${exec_path}</string>
    </array>
    <key>WorkingDirectory</key>
    <string>${src}</string>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${src}/logs/stdout.log</string>
    <key>StandardErrorPath</key>
    <string>${src}/logs/stderr.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PATH</key>
        <string>${service_path}</string>
        <key>HOME</key>
        <string>${home}</string>$(plist_env_entries)
    </dict>
    <key>AssociatedBundleIdentifiers</key>
    <array>
        <string>${LABEL}</string>
    </array>
</dict>
</plist>
LPLIST
}

bootstrap_service() {
  local attempt
  for attempt in 1 2 3 4 5; do
    if launchctl bootstrap "gui/$(id -u)" "$PLIST_FILE"; then return 0; fi
    if [ "$attempt" -lt 5 ]; then sleep 2; fi
  done
  error "launchd did not accept the service, so the Journey is not running."
  if [ "$LEGACY_PENDING" = "true" ]; then
    # restore_legacy takes the new definition back and starts claude-with-me.
    info "Run this installer again to retry."
  else
    info "Everything else is installed. Start it by hand with:"
    echo "    launchctl bootstrap gui/$(id -u) \"${PLIST_FILE}\""
  fi
  exit 1
}

register_macos() {
  info "Platform: macOS"
  choose_app_path
  warn_unseen_api_keys
  ask_legacy_replacement

  if launchd_loaded "$LABEL"; then NEW_WAS_RUNNING=true; fi
  NEW_TOUCHED=true
  launchd_unload "$LABEL" || warn "launchd still lists the previous $LABEL."
  require_free_port

  info "Building app bundle..."
  write_app_bundle
  info "Creating LaunchAgent..."
  remember_definition "$PLIST_FILE"
  write_launch_agent
  remove_login_item "$APP_NAME"
  bootstrap_service

  success "macOS service registered."
  confirm_running
  finish_legacy_replacement
  SERVICE_REGISTERED=true
  echo ""
  echo -e "  ${DIM}App bundle:  $APP_PATH${NC}"
  echo -e "  ${DIM}LaunchAgent: $PLIST_FILE${NC}"
  echo ""
  echo -e "  ${BOLD}Commands:${NC}"
  echo "    Stop:    launchctl bootout gui/\$(id -u)/${LABEL}"
  echo "    Start:   launchctl bootstrap gui/\$(id -u) \"${PLIST_FILE}\""
  echo "    Restart: launchctl kickstart -k gui/\$(id -u)/${LABEL}"
}

# ── Linux ─────────────────────────────────────────────────────────────────────

# Environment= lines: PATH, the pinned Bun, then SERVICE_ENV.
unit_env_lines() {
  local line
  printf 'Environment=%s\n' "$(systemd_env_quote "PATH=$SERVICE_PATH")"
  if [ -n "$BUN_PIN" ]; then printf 'Environment=%s\n' "$(systemd_env_quote "AWM_BUN=$BUN_PIN")"; fi
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    printf 'Environment=%s\n' "$(systemd_env_quote "$line")"
  done <<< "$SERVICE_ENV"
}

write_unit() {
  mkdir -p "$SERVICE_DIR"
  cat > "$SERVICE_FILE" <<SERVICE
[Unit]
Description=ai-with-me Journey
After=network.target

[Service]
Type=simple
ExecStart=$(systemd_exec_quote "$LAUNCHER")
WorkingDirectory=$(systemd_path "$SRC_DIR")
$(unit_env_lines)
Restart=on-failure
RestartSec=5
StandardOutput=append:$(systemd_path "$SRC_DIR")/logs/stdout.log
StandardError=append:$(systemd_path "$SRC_DIR")/logs/stderr.log

[Install]
WantedBy=default.target
SERVICE
}

# No service is registered here, so nothing replaces claude-with-me's either.
explain_manual_start() {
  warn "No systemd user session (e.g. WSL2 without systemd); skipping auto-start."
  info "Enable it in WSL2 with [boot] systemd=true in /etc/wsl.conf, then wsl --shutdown and re-run."
  if legacy_installed; then
    info "The older claude-with-me service is left as it is ($LEGACY_UNIT)."
  fi
  port_is_free || true
  if [ -n "$BUN_PIN" ]; then
    info "Or run manually: AWM_BUN=$(printf '%q' "$BUN_PIN") $(printf '%q' "$LAUNCHER")"
  else
    info "Or run manually: $(printf '%q' "$LAUNCHER")"
  fi
}

enable_linger() {
  local user="${USER:-$(id -un)}"
  if loginctl enable-linger "$user" 2>/dev/null; then
    info "Enabled lingering for $user so the service also runs without a login session."
    info "Undo with: loginctl disable-linger $user (if nothing else needs it)"
  fi
}

register_linux() {
  info "Platform: Linux"
  if ! systemd_ready; then
    explain_manual_start
    return 0
  fi
  warn_unseen_api_keys
  ask_legacy_replacement

  # Stop existing service
  if new_service_active; then NEW_WAS_RUNNING=true; fi
  NEW_TOUCHED=true
  systemctl --user stop "$SERVICE_NAME" 2>/dev/null || true
  require_free_port

  remember_definition "$SERVICE_FILE"
  write_unit
  systemctl --user daemon-reload
  systemctl --user enable "$SERVICE_NAME"
  systemctl --user start "$SERVICE_NAME" || warn "systemd could not start the service."
  enable_linger

  success "Linux systemd service registered."
  confirm_running
  finish_legacy_replacement
  SERVICE_REGISTERED=true
  echo ""
  echo -e "  ${DIM}Service: $SERVICE_FILE${NC}"
  echo ""
  echo -e "  ${BOLD}Commands:${NC}"
  echo "    Stop:    systemctl --user stop ${SERVICE_NAME}"
  echo "    Start:   systemctl --user start ${SERVICE_NAME}"
  echo "    Restart: systemctl --user restart ${SERVICE_NAME}"
  echo "    Logs:    tail -f \"$SRC_DIR/logs/stdout.log\""
}
