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
├── chrome/chrome-mcp                    # `chrome` MCP wrapper (macOS/Linux): agents drive your real Chrome
├── chrome/chrome-mcp.cmd                # `chrome` MCP wrapper (Windows)
├── install.sh                           # Installer script (macOS/Linux)
└── install.mjs                          # Cross-platform Node.js installer (Windows/macOS/Linux)
```

## What Gets Installed

| CLI | Instructions | Shared skills (`skills/*`) | External bundles | CLI config |
| :--- | :--- | :--- | :--- | :--- |
| **Claude Code** | `~/.claude/CLAUDE.md` | `~/.claude/skills/` | `superpowers@claude-plugins-official`, `hyperframes@hyperframes`, `impeccable@impeccable` | `~/.claude/settings.json` |
| **Codex CLI** | `~/.codex/AGENTS.md` | `~/.agents/skills/` | `superpowers@superpowers-dev` & `hyperframes@hyperframes` plugins (fallback → `~/.agents/skills/`), `impeccable` | `~/.codex/config.toml` |
| **Antigravity** | `~/.gemini/config/AGENTS.md` | `~/.gemini/config/skills/` | `obra/superpowers` (`agy plugin install`), `heygen-com/hyperframes` → `~/.gemini/config/plugins/hyperframes/`, `impeccable` | `superpowers/rules/AGENTS.md` |
| **OpenCode** | `~/.config/opencode/AGENTS.md` | `~/.config/opencode/skills/` | `superpowers` (via `plugins` in `opencode.json`), `heygen-com/hyperframes` → `~/.config/opencode/skills/`, `impeccable` | `~/.config/opencode/opencode.json` |

Every CLI also gets the `chrome` MCP server (see [Chrome for agents](#chrome-for-agents)). [HyperFrames](https://github.com/heygen-com/hyperframes) requires Node.js 22.19+ and FFmpeg for local preview/rendering.

Secrets (including the Playwright Extension token), OAuth tokens, local/work providers, caches, and built-in skills are excluded. After install, sign in via each CLI's normal auth flow.

## Install

macOS / Linux:

```bash
chmod +x ./install.sh

./install.sh --detected       # Auto-detect installed CLIs (default)
./install.sh --antigravity    # Specific CLI(s): --claude --codex --antigravity --opencode
./install.sh --all            # All 4 CLIs
./install.sh --antigravity --skip-external   # Local files only, no network fetch
```

Windows (or cross-platform via Node.js):

```powershell
node .\install.mjs --detected
node .\install.mjs --antigravity --codex --opencode
```

## Chrome for agents

Agents drive **your everyday Chrome** (same profile, cookies, SSO) through [Playwright MCP](https://github.com/microsoft/playwright-mcp) in extension mode. `install.sh` copies `chrome/chrome-mcp` to `~/.local/bin/chrome-mcp` and registers it as MCP server `chrome`: `claude mcp add -s user`, `[mcp_servers.chrome]` in `~/.codex/config.toml`, `mcpServers.chrome` in `~/.gemini/config/mcp_config.json`, `mcp.chrome` in `~/.config/opencode/opencode.json`.

The wrapper runs `@playwright/mcp@latest --extension --background`: every agent session gets its own tab group, tabs open in the background and Chrome never steals focus. Pages are read as text snapshots, so models without vision work too. It reads the token from `~/.config/chrome-mcp/extension-token`, passes the Chrome binary explicitly (macOS blocks reading Chrome's profile folder, which breaks extension auto-detection) and writes snapshots to `$TMPDIR/chrome-mcp` instead of the current repository.

One-time setup per machine:

1. Install [Playwright Extension](https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm).
2. Click the extension icon → **Manage clients**, copy the token line (the `PLAYWRIGHT_MCP_EXTENSION_TOKEN=` prefix is fine) and save it:
   ```bash
   mkdir -p ~/.config/chrome-mcp && (umask 077 && pbpaste > ~/.config/chrome-mcp/extension-token)
   ```
3. Restart the CLIs.

Chrome's native **Select a certificate** dialog can't be answered by the agent: click **OK** once, Chrome remembers the choice until it restarts.

## Instructions for AI Agents

When asked to set up a machine using this repository:

1. **Install only what was requested.** Pass explicit flags (e.g. `./install.sh --antigravity`). If no specific CLI was named, run `./install.sh --detected` or ask. Never touch directories of unrequested CLIs.
2. **Antigravity prerequisite:** on a fresh machine, Google Antigravity requires [EvilBorsch/agfix](https://github.com/EvilBorsch/agfix) + VPN.
3. **Keep machine-local overrides local:** if the user asks to tweak the installed `AGENTS.md` for a specific device (e.g. different git rules), edit only the installed file (e.g. `~/.gemini/config/AGENTS.md`), not `instructions/AGENTS.md` in git.
4. **Verify after install:** check that the target CLI's `AGENTS.md` and `skills/` exist (for Antigravity, `agy plugin list` should show `superpowers` and `hyperframes`; for Claude Code, `claude plugin list` should show `superpowers`, `hyperframes`, and `impeccable`), and that `chrome` is listed by `claude mcp list` / `codex mcp list` / `opencode mcp list`.
