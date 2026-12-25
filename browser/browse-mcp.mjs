#!/usr/bin/env node
// MCP-сервер `browse` для агентов: перед вызовом готовит основной браузер пользователя, остальное передаёт как есть.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { BROWSE_EXTENSION, findChrome, findProfileWith, isChromeRunning } from "./chrome.mjs";
import { findZen, isOn, turnOn } from "./zen.mjs";

const exeName = process.platform === "win32" ? "browse.exe" : "browse";
const installed = path.join(process.env.XDG_BIN_HOME ?? path.join(os.homedir(), ".local", "bin"), exeName);
const BROWSE = process.env.BROWSE_BIN ?? (fs.existsSync(installed) ? installed : exeName);
// Основной браузер пользователя: сюда его записывает установщик.
const MAIN_BROWSER = path.join(os.homedir(), ".local", "share", "agent-config", "browser", "main-browser");
const CHROME_START_MS = 20_000;
const CHOOSE_BROWSER = "run the agent-config installer with --browser=zen or --browser=chrome";

const browse = spawn(BROWSE, ["mcp", ...process.argv.slice(2)], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
browse.on("error", (error) => {
  console.error(`browse-mcp: can't run ${BROWSE}: ${error.message}`);
  process.exit(1);
});
browse.on("exit", (code) => process.exit(code ?? 1));

/** Сообщения MCP разделяет только `\n`, а readline режет строки ещё и по U+2028, который встречается в тексте страниц. */
async function* readLines(stream) {
  let rest = "";
  for await (const chunk of stream.setEncoding("utf8")) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    yield* lines;
  }
}

/**
 * Готовит основной браузер пользователя к вызову, который откроет в нём вкладку; в другом браузере агент не работает.
 * Вызову `status` браузер тоже нужен: пока управление выключено, browse советует в нём перезапустить Zen.
 */
async function prepareBrowser({ name, arguments: { tab, browser, action } = {} }) {
  if (tab != null || (name === "tabs" && action !== "new")) return;
  const main = process.env.MAIN_BROWSER ?? (fs.existsSync(MAIN_BROWSER) && fs.readFileSync(MAIN_BROWSER, "utf8"));
  if (!main) throw new Error(`The user's main browser is not chosen yet. Ask which one it is and ${CHOOSE_BROWSER}.`);
  if (browser && /zen/i.test(browser) !== (main === "zen")) {
    throw new Error(`Agents work only in the user's main browser: call again without "browser". To switch, the user can ${CHOOSE_BROWSER}.`);
  }
  await (main === "zen" ? prepareZen() : prepareChrome());
}

/** Закрытый Chrome запускает и ждёт, пока его расширение подключится к browse. */
async function prepareChrome() {
  const chrome = findChrome();
  if (!chrome || isChromeRunning(chrome)) return;
  // Без профиля Chrome мог бы показать меню выбора профиля.
  const profile = findProfileWith(chrome, BROWSE_EXTENSION);
  const launcher = spawn(chrome.exe, profile ? [`--profile-directory=${profile}`] : [], { detached: true, stdio: "ignore" });
  await once(launcher, "spawn");
  launcher.unref();
  for (const deadline = Date.now() + CHROME_START_MS; Date.now() < deadline; await sleep(300)) {
    const { stdout } = spawnSync(BROWSE, ["status", "--json"], { encoding: "utf8", windowsHide: true });
    if (JSON.parse(stdout).extension.connected) return;
  }
}

let zen = null;
let zenKnown = false;

async function prepareZen() {
  zen ??= findZen();
  if (!zen) return;
  if (zenKnown && (await isOn(zen))) return;
  await turnOn(zen);
  // Запоминает профиль в browse: дальше его relay сам подключается к Zen, как только управление включено.
  let problem;
  for (let attempt = 0; attempt < 10; attempt++) {
    const connect = spawn(BROWSE, ["firefox", "--app", zen.exe, "--profile", zen.profile], { windowsHide: true });
    let output = "";
    connect.stdout.on("data", (chunk) => (output += chunk));
    connect.stderr.on("data", (chunk) => (output += chunk));
    // Именно exit: вывод наследует фоновый relay, и события close можно не дождаться.
    const [code] = await once(connect, "exit");
    zenKnown = code === 0;
    if (zenKnown) return;
    // Relay отказывает, пока к тому же Zen подключается соседняя сессия агента.
    problem = output.trim();
    await sleep(300);
  }
  throw new Error(problem);
}

// Ответы передаются целыми строками, чтобы сообщение об ошибке не попало в середину чужого ответа.
(async () => {
  for await (const line of readLines(browse.stdout)) process.stdout.write(`${line}\n`);
})();

for await (const line of readLines(process.stdin)) {
  const message = JSON.parse(line);
  if (message.method === "tools/call") {
    try {
      await prepareBrowser(message.params);
    } catch (error) {
      if (message.params.name !== "status") {
        const result = { isError: true, content: [{ type: "text", text: error.message }] };
        process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result })}\n`);
        continue;
      }
    }
  }
  browse.stdin.write(`${line}\n`);
}
browse.stdin.end();
