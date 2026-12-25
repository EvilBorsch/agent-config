#!/usr/bin/env node
// MCP-сервер `browse` для агентов: включает управление Zen перед вызовом, которому оно нужно, остальное передаёт как есть.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { findZen, isOn, turnOn } from "./zen.mjs";

const exeName = process.platform === "win32" ? "browse.exe" : "browse";
const installed = path.join(process.env.XDG_BIN_HOME ?? path.join(os.homedir(), ".local", "bin"), exeName);
const BROWSE = process.env.BROWSE_BIN ?? (fs.existsSync(installed) ? installed : exeName);

const zen = findZen();
const browse = spawn(BROWSE, ["mcp", ...process.argv.slice(2)], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
browse.on("error", (error) => {
  console.error(`browse-mcp: can't run ${BROWSE}: ${error.message}`);
  process.exit(1);
});
browse.on("exit", (code) => process.exit(code ?? 1));
createInterface({ input: browse.stdout }).on("line", (line) => process.stdout.write(`${line}\n`));

/** Вызов с `tab` идёт в уже открытую вкладку, без `tab` откроет новую: в названном браузере или в выбранном по умолчанию. */
function needsZen({ method, params }) {
  if (!zen || method !== "tools/call") return false;
  const { tab, browser } = params.arguments ?? {};
  if (tab !== undefined) return false;
  if (browser) return /zen/i.test(browser);
  const preferred = spawnSync(BROWSE, ["set", "browser"], { encoding: "utf8", windowsHide: true }).stdout ?? "";
  return /zen|not set/i.test(preferred);
}

let zenKnown = false;

async function prepareZen() {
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

for await (const line of createInterface({ input: process.stdin })) {
  const message = line.trim() ? JSON.parse(line) : {};
  if (needsZen(message)) {
    try {
      await prepareZen();
    } catch (error) {
      const text = `${error.message}\nTo work in Chrome instead, pass browser: "chrome".`;
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { isError: true, content: [{ type: "text", text }] } })}\n`);
      continue;
    }
  }
  browse.stdin.write(`${line}\n`);
}
browse.stdin.end();
