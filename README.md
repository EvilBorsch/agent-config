# agent-config

Personal global instructions, shared skills, and CLI configs for **Claude Code**, **Codex CLI**, **Antigravity (`agy`)**, and **OpenCode**.

Each CLI target is completely independent — installing one never creates or modifies configs of the others.

## Structure

```text
├── instructions/AGENTS.md               # Single global instructions file (shared by all CLIs)
├── skills/                              # Single source of truth for custom skills (shared by all CLIs)
│   └── code-review/SKILL.md             # Read-only Go PR/branch review skill
├── claude/settings.template.json        # Claude Code settings
├── codex/config.snippet.toml            # Codex CLI preferences & plugin overrides
├── antigravity/superpowers-rules-AGENTS.md  # Antigravity tool-mapping rule for superpowers
├── opencode/opencode.json               # OpenCode plugins & compaction (no providers)
└── install.sh                           # Installer script
```

## What Gets Installed

| CLI | Instructions | Shared skills (`skills/*`) | External bundles | CLI config |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | `~/.claude/CLAUDE.md` | `~/.claude/skills/` | `superpowers@claude-plugins-official`, `impeccable` | `~/.claude/settings.json` |
| **Codex CLI** | `~/.codex/AGENTS.md` | `~/.agents/skills/` | `obra/superpowers` → `~/.agents/skills/superpowers/`, `impeccable` | `~/.codex/config.toml` |
| **Antigravity** | `~/.gemini/config/AGENTS.md` | `~/.gemini/config/skills/` | `obra/superpowers` → `~/.gemini/config/plugins/superpowers/`, `impeccable` | `superpowers/rules/AGENTS.md` |
| **OpenCode** | `~/.config/opencode/AGENTS.md` | `~/.config/opencode/skills/` | `superpowers` (via `opencode.json`), `impeccable` | `~/.config/opencode/opencode.json` |

Secrets, OAuth tokens, local/work providers, caches, and built-in skills are excluded. After install, sign in via each CLI's normal auth flow.

## Install

```bash
chmod +x ./install.sh

./install.sh --detected       # Auto-detect installed CLIs (default)
./install.sh --antigravity    # Specific CLI(s): --claude --codex --antigravity --opencode
./install.sh --all            # All 4 CLIs
./install.sh --antigravity --skip-external   # Local files only, no network fetch
```

## Instructions for AI Agents

When asked to set up a machine using this repository:

1. **Install only what was requested.** Pass explicit flags (e.g. `./install.sh --antigravity`). If no specific CLI was named, run `./install.sh --detected` or ask. Never touch directories of unrequested CLIs.
2. **Antigravity prerequisite:** on a fresh machine, Google Antigravity requires [EvilBorsch/agfix](https://github.com/EvilBorsch/agfix) + VPN.
3. **Keep machine-local overrides local:** if the user asks to tweak the installed `AGENTS.md` for a specific device (e.g. different git rules), edit only the installed file (e.g. `~/.gemini/config/AGENTS.md`), not `instructions/AGENTS.md` in git.
4. **Verify after install:** check that the target CLI's `AGENTS.md` and `skills/` exist (for Antigravity, `agy plugin list` should show `superpowers`).
