#!/usr/bin/env node
// Настройка основного браузера для агентов, общая для install.sh и install.mjs. Повторный запуск безопасен.
// node browser/setup.mjs [--browser=zen|--browser=chrome] [--claude] [--codex] [--antigravity] [--opencode] [--skip-external]
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { BROWSE_EXTENSION, findChrome, findProfileWith } from "./chrome.mjs";
import { findZen, isRunning, prefsApplied, writePrefs } from "./zen.mjs";

const HOME = os.homedir();
const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";
const BIN_DIR = process.env.XDG_BIN_HOME ?? path.join(HOME, ".local", "bin");
const BROWSE = process.env.BROWSE_BIN ?? path.join(BIN_DIR, IS_WIN ? "browse.exe" : "browse");
const SERVER_DIR = path.join(HOME, ".local", "share", "agent-config", "browser");
const MAIN_BROWSER = path.join(SERVER_DIR, "main-browser");

const CLAUDE_CONFIG = path.join(HOME, ".claude.json");
const CODEX_CONFIG = path.join(HOME, ".codex", "config.toml");
const ANTIGRAVITY_CONFIG = path.join(HOME, ".gemini", "config", "mcp_config.json");
const OPENCODE_CONFIG = path.join(HOME, ".config", "opencode", "opencode.json");

const PLAYWRIGHT_EXTENSION = "mmlmfjhmonkocbjadbfplnigmagldckm";
const CHROME_WAIT_MS = 90_000;
// Агент может ждать, пока пользователь войдёт на сайт или подтвердит платёж.
const CALL_TIMEOUT_SEC = 600;

const flags = new Set(process.argv.slice(2));
const log = (message) => console.log(`\n==> ${message}`);
const read = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n") : "");

/** Вывод идёт в файл: browse оставляет после себя фоновый relay, который держал бы pipe открытым, и установка зависла бы. */
function run(command, args) {
  fs.mkdirSync(SERVER_DIR, { recursive: true });
  const file = path.join(SERVER_DIR, "setup.log");
  const output = fs.openSync(file, "w");
  const { status, error } = spawnSync(command, args, { stdio: ["ignore", output, output], windowsHide: true });
  fs.closeSync(output);
  return { status, output: error ? error.message : fs.readFileSync(file, "utf8") };
}

