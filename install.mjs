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
const REMOTION_SKILLS_REPO = "https://github.com/remotion-dev/skills.git";
const REMOTION_AGY_PLUGIN_REPO = "https://github.com/remotion-dev/antigravity-plugin";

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
  --skip-external  Skip fetching upstream superpowers, impeccable, remotion, and rea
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
  if (IS_WIN && ["npx", "npm", "rea", "impeccable"].includes(cmd)) {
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

let remotionSkillsCacheDir = null;

function fetchRemotionSkills() {
  if (remotionSkillsCacheDir && fs.existsSync(path.join(remotionSkillsCacheDir, "skills"))) {
    return remotionSkillsCacheDir;
  }

  log(`Fetching Remotion skills (${REMOTION_SKILLS_REPO})`);
  remotionSkillsCacheDir = fs.mkdtempSync(path.join(os.tmpdir(), "remotion-skills-"));
  runOrThrow("git", ["clone", "--depth", "1", REMOTION_SKILLS_REPO, remotionSkillsCacheDir]);
  return remotionSkillsCacheDir;
}

let reaUpdated = false;

function runReaSetup(client) {
  if (!reaUpdated && hasCommand("npm")) {
    log("Installing/updating rea-agents@latest");
    run("npm", ["install", "--global", "rea-agents@latest"]);
    reaUpdated = true;
  }

  if (hasCommand("rea")) {
    run("rea", ["setup", "--yes", "--client", client]);
  } else if (hasCommand("npx")) {
    run("npx", ["-y", "rea-agents@latest", "setup", "--yes", "--client", client]);
  } else {
    console.warn(`WARN: neither rea nor npx found; install rea-agents and run 'rea setup --yes --client ${client}' manually`);
  }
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

// add и install не обновляют уже добавленный маркетплейс и установленный плагин, поэтому обновляем их явно.
function installClaudePlugin(repo, plugin) {
  run("claude", ["plugin", "marketplace", "add", repo]);
  run("claude", ["plugin", "marketplace", "update", plugin.split("@")[1]]);
  run("claude", ["plugin", "install", plugin, "--scope", "user"]);
  run("claude", ["plugin", "update", plugin, "--scope", "user"]);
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
      installClaudePlugin("obra/superpowers-marketplace", "superpowers@superpowers-marketplace");
      run("claude", ["plugin", "uninstall", "superpowers@claude-plugins-official", "--scope", "user"], { silent: true });
      installClaudePlugin("remotion-dev/claude-code-plugin", "remotion@remotion");
      installClaudePlugin("pbakaus/impeccable", "impeccable@impeccable");
      fs.rmSync(path.join(claudeDir, "skills", "superpowers"), { recursive: true, force: true });
      fs.rmSync(path.join(claudeDir, "skills", "remotion"), { recursive: true, force: true });
      fs.rmSync(path.join(claudeDir, "skills", "impeccable"), { recursive: true, force: true });

      // Хуки standalone-скилла impeccable указывают на удалённый файл, у плагина есть свои.
      const settings = readJsonOrEmpty(dstPath);
      const isStale = (hook) => (hook.command ?? "").replace(/\\/g, "/").includes("/.claude/skills/impeccable/scripts/");
      for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
        const kept = groups
          .map((group) => ({ ...group, hooks: group.hooks.filter((hook) => !isStale(hook)) }))
          .filter((group) => group.hooks.length > 0);
        if (kept.length > 0) settings.hooks[event] = kept;
        else delete settings.hooks[event];
      }
      writeJson(dstPath, settings);
    } else {
      console.warn("WARN: claude CLI not found on PATH; enable plugins after installing Claude Code");
      runImpeccableInstall("claude");
    }
    runReaSetup("claude_code");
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
    // WindowsApps закрыт для readdirSync, поэтому путь берем через Get-AppxPackage.
    const appx = spawnSync(
      "powershell",
      ["-NoProfile", "-Command", "(Get-AppxPackage -Name OpenAI.Codex | Select-Object -First 1 -ExpandProperty InstallLocation)"],
      { encoding: "utf8" },
    );
    const installDir = appx.status === 0 ? appx.stdout.trim() : "";
    if (installDir) {
      const candidate = path.join(installDir, "app", "resources", "codex.exe");
      if (fs.existsSync(candidate)) return candidate;
    }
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
    let remotionViaPlugin = false;
    const codexBin = resolveCodexBinary();
    if (codexBin) {
      // Ставим свежие плагины и удаляем старые curated-дубли superpowers.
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

      if (run(codexBin, ["plugin", "add", "remotion@openai-curated"], { silent: true }).status === 0) {
        remotionViaPlugin = true;
        fs.rmSync(path.join(skillsDir, "remotion"), { recursive: true, force: true });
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

    if (!remotionViaPlugin) {
      const remotionCache = fetchRemotionSkills();
      copyDirClean(path.join(remotionCache, "skills"), path.join(skillsDir, "remotion"));
    }

    runImpeccableInstall("codex");
    runReaSetup("codex");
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

    const remotionDir = path.join(pluginsDir, "remotion");
    if (hasAgy && run("agy", ["plugin", "install", REMOTION_AGY_PLUGIN_REPO]).status === 0) {
      fs.rmSync(path.join(skillsDir, "remotion"), { recursive: true, force: true });
    } else if (fs.existsSync(path.join(remotionDir, ".git"))) {
      run("git", ["-C", remotionDir, "pull", "--ff-only"]);
      fs.rmSync(path.join(skillsDir, "remotion"), { recursive: true, force: true });
    } else {
      fs.rmSync(remotionDir, { recursive: true, force: true });
      runOrThrow("git", ["clone", "--depth", "1", `${REMOTION_AGY_PLUGIN_REPO}.git`, remotionDir]);
      fs.rmSync(path.join(skillsDir, "remotion"), { recursive: true, force: true });
    }

    if (hasAgy && run("agy", ["plugin", "install", "https://github.com/pbakaus/impeccable"]).status === 0) {
      fs.rmSync(path.join(skillsDir, "impeccable"), { recursive: true, force: true });
      // agy не подключает хуки плагина, поэтому хук прежней установки переводим на файл из плагина.
      const agyHooks = path.join(cfgDir, "hooks.json");
      if (fs.existsSync(agyHooks)) {
        const text = fs.readFileSync(agyHooks, "utf8");
        fs.writeFileSync(agyHooks, text.replace(/([\\/]+)skills\1impeccable\1scripts\1/g, "$1plugins$1impeccable$1skill$1scripts$1"), "utf8");
      }
    } else {
      runImpeccableInstall("antigravity");
    }

    runReaSetup("antigravity");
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
      // OpenCode не видит обновлений git-плагина и ставит его из npm-кеша, поэтому чистим кеш.
      const npmCache = path.join(HOME, ".cache", "opencode", "npm");
      if (fs.existsSync(npmCache)) {
        for (const name of fs.readdirSync(npmCache)) {
          if (name.startsWith("git-superpowers-")) fs.rmSync(path.join(npmCache, name), { recursive: true, force: true });
        }
      }
      run("opencode", ["plugin", "add", spSpec]);
      run("opencode", ["plugin", "update"], { silent: true });
    }

    const remotionCache = fetchRemotionSkills();
    fs.mkdirSync(skillsDir, { recursive: true });
    const remotionSkillsRoot = path.join(remotionCache, "skills");
    for (const entry of fs.readdirSync(remotionSkillsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const srcSkill = path.join(remotionSkillsRoot, entry.name);
      if (!fs.existsSync(path.join(srcSkill, "SKILL.md"))) continue;
      copyDirClean(srcSkill, path.join(skillsDir, entry.name));
    }

    runImpeccableInstall("opencode");
    runReaSetup("opencode");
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
  if (remotionSkillsCacheDir) fs.rmSync(remotionSkillsCacheDir, { recursive: true, force: true });
}
