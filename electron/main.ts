import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, shell } from "electron";
import type * as UiServerModule from "../src/ui/server";
import { classifyAppUrl, parseHttpUrl } from "./window-policy";

const APP_TITLE = "Wenji Jobs";

let mainWindow: BrowserWindow | null = null;
const childWindows = new Set<BrowserWindow>();
let closeServer: (() => Promise<void>) | null = null;
let shutdownPromise: Promise<void> | null = null;
let quitting = false;

function appRootDir(): string {
  if (app.isPackaged) return process.resourcesPath;
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

function configureRuntimeEnv(): void {
  process.env.JOB_AGENT_APP_ROOT = appRootDir();
  if (app.isPackaged) {
    process.env.JOB_AGENT_PACKAGED = "1";
    process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(process.resourcesPath, "browsers");
  }
}

function serverModulePath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "app.asar.unpacked", "dist", "server.js");
  }
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "server.js");
}

function createWindow(url: string, appOrigin: string, parent?: BrowserWindow): BrowserWindow {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: APP_TITLE,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#F7F8FA",
    parent,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });

  window.once("ready-to-show", () => {
    if (!window.isDestroyed()) window.show();
  });

  window.webContents.on("will-navigate", (event, targetUrl) => {
    const kind = classifyAppUrl(targetUrl, appOrigin);
    if (kind === "same-origin") return;
    event.preventDefault();
    if (kind === "external") void shell.openExternal(targetUrl);
  });

  window.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    const kind = classifyAppUrl(targetUrl, appOrigin);
    if (kind === "same-origin") {
      const child = createWindow(targetUrl, appOrigin, window);
      child.on("closed", () => childWindows.delete(child));
      childWindows.add(child);
      return { action: "deny" };
    }
    if (kind === "external") void shell.openExternal(targetUrl);
    return { action: "deny" };
  });

  void window.loadURL(url);
  return window;
}

async function startApp(): Promise<void> {
  configureRuntimeEnv();
  // Cannot be a static import: the server bundle lives beside main in dev but inside
  // app.asar.unpacked when packaged, so its path is resolved at runtime.
  const serverModule = (await import(pathToFileURL(serverModulePath()).href)) as typeof UiServerModule;
  const started = await serverModule.startUiServer({
    host: "127.0.0.1",
    openBrowser: false,
    ...(app.isPackaged ? { configOverrides: { skipEnvFile: true } } : {}),
    externalOpener: (url) => {
      if (parseHttpUrl(url)) void shell.openExternal(url);
    },
  });
  closeServer = started.close;
  const appOrigin = new URL(started.url).origin;
  mainWindow = createWindow(started.url, appOrigin);
  mainWindow.on("closed", () => {
    mainWindow = null;
    for (const child of childWindows) {
      if (!child.isDestroyed()) child.close();
    }
    childWindows.clear();
  });
}

async function shutdown(): Promise<void> {
  if (shutdownPromise) return shutdownPromise;
  shutdownPromise = (async () => {
    for (const child of [...childWindows]) {
      if (!child.isDestroyed()) child.destroy();
    }
    childWindows.clear();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    mainWindow = null;
    if (closeServer) {
      const closer = closeServer;
      closeServer = null;
      const timeout = Promise.withResolvers<void>();
      const timer = setTimeout(() => timeout.resolve(), 5000);
      await Promise.race([closer().catch(() => undefined), timeout.promise]).finally(() => clearTimeout(timer));
    }
  })();
  return shutdownPromise;
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.on("window-all-closed", () => {
    if (!quitting) app.quit();
  });

  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    void shutdown().finally(() => app.quit());
  });

  void app.whenReady().then(async () => {
    try {
      await startApp();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      dialog.showErrorBox(APP_TITLE, `Không thể khởi động Wenji Jobs:\n${message}`);
      app.exit(1);
    }
  });
}
