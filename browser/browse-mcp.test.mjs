// node --test browser/
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SERVER = fileURLToPath(new URL("browse-mcp.mjs", import.meta.url));

/** Вместо browse запускается node: аргумент `mcp` или `firefox` становится именем скрипта из рабочей папки. */
const BROWSE_COMMANDS = {
  mcp: `
    let input = "";
    process.stdin.on("data", (chunk) => {
      const lines = (input + chunk).split("\\n");
      input = lines.pop();
      for (const { id, params } of lines.map((line) => JSON.parse(line))) {
        const { name, arguments: args } = params;
        const text = name === "status" ? '{"connected":false,"pairingState":"not-seen"}' : "tab: " + (args.tab ?? 7) + "\\n" + (args.code ?? args.url);
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text }] } }) + "\\n");
      }
    });
    process.stdin.on("end", () => process.exit(0));`,
  // Chrome открыт; его расширение подключается не сразу.
  status: `
    const fs = require("node:fs");
    fs.appendFileSync("status.log", "x");
    console.log(JSON.stringify({ extension: { connected: fs.readFileSync("status.log", "utf8").length > 1 } }));`,
  // Первую попытку настоящий relay отклоняет, если к этому же Zen как раз подключается соседняя сессия.
  firefox: `
    const fs = require("node:fs");
    fs.appendFileSync("connects.log", process.argv.slice(2).join(" ") + "\\n");
    if (fs.readFileSync("connects.log", "utf8").split("\\n").length > 2) return console.log("✓ Connected Zen to browse as \`zen\`. Ask your agent to open a page.");
    console.error("! Couldn't connect Zen: browse is already connecting to ws://127.0.0.1:52311/session; try again in a moment");
    process.exitCode = 1;`,
};

async function startSession(t, mainBrowser = "zen") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "browse-mcp-"));
  const profile = path.join(dir, "profile");
  const exe = path.join(dir, "zen");
  fs.mkdirSync(profile);
  fs.writeFileSync(exe, "недокачанное обновление");
  for (const [name, code] of Object.entries(BROWSE_COMMANDS)) fs.writeFileSync(path.join(dir, `${name}.js`), code);

  const server = spawn(process.execPath, [SERVER], {
    cwd: dir,
    env: {
      ...process.env,
      HOME: dir,
      USERPROFILE: dir,
      LOCALAPPDATA: dir,
      BROWSE_BIN: process.execPath,
      ZEN_EXE: exe,
      ZEN_PROFILE_DIR: profile,
      CHROME_EXE: process.execPath,
      MAIN_BROWSER: mainBrowser,
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(async () => {
    server.stdin.end();
    await once(server, "exit");
    fs.rmSync(dir, { recursive: true, force: true });
  });

  let output = "";
  const waiting = new Map();
  server.stdout.setEncoding("utf8").on("data", (chunk) => {
    const lines = (output + chunk).split("\n");
    output = lines.pop();
    for (const { id, result } of lines.map((line) => JSON.parse(line))) waiting.get(id)(result);
  });
  let id = 0;
  return {
    profile,
    exe,
    statusChecks: () => fs.readFileSync(path.join(dir, "status.log"), "utf8").length,
    connects: () => fs.readFileSync(path.join(dir, "connects.log"), "utf8").trim().split("\n"),
    async call(name, args = {}) {
      const { content, isError = false } = await new Promise((resolve) => {
        waiting.set(++id, resolve);
        server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })}\n`);
      });
      return { text: content[0].text, isError };
    },
  };
}

test("Zen не запускается: агент узнаёт причину, а открытые вкладки и status продолжают работать", async (t) => {
  const session = await startSession(t);

  const refused = await session.call("execute", { code: 'await page.goto("https://github.com")' });
  assert.ok(refused.isError);
  assert.match(refused.text, /spawn .*zen E[A-Z]+/);

  assert.deepEqual(await session.call("execute", { tab: 3, code: "return await page.title()" }), { text: "tab: 3\nreturn await page.title()", isError: false });
  assert.deepEqual(await session.call("status"), { text: '{"connected":false,"pairingState":"not-seen"}', isError: false });
});

test("агент работает только в основном браузере: в другом вкладку не открыть, и Zen ради Chrome не включается", async (t) => {
  // Zen здесь не запускается, поэтому любая попытка включить его закончилась бы ошибкой.
  const session = await startSession(t, "chrome");

  assert.deepEqual(await session.call("tabs", { action: "new", url: "https://github.com" }), { text: "tab: 7\nhttps://github.com", isError: false });
  assert.deepEqual(await session.call("tabs", { action: "new", url: "https://github.com", browser: "chrome" }), { text: "tab: 7\nhttps://github.com", isError: false });

  const refused = await session.call("tabs", { action: "new", url: "https://github.com", browser: "zen" });
  assert.ok(refused.isError);
  assert.match(refused.text, /only in the user's main browser.*--browser=zen/);
  // Chrome был закрыт: перед каждым вызовом его запускали и ждали подключения.
  assert.equal(session.statusChecks(), 3);
});

test("управление Zen уже включено: профиль подключается к browse один раз, хотя сначала relay был занят", async (t) => {
  const session = await startSession(t);
  const zen = net.createServer((socket) => socket.on("error", () => {})).listen(0, "127.0.0.1");
  await once(zen, "listening");
  t.after(() => zen.close());
  fs.writeFileSync(path.join(session.profile, "WebDriverBiDiServer.json"), JSON.stringify({ ws_host: "127.0.0.1", ws_port: zen.address().port }));

  for (const url of ["https://github.com", "https://example.com"]) {
    assert.deepEqual(await session.call("tabs", { action: "new", url }), { text: `tab: 7\n${url}`, isError: false });
  }

  assert.deepEqual(session.connects(), Array(2).fill(`--app ${session.exe} --profile ${session.profile}`));
});

test("текст страниц с разделителями строк Юникода доходит до агента и обратно без изменений", async (t) => {
  const session = await startSession(t);
  const code = 'await page.type("#comment", "первая\u2028вторая\u2029третья\rчетвёртая")';

  assert.deepEqual(await session.call("execute", { tab: 3, code }), { text: `tab: 3\n${code}`, isError: false });
});
