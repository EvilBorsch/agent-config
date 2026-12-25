#!/usr/bin/env node
// Сквозная проверка на настоящих Zen и browse, но с временным профилем: node browser/e2e/zen.mjs
// Нужны установленные Zen и browse; другие их копии задаются переменными ZEN_EXE и BROWSE_BIN.
// Рядом с обычным Zen на полминуты откроется отдельное окно; рабочий профиль и настройки browse не затрагиваются.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { startAgent, startSite, step } from "./harness.mjs";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "browse-zen-e2e-"));
Object.assign(process.env, {
  ZEN_PROFILE_DIR: path.join(TMP, "profile"),
  ZEN_NO_TABS_MS: "4000",
  OPENCODE_BROWSER_HOME: path.join(TMP, "browse"),
  OPENCODE_BROWSER_PORT: "19779",
  OPENCODE_BROWSER_AUTO_UPDATE: "off",
});
const { findZen, isOn, writePrefs } = await import("../zen.mjs");
const zen = findZen();
const BROWSE = process.env.BROWSE_BIN ?? path.join(os.homedir(), ".local", "bin", process.platform === "win32" ? "browse.exe" : "browse");

const { base, visits, reports, stop: stopSite } = await startSite();
const waitUntilOff = async () => {
  for (const started = Date.now(); Date.now() - started < 15_000; await sleep(200)) if (!(await isOn(zen))) return Date.now() - started;
  assert.fail("управление не выключилось");
};
const MCP_SERVER = fileURLToPath(new URL("../browse-mcp.mjs", import.meta.url));
const agents = [startAgent(MCP_SERVER), startAgent(MCP_SERVER)];
let tabs;
try {
  await step("пользователь открыл Zen как обычно и вошёл на сайт; управление выключено", async () => {
    fs.mkdirSync(zen.profile, { recursive: true });
    fs.writeFileSync(path.join(zen.profile, "user.js"), `user_pref("zen.welcome-screen.seen", true);\nuser_pref("browser.aboutwelcome.enabled", false);\n`);
    writePrefs(zen.profile);
    spawnSync(BROWSE, ["set", "browser", "zen"], { windowsHide: true });
    spawn(zen.exe, [...zen.args, `${base}/login`], { detached: true, stdio: "ignore" }).unref();
    for (const started = Date.now(); !visits.some((v) => v.url === "/login"); await sleep(100)) assert.ok(Date.now() - started < 30_000, "Zen не открылся");
    await sleep(1500);
    assert.equal(await isOn(zen), false);
  });

  await step("в другом браузере агент не работает: вызов отклонён, управление Zen не включилось", async () => {
    await assert.rejects(agents[0].call("tabs", { action: "new", url: `${base}/chrome`, browser: "chrome" }), /only in the user's main browser/);
    assert.equal(await isOn(zen), false);
  });

  await step("два агента одновременно работают в этом же Zen под логином пользователя", async () => {
    tabs = await Promise.all([agents[0].open(`${base}/a`), agents[1].open(`${base}/b`)]);
    assert.notEqual(tabs[0], tabs[1]);
    for (const url of ["/a", "/b"]) {
      assert.match(visits.find((v) => v.url === url).cookie, /session=user-login/);
      assert.deepEqual(reports[url], { webdriver: false, visibility: "visible", animated: true, mousedown: true, click: true, keydown: true });
    }
    return JSON.stringify(reports);
  });

  await step("ссылка открыла новую вкладку: агент работает в ней, хотя исходную закрыл", async () => {
    await agents[0].call("execute", {
      tab: tabs[0],
      code: `await page.click("#link");
        const isPopup = (p) => p.url().endsWith("/popup");
        while (!context.pages().some(isPopup)) await page.waitForTimeout(100);
        const popup = context.pages().find(isPopup);
        await page.waitForTimeout(2000);
        await popup.click("#b");`,
    });
    await agents[0].call("tabs", { action: "close", tab: tabs[0] });
    await agents[1].call("tabs", { action: "close", tab: tabs[1] });
    await sleep(6000);
    assert.equal(await isOn(zen), true);
    const { visibility, animated, click } = reports["/popup"];
    assert.deepEqual({ visibility, animated, click }, { visibility: "visible", animated: true, click: true });
  });

  await step("вкладки закрыты: управление выключилось само", async () => {
    const { tabs: left } = JSON.parse(await agents[0].call("tabs", { action: "list" }));
    await agents[0].call("tabs", { action: "close", tabs: left.map(({ tab }) => tab) });
    return `через ${await waitUntilOff()} мс`;
  });

  await step("следующий вызов снова включает управление", async () => {
    await agents[0].open(`${base}/again`);
    assert.equal(reports["/again"].click, true);
  });
} finally {
  for (const agent of agents) agent.stop();
  spawnSync(BROWSE, ["disconnect"], { windowsHide: true });
  const token = fs.readFileSync(path.join(process.env.OPENCODE_BROWSER_HOME, "relay-token"), "utf8").trim();
  await fetch(`http://127.0.0.1:${process.env.OPENCODE_BROWSER_PORT}/shutdown`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: "{}" });
  stopSite();
  console.log(`Окно Zen с временным профилем можно закрыть. Файлы проверки: ${TMP}`);
}
