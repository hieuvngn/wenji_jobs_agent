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
    };
  });
  if (prefs.nodeIntegration !== false || prefs.contextIsolation !== true) {
    throw new Error(`Unsafe webPreferences: ${JSON.stringify(prefs)}`);
  }
  console.log(`Electron smoke OK: ${page.url()} title=${title}`);
} finally {
  if (electronApp) await electronApp.close().catch(() => undefined);
  fs.rmSync(home, { recursive: true, force: true });
}
