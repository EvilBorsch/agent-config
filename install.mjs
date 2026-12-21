#!/usr/bin/env node
// Кроссплатформенный установщик (Windows, macOS, Linux) для Claude Code, Codex, Antigravity и OpenCode.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_DIR = path.dirname(fileURLToPath(import.meta.url));
const HOME = os.homedir();
const IS_WIN = process.platform === "win32";
const CHROME_MCP_BIN = path.join(HOME, ".local", "bin", IS_WIN ? "chrome-mcp.cmd" : "chrome-mcp");
const HYPERFRAMES_PLUGIN_URL =
  "https://github.com/heygen-com/hyperframes/releases/latest/download/hyperframes-agent-plugin.zip";

let doClaude = false;
let doCodex = false;
let doAntigravity = false;
let doOpencode = false;
let doDetected = false;
let skipExternal = false;
let anyTarget = false;

function usage() {
  console.log(`Usage: node install.mjs [options]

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
  --skip-external  Skip fetching upstream superpowers, impeccable, and hyperframes
  -h, --help       Show this help`);
}

for (const arg of process.argv.slice(2)) {
  switch (arg) {
    case "--all":
      doClaude = doCodex = doAntigravity = doOpencode = anyTarget = true;
      break;
    case "--detected":
      doDetected = anyTarget = true;
      break;
    case "--claude":
      doClaude = anyTarget = true;
      break;
    case "--codex":
      doCodex = anyTarget = true;
      break;
    case "--antigravity":
      doAntigravity = anyTarget = true;
      break;
    case "--opencode":
      doOpencode = anyTarget = true;
      break;
    case "--skip-external":
      skipExternal = true;
      break;
    case "-h":
    case "--help":
      usage();
      process.exit(0);
    default:
      console.error(`Unknown option: ${arg}`);
      usage();
      process.exit(1);
  }
}

if (!anyTarget) doDetected = true;

const log = (msg) => console.log(`\n==> ${msg}`);

function hasCommand(cmd) {
  const probe = IS_WIN ? "where" : "which";
  const res = spawnSync(probe, [cmd], { stdio: "ignore" });
  return res.status === 0;
}

function run(cmd, args, opts = {}) {
  if (IS_WIN && (cmd === "npx" || cmd === "npm")) {
    return spawnSync("cmd.exe", ["/d", "/s", "/c", `${cmd}.cmd`, ...args], {
      stdio: opts.silent ? "ignore" : "inherit",
      ...opts,
    });
  }
  return spawnSync(cmd, args, {
    stdio: opts.silent ? "ignore" : "inherit",
    ...opts,
  });
}

