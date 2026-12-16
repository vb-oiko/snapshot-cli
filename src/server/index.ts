import http from "node:http";
import { chromium } from "playwright";
import type { Browser, BrowserServer, Page } from "playwright";
import { resolveCdpUrl } from "../chrome";
import { loadConfig } from "../config";
import { ensureDirs } from "../paths";
import { pruneArtifacts } from "../prune";
import { removeSession, writeSession } from "../session-state";
import type { ConsoleBuffer, ConsoleMessage } from "../types";
import { type HandlerResult, createHandler } from "./handler";

let browserServer: Pick<BrowserServer, "wsEndpoint" | "close">;
let browser: Browser;
let page: Page;
const startedAt = new Date().toISOString();

// MacBook Air 15" M4 logical resolution. Applied to the window, not emulated
// as a viewport: emulating a viewport larger than the window adds compositing
// work, and the page then follows the window when the user resizes it.
const WINDOW_WIDTH = 1710;
const WINDOW_HEIGHT = 1080;

// Without an explicit ANGLE backend, Playwright's Chromium falls back to
// SwiftShader on macOS: the GPU process renders on the CPU (700%+ on an M4)
// and typing into the visible window lags.
const GPU_ARGS = process.platform === "darwin" ? ["--use-angle=metal"] : [];
const config = loadConfig();
const cdpUrl = resolveCdpUrl(process.env, config);

const consoleBuffer: ConsoleBuffer = {
  messages: [],
  _truncated: false,
  _droppedCount: 0,
};

function attachConsoleListener(): void {
  page.on("console", (msg) => {
    const entry: ConsoleMessage = {
      level: msg.type(),
      text: msg.text(),
      timestamp: new Date().toISOString(),
      url: page.url(),
      lineNumber: msg.location().lineNumber,
    };
    if (consoleBuffer.messages.length >= config.consoleBufferSize) {
      consoleBuffer.messages.shift();
      consoleBuffer._truncated = true;
      consoleBuffer._droppedCount += 1;
    }
    consoleBuffer.messages.push(entry);
  });
}

// biome-ignore lint/style/useConst: assigned after server is created (circular ref with getPort)
let app: HandlerResult;

const server = http.createServer((req, res) => {
  app.handleRequest(req, res).catch((err) => {
    const json = JSON.stringify({ ok: false, error: (err as Error).message });
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(json);
  });
});

app = createHandler({
  get page(): Page {
    return page;
  },
  get browserServer(): Pick<BrowserServer, "wsEndpoint"> {
    return browserServer;
  },
  getPort: () => (server.address() as { port: number }).port,
  consoleBuffer,
  config,
  startedAt,
  onShutdown: () => {
    shutdown();
  },
});

async function shutdown(): Promise<void> {
  app.stopRecording();
  if (cdpUrl) {
    // Attached to the user's Chrome: close only the tab psnap opened and leave
    // the browser running.
    try {
      await page.close();
    } catch {}
  } else {
    try {
      await browser.close();
    } catch {}
    try {
      await browserServer.close();
    } catch {}
  }
  removeSession();
  try {
    pruneArtifacts(loadConfig());
  } catch {}
  process.exit(0);
}

async function main(): Promise<void> {
  ensureDirs();
  if (cdpUrl) {
    browser = await chromium.connectOverCDP(cdpUrl);
    browserServer = { wsEndpoint: () => cdpUrl, close: async () => {} };
    // The default context is the user's real profile, with its logins.
    const context = browser.contexts()[0] ?? (await browser.newContext());
    page = await context.newPage();
  } else {
    browserServer = await chromium.launchServer({
      headless: false,
      args: [`--window-size=${WINDOW_WIDTH},${WINDOW_HEIGHT}`, ...GPU_ARGS],
    });
    browser = await chromium.connect(browserServer.wsEndpoint());
    const context = await browser.newContext({ viewport: null });
    page = await context.newPage();
  }
  await page.goto("about:blank");

  attachConsoleListener();
  page.on("framenavigated", () => {
    attachConsoleListener();
  });

  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address() as { port: number };
    writeSession({ pid: process.pid, port, startedAt });
    process.stderr.write(`[psnap-server] pid=${process.pid} port=${port}\n`);
  });

  process.on("SIGTERM", () => {
    shutdown();
  });
}

main().catch((err) => {
  process.stderr.write(`[psnap-server] fatal: ${(err as Error).message}\n`);
  process.exit(1);
});
