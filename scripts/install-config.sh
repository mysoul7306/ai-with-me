# Installer steps 1 to 3: Bun, dependencies, config.json. Sourced by install.sh
# after install-lib.sh, never run. Results are left in the variables named in
# the comments, for the steps that follow.

# ── Step 1: Bun ───────────────────────────────────────────────────────────────

# Sets BUN_CMD and BUN_SOURCE (both empty when there is no Bun).
detect_bun() {
  local mise_bin actual p
  BUN_CMD=""
  BUN_SOURCE=""

  # 1) mise
  for mise_bin in "$HOME/.local/bin/mise" "/opt/homebrew/bin/mise" "/usr/local/bin/mise"; do
    if [ -x "$mise_bin" ]; then
      if actual=$("$mise_bin" which bun 2>/dev/null) && [ -n "$actual" ]; then
        BUN_CMD="$actual"
        BUN_SOURCE="mise ($mise_bin)"
        return 0
      fi
      break
    fi
  done

  # 2) System bun (common paths, then PATH)
  for p in "$HOME/.bun/bin/bun" /opt/homebrew/bin/bun /usr/local/bin/bun /usr/bin/bun; do
    if [ -x "$p" ]; then
      BUN_CMD="$p"
      BUN_SOURCE="system ($p)"
      return 0
    fi
  done
  if p="$(command -v bun 2>/dev/null)" && [ -n "$p" ]; then
    BUN_CMD="$p"
    BUN_SOURCE="PATH ($p)"
  fi
}

# Exits unless Bun is there and new enough. Sets BUN_VERSION.
require_bun() {
  local major minor
  if [ -z "$BUN_CMD" ]; then
    error "Bun not found!"
    echo ""
    echo "  Please install Bun 1.2+ using one of the following:"
    echo ""
    echo "    mise:   mise use --global bun@latest"
    echo "    curl:   curl -fsSL https://bun.sh/install | bash"
    echo "    brew:   brew install oven-sh/bun/bun"
    echo ""
    exit 1
  fi

  BUN_VERSION=$("$BUN_CMD" -v)
  major=$(echo "$BUN_VERSION" | cut -d. -f1)
  minor=$(echo "$BUN_VERSION" | cut -d. -f2)
  if [ "$major" -lt 1 ] || { [ "$major" -eq 1 ] && [ "$minor" -lt 2 ]; }; then
    error "Bun $BUN_VERSION found, but version 1.2 or higher is required (older versions cannot read bun.lock)."
    echo ""
    echo "  Current:  $BUN_CMD ($BUN_VERSION)"
    echo "  Required: 1.2.0+"
    echo ""
    echo "  Upgrade with:"
    echo "    mise: mise use --global bun@latest"
    echo "    bun:  bun upgrade"
    echo ""
    exit 1
  fi
}

# Sets BUN_PIN, BUN_BIN_DIR and APP_VERSION, and puts Bun on PATH.
choose_bun() {
  detect_bun
  require_bun

  echo ""
  info "Found Bun ${BOLD}$BUN_VERSION${NC} via $BUN_SOURCE"
  info "Path: $BUN_CMD"
  echo ""
  if ! prompt_yn "Use this Bun?"; then
    echo ""
    info "Installation cancelled. Please configure your preferred Bun and try again."
    exit 0
  fi

  # The service gets this exact bun (AWM_BUN), except when it came from mise:
  # then launcher.sh asks mise at every start, so `mise upgrade` needs no reinstall.
  case "$BUN_SOURCE" in
    mise*) BUN_PIN="" ;;
    *)     BUN_PIN="$BUN_CMD" ;;
  esac

  BUN_BIN_DIR="$(dirname "$BUN_CMD")"
  export PATH="$BUN_BIN_DIR:$PATH"

  APP_VERSION="$("$BUN_CMD" -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).version || "0.0.0")' "$SRC_DIR/package.json" 2>/dev/null || echo "0.0.0")"
}

# ── Step 2: Dependencies ──────────────────────────────────────────────────────

install_dependencies() {
  if [ -d "$SRC_DIR/node_modules" ]; then
    info "node_modules already exists."
    echo ""
    if prompt_yn "Re-run bun install to sync with bun.lock?"; then
      (cd "$SRC_DIR" && "$BUN_CMD" install 2>&1 | tail -5)
      success "Dependencies synced."
    else
      info "Skipped install."
    fi
  else
    info "Running bun install..."
    (cd "$SRC_DIR" && "$BUN_CMD" install 2>&1 | tail -5)
    success "Dependencies installed."
  fi
}

# ── Generator CLIs ────────────────────────────────────────────────────────────

