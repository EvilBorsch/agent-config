#!/usr/bin/env node
// Проверка установленной настройки на этой машине: node browser/e2e/installed.mjs
// Два агента откроют в основном браузере фоновые вкладки с локальной страницей, поработают в них и закроют.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { startAgent, startSite, step } from "./harness.mjs";

const MCP_SERVER = path.join(os.homedir(), ".local", "share", "agent-config", "browser", "browse-mcp.mjs");
const site = await startSite();
const agents = [startAgent(MCP_SERVER), startAgent(MCP_SERVER)];
try {
  await step("агент видит один подключённый браузер", async () => {
    const { connected, extension } = JSON.parse(await agents[0].call("status", {}));
    assert.equal(connected, true, extension.nextStep);
    const names = extension.browsers.filter((browser) => browser.connected).map((browser) => browser.name);
    assert.equal(names.length, 1);
    return names[0];
  });

  await step("два агента одновременно работают в фоновых вкладках, сайт не видит автоматизации", async () => {
    const tabs = await Promise.all([agents[0].open(`${site.base}/a`), agents[1].open(`${site.base}/b`)]);
    await Promise.all(tabs.map((tab, i) => agents[i].call("tabs", { action: "close", tab })));
    for (const page of ["/a", "/b"]) {
      const { webdriver, mousedown, click, keydown } = site.reports[page];
      assert.deepEqual({ webdriver, mousedown, click, keydown }, { webdriver: false, mousedown: true, click: true, keydown: true });
    }
    return JSON.stringify(site.reports);
  });
} finally {
  for (const agent of agents) agent.stop();
  site.stop();
}
