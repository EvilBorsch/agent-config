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
├── browser/setup.mjs                    # Browser setup shared by both installers
├── browser/browse-mcp.mjs               # `browse` MCP server for the CLIs: gets the main browser ready for the agent
├── browser/zen.mjs                      # Zen: profile lookup, prefs, remote control on/off
├── browser/chrome.mjs                   # Chrome: where it is installed and whether it is open
├── browser/*.test.mjs                   # Setup and MCP server tests: node --test browser/
├── browser/e2e/installed.mjs            # End-to-end check of the installed setup in the main browser, run separately
├── browser/e2e/zen.mjs                  # End-to-end check on real Zen with a throwaway profile, run separately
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

Every CLI also gets the `browse` MCP server (see [Browser for agents](#browser-for-agents)) and [REA (`rea-agents`)](https://github.com/morluto/rea) MCP server + `reverse-engineer-anything` skill (via `npm install -g rea-agents@latest` and `rea setup --yes --client <client>`). [Remotion](https://www.remotion.dev/) is installed for programmatic video creation (requires Node.js for local studio/rendering).

Secrets, OAuth tokens, local/work providers, caches, and built-in skills are excluded. After install, sign in via each CLI's normal auth flow.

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

## Browser for agents

Agents drive **your main browser, Zen or Chrome, and only it**: your everyday profile, cookies and SSO, a normal window (not headless), background tabs. A second browser on the same computer is left alone. The engine is [browse](https://github.com/anomalyco/browse) by the OpenCode team, one relay shared by all CLIs, so several agents can work at once.

Name the main browser at the first install; later installs remember it:

```bash
./install.sh --browser=zen        # or --browser=chrome
```

Run it again with the other value to switch: the previous browser is disconnected from agents.

The installer does everything, and running it again is safe:

- removes the old Playwright-based `chrome` setup (MCP entries in all CLIs, `chrome-mcp`, its token);
- installs or updates `browse` in `~/.local/bin` (Node.js is required);
- registers the `browse` MCP server for the selected CLIs;
- **Zen:** appends a marked block to `user.js` of the default profile (the original is kept as `user.js.before-agent-config`). Restart Zen once if it was running;
- **Chrome:** opens the browse extension page and pairs the extension. Click **Add to Chrome** there once.

**How Zen works.** Remote control is off while you use the browser. The first agent call that opens a tab in Zen or asks for the browser status turns it on in the running Zen, without a restart or a prompt (a closed Zen is started). It turns itself off a minute after the last agent tab (or a tab opened from it) closes, or after 30 minutes without agent commands. Tabs an agent forgot are closed by browse after 10 minutes. While it is on, Zen shows a robot icon in the address bar.

**How Chrome works.** The browse extension drives background tabs of the running Chrome (a closed Chrome is started); while an agent works, Chrome shows its debugging bar.

**What websites see.** `navigator.webdriver` stays `false`, and clicks and typing are real input events. In Zen agent tabs also count as visible in the background. This is the same browser with your history, so nothing is spoofed. A site can still react to behavior, for example dozens of pages a minute.

**Security.** The Zen prefs disable the "Allow remote control?" prompt, so any program running under your account can turn remote control on. To undo: delete the `agent-config` block from `user.js`, reset the same prefs in `about:config`, and run `browse uninstall`.

**If Zen stops working after an update.** Zen control relies on an experimental Firefox feature. Run `node browser/e2e/zen.mjs`: it opens a separate Zen window with a throwaway profile and checks the whole chain. Until it is fixed, you can switch to Chrome.

## Instructions for AI Agents

When asked to set up a machine using this repository:

1. **Install only the CLIs that were requested.** Pass explicit flags (e.g. `./install.sh --antigravity`). If no specific CLI was named, run `./install.sh --detected` or ask. Never touch directories of unrequested CLIs (the installer itself removes only the outdated `chrome` MCP entry there).
2. **Set up everything on every install and update, the browser included.** Do not skip parts or leave them for later: instructions, skills, plugins, `rea`, `browse` and the main browser. Never pass `--skip-external` unless the user asked for it. On the first install ask the user which browser is their main one and pass `--browser=zen` or `--browser=chrome`; don't set up the other one. For Chrome, tell the user beforehand that the extension page will open and they need to click **Add to Chrome**. Then follow every `ACTION:` line the installer prints:
   - *restart Zen once*: do it yourself with the user's consent (close it normally, not by killing the process, and start it again; tabs come back, private windows don't);
   - *add the extension*: ask the user, then run the installer again so it pairs;
   - *remove the old Playwright Extension*: ask the user to remove it in Chrome.
3. **Antigravity prerequisite:** on a fresh machine, Google Antigravity requires [EvilBorsch/agfix](https://github.com/EvilBorsch/agfix) + VPN.
4. **Keep machine-local overrides local:** the installer overwrites the installed `AGENTS.md` / `CLAUDE.md`, so diff them against the repo first and put intentional local differences back afterwards. If the user asks to tweak the installed `AGENTS.md` for a specific device (e.g. different git rules), edit only the installed file (e.g. `~/.gemini/config/AGENTS.md`), not `instructions/AGENTS.md` in git.
5. **HyperFrames → Remotion migration:** before installing or updating, check whether `hyperframes` is already installed on any target CLI (`agy plugin list`, `claude plugin list`, `~/.codex/config.toml`, `~/.agents/skills/hyperframes`, `~/.config/opencode/skills/hyperframes*`). If `hyperframes` is installed, **ask the user** to replace it with Remotion because Remotion is better, rather than silently removing it or leaving both installed side by side. If the user agrees, remove HyperFrames from the target CLIs:
   - **Claude Code:** `claude plugin uninstall hyperframes@hyperframes --scope user`, remove `hyperframes` from `~/.claude/settings.json` (`enabledPlugins` and `extraKnownMarketplaces`), and remove `~/.claude/skills/hyperframes`.
   - **Codex CLI:** `codex plugin remove hyperframes@hyperframes`, `codex plugin marketplace remove hyperframes`, remove `[plugins."hyperframes@hyperframes"]` and `[marketplaces.hyperframes]` from `~/.codex/config.toml`, and remove `~/.agents/skills/hyperframes`.
   - **Antigravity:** `agy plugin uninstall hyperframes` (or remove `~/.gemini/config/plugins/hyperframes`) and remove `~/.gemini/config/skills/hyperframes`.
   - **OpenCode:** remove the HyperFrames skill directories (`figma`, `hyperframes`, `hyperframes-cli`, `hyperframes-registry`, `media-use`, `remotion-to-hyperframes`, `reverse-any-video`, `slideshow`, `style-sampling`) from `~/.config/opencode/skills/`.
6. **Verify after install across all target harnesses:** confirm that every component is installed correctly and is on the **latest version** in each target harness (no stale/duplicate skills or outdated plugins):
   - **Instructions & shared skills:** `AGENTS.md` / `CLAUDE.md` and `skills/code-review/SKILL.md` exist and match the repo (preserving any intentional machine-local `AGENTS.md` overrides).
   - **Claude Code:** `claude plugin list` shows `superpowers`, `remotion`, and `impeccable` enabled at latest versions (with no duplicate standalone dirs in `~/.claude/skills/`); `claude mcp list` shows `browse` and `rea`.
   - **Codex CLI:** `codex plugin list` / `~/.codex/config.toml` enables `superpowers@superpowers-dev` and `remotion@openai-curated` (latest); `~/.agents/skills/` contains `code-review`, `impeccable`, and `reverse-engineer-anything` (no duplicate `superpowers`/`remotion` dirs when plugins are active); `codex mcp list` / `config.toml` has `browse` and `rea`.
   - **Antigravity:** `agy plugin list` shows `superpowers`, `remotion`, and `impeccable` enabled at latest versions; `~/.gemini/config/skills/` has `code-review` and `reverse-engineer-anything`; `~/.gemini/config/mcp_config.json` has `browse` and `rea`.
   - **OpenCode:** `opencode plugin list` / `~/.config/opencode/opencode.json` has `superpowers` plugin plus `browse` and `rea` MCP servers (`opencode debug config` shows both); `~/.config/opencode/skills/` has `code-review`, `impeccable`, and all `remotion-*` skills (and `reverse-engineer-anything` is installed for OpenCode / `~/.agents/skills/`).
   - **REA:** check `rea --version` matches latest `npm view rea-agents version`, and run `rea doctor --client <client>` for each target harness to confirm `state: aligned` for both the MCP registration and the `reverse-engineer-anything` skill.
   - **Browser:** no CLI config mentions `chrome-mcp` any more, and `node browser/e2e/installed.mjs` passes: two agents open a local page in background tabs of the main browser, work in it and close it. Restart the CLIs so they load the new MCP server.
