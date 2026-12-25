// Удалённое управление обычным Zen: включается на время работы агента, без перезапуска и без navigator.webdriver.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const HOME = os.homedir();
const IS_WIN = process.platform === "win32";
const IS_MAC = process.platform === "darwin";

const FLATPAK_ID = "app.zen_browser.zen";
const TURN_ON_TIMEOUT_MS = 45_000;
// Управление выключается, когда у агента не осталось вкладок или он давно ничего не делал.
const NO_TABS_MS = Number(process.env.ZEN_NO_TABS_MS ?? 60_000);
const ABANDONED_MS = Number(process.env.ZEN_ABANDONED_MS ?? 30 * 60_000);

const PREFS_START = "// agent-config: начало";
const PREFS_END = "// agent-config: конец";
const PREFS = {
  // Удалённое управление, которое включается на ходу, и без окна «Разрешить?» на каждое подключение.
  "remote.experimental.dynamicstart.enabled": true,
  "remote.experimental.dynamicstart.prompt.enabled": false,
  // С Firefox 163 агент по умолчанию заперт в отдельном контейнере без куки пользователя.
  "remote.experimental.dynamicstart.containerisolation.enabled": false,
  // Канал, через который управление включается снаружи; порт открывается на доли секунды.
  "devtools.debugger.remote-enabled": true,
  "devtools.debugger.prompt-connection": false,
  "devtools.chrome.enabled": true,
};