# Path of a command: PATH first, then the places CLI installers use. `type -P`
# ignores aliases and functions, which the service would not have.
find_cli() {
  local name="$1" found dir
  found="$(type -P "$name" 2>/dev/null || true)"
  if [ -n "$found" ]; then printf '%s\n' "$found"; return 0; fi
  for dir in "$HOME/.local/bin" "$HOME/.claude/local" "$HOME/.bun/bin" "$HOME/.npm-global/bin" /opt/homebrew/bin /usr/local/bin; do
    if [ -f "$dir/$name" ] && [ -x "$dir/$name" ]; then printf '%s\n' "$dir/$name"; return 0; fi
  done
  return 1
}

# One line per adapter: id|command|product name, in the order they are offered.
list_generators() {
  "$BUN_CMD" -e '
    import(process.argv[1]).then(({ adapters }) => {
      for (const a of Object.values(adapters)) console.log([a.id, a.command, a.cliName].join("|"));
    });
  ' "$SRC_DIR/src/generator/adapters/index.js"
}

# The environment variable names an adapter lists under FIELD (configDirEnv or
# apiKeyEnv), one per line. Anything that is not a plain name is dropped: the
# names are used in shell indirection and in service definitions.
generator_env_names() {  # ID FIELD
  "$BUN_CMD" -e '
    const [, file, id, field] = process.argv;
    import(file).then(({ adapters }) => {
      for (const name of adapters[id][field] ?? []) if (/^[A-Z][A-Z0-9_]*$/.test(name)) console.log(name);
    });
  ' "$SRC_DIR/src/generator/adapters/index.js" "$1" "$2"
}

# config.json as the server itself reads it (defaults filled in, ~ expanded):
# port, host, generator id, generator command, product name, one per line.
effective_settings() {
  "$BUN_CMD" -e '
    const src = process.argv[1];
    Promise.all([import(`${src}/config.js`), import(`${src}/generator/adapters/index.js`)]).then(([{ config }, { adapters }]) => {
      const { cli, command } = config.generator;
      console.log([config.port, config.host, cli, command, adapters[cli].cliName].join("\n"));
    });
  ' "$SRC_DIR/src"
}

# ── Step 3: config.json ───────────────────────────────────────────────────────

ask_profile() {
  subheader "Required"

  cfg_userName=$(prompt_value \
    "userName" \
    "The name displayed on your Journey. This is your identity." \
    "" "true")

  cfg_role=$(prompt_value \
    "role" \
    "Your role badge shown next to your name (e.g., Developer, Designer, PM)." \
    "Developer" "true")

  cfg_avatar=$(prompt_value \
    "avatar" \
    "Your avatar emoji displayed on your Journey header." \
    "🧑‍💻" "true")
}

ask_server() {
  subheader "Server"

  cfg_port=$(prompt_value \
    "port" \
    "The local port where your Journey runs (local connections only)." \
    "3000" "true" '^([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5])$' "Port must be a number between 1 and 65535.")

  cfg_language=$(prompt_value \
    "language" \
    "Journey display language. Available: en (English), ko (한국어)." \
    "en" "true" '^(en|ko)$' "Please enter en or ko.")

  cfg_accentColor=$(prompt_value \
    "accentColor (optional)" \
    "Theme accent color as #RRGGBB. Leave empty to let the AI that writes the cards suggest one." \
    "" "false" '^#[0-9a-fA-F]{6}$' "Use the #RRGGBB form (e.g. #419BFF), or leave it empty.")
}

# Models are not asked for: each adapter has its own default order, and
# generator.modelPriority in config.json overrides it.
ask_generator() {
  local generators found_clis="" found_count=0 id cmd cli_name cli_file choice
  subheader "Card Writer"

  generators="$(list_generators)"
  while IFS='|' read -r id cmd cli_name; do
    cli_file="$(find_cli "$cmd")" || continue
    found_count=$((found_count + 1))
    found_clis="${found_clis}${id}|${cmd}|${cli_name}|${cli_file}"$'\n'
    if [ "$found_count" -eq 1 ]; then echo ""; info "AI CLIs found on this machine:"; fi
    echo "      $found_count) $cli_name  ($cli_file)"
  done <<< "$generators"

  cfg_cli="claude"
  cfg_command=""
  if [ "$found_count" -gt 0 ]; then
    choice=$(prompt_value \
      "generator.cli" \
      "Which one should write your cards? Enter its number. Sessions of every AI are shown either way." \
      "1" "true" "^[1-${found_count}]\$" "Please enter a number from 1 to ${found_count}.")
    IFS='|' read -r cfg_cli cmd cli_name cli_file <<< "$(printf '%s' "$found_clis" | sed -n "${choice}p")"
    # On PATH the adapter's own command name is enough, and survives upgrades.
    if [ -z "$(type -P "$cmd" 2>/dev/null || true)" ]; then cfg_command="$cli_file"; fi
    info "$cli_name will write the cards."
  else
    warn "No supported AI CLI found ($(printf '%s\n' "$generators" | cut -d'|' -f2 | tr '\n' ' ' | sed 's/ $//'))."
    warn "Set to claude for now. The cards show an error until one is installed; History works without it."
  fi
}

