import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { _electron as electron } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const appIndex = args.indexOf("--app");
const appPath = appIndex >= 0 ? args[appIndex + 1] : process.env.WENJI_APP_PATH;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "wenji-app-smoke-"));
const env = { ...process.env, JOB_AGENT_HOME: home };

if (!appPath) {
  // Dev smoke must not accidentally exercise the packaged runtime or inherit a
  // packaged app's browsers directory.
  delete env.JOB_AGENT_APP_ROOT;
  delete env.JOB_AGENT_PACKAGED;
  const inheritedBrowsers = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (inheritedBrowsers) {
    const resolvedBrowsers = path.resolve(inheritedBrowsers);
    if (
      path.basename(resolvedBrowsers) === "browsers" &&
      path.basename(path.dirname(resolvedBrowsers)) === "resources"
    ) {
      delete env.PLAYWRIGHT_BROWSERS_PATH;
    }
  }
}

let electronApp;
try {
  electronApp = await electron.launch(
    appPath
      ? { executablePath: appPath, env }
      : { args: [path.join(root, "dist", "electron", "main.js")], env },
  );
  const page = await electronApp.firstWindow();
  await page.waitForLoadState("domcontentloaded");
  await page.waitForFunction(
    () => !document.querySelector("#app")?.classList.contains("app-loading"),
    undefined,
    { timeout: 15000 },
  );
  const url = new URL(page.url());
  if (url.hostname !== "127.0.0.1") throw new Error(`Unexpected window URL: ${page.url()}`);
  const title = await page.title();
  if (!title.includes("Wenji Jobs")) throw new Error(`Unexpected title: ${title}`);
  const overview = await page.evaluate(async () => {
    const res = await fetch("/api/overview");
    return { status: res.status, json: await res.json() };
  });
  if (overview.status !== 200) throw new Error(`/api/overview returned ${overview.status}`);
  const prefs = await electronApp.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const preferences = window?.webContents.getLastWebPreferences();
    return {
      nodeIntegration: preferences?.nodeIntegration,
      contextIsolation: preferences?.contextIsolation,
      sandbox: preferences?.sandbox,
      webSecurity: preferences?.webSecurity,
    };
  });
  if (
    prefs.nodeIntegration !== false ||
    prefs.contextIsolation !== true ||
    prefs.sandbox !== true ||
    prefs.webSecurity !== true
  ) {
    throw new Error(`Unsafe webPreferences: ${JSON.stringify(prefs)}`);
  }

  if (appPath) {
    const checks = overview.json?.doctor?.checks;
    if (!Array.isArray(checks)) {
      throw new Error(`Packaged doctor checks missing: ${JSON.stringify(overview.json?.doctor)}`);
    }
    const firefoxCheck = checks.find((check) => check.name === "firefox");
    if (firefoxCheck?.status !== "ok" || !String(firefoxCheck.detail).includes("browsers")) {
      throw new Error(`Packaged firefox doctor check failed: ${JSON.stringify(firefoxCheck)}`);
    }
    const cvPdfCheck = checks.find((check) => check.name === "cv-pdf");
    if (cvPdfCheck?.status !== "ok") {
      throw new Error(`Packaged cv-pdf doctor check failed: ${JSON.stringify(cvPdfCheck)}`);
    }
    const browserProbe = await electronApp.evaluate(async () => {
      const fs = process.getBuiltinModule("node:fs");
      const path = process.getBuiltinModule("node:path");
      const { createRequire } = process.getBuiltinModule("node:module");
      const resources = process.resourcesPath;
      const browsers = path.join(resources, "browsers");
      const playwrightEntry = path.join(
        resources,
        "app.asar.unpacked",
        "node_modules",
        "playwright",
        "index.js",
      );
      if (!fs.existsSync(playwrightEntry)) {
        throw new Error(`Packaged Playwright not found at ${playwrightEntry}`);
      }
      const requireFromUnpacked = createRequire(path.join(resources, "app.asar.unpacked", "smoke-probe.cjs"));
      const { chromium, firefox } = requireFromUnpacked(playwrightEntry);
      const firefoxPath = firefox.executablePath();
      if (!firefoxPath || !fs.existsSync(firefoxPath)) {
        throw new Error(`Packaged Firefox not found at ${firefoxPath || "(empty)"}`);
      }
      const relative = path.relative(browsers, firefoxPath);
      if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
        throw new Error(`Packaged Firefox is outside resources/browsers: ${firefoxPath}`);
      }
      let firefoxBrowser;
      let chromiumBrowser;
      try {
        firefoxBrowser = await firefox.launch({ headless: true });
        await firefoxBrowser.close();
        firefoxBrowser = null;
        chromiumBrowser = await chromium.launch({ headless: true });
        const probePage = await chromiumBrowser.newPage();
        await probePage.setContent("<h1>CV</h1>");
        const pdf = await probePage.pdf({ format: "A4" });
        const header = Buffer.from(pdf.subarray(0, 5)).toString("latin1");
        if (header !== "%PDF-") {
          throw new Error(`Chromium headless shell did not produce a PDF (header=${JSON.stringify(header)})`);
        }
      } finally {
        if (firefoxBrowser) await firefoxBrowser.close().catch(() => undefined);
        if (chromiumBrowser) await chromiumBrowser.close().catch(() => undefined);
      }
      return { firefoxPath, browsers };
    });
    if (!browserProbe.firefoxPath || !browserProbe.browsers) {
      throw new Error(`Packaged browser probe returned incomplete data: ${JSON.stringify(browserProbe)}`);
    }
  }
  console.log(`Electron smoke OK: ${page.url()} title=${title}`);
} finally {
  if (electronApp) await electronApp.close().catch(() => undefined);
  fs.rmSync(home, { recursive: true, force: true });
}