/** Установленный Zen и его основной профиль. ZEN_PROFILE_DIR выбирает другой профиль, ZEN_EXE — другой Zen. */
export function findZen() {
  const candidates = IS_WIN
    ? [process.env.ProgramFiles, process.env.ProgramW6432, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")]
        .filter(Boolean)
        .map((dir) => path.join(dir, "Zen Browser", "zen.exe"))
    : IS_MAC
      ? ["/Applications", path.join(HOME, "Applications")].flatMap((dir) =>
          ["Zen.app", "Zen Browser.app"].map((app) => path.join(dir, app, "Contents", "MacOS", "zen")),
        )
      : [...process.env.PATH.split(path.delimiter), path.join(HOME, ".local", "bin"), "/var/lib/flatpak/exports/bin", path.join(HOME, ".local", "share", "flatpak", "exports", "bin")].flatMap(
          (dir) => ["zen-browser", "zen", FLATPAK_ID].map((name) => path.join(dir, name)),
        );
  const exe = [process.env.ZEN_EXE, ...candidates].find((file) => file && fs.existsSync(file));
  if (!exe) return null;

  if (process.env.ZEN_PROFILE_DIR) {
    return { exe, profile: process.env.ZEN_PROFILE_DIR, args: ["-profile", process.env.ZEN_PROFILE_DIR] };
  }

  const roots = IS_WIN
    ? [path.join(process.env.APPDATA, "zen")]
    : IS_MAC
      ? [path.join(HOME, "Library", "Application Support", "zen")]
      : exe.endsWith(FLATPAK_ID)
        ? [".zen", "config/zen", "zen"].map((dir) => path.join(HOME, ".var", "app", FLATPAK_ID, dir))
        : [path.join(HOME, ".zen"), path.join(process.env.XDG_CONFIG_HOME ?? path.join(HOME, ".config"), "zen")];
  for (const root of roots) {
    const ini = path.join(root, "profiles.ini");
    if (!fs.existsSync(ini)) continue;
    const sections = fs
      .readFileSync(ini, "utf8")
      .split(/^\[/m)
      .map((text) => ({ name: text.split("]")[0], ...Object.fromEntries([...text.matchAll(/^(\w+)=(.*?)\r?$/gm)].map((m) => [m[1], m[2]])) }));
    const relative =
      sections.find((s) => s.name.startsWith("Install") && s.Default)?.Default ??
      sections.find((s) => s.name.startsWith("Profile") && s.Default === "1")?.Path;
    if (relative) return { exe, profile: path.resolve(root, relative), args: [] };
  }
  return null;
}

/**
 * Дописывает настройки в user.js, не трогая чужие строки. Возвращает true, если файл изменился.
 * С `enabled: false` возвращает обычные значения: просто убрать строки мало, Zen уже запомнил их в prefs.js.
 */
export function writePrefs(profile, { enabled = true } = {}) {
  const file = path.join(profile, "user.js");
  const before = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
  const lines = Object.entries(PREFS).map(([name, value]) => `user_pref("${name}", ${enabled ? value : !value});`);
  const block = [PREFS_START, ...lines, PREFS_END].join("\n");
  const own = new RegExp(`${PREFS_START}[\\s\\S]*?${PREFS_END}`);
  if (!enabled && !own.test(before)) return false;
  const after = own.test(before) ? before.replace(own, block) : `${before && before.trimEnd() + "\n\n"}${block}\n`;
  if (after === before) return false;
  const backup = `${file}.before-agent-config`;
  if (before && !fs.existsSync(backup)) fs.copyFileSync(file, backup);
  fs.writeFileSync(file, after, "utf8");
  return true;
}

export function isRunning({ exe, profile }) {
  if (IS_MAC) return spawnSync("pgrep", ["-f", exe], { stdio: "ignore" }).status === 0;
  if (!IS_WIN) {
    // Запущенный Zen держит блокировку этого файла. Ссылка lock рядом не годится: она остаётся и после сбоя.
    const lock = fs.statSync(path.join(profile, ".parentlock"), { throwIfNoEntry: false });
    return Boolean(lock) && fs.readFileSync("/proc/locks", "utf8").includes(`:${lock.ino} `);
  }
  try {
    // Запущенный Zen держит файл открытым монопольно.
    fs.closeSync(fs.openSync(path.join(profile, "parent.lock"), "r+"));
    return false;
  } catch (error) {
    return error.code !== "ENOENT";
  }
}

/** Zen переносит настройки из user.js в prefs.js при запуске: пока их там нет, управление не включить. */
export function prefsApplied({ profile }) {
  const file = path.join(profile, "prefs.js");
  return fs.existsSync(file) && Object.entries(PREFS).every(([name, value]) => fs.readFileSync(file, "utf8").includes(`user_pref("${name}", ${value});`));
}

export async function isOn({ profile }) {
  try {
    const { ws_host: host, ws_port: port } = JSON.parse(fs.readFileSync(path.join(profile, "WebDriverBiDiServer.json"), "utf8"));
    (await connect(port, host)).destroy();
    return true;
  } catch {
    return false;
  }
}

/** Включает управление, при необходимости запуская Zen. */
export async function turnOn(zen) {
  if (await isOn(zen)) return;
  if (isRunning(zen) && !prefsApplied(zen)) {
    throw new Error("Zen was started before the agent settings were installed. Ask the user to restart Zen once.");
  }

  // На macOS Zen, получив команду, выходит на передний план. Потом вернём туда программу, в которой работает пользователь.
  const frontAppScript = 'ObjC.import("AppKit"); $.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier.js';
  const frontApp = IS_MAC && spawnSync("osascript", ["-l", "JavaScript", "-e", frontAppScript], { encoding: "utf8" }).stdout.trim();

  const port = await freePort();
  const launcher = spawn(zen.exe, [...zen.args, "--start-debugger-server", String(port)], { detached: true, stdio: "ignore" });
  await once(launcher, "spawn");
  launcher.unref();

  let problem = "Zen did not open its control channel";
  try {
    for (const deadline = Date.now() + TURN_ON_TIMEOUT_MS; Date.now() < deadline; await sleep(100)) {
      // Управление могла включить соседняя сессия агента.
      if (await isOn(zen)) return;
      try {
        await evaluateInZen(port, `(${startControl})(${NO_TABS_MS}, ${ABANDONED_MS})`);
      } catch (error) {
        if (error.code !== "ECONNREFUSED") problem = error.message;
      }
    }
    throw new Error(`Couldn't turn on remote control in Zen: ${problem}`);
  } finally {
    closeDebugPort(port);
    if (frontApp) spawnSync("open", ["-b", frontApp]);
  }
}

/** Закрывает отладочный порт. Zen может открыть его и позже, чем управление включила соседняя сессия, поэтому ждём. */
async function closeDebugPort(port) {
  let wasOpen = false;
  for (const deadline = Date.now() + 60_000; Date.now() < deadline; await sleep(200)) {
    // Вместе с портом Zen закрывает и это соединение, поэтому ошибка здесь ожидаема.
    const error = await evaluateInZen(port, `(${stopDebugServer})()`).catch((reason) => reason);
    if (error?.code !== "ECONNREFUSED") wasOpen = true;
    else if (wasOpen) return;
  }
}

/**
 * Выполняется внутри Zen. Включает WebDriver BiDi в режиме «не автоматизация» и сам выключает его, когда агент закончил.
 */
async function startControl(noTabsMs, abandonedMs) {
  const { RemoteAgent } = ChromeUtils.importESModule("chrome://remote/content/components/RemoteAgent.sys.mjs");
  const { TabManager } = ChromeUtils.importESModule("chrome://remote/content/shared/TabManager.sys.mjs");
  const { windowManager } = ChromeUtils.importESModule("chrome://remote/content/shared/WindowManager.sys.mjs");
  const { setInterval, clearInterval } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
  const { HttpServer } = ChromeUtils.importESModule("chrome://remote/content/server/httpd.sys.mjs");

  // Две сессии агента могут включать управление одновременно.
  if (RemoteAgent.running || RemoteAgent.startedForAgent) return;
  RemoteAgent.startedForAgent = true;
  // Zen умеет только порт 9222, который часто занят отладочным Chrome. Берём случайный: browse прочтёт его в профиле.
  const start = HttpServer.prototype._start;
  HttpServer.prototype._start = function (port, host) {
    return start.call(this, -1, host);
  };
  try {
    // Без окна управление не включается: дожидаемся запуска Zen, а на macOS он работает и с закрытыми окнами.
    if (!Services.wm.getMostRecentBrowserWindow()) {
      const { SessionStore } = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionStore.sys.mjs");
      const { BrowserWindowTracker } = ChromeUtils.importESModule("resource:///modules/BrowserWindowTracker.sys.mjs");
      await SessionStore.promiseAllWindowsRestored;
      if (!Services.wm.getMostRecentBrowserWindow()) await BrowserWindowTracker.promiseOpenWindow({});
    }
    await RemoteAgent.startAtRuntime({ isBrowserAutomation: false });
  } catch (error) {
    delete RemoteAgent.startedForAgent;
    throw error;
  } finally {
    HttpServer.prototype._start = start;
  }

  const agentTabs = new Set();
  // Фоновая вкладка агента остаётся видимой для страницы: не тормозит таймеры и не сообщает сайту, что скрыта.
  const keepVisible = (tab) => {
    if (!tab.linkedBrowser.docShellIsActive) tab.linkedBrowser.docShellIsActive = true;
  };
  const track = (owner, method, tabOf) => {
    const original = owner[method];
    owner[method] = async (options) => {
      const result = await original.call(owner, options);
      agentTabs.add(tabOf(result));
      keepVisible(tabOf(result));
      return result;
    };
  };
  track(TabManager, "addTab", (tab) => tab);
  track(windowManager, "openBrowserWindow", (win) => win.gBrowser.selectedTab);

  let lastCommand = Date.now();
  let session = null;
  const timer = setInterval(async () => {
    // Вкладки, открытые страницами агента, тоже его.
    for (const win of Services.wm.getEnumerator("navigator:browser")) {
      for (const tab of win.gBrowser.tabs) if (agentTabs.has(tab.openerTab)) agentTabs.add(tab);
    }
    for (const tab of agentTabs) {
      if (tab.isConnected && !tab.closing) keepVisible(tab);
      else agentTabs.delete(tab);
    }

    const current = RemoteAgent.webDriverBiDi?.session;
    if (current && current !== session) {
      session = current;
      const execute = session.execute;
      session.execute = function (...command) {
        lastCommand = Date.now();
        return execute.apply(this, command);
      };
    }

    const idle = Date.now() - lastCommand;
    if (idle < (agentTabs.size ? abandonedMs : noTabsMs)) return;
    clearInterval(timer);
    delete TabManager.addTab;
    delete windowManager.openBrowserWindow;
    for (const tab of agentTabs) {
      if (!tab.selected) tab.linkedBrowser.docShellIsActive = false;
    }
    await RemoteAgent.webDriverBiDi.stop();
    const stopped = RemoteAgent.stopAtRuntime();
    // Без этого Zen ждёт ответа клиента до 20 секунд и всё это время не даёт включить управление снова.
    for (const connection of Object.values(RemoteAgent.server._connections)) connection.close();
    await stopped;
    delete RemoteAgent.startedForAgent;
  }, 1000);
}

/** Выполняется внутри Zen. Закрывает отладочный порт, открытый флагом --start-debugger-server. */
function stopDebugServer() {
  const { useDistinctSystemPrincipalLoader, releaseDistinctSystemPrincipalLoader } = ChromeUtils.importESModule(
    "resource://devtools/shared/loader/DistinctSystemPrincipalLoader.sys.mjs",
    { global: "shared" },
  );
  const requester = {};
  const { DevToolsServer } = useDistinctSystemPrincipalLoader(requester).require("resource://devtools/server/devtools-server.js");
  DevToolsServer.keepAlive = false;
  DevToolsServer.closeAllSocketListeners();
  releaseDistinctSystemPrincipalLoader(requester);
}

/** Выполняет код в главном процессе Zen по протоколу DevTools: пакеты вида `<длина>:<json>`. */
async function evaluateInZen(port, text) {
  const socket = await connect(port, "127.0.0.1");
  const packets = readPackets(socket);
  const send = (packet) => {
    const body = Buffer.from(JSON.stringify(packet));
    socket.write(Buffer.concat([Buffer.from(`${body.length}:`), body]));
  };
  const receive = async (isExpected) => {
    for (;;) {
      const { value: packet, done } = await packets.next();
      if (done) throw new Error("Zen closed the control channel");
      if (packet.error) throw new Error(packet.message ?? packet.error);
      if (isExpected(packet)) return packet;
    }
  };

  try {
    await receive((p) => p.applicationType);
    send({ to: "root", type: "getProcess", id: 0 });
    const { processDescriptor } = await receive((p) => p.processDescriptor);
    send({ to: processDescriptor.actor, type: "getTarget" });
    const { process: target } = await receive((p) => p.process);
    send({ to: target.consoleActor, type: "evaluateJSAsync", text, mapped: { await: true } });
    const result = await receive((p) => p.type === "evaluationResult");
    if (result.hasException) throw new Error(result.exceptionMessage);
  } finally {
    socket.destroy();
  }
}

async function* readPackets(socket) {
  let buffer = Buffer.alloc(0);
  for await (const chunk of socket) {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(":");
      const end = colon + 1 + Number(buffer.subarray(0, colon));
      if (colon < 0 || buffer.length < end) break;
      yield JSON.parse(buffer.subarray(colon + 1, end));
      buffer = buffer.subarray(end);
    }
  }
}

function connect(port, host) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host, () => resolve(socket));
    socket.setTimeout(10_000, () => socket.destroy(new Error("Zen did not answer in time")));
    socket.once("error", reject);
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}
