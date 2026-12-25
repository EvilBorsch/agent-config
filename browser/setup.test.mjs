// node --test browser/
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SETUP = fileURLToPath(new URL("setup.mjs", import.meta.url));
const IS_WIN = process.platform === "win32";

/** Домашняя папка, в которой раньше работал прежний установщик с chrome-mcp. */
function machineWithOldSetup(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "agent-config-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = (...parts) => path.join(home, ...parts);
  const write = (target, text) => {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
    return target;
  };
  const oldBin = file(".local", "bin", IS_WIN ? "chrome-mcp.cmd" : "chrome-mcp");
  const zenRoot = IS_WIN ? file("AppData", "Roaming", "zen") : process.platform === "darwin" ? file("Library", "Application Support", "zen") : file(".zen");

  const machine = {
    file,
    oldFiles: [
      write(oldBin, "npx @playwright/mcp@latest"),
      write(file(".config", "chrome-mcp", "extension-token"), "token"),
      write(file(".local", "bin", "browse.exe.old-1140356646"), "browse 0.5.1"),
    ],
    codex: write(
      file(".codex", "config.toml"),
      `model = "gpt-6.1-sol"

[mcp_servers.rea]
command = "node"
args = ["rea.mjs", "mcp"]

[mcp_servers.rea.env]
JAVA_HOME = 'C:\\jdk-17'

[mcp_servers.chrome]
command = ${JSON.stringify(oldBin)}
startup_timeout_sec = 60

# мои эксперименты
[features]
memories = true
`,
    ),
    antigravity: write(
      file(".gemini", "config", "mcp_config.json"),
      JSON.stringify({ mcpServers: { rea: { command: "node", args: ["rea.mjs", "mcp"] }, chrome: { command: oldBin, args: [] } } }),
    ),
    opencode: write(
      file(".config", "opencode", "opencode.json"),
      JSON.stringify({
        mcp: { rea: { type: "local", command: ["node", "rea.mjs"], enabled: true }, chrome: { type: "local", command: [oldBin], enabled: true, timeout: 120000 } },
        provider: { work: { name: "work" } },
      }),
    ),
    userJs: write(path.join(zenRoot, "Profiles", "ab12cd34.Default (release)", "user.js"), '// моё\nuser_pref("browser.uidensity", 0);\n'),
  };
  write(
    path.join(zenRoot, "profiles.ini"),
    "[Profile1]\r\nName=Default Profile\r\nIsRelative=1\r\nPath=Profiles/zz.Default Profile\r\nDefault=1\r\n\r\n[Profile0]\r\nName=Default (release)\r\nIsRelative=1\r\nPath=Profiles/ab12cd34.Default (release)\r\n\r\n[InstallF0DC299D809B9700]\r\nDefault=Profiles/ab12cd34.Default (release)\r\nLocked=1\r\n",
  );

  // Вместо browse запускается node: аргумент `pair` становится именем скрипта из домашней папки.
  write(
    file("pair.js"),
    `if (process.argv[2] === "--list") console.log("chrome-laptop  Chrome on laptop\\n  profile    0b9f3c1e\\n  paired     2 h ago\\n  last seen  just now");
    else require("node:fs").appendFileSync("unpaired.log", process.argv[3] + "\\n");`,
  );

  machine.setup = (...flags) => {
    const env = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      APPDATA: file("AppData", "Roaming"),
      LOCALAPPDATA: file("AppData", "Local"),
      ProgramFiles: file("Program Files"),
      ProgramW6432: file("Program Files"),
      "ProgramFiles(x86)": file("Program Files (x86)"),
      ZEN_EXE: write(file("zen"), ""),
      CHROME_EXE: write(file("chrome"), ""),
      BROWSE_BIN: process.execPath,
      TEMP: home,
      TMP: home,
      TMPDIR: home,
    };
    delete env.XDG_BIN_HOME;
    delete env.XDG_CONFIG_HOME;
    const result = spawnSync(process.execPath, [SETUP, "--skip-external", ...flags], { cwd: home, env, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  return machine;
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

test("обновление заменяет старое управление Chrome на browse и не трогает остальное", (t) => {
  const machine = machineWithOldSetup(t);
  const script = machine.file(".local", "share", "agent-config", "browser", "browse-mcp.mjs");

  machine.setup("--browser=zen", "--codex", "--antigravity", "--opencode");

  for (const file of machine.oldFiles) assert.ok(!fs.existsSync(file), file);
  assert.ok(fs.existsSync(script));

  const { rea, ...antigravity } = readJson(machine.antigravity).mcpServers;
  assert.deepEqual(rea, { command: "node", args: ["rea.mjs", "mcp"] });
  assert.deepEqual(Object.keys(antigravity), ["browse"]);
  assert.deepEqual(antigravity.browse.args, [script]);

  const opencode = readJson(machine.opencode);
  assert.deepEqual(Object.keys(opencode.mcp), ["rea", "servers"]);
  assert.equal(opencode.mcp.servers.browse.command[1], script);
  assert.deepEqual(opencode.provider, { work: { name: "work" } });

  const codex = fs.readFileSync(machine.codex, "utf8");
  assert.ok(!codex.includes("mcp_servers.chrome"));
  assert.ok(codex.includes(`[mcp_servers.browse]\ncommand = `) && codex.includes(`args = [${JSON.stringify(script)}]`));
  assert.ok(codex.includes(`[mcp_servers.rea.env]\nJAVA_HOME = 'C:\\jdk-17'\n`) && codex.includes("# мои эксперименты\n[features]\nmemories = true\n"));

  const prefs = fs.readFileSync(machine.userJs, "utf8");
  assert.ok(prefs.startsWith('// моё\nuser_pref("browser.uidensity", 0);\n'));
  assert.ok(prefs.includes('user_pref("remote.experimental.dynamicstart.enabled", true);'));
  assert.equal(fs.readFileSync(`${machine.userJs}.before-agent-config`, "utf8"), '// моё\nuser_pref("browser.uidensity", 0);\n');
});

test("повторная установка ничего не меняет, в том числе настройки browse, которые добавил пользователь", (t) => {
  const machine = machineWithOldSetup(t);
  const files = [machine.codex, machine.antigravity, machine.opencode, machine.userJs];
  const flags = ["--browser=zen", "--codex", "--antigravity", "--opencode"];

  machine.setup(...flags);
  fs.appendFileSync(machine.codex, 'enabled = false\n\n[mcp_servers.browse.tools.execute]\napproval_mode = "approve"\n');
  const antigravity = readJson(machine.antigravity);
  antigravity.mcpServers.browse.disabled = true;
  fs.writeFileSync(machine.antigravity, `${JSON.stringify(antigravity, null, 2)}\n`);
  const first = files.map((file) => fs.readFileSync(file, "utf8"));
  machine.setup(...flags);

  assert.deepEqual(files.map((file) => fs.readFileSync(file, "utf8")), first);
});

test("установка для одного CLI убирает старое везде, но новое добавляет только ему; чужой сервер chrome остаётся", (t) => {
  const machine = machineWithOldSetup(t);
  const foreign = { command: "npx", args: ["chrome-devtools-mcp@latest"] };
  fs.writeFileSync(machine.antigravity, JSON.stringify({ mcpServers: { chrome: foreign } }));

  machine.setup("--codex");

  assert.deepEqual(readJson(machine.antigravity).mcpServers, { chrome: foreign });
  assert.deepEqual(Object.keys(readJson(machine.opencode).mcp), ["rea"]);
  assert.ok(fs.readFileSync(machine.codex, "utf8").includes("[mcp_servers.browse]"));
});

test("основной браузер спрашивают один раз, а при его смене прежний отключается от агентов", (t) => {
  const machine = machineWithOldSetup(t);
  const userJs = () => fs.readFileSync(machine.userJs, "utf8");
  const original = userJs();
  const promptIsOff = 'user_pref("remote.experimental.dynamicstart.prompt.enabled", false);';

  assert.match(machine.setup("--codex"), /ACTION: ask the user which browser is their main one/);
  assert.equal(userJs(), original);

  machine.setup("--codex", "--browser=zen");
  assert.ok(userJs().includes(promptIsOff));
  assert.match(machine.setup("--codex"), /main browser: Zen/);

  assert.match(machine.setup("--codex", "--browser=chrome"), /main browser: Chrome/);
  assert.ok(userJs().startsWith(original) && !userJs().includes(promptIsOff));
  assert.match(machine.setup("--codex"), /main browser: Chrome/);

  machine.setup("--codex", "--browser=zen");
  assert.ok(userJs().includes(promptIsOff));
  assert.match(fs.readFileSync(machine.file("unpaired.log"), "utf8"), /0b9f3c1e\n$/);
});

test("config.toml, который пересохранили с Windows-переносами и массивом на несколько строк, остаётся корректным", (t) => {
  const machine = machineWithOldSetup(t);
  const read = () => fs.readFileSync(machine.codex, "utf8");
  machine.setup("--codex", "--browser=zen");
  const installed = read();

  fs.writeFileSync(machine.codex, installed.replace(/^args = \["(.*browse-mcp.mjs)"\]$/m, 'args = [\n  "$1",\n]').replaceAll("\n", "\r\n"));
  machine.setup("--codex");

  assert.equal(read(), installed);
});