function editJson(file, edit) {
  const config = JSON.parse(read(file).trim() || "{}");
  edit(config);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

/** Записывает сервер browse в config.toml. Меняет только ключи из `server`: остальное в секции настроил пользователь. */
function registerInCodex(server) {
  const text = `${read(CODEX_CONFIG).trimEnd()}\n`;
  const settings = Object.entries(server).map(([key, value]) => `${key} = ${JSON.stringify(value)}\n`).join("");
  // Значение может быть массивом на несколько строк.
  const own = new RegExp(`^(${Object.keys(server).join("|")})\\s*=\\s*(\\[[^\\]]*\\])?.*\\n`, "gm");
  const section = /^\[mcp_servers\.browse\]\n((?:(?!\[).*\n)*)/m;
  const updated = section.test(text)
    ? text.replace(section, (_, old) => `[mcp_servers.browse]\n${settings}${old.replace(own, "")}`)
    : `${text}\n[mcp_servers.browse]\n${settings}`;
  fs.mkdirSync(path.dirname(CODEX_CONFIG), { recursive: true });
  fs.writeFileSync(CODEX_CONFIG, updated.trimStart(), "utf8");
}

/** Прежнее управление Chrome через Playwright: MCP-сервер `chrome`, его обёртка, токен и снимки страниц. */
function removeOldChrome() {
  const isOld = (server) => JSON.stringify(server ?? "").includes("chrome-mcp");

  if (read(CLAUDE_CONFIG).includes("chrome-mcp") && isOld(JSON.parse(read(CLAUDE_CONFIG)).mcpServers?.chrome)) {
    if (run("claude", ["mcp", "remove", "-s", "user", "chrome"]).status !== 0) {
      console.warn("WARN: run 'claude mcp remove -s user chrome' to remove the old Chrome server from Claude Code");
    }
  }
  if (/^\[mcp_servers\.chrome\]\n(?:(?!^\[)[\s\S])*?chrome-mcp/m.test(read(CODEX_CONFIG))) {
    // Вместе с вложенными секциями, но без комментария перед следующей: он относится уже к ней.
    const section = /^\[mcp_servers\.chrome(\.[^\]]+)?\]\n[\s\S]*?(?=^(?:#.*\n\s*)*\[|(?![\s\S]))/gm;
    fs.writeFileSync(CODEX_CONFIG, read(CODEX_CONFIG).replace(section, ""), "utf8");
  }
  if (read(ANTIGRAVITY_CONFIG).includes("chrome-mcp")) {
    editJson(ANTIGRAVITY_CONFIG, (config) => {
      if (isOld(config.mcpServers?.chrome)) delete config.mcpServers.chrome;
    });
  }
  if (read(OPENCODE_CONFIG).includes("chrome-mcp")) {
    editJson(OPENCODE_CONFIG, (config) => {
      for (const servers of [config.mcp, config.mcp?.servers]) if (isOld(servers?.chrome)) delete servers.chrome;
    });
  }

  for (const leftover of [
    path.join(HOME, ".local", "bin", "chrome-mcp"),
    path.join(HOME, ".local", "bin", "chrome-mcp.cmd"),
    path.join(process.env.XDG_CONFIG_HOME ?? path.join(HOME, ".config"), "chrome-mcp"),
    path.join(os.tmpdir(), "chrome-mcp"),
  ]) {
    if (!fs.existsSync(leftover)) continue;
    fs.rmSync(leftover, { recursive: true, force: true });
    console.log(`Removed ${leftover}`);
  }
  const chrome = findChrome();
  if (chrome && findProfileWith(chrome, PLAYWRIGHT_EXTENSION)) {
    console.log(`ACTION: remove the old Playwright Extension: chrome://extensions/?id=${PLAYWRIGHT_EXTENSION}`);
  }
}

function installServer() {
  if (!flags.has("--skip-external")) {
    const args = ["-y", "@opencode/browse@latest", "install", "--agent", "none", "--no-open", "--no-wait"];
    const result = IS_WIN ? run("cmd.exe", ["/d", "/s", "/c", "npx.cmd", ...args]) : run("npx", args);
    if (result.status !== 0) throw new Error(`browse was not installed:\n${result.output}`);
  }
  // На Windows browse при каждой установке откладывает прежний exe рядом и сам его не убирает.
  for (const name of fs.existsSync(BIN_DIR) ? fs.readdirSync(BIN_DIR) : []) {
    if (!name.startsWith("browse.exe.old-")) continue;
    try {
      fs.rmSync(path.join(BIN_DIR, name));
    } catch {
      // Копию держит работающая сессия агента: уберём при следующей установке.
    }
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  fs.mkdirSync(SERVER_DIR, { recursive: true });
  for (const file of ["browse-mcp.mjs", "zen.mjs", "chrome.mjs"]) fs.copyFileSync(path.join(here, file), path.join(SERVER_DIR, file));

  if (fs.existsSync(BROWSE)) console.log(`browse ${run(BROWSE, ["--version"]).output.trim()}: ${BROWSE}`);
  else console.warn(`WARN: ${BROWSE} not found; run the installer without --skip-external`);
}

function registerServer() {
  // Homebrew при обновлении удаляет каталог старой версии, поэтому берём путь из PATH, а не process.execPath.
  const node = IS_WIN ? process.execPath : run("which", ["node"]).output.trim();
  const script = path.join(SERVER_DIR, "browse-mcp.mjs");

  const inClaude = JSON.parse(read(CLAUDE_CONFIG) || "{}").mcpServers?.browse;
  if (flags.has("--claude") && !(inClaude?.command === node && inClaude.args[0] === script)) {
    run("claude", ["mcp", "remove", "-s", "user", "browse"]);
    if (run("claude", ["mcp", "add", "-s", "user", "browse", "--", node, script]).status !== 0) {
      console.warn(`WARN: run 'claude mcp add -s user browse -- "${node}" "${script}"' after installing Claude Code`);
    }
  }
  if (flags.has("--codex")) {
    registerInCodex({ command: node, args: [script], startup_timeout_sec: 60, tool_timeout_sec: CALL_TIMEOUT_SEC });
  }
  if (flags.has("--antigravity")) {
    editJson(ANTIGRAVITY_CONFIG, (config) => {
      const browse = { ...config.mcpServers?.browse, command: node, args: [script], timeoutSeconds: CALL_TIMEOUT_SEC };
      config.mcpServers = { ...config.mcpServers, browse };
    });
  }
  if (flags.has("--opencode")) {
    editJson(OPENCODE_CONFIG, (config) => {
      const servers = config.mcp?.servers;
      const timeout = { startup: 60_000, execution: CALL_TIMEOUT_SEC * 1000 };
      config.mcp = { ...config.mcp, servers: { ...servers, browse: { ...servers?.browse, type: "local", command: [node, script], timeout } } };
    });
  }
}

function setupZen() {
  const zen = findZen();
  if (!zen) return console.log("ACTION: Zen is not installed or was never opened; open it once and run the installer again");
  console.log(`${writePrefs(zen.profile) ? "Updated" : "Already set up:"} ${path.join(zen.profile, "user.js")}`);
  if (isRunning(zen) && !prefsApplied(zen)) console.log("ACTION: restart Zen once so it picks up the settings");
  // Основным раньше мог быть Chrome: отключаем его от агентов.
  const pairings = run(BROWSE, ["pair", "--list"]).output.matchAll(/^ {2}profile +(\S+)/gm);
  for (const [, profile] of pairings) run(BROWSE, ["pair", "--revoke", profile]);
}

async function setupChrome() {
  const chrome = findChrome();
  if (!chrome) return console.log("ACTION: Chrome is not installed; install it and run the installer again");
  if (flags.has("--skip-external")) return;
  if (run(BROWSE, ["pair", "--list"]).output.includes("profile ")) return console.log("Chrome is already paired with browse");
  if (!findProfileWith(chrome, BROWSE_EXTENSION)) {
    console.log("ACTION: click 'Add to Chrome' on the page that has just opened in Chrome");
    spawn(chrome.exe, [`https://chromewebstore.google.com/detail/${BROWSE_EXTENSION}`], { detached: true, stdio: "ignore" }).unref();
    for (const deadline = Date.now() + CHROME_WAIT_MS; !findProfileWith(chrome, BROWSE_EXTENSION) && Date.now() < deadline; ) await sleep(1000);
  }
  const wait = findProfileWith(chrome, BROWSE_EXTENSION) || IS_MAC ? ["--wait-seconds", "60"] : ["--no-open", "--no-wait"];
  const { status, output } = run(BROWSE, ["install", "--agent", "none", ...wait]);
  console.log(output.split("\n").filter((line) => /^[✓!]/.test(line)).join("\n"));
  if (status !== 0 || !(findProfileWith(chrome, BROWSE_EXTENSION) || IS_MAC)) {
    console.log("ACTION: Chrome is not connected yet; check that it is open and the extension is added, then run the installer again");
  }
}

/** Основным раньше мог быть Zen: возвращаем ему обычные настройки. */
function resetZen() {
  const zen = findZen();
  if (!zen || !writePrefs(zen.profile, { enabled: false })) return;
  console.log(`Turned off agent control in ${path.join(zen.profile, "user.js")}`);
  if (isRunning(zen)) console.log("ACTION: restart Zen once so it drops the agent settings");
}

log("Installing browse (browser control for agents)");
installServer();
log("Replacing the old Chrome setup");
removeOldChrome();
registerServer();

const asked = ["zen", "chrome"].find((name) => flags.has(`--browser=${name}`));
if (asked) {
  fs.writeFileSync(MAIN_BROWSER, asked);
  // Имя Chrome в browse зависит от компьютера, но кроме него ничего не подключено, поэтому выбирать не нужно.
  run(BROWSE, ["set", "browser", asked === "zen" ? "zen" : "none"]);
}
const browser = read(MAIN_BROWSER);
if (browser === "zen") {
  log("Setting up the main browser: Zen");
  setupZen();
} else if (browser === "chrome") {
  log("Setting up the main browser: Chrome");
  await setupChrome();
  resetZen();
} else {
  console.log("ACTION: ask the user which browser is their main one, then run the installer again with --browser=zen or --browser=chrome");
}
