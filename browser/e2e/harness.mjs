// Общее для сквозных проверок: тестовый сайт и сессия агента.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import { createInterface } from "node:readline";

/** Сайт, страницы которого сами сообщают, каким видят браузер и какие события получили. */
export async function startSite() {
  const visits = [];
  const reports = {};
  const server = http.createServer((request, response) => {
    if (request.url === "/favicon.ico") return response.writeHead(404).end();
    if (request.url.startsWith("/report?")) {
      const { page, ...report } = JSON.parse(decodeURIComponent(request.url.slice("/report?".length)));
      reports[page] = report;
      return response.writeHead(204).end();
    }
    visits.push({ url: request.url, cookie: request.headers.cookie });
    const headers = { "content-type": "text/html" };
    if (request.url === "/login") headers["set-cookie"] = "session=user-login; Path=/";
    response.writeHead(200, headers).end(`<title>${request.url}</title><button id="b">ok</button><input id="i"><a id="link" href="/popup" target="_blank">link</a><script>
      const trusted = {}; let frames = 0;
      (function frame() { frames++; requestAnimationFrame(frame); })();
      for (const type of ["mousedown", "click", "keydown"]) addEventListener(type, (event) => {
        trusted[type] = event.isTrusted;
        const report = { page: location.pathname, webdriver: navigator.webdriver, visibility: document.visibilityState, animated: frames > 5, ...trusted };
        fetch("/report?" + encodeURIComponent(JSON.stringify(report)));
      }, true);
    </script>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${server.address().port}`,
    visits,
    reports,
    stop() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** Сессия агента: тот же процесс и тот же протокол, которыми пользуются CLI. */
export function startAgent(script) {
  const server = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map();
  createInterface({ input: server.stdout }).on("line", (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message.result);
  });
  let id = 0;
  const request = (method, params) =>
    new Promise((resolve) => {
      waiting.set(++id, resolve);
      server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "e2e" } });
  const call = async (name, args) => {
    const { content, isError } = await request("tools/call", { name, arguments: args });
    const text = content.map((part) => part.text ?? "").join("\n");
    assert.ok(!isError, text);
    return text;
  };
  return {
    call,
    /** Открывает страницу и работает с ней как пользователь; возвращает номер вкладки. */
    async open(url) {
      const text = await call("execute", { code: `await page.goto("${url}"); await page.click("#b"); await page.type("#i", "hi"); return await page.title();` });
      return Number(text.match(/tab:\s*(\d+)/)[1]);
    },
    stop: () => server.stdin.end(),
  };
}

export async function step(name, run) {
  const started = Date.now();
  const details = await run();
  console.log(`✓ ${name} (${Date.now() - started} мс)${details ? `\n    ${details}` : ""}`);
}