ask_claude_mem() {
  subheader "claude-mem Integration"

  echo ""
  echo -e "  ${BOLD}disableReadCache${NC}"
  echo -e "  ${DIM}Turns off claude-mem's file read gate (the \"File unchanged since last read\"${NC}"
  echo -e "  ${DIM}reply) by setting CLAUDE_MEM_FILE_READ_GATE_ENABLED=false in claude-mem's settings.json.${NC}"
  if prompt_yn "Enable disableReadCache?" "N"; then
    cfg_disableReadCache="true"
  else
    cfg_disableReadCache="false"
  fi

  echo ""
  info "claudeMem.excludedProjects is not written by default: while the key is absent,"
  info "claude-mem's own exclusion list is left alone. See README to manage it from config.json."
}

# Written via bun for safe JSON encoding. "host" is omitted (default
# 127.0.0.1); "accentColor" is omitted when empty so the generator suggests one.
write_config() {
  "$BUN_CMD" -e '
    const fs = require("fs");
    const [, userName, role, avatar, port, language, accentColor, cli, command, disableReadCache, out] = process.argv;
    const config = {
      userName,
      role,
      avatar,
      port: Number.parseInt(port, 10),
      ...(accentColor ? { accentColor } : {}),
      language,
      journey: {
        historyLimit: 20,
        excludedProjectNames: ["observer-sessions"],
        weekStartDay: 1,
      },
      generator: { cli, ...(command ? { command } : {}) },
      claudeMem: {
        disableReadCache: disableReadCache === "true",
        logPruner: { enabled: false, retentionDays: 7 },
      },
      logs: { monthlyTruncate: false },
    };
    fs.writeFileSync(out, JSON.stringify(config, null, 2) + "\n");
  ' "$cfg_userName" "$cfg_role" "$cfg_avatar" "$cfg_port" \
    "$cfg_language" "$cfg_accentColor" "$cfg_cli" "$cfg_command" \
    "$cfg_disableReadCache" "$CONFIG_FILE"
}

create_config() {
  echo ""
  echo -e "  ${DIM}Personalize your Journey. Press Enter to accept [defaults].${NC}"
  ask_profile
  ask_server
  ask_generator
  ask_claude_mem
  write_config
  echo ""
  success "config.json created!"
}

# Keeps the existing config.json, takes over claude-with-me's, or asks for a
# new one. Sets LEGACY_DIR.
configure() {
  local backup
  LEGACY_DIR="$(legacy_source_dir)"
  if [ -f "$CONFIG_FILE" ]; then
    info "config.json already exists."
    echo ""
    if prompt_yn "Keep existing config?" "Y"; then
      info "Using existing config.json."
      return 0
    fi
    backup="$CONFIG_FILE.bak-$(date +%Y%m%d-%H%M%S)"
    cp -p "$CONFIG_FILE" "$backup"
    info "Saved the current config as $(basename "$backup")."
    info "Let's set up a new configuration."
  elif [ -n "$LEGACY_DIR" ] && [ -f "$LEGACY_DIR/config.json" ]; then
    info "Found your claude-with-me settings: $LEGACY_DIR/config.json"
    echo ""
    if prompt_yn_answered "Copy them here?"; then
      cp -p "$LEGACY_DIR/config.json" "$CONFIG_FILE"
      success "config.json copied (the original is left as it is)."
      info "Its \"claude\" section still works: Claude Code writes the cards. For another"
      info "AI CLI, replace that section with \"generator\" (see config.json.example)."
      return 0
    fi
  else
    info "No config.json found. Let's create one!"
  fi
  create_config
}

# Sets PORT, HOST, CLI_ID, CLI_COMMAND, CLI_NAME and PROBE_HOST, or exits with
# the server's own reason when it cannot use config.json.
load_settings() {
  local settings
  if ! settings="$(effective_settings 2>/dev/null)"; then
    error "The server cannot use this config.json:"
    effective_settings >/dev/null || true
    exit 1
  fi
  { read -r PORT; read -r HOST; read -r CLI_ID; read -r CLI_COMMAND; read -r CLI_NAME; } <<< "$settings"

  # Where this machine reaches the server (a wildcard is not an address).
  case "$HOST" in
    0.0.0.0|::|::ffff:127.0.0.1) PROBE_HOST="127.0.0.1" ;;
    *) PROBE_HOST="$HOST" ;;
  esac
}
