# agent-config

Personal global instructions, shared skills, and CLI configs for **Claude Code**, **Codex CLI**, **Antigravity (`agy`)**, and **OpenCode**.

Each CLI target is completely independent — installing one never creates or modifies configs of the others.

## Structure

```text
├── instructions/AGENTS.md               # Single global instructions file (shared by all CLIs)
├── skills/                              # Single source of truth for custom skills (shared by all CLIs)
│   └── code-review/SKILL.md             # Read-only PR/branch/diff code review skill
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
| **Claude Code** | `~/.claude/CLAUDE.md` | `~/.claude/skills/` | `superpowers@superpowers-marketplace`, `remotion@remotion`, `impeccable@impeccable`, `rea` (`rea-agents` MCP + skill) | `~/.claude/settings.json` |
| **Codex CLI** | `~/.codex/AGENTS.md` | `~/.agents/skills/` | `superpowers@superpowers-dev` & `remotion@openai-curated` plugins (fallback → `~/.agents/skills/`), `impeccable`, `rea` (`rea-agents` MCP + skill) | `~/.codex/config.toml` |
| **Antigravity** | `~/.gemini/config/AGENTS.md` | `~/.gemini/config/skills/` | `superpowers`, `remotion`, `impeccable` via `agy plugin install`, `rea` (`rea-agents` MCP + skill) | `superpowers/rules/AGENTS.md` |
| **OpenCode** | `~/.config/opencode/AGENTS.md` | `~/.config/opencode/skills/` | `superpowers` (`opencode plugin add` + v2 `plugins`), `remotion` & `impeccable` skills, `rea` (`rea-agents` MCP + skill) | `~/.config/opencode/opencode.json` |

Every CLI also gets the `chrome` MCP server (see [Chrome for agents](#chrome-for-agents)) and [REA (`rea-agents`)](https://github.com/morluto/rea) MCP server + `reverse-engineer-anything` skill (via `npm install -g rea-agents@latest` and `rea setup --yes --client <client>`). [Remotion](https://www.remotion.dev/) is installed for programmatic video creation (requires Node.js for local studio/rendering).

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
4. **HyperFrames → Remotion migration:** before installing or updating, check whether `hyperframes` is already installed on any target CLI (`agy plugin list`, `claude plugin list`, `~/.codex/config.toml`, `~/.agents/skills/hyperframes`, `~/.config/opencode/skills/hyperframes*`). If `hyperframes` is installed, **ask the user** to replace it with Remotion because Remotion is better, rather than silently removing it or leaving both installed side by side. If the user agrees, remove HyperFrames from the target CLIs:
   - **Claude Code:** `claude plugin uninstall hyperframes@hyperframes --scope user`, remove `hyperframes` from `~/.claude/settings.json` (`enabledPlugins` and `extraKnownMarketplaces`), and remove `~/.claude/skills/hyperframes`.
   - **Codex CLI:** `codex plugin remove hyperframes@hyperframes`, `codex plugin marketplace remove hyperframes`, remove `[plugins."hyperframes@hyperframes"]` and `[marketplaces.hyperframes]` from `~/.codex/config.toml`, and remove `~/.agents/skills/hyperframes`.
   - **Antigravity:** `agy plugin uninstall hyperframes` (or remove `~/.gemini/config/plugins/hyperframes`) and remove `~/.gemini/config/skills/hyperframes`.
   - **OpenCode:** remove the HyperFrames skill directories (`figma`, `hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `remotion-to-hyperframes`, `reverse-any-video`, `slideshow`, `style-sampling`) from `~/.config/opencode/skills/`.
5. **Verify after install across all target harnesses:** confirm that every component is installed correctly and is on the **latest version** in each target harness (no stale/duplicate skills or outdated plugins):
   - **Instructions & shared skills:** `AGENTS.md` / `CLAUDE.md` and `skills/code-review/SKILL.md` exist and match the repo (preserving any intentional machine-local `AGENTS.md` overrides).
   - **Claude Code:** `claude plugin list` shows `superpowers`, `remotion`, and `impeccable` enabled at latest versions (with no duplicate standalone dirs in `~/.claude/skills/`); `claude mcp list` shows `chrome` and `rea`.
   - **Codex CLI:** `codex plugin list` / `~/.codex/config.toml` enables `superpowers@superpowers-dev` and `remotion@openai-curated` (latest); `~/.agents/skills/` contains `code-review`, `impeccable`, and `reverse-engineer-anything` (no duplicate `superpowers`/`remotion` dirs when plugins are active); `codex mcp list` / `config.toml` has `chrome` and `rea`.
   - **Antigravity:** `agy plugin list` shows `superpowers`, `remotion`, and `impeccable` enabled at latest versions; `~/.gemini/config/skills/` has `code-review` and `reverse-engineer-anything`; `~/.gemini/config/mcp_config.json` has `chrome` and `rea`.
   - **OpenCode:** `opencode plugin list` / `~/.config/opencode/opencode.json` has `superpowers` plugin plus `chrome` and `rea` MCP servers; `~/.config/opencode/skills/` has `code-review`, `impeccable`, and all `remotion-*` skills (and `reverse-engineer-anything` is installed for OpenCode / `~/.agents/skills/`).
   - **REA:** check `rea --version` matches latest `npm view rea-agents version`, and run `rea doctor --client <client>` for each target harness to confirm `state: aligned` for both the MCP registration and the `reverse-engineer-anything` skill.