function runOrThrow(cmd, args, opts = {}) {
  const res = run(cmd, args, opts);
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(" ")}`);
  }
}

function copyDirClean(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
}

function copySharedSkills(dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  const skillsRoot = path.join(REPO_DIR, "skills");
  for (const entry of fs.readdirSync(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    copyDirClean(path.join(skillsRoot, entry.name), path.join(dstDir, entry.name));
  }
}

function readJsonOrEmpty(filePath) {
  if (!fs.existsSync(filePath)) return {};
  const raw = fs.readFileSync(filePath, "utf8").trim();
  return raw ? JSON.parse(raw) : {};
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function installChromeMcp() {
  log(`Installing chrome-mcp (${CHROME_MCP_BIN})`);
  fs.mkdirSync(path.dirname(CHROME_MCP_BIN), { recursive: true });
  const src = path.join(REPO_DIR, "chrome", IS_WIN ? "chrome-mcp.cmd" : "chrome-mcp");
  fs.copyFileSync(src, CHROME_MCP_BIN);
  if (!IS_WIN) fs.chmodSync(CHROME_MCP_BIN, 0o755);
}

// Регистрирует chrome-mcp как MCP-сервер «chrome» в конфиге CLI, не трогая остальные серверы.
function registerChromeMcp(format, configPath) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  if (format === "codex") {
    let text = fs.existsSync(configPath) ? fs.readFileSync(configPath, "utf8") : "";
    const escaped = CHROME_MCP_BIN.replace(/\\/g, "\\\\");
    const block = `[mcp_servers.chrome]\ncommand = "${escaped}"\nstartup_timeout_sec = 60\n`;
    const section = /^\[mcp_servers\.chrome\]\r?\n[\s\S]*?(?=\r?\n\[|(?![\s\S]))/m;
    if (section.test(text)) {
      text = text.replace(section, block.trimEnd());
    } else {
      text = (text.trim() ? `${text.replace(/\r?\n$/, "")}\n\n` : "") + block;
    }
    fs.writeFileSync(configPath, text, "utf8");
    return;
  }

  const cur = readJsonOrEmpty(configPath);
  if (format === "opencode") {
    cur.mcp = cur.mcp && typeof cur.mcp === "object" ? cur.mcp : {};
    cur.mcp.chrome = { type: "local", command: [CHROME_MCP_BIN], enabled: true, timeout: 120000 };
  } else {
    cur.mcpServers = cur.mcpServers && typeof cur.mcpServers === "object" ? cur.mcpServers : {};
    cur.mcpServers.chrome = { command: CHROME_MCP_BIN, args: [] };
  }
  writeJson(configPath, cur);
}

let hyperframesCacheDir = null;

async function fetchHyperframesPlugin() {
  if (hyperframesCacheDir && fs.existsSync(path.join(hyperframesCacheDir, "hyperframes"))) {
    return hyperframesCacheDir;
  }

  log(`Fetching HyperFrames plugin (${HYPERFRAMES_PLUGIN_URL})`);
  hyperframesCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "hyperframes-"));
  const zipPath = path.join(hyperframesCacheDir, "hyperframes-agent-plugin.zip");
  const res = await fetch(HYPERFRAMES_PLUGIN_URL);
  if (!res.ok) throw new Error(`Failed to download HyperFrames zip: HTTP ${res.status}`);
  fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));

  if (IS_WIN) {
    runOrThrow("powershell", [
      "-NoProfile",
      "-Command",
      `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${hyperframesCacheDir.replace(/'/g, "''")}' -Force`,
    ]);
  } else if (hasCommand("unzip")) {
    runOrThrow("unzip", ["-q", "-o", zipPath, "-d", hyperframesCacheDir]);
  } else {
    runOrThrow("tar", ["-xf", zipPath, "-C", hyperframesCacheDir]);
  }

  return hyperframesCacheDir;
}

function runImpeccableInstall(providers) {
  if (hasCommand("npx")) {
    runOrThrow("npx", ["-y", "impeccable@latest", "install", `--providers=${providers}`, "--global", "--yes", "--force"]);
  } else if (hasCommand("impeccable")) {
    runOrThrow("impeccable", ["install", `--providers=${providers}`, "--global", "--yes", "--force"]);
  } else {
    console.warn(`WARN: neither npx nor impeccable found; install impeccable manually for providers=${providers}`);
  }
}

function detectClis() {
  if (hasCommand("claude") || fs.existsSync(path.join(HOME, ".claude"))) doClaude = true;
  if (hasCommand("codex") || fs.existsSync(path.join(HOME, ".codex"))) doCodex = true;
  if (
    hasCommand("agy") ||
    hasCommand("antigravity") ||
    fs.existsSync(path.join(HOME, ".gemini", "config")) ||
    fs.existsSync(path.join(HOME, ".gemini", "antigravity"))
  ) {
    doAntigravity = true;
  }
  if (hasCommand("opencode") || fs.existsSync(path.join(HOME, ".config", "opencode"))) doOpencode = true;

  if (!doClaude && !doCodex && !doAntigravity && !doOpencode) {
    console.error("No supported CLIs detected. Pass explicit flags, e.g.: node install.mjs --antigravity");
    process.exit(1);
  }
}

async function installClaude() {
  log("Installing Claude Code (~/.claude)");
  const claudeDir = path.join(HOME, ".claude");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.copyFileSync(path.join(REPO_DIR, "instructions", "AGENTS.md"), path.join(claudeDir, "CLAUDE.md"));
  copySharedSkills(path.join(claudeDir, "skills"));

  const tpl = readJsonOrEmpty(path.join(REPO_DIR, "claude", "settings.template.json"));
  const dstPath = path.join(claudeDir, "settings.json");
  const cur = readJsonOrEmpty(dstPath);
  for (const [key, val] of Object.entries(tpl)) {
    if (val && typeof val === "object" && !Array.isArray(val) && cur[key] && typeof cur[key] === "object" && !Array.isArray(cur[key])) {
      cur[key] = { ...cur[key], ...val };
    } else {
      cur[key] = val;
    }
  }
  writeJson(dstPath, cur);

  if (!skipExternal) {
    if (hasCommand("claude")) {
      run("claude", ["plugin", "marketplace", "add", "obra/superpowers-marketplace"]);
      run("claude", ["plugin", "install", "superpowers@superpowers-marketplace", "--scope", "user"]);
      run("claude", ["plugin", "uninstall", "superpowers@claude-plugins-official", "--scope", "user"], { silent: true });
      run("claude", ["plugin", "marketplace", "add", "heygen-com/hyperframes"]);
      run("claude", ["plugin", "install", "hyperframes@hyperframes", "--scope", "user"]);
      run("claude", ["plugin", "marketplace", "add", "pbakaus/impeccable"]);
      run("claude", ["plugin", "install", "impeccable@impeccable", "--scope", "user"]);
      fs.rmSync(path.join(claudeDir, "skills", "superpowers"), { recursive: true, force: true });
      fs.rmSync(path.join(claudeDir, "skills", "hyperframes"), { recursive: true, force: true });
      fs.rmSync(path.join(claudeDir, "skills", "impeccable"), { recursive: true, force: true });
    } else {
      console.warn("WARN: claude CLI not found on PATH; enable plugins after installing Claude Code");
      runImpeccableInstall("claude");
    }
  }

  if (hasCommand("claude")) {
    run("claude", ["mcp", "remove", "-s", "user", "chrome"], { silent: true });
    run("claude", ["mcp", "add", "-s", "user", "chrome", "--", CHROME_MCP_BIN]);
  } else {
    console.warn(`WARN: claude CLI not found on PATH; run 'claude mcp add -s user chrome -- ${CHROME_MCP_BIN}' after installing Claude Code`);
  }
}

function resolveCodexBinary() {
  if (hasCommand("codex")) return "codex";
  if (IS_WIN) {
    const winApps = path.join(process.env.ProgramFiles || "C:\\Program Files", "WindowsApps");
    try {
      const dirs = fs
        .readdirSync(winApps)
        .filter((d) => d.startsWith("OpenAI.Codex_"))
        .sort()
        .reverse();
      for (const dir of dirs) {
        const candidate = path.join(winApps, dir, "app", "resources", "codex.exe");
        if (fs.existsSync(candidate)) return candidate;
      }
    } catch {}
  } else if (process.platform === "darwin") {
    const appBin = "/Applications/Codex.app/Contents/Resources/codex";
    if (fs.existsSync(appBin)) return appBin;
  }
  return null;
}

function stripCodexPluginSections(configPath, pluginIds) {
  if (!fs.existsSync(configPath)) return;
  let text = fs.readFileSync(configPath, "utf8");
  for (const pluginId of pluginIds) {
    const escapedId = pluginId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`\\r?\\n?\\[plugins\\."${escapedId}"\\]\\r?\\n[^\\[]*`, "gm");
    text = text.replace(pattern, "\n");
  }
  text = text.replace(/(\r?\n){3,}/g, "\n\n").trimEnd() + "\n";
  fs.writeFileSync(configPath, text, "utf8");
}

async function installCodex() {
  log("Installing Codex CLI (~/.codex, ~/.agents/skills)");
  const codexDir = path.join(HOME, ".codex");
  const skillsDir = path.join(HOME, ".agents", "skills");
  fs.mkdirSync(codexDir, { recursive: true });
  fs.mkdirSync(skillsDir, { recursive: true });

  fs.copyFileSync(path.join(REPO_DIR, "instructions", "AGENTS.md"), path.join(codexDir, "AGENTS.md"));
  copySharedSkills(skillsDir);

  const snippetPath = path.join(REPO_DIR, "codex", "config.snippet.toml");
  const dstPath = path.join(codexDir, "config.toml");
  if (!fs.existsSync(dstPath)) {
    fs.copyFileSync(snippetPath, dstPath);
  }

  registerChromeMcp("codex", dstPath);

  if (!skipExternal) {
    let spViaPlugin = false;
    let hfViaPlugin = false;
    const codexBin = resolveCodexBinary();
    if (codexBin) {
      // Ставим свежие плагины напрямую из Git-маркетплейсов и удаляем старые curated-дубли.
      run(codexBin, ["plugin", "marketplace", "add", "obra/superpowers"], { silent: true });
      run(codexBin, ["plugin", "marketplace", "upgrade", "superpowers-dev"], { silent: true });
      if (run(codexBin, ["plugin", "add", "superpowers@superpowers-dev"], { silent: true }).status === 0) {
        spViaPlugin = true;
        fs.rmSync(path.join(skillsDir, "superpowers"), { recursive: true, force: true });
        run(codexBin, ["plugin", "remove", "superpowers@openai-curated"], { silent: true });
        run(codexBin, ["plugin", "remove", "superpowers@openai-curated-remote"], { silent: true });
        stripCodexPluginSections(dstPath, [
          "superpowers@openai-curated",
          "superpowers@openai-curated-remote",
        ]);
      }

      run(codexBin, ["plugin", "marketplace", "add", "heygen-com/hyperframes"], { silent: true });
      run(codexBin, ["plugin", "marketplace", "upgrade", "hyperframes"], { silent: true });
      if (run(codexBin, ["plugin", "add", "hyperframes@hyperframes"], { silent: true }).status === 0) {
        hfViaPlugin = true;
        fs.rmSync(path.join(skillsDir, "hyperframes"), { recursive: true, force: true });
      }
    }

    if (!spViaPlugin) {
      const tmpSp = fs.mkdtempSync(path.join(os.tmpdir(), "superpowers-"));
      try {
        runOrThrow("git", ["clone", "--depth", "1", "https://github.com/obra/superpowers.git", path.join(tmpSp, "superpowers")]);
        copyDirClean(path.join(tmpSp, "superpowers", "skills"), path.join(skillsDir, "superpowers"));
      } finally {
        fs.rmSync(tmpSp, { recursive: true, force: true });
      }
    }

    if (!hfViaPlugin) {
      const hfCache = await fetchHyperframesPlugin();
      copyDirClean(path.join(hfCache, "hyperframes", "skills"), path.join(skillsDir, "hyperframes"));
    }

    runImpeccableInstall("codex");
  }
}

async function installAntigravity() {
  log("Installing Antigravity (~/.gemini/config)");
  const cfgDir = path.join(HOME, ".gemini", "config");
  const pluginsDir = path.join(cfgDir, "plugins");
  const skillsDir = path.join(cfgDir, "skills");
  fs.mkdirSync(pluginsDir, { recursive: true });
  fs.mkdirSync(skillsDir, { recursive: true });

  fs.copyFileSync(path.join(REPO_DIR, "instructions", "AGENTS.md"), path.join(cfgDir, "AGENTS.md"));
  copySharedSkills(skillsDir);
  registerChromeMcp("antigravity", path.join(cfgDir, "mcp_config.json"));

  if (!skipExternal) {
    const spDir = path.join(pluginsDir, "superpowers");
    const hasAgy = hasCommand("agy");
    if (hasAgy) {
      run("agy", ["plugin", "install", "https://github.com/obra/superpowers"]);
    } else if (fs.existsSync(path.join(spDir, ".git"))) {
      run("git", ["-C", spDir, "pull", "--ff-only"]);
    } else {
      fs.rmSync(spDir, { recursive: true, force: true });
      runOrThrow("git", ["clone", "--depth", "1", "https://github.com/obra/superpowers.git", spDir]);
    }
    if (fs.existsSync(spDir)) {
      fs.mkdirSync(path.join(spDir, "rules"), { recursive: true });
      fs.copyFileSync(path.join(REPO_DIR, "antigravity", "superpowers-rules-AGENTS.md"), path.join(spDir, "rules", "AGENTS.md"));
      fs.rmSync(path.join(skillsDir, "superpowers"), { recursive: true, force: true });
    }

    if (hasAgy && run("agy", ["plugin", "install", "https://github.com/heygen-com/hyperframes"]).status === 0) {
      fs.rmSync(path.join(skillsDir, "hyperframes"), { recursive: true, force: true });
    } else {
      const hfCache = await fetchHyperframesPlugin();
      copyDirClean(path.join(hfCache, "hyperframes"), path.join(pluginsDir, "hyperframes"));
      fs.rmSync(path.join(skillsDir, "hyperframes"), { recursive: true, force: true });
    }

    if (hasAgy && run("agy", ["plugin", "install", "https://github.com/pbakaus/impeccable"]).status === 0) {
      fs.rmSync(path.join(skillsDir, "impeccable"), { recursive: true, force: true });
    } else {
      runImpeccableInstall("antigravity");
    }
  }
}

async function installOpencode() {
  log("Installing OpenCode (~/.config/opencode)");
  const ocDir = path.join(HOME, ".config", "opencode");
  const skillsDir = path.join(ocDir, "skills");
  fs.mkdirSync(ocDir, { recursive: true });

  fs.copyFileSync(path.join(REPO_DIR, "instructions", "AGENTS.md"), path.join(ocDir, "AGENTS.md"));
  copySharedSkills(skillsDir);

  const tpl = readJsonOrEmpty(path.join(REPO_DIR, "opencode", "opencode.json"));
  const dstPath = path.join(ocDir, "opencode.json");
  const cur = readJsonOrEmpty(dstPath);

  if (!cur.$schema && tpl.$schema) cur.$schema = tpl.$schema;

  // Мигрируем устаревший v1-ключ `plugin` в OpenCode v2 `plugins`.
  const curPlugins = [];
  for (const key of ["plugins", "plugin"]) {
    if (Array.isArray(cur[key])) {
      for (const p of cur[key]) {
        if (!curPlugins.includes(p)) curPlugins.push(p);
      }
    }
  }
  delete cur.plugin;
  for (const p of tpl.plugins || []) {
    if (!curPlugins.includes(p)) curPlugins.push(p);
  }
  cur.plugins = curPlugins;

  if (tpl.compaction) {
    cur.compaction = { ...(cur.compaction && typeof cur.compaction === "object" ? cur.compaction : {}), ...tpl.compaction };
  }
  writeJson(dstPath, cur);

  registerChromeMcp("opencode", dstPath);

  if (!skipExternal) {
    // Убираем устаревшие симлинки/копии superpowers, чтобы не конфликтовали с нативным плагином OpenCode v2.
    fs.rmSync(path.join(ocDir, "plugins", "superpowers.js"), { force: true });
    fs.rmSync(path.join(skillsDir, "superpowers"), { recursive: true, force: true });
    if (hasCommand("opencode")) {
      const spSpec = "superpowers@git+https://github.com/obra/superpowers.git";
      run("opencode", ["plugin", "remove", spSpec], { silent: true });
      run("opencode", ["plugin", "add", spSpec]);
      run("opencode", ["plugin", "update"], { silent: true });
    }

    const hfCache = await fetchHyperframesPlugin();
    fs.mkdirSync(skillsDir, { recursive: true });
    const hfSkillsRoot = path.join(hfCache, "hyperframes", "skills");
    for (const entry of fs.readdirSync(hfSkillsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const srcSkill = path.join(hfSkillsRoot, entry.name);
      if (!fs.existsSync(path.join(srcSkill, "SKILL.md"))) continue;
      copyDirClean(srcSkill, path.join(skillsDir, entry.name));
    }

    runImpeccableInstall("opencode");
  }
}

try {
  if (doDetected) detectClis();
  installChromeMcp();
  if (doClaude) await installClaude();
  if (doCodex) await installCodex();
  if (doAntigravity) await installAntigravity();
  if (doOpencode) await installOpencode();
  log("Done!");
} finally {
  if (hyperframesCacheDir) fs.rmSync(hyperframesCacheDir, { recursive: true, force: true });
}
