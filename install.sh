#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

DO_CLAUDE=false
DO_CODEX=false
DO_ANTIGRAVITY=false
DO_OPENCODE=false
DO_DETECTED=false
SKIP_EXTERNAL=false
ANY_TARGET=false

usage() {
  cat <<'EOF'
Usage: ./install.sh [options]

Installs shared global instructions (instructions/AGENTS.md), shared skills
(skills/*), and CLI-specific configs for the selected CLIs. Each CLI target is
independent and does not touch other CLIs' directories.

Options:
  --detected       Install for CLIs detected on this machine (default)
  --all            Install for all 4 CLIs
  --claude         Claude Code (~/.claude)
  --codex          Codex CLI (~/.codex, ~/.agents/skills)
  --antigravity    Antigravity (~/.gemini/config)
  --opencode       OpenCode (~/.config/opencode)
  --skip-external  Skip fetching upstream superpowers, impeccable, remotion, and rea
  -h, --help       Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --all)
      DO_CLAUDE=true; DO_CODEX=true; DO_ANTIGRAVITY=true; DO_OPENCODE=true; ANY_TARGET=true
      ;;
    --detected) DO_DETECTED=true; ANY_TARGET=true ;;
    --claude) DO_CLAUDE=true; ANY_TARGET=true ;;
    --codex) DO_CODEX=true; ANY_TARGET=true ;;
    --antigravity) DO_ANTIGRAVITY=true; ANY_TARGET=true ;;
    --opencode) DO_OPENCODE=true; ANY_TARGET=true ;;
    --skip-external) SKIP_EXTERNAL=true ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
  shift
done

if [[ "$ANY_TARGET" == "false" ]]; then
  DO_DETECTED=true
fi

log() { printf '\n==> %s\n' "$*"; }

CHROME_MCP_BIN="$HOME/.local/bin/chrome-mcp"
REMOTION_SKILLS_REPO="https://github.com/remotion-dev/skills.git"
REMOTION_AGY_PLUGIN_REPO="https://github.com/remotion-dev/antigravity-plugin"
REMOTION_SKILLS_CACHE_DIR=""
REA_UPDATED=false

cleanup_tmp() {
  if [[ -n "$REMOTION_SKILLS_CACHE_DIR" ]]; then
    rm -rf "$REMOTION_SKILLS_CACHE_DIR"
  fi
}
trap cleanup_tmp EXIT

# Клонирует репозиторий скиллов Remotion один раз за запуск скрипта.
fetch_remotion_skills() {
  if [[ -n "$REMOTION_SKILLS_CACHE_DIR" && -d "$REMOTION_SKILLS_CACHE_DIR/skills" ]]; then
    return 0
  fi

  log "Fetching Remotion skills ($REMOTION_SKILLS_REPO)"
  REMOTION_SKILLS_CACHE_DIR="$(mktemp -d)"
  git clone --depth 1 "$REMOTION_SKILLS_REPO" "$REMOTION_SKILLS_CACHE_DIR"
}

install_chrome_mcp() {
  log "Installing chrome-mcp ($CHROME_MCP_BIN)"
  mkdir -p "$(dirname "$CHROME_MCP_BIN")"
  cp "$REPO_DIR/chrome/chrome-mcp" "$CHROME_MCP_BIN"
  chmod +x "$CHROME_MCP_BIN"
}

# Регистрирует chrome-mcp как MCP-сервер «chrome» в конфиге CLI, не трогая остальные серверы.
register_chrome_mcp() {
  local format="$1" config="$2"
  python3 - "$format" "$config" "$CHROME_MCP_BIN" <<'PY'
import json, os, re, sys

fmt, path, command = sys.argv[1:]
os.makedirs(os.path.dirname(path), exist_ok=True)

if fmt == "codex":
    text = open(path, encoding="utf-8").read() if os.path.exists(path) else ""
    # Первый запуск npx скачивает пакет, стандартных 10 секунд на старт не хватает.
    block = f'[mcp_servers.chrome]\ncommand = "{command}"\nstartup_timeout_sec = 60\n'
    section = re.compile(r'(?ms)^\[mcp_servers\.chrome\]\n.*?(?=^\[|\Z)')
    if section.search(text):
        text = section.sub(lambda _: block + "\n", text)
    else:
        text = (text.rstrip("\n") + "\n\n" if text.strip() else "") + block
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    sys.exit(0)

cur = {}
if os.path.exists(path) and os.path.getsize(path) > 0:
    with open(path, "r", encoding="utf-8") as f:
        cur = json.load(f)

if fmt == "opencode":
    # timeout в OpenCode действует на все запросы к серверу; 5 секунд по умолчанию мало для навигации.
    cur.setdefault("mcp", {})["chrome"] = {"type": "local", "command": [command], "enabled": True, "timeout": 120000}
else:
    cur.setdefault("mcpServers", {})["chrome"] = {"command": command, "args": []}

with open(path, "w", encoding="utf-8") as f:
    json.dump(cur, f, indent=2, ensure_ascii=False)
    f.write("\n")
PY
}

detect_clis() {
  if command -v claude >/dev/null 2>&1 || [[ -d "$HOME/.claude" ]]; then
    DO_CLAUDE=true
  fi
  if command -v codex >/dev/null 2>&1 || [[ -d "$HOME/.codex" ]]; then
    DO_CODEX=true
  fi
  if command -v agy >/dev/null 2>&1 || command -v antigravity >/dev/null 2>&1 || [[ -d "$HOME/.gemini/config" ]] || [[ -d "$HOME/.gemini/antigravity" ]]; then
    DO_ANTIGRAVITY=true
  fi
  if command -v opencode >/dev/null 2>&1 || [[ -d "$HOME/.config/opencode" ]]; then
    DO_OPENCODE=true
  fi

  if [[ "$DO_CLAUDE" == "false" && "$DO_CODEX" == "false" && "$DO_ANTIGRAVITY" == "false" && "$DO_OPENCODE" == "false" ]]; then
    echo "No supported CLIs detected. Pass explicit flags, e.g.: ./install.sh --antigravity" >&2
    exit 1
  fi
}

if [[ "$DO_DETECTED" == "true" ]]; then
  detect_clis
fi

copy_shared_skills() {
  local dst_dir="$1"
  mkdir -p "$dst_dir"
  for skill_dir in "$REPO_DIR/skills"/*; do
    [[ -d "$skill_dir" ]] || continue
    local name
    name="$(basename "$skill_dir")"
    rm -rf "$dst_dir/$name"
    cp -R "$skill_dir" "$dst_dir/$name"
  done
}

run_rea_setup() {
  local client="$1"
  if [[ "$REA_UPDATED" == "false" ]] && command -v npm >/dev/null 2>&1; then
    log "Installing/updating rea-agents@latest"
    npm install --global rea-agents@latest || true
    REA_UPDATED=true
  fi

  if command -v rea >/dev/null 2>&1; then
    rea setup --yes --client "$client" || true
  elif command -v npx >/dev/null 2>&1; then
    npx -y rea-agents@latest setup --yes --client "$client" || true
  else
    echo "WARN: neither rea nor npx found; install rea-agents and run 'rea setup --yes --client $client' manually" >&2
  fi
}

run_impeccable_install() {
  local providers="$1"
  if command -v npx >/dev/null 2>&1; then
    npx -y impeccable@latest install --providers="$providers" --global --yes --force
  elif command -v impeccable >/dev/null 2>&1; then
    impeccable install --providers="$providers" --global --yes --force
  elif [[ -d "$HOME/.impeccable/bin" ]]; then
    local bin
    bin="$(find "$HOME/.impeccable/bin" -maxdepth 2 -type f -name impeccable -perm -u+x 2>/dev/null | sort -V | tail -n 1 || true)"
    if [[ -n "$bin" ]]; then
      "$bin" install --providers="$providers" --global --yes --force
    else
      echo "WARN: neither npx nor impeccable found; install impeccable manually for providers=$providers" >&2
    fi
  else
    echo "WARN: neither npx nor impeccable found; install impeccable manually for providers=$providers" >&2
  fi
}

# add и install не обновляют уже добавленный маркетплейс и установленный плагин, поэтому обновляем их явно.
install_claude_plugin() {
  local repo="$1" plugin="$2"
  claude plugin marketplace add "$repo" 2>/dev/null || true
  claude plugin marketplace update "${plugin#*@}" 2>/dev/null || true
  claude plugin install "$plugin" --scope user 2>/dev/null || true
  claude plugin update "$plugin" --scope user 2>/dev/null || true
}

install_claude() {
  log "Installing Claude Code (~/.claude)"
  mkdir -p "$HOME/.claude"
  cp "$REPO_DIR/instructions/AGENTS.md" "$HOME/.claude/CLAUDE.md"
  copy_shared_skills "$HOME/.claude/skills"

  python3 - "$REPO_DIR/claude/settings.template.json" "$HOME/.claude/settings.json" <<'PY'
import json, os, sys

tpl_path, dst_path = sys.argv[1], sys.argv[2]
with open(tpl_path, "r", encoding="utf-8") as f:
    tpl = json.load(f)

if os.path.exists(dst_path):
    with open(dst_path, "r", encoding="utf-8") as f:
        cur = json.load(f)
else:
    cur = {}

for key, val in tpl.items():
    if isinstance(val, dict) and isinstance(cur.get(key), dict):
        merged = dict(cur[key])
        merged.update(val)
        cur[key] = merged
    else:
        cur[key] = val

os.makedirs(os.path.dirname(dst_path), exist_ok=True)
with open(dst_path, "w", encoding="utf-8") as f:
    json.dump(cur, f, indent=2, ensure_ascii=False)
    f.write("\n")
PY

  if [[ "$SKIP_EXTERNAL" == "false" ]]; then
    if command -v claude >/dev/null 2>&1; then
      install_claude_plugin obra/superpowers-marketplace superpowers@superpowers-marketplace
      claude plugin uninstall superpowers@claude-plugins-official --scope user 2>/dev/null || true
      install_claude_plugin remotion-dev/claude-code-plugin remotion@remotion
      install_claude_plugin pbakaus/impeccable impeccable@impeccable
      # Удаляем старые standalone-скиллы, чтобы не дублировались с плагинами.
      rm -rf "$HOME/.claude/skills/superpowers" "$HOME/.claude/skills/remotion" "$HOME/.claude/skills/impeccable"
      # Хуки standalone-скилла impeccable указывают на удалённый файл, у плагина есть свои.
      python3 - "$HOME/.claude/settings.json" <<'PY'
import json, sys

path = sys.argv[1]
with open(path, "r", encoding="utf-8") as f:
    settings = json.load(f)

hooks = settings.get("hooks", {})
for event, groups in list(hooks.items()):
    for group in groups:
        group["hooks"] = [h for h in group["hooks"] if "/.claude/skills/impeccable/scripts/" not in h.get("command", "")]
    hooks[event] = [group for group in groups if group["hooks"]]
    if not hooks[event]:
        del hooks[event]

with open(path, "w", encoding="utf-8") as f:
    json.dump(settings, f, indent=2, ensure_ascii=False)
    f.write("\n")
PY
    else
      echo "WARN: claude CLI not found on PATH; enable superpowers@superpowers-marketplace, remotion@remotion, and impeccable@impeccable after installing Claude Code" >&2
      run_impeccable_install "claude"
    fi
    run_rea_setup "claude_code"
  fi

  if command -v claude >/dev/null 2>&1; then
    claude mcp remove -s user chrome >/dev/null 2>&1 || true
    claude mcp add -s user chrome -- "$CHROME_MCP_BIN"
  else
    echo "WARN: claude CLI not found on PATH; run 'claude mcp add -s user chrome -- $CHROME_MCP_BIN' after installing Claude Code" >&2
  fi
}

resolve_codex_bin() {
  if command -v codex >/dev/null 2>&1; then
    command -v codex
    return 0
  fi
  if [[ -x "/Applications/Codex.app/Contents/Resources/codex" ]]; then
    printf '%s\n' "/Applications/Codex.app/Contents/Resources/codex"
    return 0
  fi
  return 1
}

install_codex() {
  log "Installing Codex CLI (~/.codex, ~/.agents/skills)"
  mkdir -p "$HOME/.codex" "$HOME/.agents/skills"

  cp "$REPO_DIR/instructions/AGENTS.md" "$HOME/.codex/AGENTS.md"
  copy_shared_skills "$HOME/.agents/skills"

  if [[ ! -f "$HOME/.codex/config.toml" ]]; then
    cp "$REPO_DIR/codex/config.snippet.toml" "$HOME/.codex/config.toml"
  fi

  register_chrome_mcp codex "$HOME/.codex/config.toml"

  if [[ "$SKIP_EXTERNAL" == "false" ]]; then
    local sp_via_plugin=false
    local remotion_via_plugin=false
    local codex_bin=""
    codex_bin="$(resolve_codex_bin || true)"
    if [[ -n "$codex_bin" ]]; then
      "$codex_bin" plugin marketplace add obra/superpowers >/dev/null 2>&1 || true
      "$codex_bin" plugin marketplace upgrade superpowers-dev >/dev/null 2>&1 || true
      if "$codex_bin" plugin add superpowers@superpowers-dev >/dev/null 2>&1; then
        sp_via_plugin=true
        rm -rf "$HOME/.agents/skills/superpowers"
        "$codex_bin" plugin remove superpowers@openai-curated >/dev/null 2>&1 || true
        "$codex_bin" plugin remove superpowers@openai-curated-remote >/dev/null 2>&1 || true
        python3 - "$HOME/.codex/config.toml" <<'PY'
import os, re, sys
p = sys.argv[1]
if not os.path.exists(p):
    sys.exit(0)
with open(p, "r", encoding="utf-8") as f:
    text = f.read()
for pid in ("superpowers@openai-curated", "superpowers@openai-curated-remote"):
    text = re.sub(rf'(?ms)\r?\n?\[plugins\."{re.escape(pid)}"\]\r?\n[^\[]*', '\n', text)
text = re.sub(r'(\r?\n){3,}', '\n\n', text).rstrip() + '\n'
with open(p, "w", encoding="utf-8") as f:
    f.write(text)
PY
      fi
      if "$codex_bin" plugin add remotion@openai-curated >/dev/null 2>&1; then
        remotion_via_plugin=true
        rm -rf "$HOME/.agents/skills/remotion"
      fi
    fi

    if [[ "$sp_via_plugin" == "false" ]]; then
      local tmp_sp
      tmp_sp="$(mktemp -d)"
      trap 'rm -rf "$tmp_sp"' RETURN
      git clone --depth 1 https://github.com/obra/superpowers.git "$tmp_sp/superpowers"
      rm -rf "$HOME/.agents/skills/superpowers"
      mkdir -p "$HOME/.agents/skills/superpowers"
      cp -R "$tmp_sp/superpowers/skills/." "$HOME/.agents/skills/superpowers/"
      rm -rf "$tmp_sp"
      trap - RETURN
    fi

    if [[ "$remotion_via_plugin" == "false" ]]; then
      fetch_remotion_skills
      rm -rf "$HOME/.agents/skills/remotion"
      mkdir -p "$HOME/.agents/skills/remotion"
      cp -R "$REMOTION_SKILLS_CACHE_DIR/skills/." "$HOME/.agents/skills/remotion/"
    fi

    run_impeccable_install "codex"
    run_rea_setup "codex"
  fi
}

install_antigravity() {
  log "Installing Antigravity (~/.gemini/config)"
  mkdir -p "$HOME/.gemini/config/plugins" "$HOME/.gemini/config/skills"

  cp "$REPO_DIR/instructions/AGENTS.md" "$HOME/.gemini/config/AGENTS.md"
  copy_shared_skills "$HOME/.gemini/config/skills"

  register_chrome_mcp antigravity "$HOME/.gemini/config/mcp_config.json"

  if [[ "$SKIP_EXTERNAL" == "false" ]]; then
    local sp_dir="$HOME/.gemini/config/plugins/superpowers"
    local has_agy=false
    command -v agy >/dev/null 2>&1 && has_agy=true

    if [[ "$has_agy" == "true" ]]; then
      agy plugin install https://github.com/obra/superpowers || true
    elif [[ -d "$sp_dir/.git" ]]; then
      git -C "$sp_dir" pull --ff-only || true
    else
      rm -rf "$sp_dir"
      git clone --depth 1 https://github.com/obra/superpowers.git "$sp_dir"
    fi
    if [[ -d "$sp_dir" ]]; then
      mkdir -p "$sp_dir/rules"
      cp "$REPO_DIR/antigravity/superpowers-rules-AGENTS.md" "$sp_dir/rules/AGENTS.md"
      rm -rf "$HOME/.gemini/config/skills/superpowers"
    fi

    local remotion_dir="$HOME/.gemini/config/plugins/remotion"
    if [[ "$has_agy" == "true" ]] && agy plugin install "$REMOTION_AGY_PLUGIN_REPO"; then
      rm -rf "$HOME/.gemini/config/skills/remotion"
    elif [[ -d "$remotion_dir/.git" ]]; then
      git -C "$remotion_dir" pull --ff-only || true
      rm -rf "$HOME/.gemini/config/skills/remotion"
    else
      rm -rf "$remotion_dir"
      git clone --depth 1 "${REMOTION_AGY_PLUGIN_REPO}.git" "$remotion_dir"
      rm -rf "$HOME/.gemini/config/skills/remotion"
    fi

    if [[ "$has_agy" == "true" ]] && agy plugin install https://github.com/pbakaus/impeccable; then
      rm -rf "$HOME/.gemini/config/skills/impeccable"
      # agy не подключает хуки плагина, поэтому хук прежней установки переводим на файл из плагина.
      local agy_hooks="$HOME/.gemini/config/hooks.json"
      if [[ -f "$agy_hooks" ]]; then
        sed -i.bak 's|/skills/impeccable/scripts/|/plugins/impeccable/skill/scripts/|g' "$agy_hooks"
        rm "$agy_hooks.bak"
      fi
    else
      run_impeccable_install "antigravity"
    fi

    run_rea_setup "antigravity"
  fi
}

install_opencode() {
  log "Installing OpenCode (~/.config/opencode)"
  mkdir -p "$HOME/.config/opencode"

  cp "$REPO_DIR/instructions/AGENTS.md" "$HOME/.config/opencode/AGENTS.md"
  copy_shared_skills "$HOME/.config/opencode/skills"

  # Merge base OpenCode settings (plugin, compaction) without touching local providers.
  python3 - "$REPO_DIR/opencode/opencode.json" "$HOME/.config/opencode/opencode.json" <<'PY'
import json, os, sys

src_path, dst_path = sys.argv[1], sys.argv[2]
with open(src_path, "r", encoding="utf-8") as f:
    tpl = json.load(f)

if os.path.exists(dst_path):
    with open(dst_path, "r", encoding="utf-8") as f:
        cur = json.load(f)
else:
    cur = {}

if "$schema" not in cur and "$schema" in tpl:
    cur["$schema"] = tpl["$schema"]

cur_plugins = []
for key in ("plugins", "plugin"):
    val = cur.get(key)
    if isinstance(val, list):
        for p in val:
            if p not in cur_plugins:
                cur_plugins.append(p)
cur.pop("plugin", None)
for p in tpl.get("plugins", []):
    if p not in cur_plugins:
        cur_plugins.append(p)
cur["plugins"] = cur_plugins

if "compaction" in tpl:
    comp = cur.get("compaction") if isinstance(cur.get("compaction"), dict) else {}
    comp.update(tpl["compaction"])
    cur["compaction"] = comp

with open(dst_path, "w", encoding="utf-8") as f:
    json.dump(cur, f, indent=2, ensure_ascii=False)
    f.write("\n")
PY

  register_chrome_mcp opencode "$HOME/.config/opencode/opencode.json"

  if [[ "$SKIP_EXTERNAL" == "false" ]]; then
    rm -f "$HOME/.config/opencode/plugins/superpowers.js"
    rm -rf "$HOME/.config/opencode/skills/superpowers"
    if command -v opencode >/dev/null 2>&1; then
      local sp_spec="superpowers@git+https://github.com/obra/superpowers.git"
      opencode plugin remove "$sp_spec" >/dev/null 2>&1 || true
      # OpenCode не видит обновлений git-плагина и ставит его из npm-кеша, поэтому чистим кеш.
      rm -rf "$HOME/.cache/opencode/npm"/git-superpowers-*
      opencode plugin add "$sp_spec" || true
      opencode plugin update >/dev/null 2>&1 || true
    fi

    fetch_remotion_skills
    mkdir -p "$HOME/.config/opencode/skills"
    for skill_dir in "$REMOTION_SKILLS_CACHE_DIR/skills"/*; do
      [[ -d "$skill_dir" && -f "$skill_dir/SKILL.md" ]] || continue
      local name
      name="$(basename "$skill_dir")"
      rm -rf "$HOME/.config/opencode/skills/$name"
      cp -R "$skill_dir" "$HOME/.config/opencode/skills/$name"
    done

    run_impeccable_install "opencode"
    run_rea_setup "opencode"
  fi
}

install_chrome_mcp
[[ "$DO_CLAUDE" == "true" ]] && install_claude
[[ "$DO_CODEX" == "true" ]] && install_codex
[[ "$DO_ANTIGRAVITY" == "true" ]] && install_antigravity
[[ "$DO_OPENCODE" == "true" ]] && install_opencode

log "Done!"
