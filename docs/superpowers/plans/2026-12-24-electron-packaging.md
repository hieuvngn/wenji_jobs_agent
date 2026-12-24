# Electron Desktop Packaging Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Đóng gói `personal-job-agent` thành ứng dụng desktop Electron thật cho Windows x64 (NSIS) và Linux x64 (AppImage + `.deb`), không cần Node/npm/tsx/Playwright trên máy người dùng, với Playwright Firefox và Chromium headless shell đi kèm.

**Architecture:** Electron main process đặt biến môi trường runtime, dynamic-import `dist/server.js` (local HTTP server + core hiện có), rồi mở `BrowserWindow` tại `http://127.0.0.1:<port>/?token=...`. Renderer chỉ giao tiếp HTTP/SSE loopback; OAuth và link ngoài mở bằng trình duyệt hệ thống qua `shell.openExternal`. Asset (`web/`, `plugins/`, browser binaries) nằm trong Electron resources; dữ liệu người dùng giữ nguyên ở `~/.personal-job-agent`.

**Tech Stack:** TypeScript, esbuild, Electron 45.8.2, electron-builder 26.18.0, Playwright 1.65.2 (Firefox + Chromium headless shell), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-24-electron-packaging-design.md`

## Global Constraints

- Chỉ hỗ trợ **Windows x64** và **Linux x64** trong đợt này; macOS/ARM64/Snap/Flatpak ngoài phạm vi.
- Không cần cài Node.js, npm, tsx hoặc Playwright trên máy người dùng cuối.
- Giữ nguyên dữ liệu người dùng tại `~/.personal-job-agent` (`%USERPROFILE%\.personal-job-agent` trên Windows); `JOB_AGENT_HOME` vẫn ghi đè được. Không migrate schema state/config/secrets/sync.
- Bundle **Playwright Firefox** và **Chromium headless shell** (chỉ shell cho CV PDF); không bundle Chromium headed, không dùng Firefox hệ thống cho automation.
- `BrowserWindow`: `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`; chỉ load `http://127.0.0.1:<port>`. OAuth Google và link ngoài mở bằng trình duyệt hệ thống.
- Packaged runtime **không đọc `.env`** của repo/thư mục cha; chỉ dùng `JOB_AGENT_*`, `config.json`, SecretStore và mặc định.
- Không ký số, không auto-update, không tray/background, không chế độ CLI trong bản app đóng gói ở MVP.
- Giữ toàn bộ hành vi hiện có; `npm run typecheck` và `npm test` phải xanh sau mỗi task.
- Commit bằng eval `commit` namespace; chỉ commit các file thuộc task (không dùng `git add`/`git commit` trực tiếp).

---

### Task 1: Runtime paths và packaged mode

**Files:**
- Modify: `src/config.ts`
- Move: `src/plugins/ats/*.md` → `plugins/ats/*.md`
- Modify: `src/adapters/ats.ts`
- Test: `tests/runtime-paths.test.ts` (new)

**Interfaces:**
- Produces: `isPackagedRuntime(): boolean` (export từ `src/config.ts`)
- Produces: `packageRoot()` đọc `JOB_AGENT_APP_ROOT`; `repoRoot()` trả parent khi dev và bằng `packageRoot()` khi packaged
- Produces: `loadAtsPlugins()` đọc từ `<packageRoot>/plugins/ats` (lazy, không tính ở module load)

- [ ] **Step 1: Viết failing test**

Tạo `tests/runtime-paths.test.ts`:

```ts
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadAtsPlugins } from "../src/adapters/ats";
import { isPackagedRuntime, loadConfig, packageRoot, repoRoot } from "../src/config";
import { makeTempDir } from "./helpers";

const previousAppRoot = process.env.JOB_AGENT_APP_ROOT;
const previousPackaged = process.env.JOB_AGENT_PACKAGED;

function restoreEnv(): void {
  if (previousAppRoot === undefined) delete process.env.JOB_AGENT_APP_ROOT;
  else process.env.JOB_AGENT_APP_ROOT = previousAppRoot;
  if (previousPackaged === undefined) delete process.env.JOB_AGENT_PACKAGED;
  else process.env.JOB_AGENT_PACKAGED = previousPackaged;
}

afterEach(restoreEnv);

describe("packaged runtime paths", () => {
  it("honors JOB_AGENT_APP_ROOT and switches repoRoot behavior", () => {
    const appRoot = makeTempDir("job-agent-app-");
    process.env.JOB_AGENT_APP_ROOT = appRoot;
    delete process.env.JOB_AGENT_PACKAGED;
    expect(packageRoot()).toBe(path.resolve(appRoot));
    expect(repoRoot()).toBe(path.dirname(path.resolve(appRoot)));
    process.env.JOB_AGENT_PACKAGED = "1";
    expect(isPackagedRuntime()).toBe(true);
    expect(repoRoot()).toBe(path.resolve(appRoot));
  });

  it("skips repository .env files when packaged", () => {
    const appRoot = makeTempDir("job-agent-app-");
    const home = makeTempDir("job-agent-home-");
    fs.writeFileSync(path.join(appRoot, ".env"), "APP_URL=https://from-dotenv.example\n");
    process.env.JOB_AGENT_APP_ROOT = appRoot;
    delete process.env.JOB_AGENT_PACKAGED;
    expect(loadConfig({ env: {}, homeDir: home }).siteUrl).toBe("https://from-dotenv.example");
    process.env.JOB_AGENT_PACKAGED = "1";
    expect(loadConfig({ env: {}, homeDir: home }).siteUrl).toBe("http://localhost:3000");
  });

  it("loads ATS plugins from top-level plugins/ats", () => {
    delete process.env.JOB_AGENT_APP_ROOT;
    delete process.env.JOB_AGENT_PACKAGED;
    const plugins = loadAtsPlugins(true);
    expect(plugins.some((plugin) => plugin.file === "greenhouse.md")).toBe(true);
  });
});
```

- [ ] **Step 2: Chạy test để xác nhận fail**

Run: `npx vitest run tests/runtime-paths.test.ts --config vitest.config.ts`
Expected: FAIL ở test `JOB_AGENT_APP_ROOT` (`packageRoot()` chưa hỗ trợ env).

- [ ] **Step 3: Di chuyển plugin ATS lên top-level `plugins/ats`**

Run:

```bash
mkdir -p plugins/ats
mv src/plugins/ats/*.md plugins/ats/
rmdir src/plugins/ats src/plugins
```

- [ ] **Step 4: Sửa `src/adapters/ats.ts` dùng `packageRoot()` lazy**

Thay dòng `const PLUGIN_DIR = ...` bằng import `packageRoot` và helper:

```ts
import { packageRoot } from "../config";
```

```ts
function pluginDir(): string {
  return path.join(packageRoot(), "plugins", "ats");
}
```

Trong `loadAtsPlugins()`:

```ts
export function loadAtsPlugins(force = false): AtsPlugin[] {
  if (cached && !force) return cached;
  const dir = pluginDir();
  let entries: string[];
  try {
    entries = fs.readdirSync(dir).filter((name) => name.endsWith(".md"));
  } catch (error) {
    throw new AgentError("PLUGIN_ERROR", `Cannot read ATS plugin directory ${dir}: ${(error as Error).message}`);
  }
  cached = entries.sort().map((file) => parseAtsPlugin(file, fs.readFileSync(path.join(dir, file), "utf8")));
  return cached;
}
```

- [ ] **Step 5: Sửa `src/config.ts`**

Thay `packageRoot()` / `repoRoot()`:

```ts
export function isPackagedRuntime(): boolean {
  return process.env.JOB_AGENT_PACKAGED?.trim() === "1";
}

export function packageRoot(): string {
  const override = process.env.JOB_AGENT_APP_ROOT?.trim();
  if (override) return path.resolve(override);
  // src/config.ts (dev) hoặc dist/cli.js (bundle) -> thư mục job-agent
  return path.resolve(import.meta.dirname, "..");
}

export function repoRoot(): string {
  const override = process.env.JOB_AGENT_APP_ROOT?.trim();
  if (override) {
    return isPackagedRuntime() ? path.resolve(override) : path.dirname(path.resolve(override));
  }
  return path.resolve(import.meta.dirname, "../..");
}
```

Trong `loadConfig()` đổi điều kiện đọc `.env`:

```ts
if (!overrides.skipEnvFile && !isPackagedRuntime()) {
  // ... giữ nguyên phần đọc envFiles
}
```

- [ ] **Step 6: Chạy test và typecheck**

Run: `npx vitest run tests/runtime-paths.test.ts tests/config.test.ts tests/adapters.test.ts --config vitest.config.ts`
Expected: PASS.
Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```js
// eval (js)
const d = await commit.draft();
await d.only(
  "src/config.ts",
  "src/adapters/ats.ts",
  "plugins/ats/**",
  "tests/runtime-paths.test.ts",
);
await d.commit("feat: support packaged runtime asset roots", [
  "- Move ATS plugin markdown to top-level plugins/ats",
  "- Honor JOB_AGENT_APP_ROOT and skip .env in packaged mode",
]);
```

---

### Task 2: External opener injection và packaged browser hints

**Files:**
- Modify: `src/ui/server.ts`
- Modify: `src/browser/session.ts`
- Modify: `src/commands/inspect.ts`
- Test: `tests/external-opener.test.ts` (new)

**Interfaces:**
- Produces: `UiServerOptions.externalOpener?: (url: string) => void | Promise<void>`
- Consumes: `isPackagedRuntime()` từ Task 1

- [ ] **Step 1: Viết failing test**

Tạo `tests/external-opener.test.ts`:

```ts
import { afterEach, describe, expect, it } from "vitest";
import { startUiServer, type StartedUiServer } from "../src/ui/server";
import { makeTempDir } from "./helpers";

describe("external opener injection", () => {
  let started: StartedUiServer | null = null;

  afterEach(async () => {
    if (started) await started.close();
    started = null;
  });

  it("uses the injected externalOpener for website account login", async () => {
    const home = makeTempDir();
    const opened: string[] = [];
    started = await startUiServer({
      port: 0,
      openBrowser: false,
      configOverrides: { homeDir: home, env: { JOB_AGENT_SITE_URL: "https://site.example" } },
      externalOpener: (url) => {
        opened.push(url);
      },
    });
    const origin = new URL(started.url).origin;
    const res = await fetch(`${origin}/api/account/login/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Job-Agent-Token": started.token,
        Origin: origin,
      },
      body: "{}",
    });
    expect(res.status).toBe(200);
    expect(opened).toHaveLength(1);
    const authorizeUrl = new URL(opened[0]!);
    expect(authorizeUrl.origin).toBe("https://site.example");
    expect(authorizeUrl.pathname).toBe("/job-agent/connect");
    expect(authorizeUrl.searchParams.get("code_challenge")).toBeTruthy();
  });
});
```

- [ ] **Step 2: Chạy test để xác nhận fail**

Run: `npx vitest run tests/external-opener.test.ts --config vitest.config.ts`
Expected: FAIL (`externalOpener` chưa được gọi/không tồn tại option).

- [ ] **Step 3: Thêm `externalOpener` vào `src/ui/server.ts`**

Thêm vào `UiServerOptions`:

```ts
externalOpener?: (url: string) => void | Promise<void>;
```

Thêm field vào `UiApp`:

```ts
private readonly externalOpener: (url: string) => void | Promise<void>;
```

Trong constructor `UiApp`:

```ts
this.externalOpener = options.externalOpener ?? ((url) => openExternalUrl(url));
```

Trong nhánh `/api/account/login/start`, đổi `void openExternalUrl(authorizeUrl);` thành:

```ts
void this.externalOpener(authorizeUrl);
```

Trong `startUiServer`, đổi:

```ts
if (options.openBrowser) void (options.externalOpener ?? openExternalUrl)(url);
```

- [ ] **Step 4: Cập nhật thông báo thiếu Firefox theo runtime**

`src/browser/session.ts`: thêm `import { isPackagedRuntime } from "../config";` và đổi `const hint = ...`:

```ts
const hint =
  options.engine === "firefox"
    ? isPackagedRuntime()
      ? "Trình duyệt Firefox đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs."
      : 'Chạy "npx playwright install firefox" trong job-agent/.'
    : `Cài ${label} hoặc nhập đường dẫn thực thi trong Cài đặt → Trình duyệt.`;
```

`src/commands/inspect.ts`: import `isPackagedRuntime` từ `../config`, đổi detail của check `firefox`:

```ts
detail: isPackagedRuntime()
  ? "Trình duyệt Firefox đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs."
  : 'Playwright Firefox is not installed. Run "npx playwright install firefox" in job-agent/.',
```

`src/ui/server.ts`: import `isPackagedRuntime` từ `../config`, đổi thông báo khi lưu cấu hình Firefox:

```ts
throw new ConfigError(
  isPackagedRuntime()
    ? "Trình duyệt Firefox đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs."
    : 'Playwright Firefox chưa được cài. Chạy "npx playwright install firefox" trong job-agent/.',
);
```

- [ ] **Step 5: Chạy test và typecheck**

Run: `npx vitest run tests/external-opener.test.ts tests/ui-server.test.ts tests/cli-commands.test.ts --config vitest.config.ts`
Expected: PASS.
Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```js
// eval (js)
const d = await commit.draft();
await d.only(
  "src/ui/server.ts",
  "src/browser/session.ts",
  "src/commands/inspect.ts",
  "tests/external-opener.test.ts",
);
await d.commit("feat: inject external opener and adapt packaged browser hints", [
  "- Allow Electron main to provide shell.openExternal for account login",
  "- Show packaged reinstall hints instead of npx playwright install",
]);
```

---

### Task 3: Build pipeline cho CLI và server bundle

**Files:**
- Modify: `package.json`
- Create: `scripts/build.mjs`
- Modify: `bin/job-agent.mjs`
- Modify: `.gitignore`
- Verify: build output, CLI help, typecheck, tests

**Interfaces:**
- Produces: `dist/cli.js`, `dist/server.js`
- Produces: `scripts/build.mjs` chạy bằng `npm run build`

- [ ] **Step 1: Thêm esbuild làm devDependency**

Run: `npm install --save-dev esbuild@0.28.2`
Expected: `package.json`/`package-lock.json` cập nhật.

- [ ] **Step 2: Tạo `scripts/build.mjs`**

```js
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
fs.mkdirSync(path.join(root, "dist"), { recursive: true });

const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  sourcemap: false,
  logLevel: "info",
  absWorkingDir: root,
  tsconfig: path.join(root, "tsconfig.json"),
  external: ["playwright", "playwright-core", "electron"],
};

await build({
  ...common,
  entryPoints: [path.join(root, "src", "cli.ts")],
  outfile: path.join(root, "dist", "cli.js"),
  banner: { js: "#!/usr/bin/env node" },
});

await build({
  ...common,
  entryPoints: [path.join(root, "src", "ui", "server.ts")],
  outfile: path.join(root, "dist", "server.js"),
});
```

- [ ] **Step 3: Cập nhật `package.json` và `bin/job-agent.mjs`**

`package.json` scripts thêm:

```json
"build": "node scripts/build.mjs"
```

Giữ `cli` là `tsx --tsconfig tsconfig.json src/cli.ts` cho dev; giữ `ui` cho dev.

Thay toàn bộ `bin/job-agent.mjs` bằng:

```js
#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const pkgRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(pkgRoot, "dist", "cli.js");
if (!fs.existsSync(cli)) {
  console.error('Missing dist/cli.js. Run "npm run build" first.');
  process.exit(1);
}
const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
  stdio: "inherit",
  cwd: pkgRoot,
  env: process.env,
});
process.exit(result.status ?? 1);
```

`.gitignore` thêm:

```
release/
build/browsers/
```

- [ ] **Step 4: Build và verify**

Run: `npm run build`
Expected: tạo `dist/cli.js` (~1 MB) và `dist/server.js`.

Run: `node dist/cli.js --help`
Expected: in help, exit 0.

Run: `node bin/job-agent.mjs platforms`
Expected: in danh sách platform, exit 0 (plugin path top-level hoạt động).

Run: `npm run typecheck`
Expected: PASS.

Run: `npm test`
Expected: PASS toàn bộ test hiện có (chưa cần browser mới).

- [ ] **Step 5: Commit**

```js
// eval (js)
const d = await commit.draft();
await d.only(
  "package.json",
  "package-lock.json",
  "scripts/build.mjs",
  "bin/job-agent.mjs",
  ".gitignore",
);
await d.commit("build: bundle CLI and server with esbuild", [
  "- Add esbuild build script for dist/cli.js and dist/server.js",
  "- Run built CLI from bin/job-agent.mjs",
]);
```

---

### Task 4: Electron shell và window policy

**Files:**
- Create: `electron/window-policy.ts`
- Create: `electron/main.ts`
- Create: `scripts/smoke-electron.mjs`
- Modify: `scripts/build.mjs`
- Modify: `package.json`
- Modify: `tsconfig.json`
- Test: `tests/window-policy.test.ts` (new)

**Interfaces:**
- Produces: `classifyAppUrl(raw: string, appOrigin: string): "same-origin" | "external" | "blocked"`
- Produces: `parseHttpUrl(raw: string): URL | null`
- Consumes: `UiServerOptions.externalOpener` từ Task 2; `dist/server.js` từ Task 3

- [ ] **Step 1: Viết failing test**

Tạo `tests/window-policy.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { classifyAppUrl, parseHttpUrl } from "../electron/window-policy";

describe("Electron window policy", () => {
  const origin = "http://127.0.0.1:4310";

  it("allows only the local app origin and routes http(s) links externally", () => {
    expect(classifyAppUrl("http://127.0.0.1:4310/jobs", origin)).toBe("same-origin");
    expect(classifyAppUrl("http://127.0.0.1:4310/api/jobs", origin)).toBe("same-origin");
    expect(classifyAppUrl("https://itviec.com/jobs", origin)).toBe("external");
    expect(classifyAppUrl("http://example.com/apply", origin)).toBe("external");
    expect(classifyAppUrl("file:///etc/passwd", origin)).toBe("blocked");
    expect(classifyAppUrl("javascript:alert(1)", origin)).toBe("blocked");
    expect(classifyAppUrl("not-a-url", origin)).toBe("blocked");
  });

  it("only accepts http(s) URLs for external opening", () => {
    expect(parseHttpUrl("https://example.com/a")?.href).toBe("https://example.com/a");
    expect(parseHttpUrl("mailto:a@b.c")).toBeNull();
    expect(parseHttpUrl("javascript:alert(1)")).toBeNull();
    expect(parseHttpUrl("file:///tmp/a")).toBeNull();
  });
});
```

- [ ] **Step 2: Chạy test để xác nhận fail**

Run: `npx vitest run tests/window-policy.test.ts --config vitest.config.ts`
Expected: FAIL (`electron/window-policy` chưa tồn tại).

- [ ] **Step 3: Cài Electron và tạo policy**

Run: `npm install --save-dev electron@45.8.2`
Expected: package cập nhật; kiểm tra `node_modules/.bin/electron --version` chạy được.

Tạo `electron/window-policy.ts`:

```ts
export type AppUrlKind = "same-origin" | "external" | "blocked";

export function parseHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

export function classifyAppUrl(raw: string, appOrigin: string): AppUrlKind {
  const url = parseHttpUrl(raw);
  if (!url) return "blocked";
  return url.origin === appOrigin ? "same-origin" : "external";
}
```

- [ ] **Step 4: Tạo `electron/main.ts`**

```ts
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, shell } from "electron";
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
  const serverModule = (await import(pathToFileURL(serverModulePath()).href)) as typeof import("../src/ui/server");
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
      await Promise.race([
        closer().catch(() => undefined),
        new Promise<void>((resolve) => setTimeout(resolve, 5000)),
      ]);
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
    app.quit();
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
```

- [ ] **Step 5: Cập nhật build, package, tsconfig**

`scripts/build.mjs` thêm build entry cho Electron (giữ 2 entry cũ):

```js
await build({
  ...common,
  entryPoints: [path.join(root, "electron", "main.ts")],
  outfile: path.join(root, "dist", "electron", "main.js"),
});
```

`package.json` thêm:

```json
"main": "dist/electron/main.js",
"smoke:electron": "node scripts/smoke-electron.mjs"
```

`tsconfig.json`: thêm `"electron/**/*.ts"` vào `include`.

- [ ] **Step 6: Tạo smoke script**

Tạo `scripts/smoke-electron.mjs`:

```js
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
```

- [ ] **Step 7: Build, test và smoke Electron**

Run: `npm run build`
Expected: tạo thêm `dist/electron/main.js`.

Run: `npm run typecheck`
Expected: PASS.

Run: `npx vitest run tests/window-policy.test.ts --config vitest.config.ts`
Expected: PASS.

Chạy smoke trên Linux có display (nếu chưa có xvfb, cài `xvfb` hoặc dùng desktop session hiện tại):

Run: `node scripts/smoke-electron.mjs`
Expected: in `Electron smoke OK: http://127.0.0.1:<port>/...`.

Nếu môi trường CI không có display: chạy `xvfb-run -a node scripts/smoke-electron.mjs`.

- [ ] **Step 8: Commit**

```js
// eval (js)
const d = await commit.draft();
await d.only(
  "electron/main.ts",
  "electron/window-policy.ts",
  "scripts/smoke-electron.mjs",
  "scripts/build.mjs",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "tests/window-policy.test.ts",
);
await d.commit("feat: add Electron desktop shell", [
  "- Start local UI server and load it in a sandboxed BrowserWindow",
  "- Route external links and OAuth through the system browser",
  "- Add window URL policy tests and Electron smoke script",
]);
```

---

### Task 5: Browser binaries packaging và CV PDF check

**Files:**
- Create: `scripts/prepare-browsers.mjs`
- Create: `scripts/smoke-browsers.mjs`
- Modify: `src/browser/resolver.ts`
- Modify: `src/commands/inspect.ts`
- Modify: `package.json`
- Test: `tests/packaged-browser.test.ts` (new)

**Interfaces:**
- Produces: `hasBundledHeadlessShell(env?: NodeJS.ProcessEnv): boolean` từ `src/browser/resolver.ts`
- Produces: `build/browsers/` chứa Playwright Firefox và `chromium_headless_shell-*`
- Consumes: `isPackagedRuntime()` từ Task 1

- [ ] **Step 1: Viết failing test**

Tạo `tests/packaged-browser.test.ts`:

```ts
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasBundledHeadlessShell } from "../src/browser/resolver";
import { makeTempDir } from "./helpers";

describe("bundled headless shell detection", () => {
  it("detects chromium_headless_shell revisions under PLAYWRIGHT_BROWSERS_PATH", () => {
    const root = makeTempDir("pw-browsers-");
    expect(hasBundledHeadlessShell({ PLAYWRIGHT_BROWSERS_PATH: root })).toBe(false);
    fs.mkdirSync(path.join(root, "chromium_headless_shell-1243"));
    expect(hasBundledHeadlessShell({ PLAYWRIGHT_BROWSERS_PATH: root })).toBe(true);
    expect(hasBundledHeadlessShell({})).toBe(false);
  });
});
```

- [ ] **Step 2: Chạy test để xác nhận fail**

Run: `npx vitest run tests/packaged-browser.test.ts --config vitest.config.ts`
Expected: FAIL (`hasBundledHeadlessShell` chưa export).

- [ ] **Step 3: Thêm helper vào `src/browser/resolver.ts`**

```ts
export function hasBundledHeadlessShell(env: NodeJS.ProcessEnv = process.env): boolean {
  const root = env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (!root) return false;
  try {
    return fs.readdirSync(root).some((name) => name.startsWith("chromium_headless_shell-"));
  } catch {
    return false;
  }
}
```

- [ ] **Step 4: Thêm check `cv-pdf` vào doctor**

Trong `src/commands/inspect.ts` import `hasBundledHeadlessShell` từ `../browser/resolver` và `isPackagedRuntime` từ `../config`. Sau check `firefox`, thêm:

```ts
if (isPackagedRuntime()) {
  const hasHeadlessShell = hasBundledHeadlessShell();
  checks.push({
    name: "cv-pdf",
    status: hasHeadlessShell ? "ok" : "fail",
    detail: hasHeadlessShell
      ? `Chromium headless shell at ${process.env.PLAYWRIGHT_BROWSERS_PATH}`
      : "Chromium headless shell đi kèm ứng dụng bị thiếu. Hãy cài đặt lại Wenji Jobs.",
  });
}
```

- [ ] **Step 5: Tạo script cài browser và smoke browser**

Tạo `scripts/prepare-browsers.mjs`:

```js
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const browsersDir = path.join(root, "build", "browsers");
fs.mkdirSync(browsersDir, { recursive: true });
const cli = path.join(root, "node_modules", "playwright", "cli.js");
const result = spawnSync(
  process.execPath,
  [cli, "install", "firefox", "chromium", "--only-shell"],
  {
    stdio: "inherit",
    cwd: root,
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: browsersDir },
  },
);
if (result.status !== 0) {
  console.error(`Playwright install failed with status ${result.status ?? "unknown"}`);
  process.exit(result.status ?? 1);
}
console.log(`Browsers installed to ${browsersDir}`);
```

Tạo `scripts/smoke-browsers.mjs`:

```js
import fs from "node:fs";
import { chromium, firefox } from "playwright";

const firefoxPath = firefox.executablePath();
if (!firefoxPath || !fs.existsSync(firefoxPath)) {
  throw new Error(`Playwright Firefox not found at ${firefoxPath || "(empty)"}`);
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent("<h1>CV</h1>");
  const pdf = await page.pdf({ format: "A4" });
  if (!Buffer.from(pdf.subarray(0, 5)).toString("latin1").startsWith("%PDF-")) {
    throw new Error("Chromium headless shell did not produce a PDF");
  }
} finally {
  await browser.close();
}
console.log(`Bundled browsers OK: firefox=${firefoxPath}`);
```

`package.json` thêm scripts:

```json
"prepare:browsers": "node scripts/prepare-browsers.mjs",
"smoke:browsers": "node scripts/smoke-browsers.mjs"
```

- [ ] **Step 6: Cài browser và verify**

Run: `npm run prepare:browsers`
Expected: `build/browsers/` có `firefox-*` và `chromium_headless_shell-*`.

Run: `npm run smoke:browsers` với env trỏ vào build/browsers:

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/build/browsers" node scripts/smoke-browsers.mjs
```

Expected: `Bundled browsers OK: firefox=...`.

Run test với bundled browsers:

```bash
PLAYWRIGHT_BROWSERS_PATH="$PWD/build/browsers" npx vitest run tests/packaged-browser.test.ts tests/firefox-e2e.test.ts tests/cli-commands.test.ts --config vitest.config.ts
```

Expected: PASS (firefox e2e dùng Firefox bundled; doctor thấy firefox).

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```js
// eval (js)
const d = await commit.draft();
await d.only(
  "scripts/prepare-browsers.mjs",
  "scripts/smoke-browsers.mjs",
  "src/browser/resolver.ts",
  "src/commands/inspect.ts",
  "package.json",
  "tests/packaged-browser.test.ts",
);
await d.commit("build: bundle Playwright Firefox and Chromium headless shell", [
  "- Install browsers into build/browsers for per-OS packaging",
  "- Verify headless shell PDF rendering and packaged doctor checks",
]);
```

---

### Task 6: electron-builder, icons và CI

**Files:**
- Create: `electron-builder.yml`
- Create: `build/icon.ico`, `build/icons/*.png`
- Create: `.github/workflows/package.yml`
- Modify: `package.json`

**Interfaces:**
- Produces: `npm run package:win` → `release/Wenji-Jobs-Setup-<version>-x64.exe`
- Produces: `npm run package:linux` → `release/Wenji-Jobs-<version>-*.AppImage`, `*.deb`
- Produces: app unpacked chạy được tại `release/win-unpacked/Wenji Jobs.exe` / `release/linux-unpacked/wenji-jobs`

- [ ] **Step 1: Cài electron-builder**

Run: `npm install --save-dev electron-builder@26.18.0`
Expected: `package.json`/`package-lock.json` cập nhật.

- [ ] **Step 2: Tạo icon assets (commit binary)**

Run:

```bash
mkdir -p build/icons
magick web/icon.png -define icon:auto-resize=256,128,64,48,32,16 build/icon.ico
for size in 16 32 48 64 128 256 512; do
  magick web/icon.png -resize "${size}x${size}" "build/icons/${size}x${size}.png"
done
file build/icon.ico build/icons/256x256.png
```

Expected: `build/icon.ico` là MS Windows icon resource; `build/icons/256x256.png` là PNG 256×256.

- [ ] **Step 3: Tạo `electron-builder.yml`**

```yaml
appId: com.wenjijobs.desktop
productName: Wenji Jobs
copyright: Copyright © 2026 Wenji Jobs
directories:
  output: release
  buildResources: build
files:
  - dist/**
  - package.json
asar: true
asarUnpack:
  - dist/server.js
  - node_modules/playwright/**
  - node_modules/playwright-core/**
extraResources:
  - from: web
    to: web
  - from: plugins
    to: plugins
  - from: build/browsers
    to: browsers
  - from: THIRD_PARTY_NOTICES.md
    to: THIRD_PARTY_NOTICES.md
win:
  target:
    - target: nsis
      arch:
        - x64
  icon: build/icon.ico
  artifactName: Wenji-Jobs-Setup-${version}-x64.${ext}
nsis:
  oneClick: false
  perMachine: false
  allowToChangeInstallationDirectory: true
  createDesktopShortcut: true
  createStartMenuShortcut: true
  shortcutName: Wenji Jobs
linux:
  target:
    - target: AppImage
      arch:
        - x64
    - target: deb
      arch:
        - x64
  icon: build/icons
  category: Utility
  executableName: wenji-jobs
  maintainer: Wenji Jobs <noreply@wenji.local>
  artifactName: Wenji-Jobs-${version}-${arch}.${ext}
  depends:
    - libgtk-3-0
    - libnotify4
    - libnss3
    - libxss1
    - libxtst6
    - xdg-utils
    - libatspi2.0-0
    - libuuid1
    - libgbm1
    - libasound2
    - libxkbcommon0
    - libxcomposite1
    - libxdamage1
    - libxrandr2
    - libxfixes3
    - libcups2
    - libdrm2
    - libatk-bridge2.0-0
```

- [ ] **Step 4: Cập nhật script `package.json`**

```json
"package:win": "npm run build && npm run prepare:browsers && electron-builder --win --x64",
"package:linux": "npm run build && npm run prepare:browsers && electron-builder --linux --x64"
```

- [ ] **Step 5: Tạo GitHub Actions workflow**

Tạo `.github/workflows/package.yml`:

```yaml
name: Package desktop app

on:
  workflow_dispatch:
  push:
    tags:
      - "v*"

jobs:
  linux:
    runs-on: ubuntu-latest
    env:
      PLAYWRIGHT_BROWSERS_PATH: ${{ github.workspace }}/build/browsers
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
          cache: npm
      - run: npm ci
      - run: npx playwright install-deps firefox chromium
      - run: sudo apt-get install -y xvfb fakeroot
      - run: npm run prepare:browsers
      - run: npm run smoke:browsers
      - run: npm run typecheck
      - run: npm test
      - run: npm run package:linux
      - run: xvfb-run -a node scripts/smoke-electron.mjs --app release/linux-unpacked/wenji-jobs
      - uses: actions/upload-artifact@v4
        with:
          name: linux-artifacts
          path: |
            release/*.AppImage
            release/*.deb
  windows:
    runs-on: windows-latest
    env:
      PLAYWRIGHT_BROWSERS_PATH: ${{ github.workspace }}/build/browsers
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "24"
          cache: npm
      - run: npm ci
      - run: npm run prepare:browsers
      - run: npm run smoke:browsers
      - run: npm run typecheck
      - run: npm test
      - run: npm run package:win
      - run: node scripts/smoke-electron.mjs --app "release/win-unpacked/Wenji Jobs.exe"
      - uses: actions/upload-artifact@v4
        with:
          name: windows-artifact
          path: release/*.exe
```

- [ ] **Step 6: Build Linux artifact và kiểm tra resource layout**

Run: `npm run package:linux`
Expected: tạo `release/Wenji-Jobs-1.2.0-*.AppImage`, `release/*.deb`, `release/linux-unpacked/`.

Run:

```bash
find release/linux-unpacked/resources -maxdepth 2 -type d | sort
```

Expected: có `resources/app.asar.unpacked` và `resources/web`, `resources/plugins/ats`, `resources/browsers/firefox-*`, `resources/browsers/chromium_headless_shell-*`.

Run:

```bash
ls release/linux-unpacked/resources/app.asar.unpacked/dist/server.js
ls release/linux-unpacked/resources/app.asar.unpacked/node_modules/playwright
ls release/linux-unpacked/resources/app.asar.unpacked/node_modules/playwright-core
```

Expected: cả ba tồn tại.

- [ ] **Step 7: Smoke app Linux unpacked**

Run:

```bash
xvfb-run -a node scripts/smoke-electron.mjs --app release/linux-unpacked/wenji-jobs
```

Expected: `Electron smoke OK: ...`.

Nếu môi trường dev không có `xvfb-run`, chạy trực tiếp với display hiện tại:

```bash
node scripts/smoke-electron.mjs --app release/linux-unpacked/wenji-jobs
```

- [ ] **Step 8: Kiểm tra .deb metadata**

Run:

```bash
dpkg-deb -I release/Wenji-Jobs-1.2.0-*.deb | head -30
```

Expected: package name theo `package.json`/cấu hình electron-builder và danh sách dependencies có các lib đã khai báo (`libgtk-3-0`, `libnss3`, `libgbm1`, ...).

- [ ] **Step 9: Commit**

```js
// eval (js)
const d = await commit.draft();
await d.only(
  "electron-builder.yml",
  "build/icon.ico",
  "build/icons/**",
  ".github/workflows/package.yml",
  "package.json",
  "package-lock.json",
);
await d.commit("build: package Electron app for Windows and Linux", [
  "- Add electron-builder NSIS, AppImage and deb targets",
  "- Add desktop icons and Windows/Linux CI workflow",
]);
```

Ghi chú: Windows installer phải được build trên Windows (CI job `windows` hoặc máy Windows); không build cross-platform NSIS từ Linux.

---

### Task 7: Tài liệu và xác minh cuối

**Files:**
- Modify: `THIRD_PARTY_NOTICES.md`
- Modify: `README.md`
- Modify: `docs/04-setup-and-firefox-guide.md`
- Modify: `docs/06-changes-and-limitations.md`

- [ ] **Step 1: Cập nhật `THIRD_PARTY_NOTICES.md`**

- Đổi đường dẫn plugin `job-agent/src/plugins/ats/*.md` → `plugins/ats/*.md`.
- Thêm mục "Desktop packaging":
  - Electron (MIT), electron-builder (MIT)
  - Playwright (Apache-2.0) và Playwright Firefox/Chromium browser builds (kèm license/NOTICE của Playwright khi phân phối)
  - Ghi rõ `THIRD_PARTY_NOTICES.md` được copy vào app resources bởi `electron-builder.yml`.

- [ ] **Step 2: Cập nhật `README.md`**

Thêm mục mới `## Đóng gói app desktop (Windows & Linux)` sau phần giao diện:
- Yêu cầu build: Node >=22.13, npm.
- Lệnh:
  ```bash
  npm install
  npm run build
  npm run package:linux   # Linux x64: AppImage + .deb
  npm run package:win     # Windows x64: NSIS (chạy trên Windows)
  ```
- Artifact nằm trong `release/`; app không cần Node/Playwright trên máy đích.
- Dữ liệu vẫn ở `~/.personal-job-agent`; Google login mở trình duyệt hệ thống.
- Bản đầu chưa ký số (Windows SmartScreen cảnh báo), chưa auto-update, chưa hỗ trợ macOS.
- Ghi chú CLI: `./bin/job-agent.mjs` cần `npm run build` trước; `npm run cli -- ...` vẫn chạy dev qua tsx.
- Kích thước artifact dự kiến do bundle Electron + Firefox + Chromium headless shell.

- [ ] **Step 3: Cập nhật docs/04 và docs/06**

- `docs/04-setup-and-firefox-guide.md`: thêm hướng dẫn cài bản desktop (Windows NSIS/Linux deb/AppImage), nêu rõ Firefox/Chromium đã đi kèm, bỏ yêu cầu `npx playwright install firefox` cho người dùng app; giữ hướng dẫn đó cho CLI dev.
- `docs/06-changes-and-limitations.md`: thêm mục thay đổi cho bản đóng gói Electron; cập nhật mục 12 (trước đây "không phải desktop app đóng gói") thành đã có Electron app cho Windows/Linux, đồng thời ghi rõ giới hạn: unsigned, chưa auto-update, macOS ngoài phạm vi, kích thước lớn, dữ liệu Windows `secret.key` vẫn chưa dùng DPAPI/safeStorage.

- [ ] **Step 4: Xác minh cuối**

Run: `npm run typecheck`
Expected: PASS.
Run: `npm test`
Expected: PASS toàn bộ test.
Run: `npm run build`
Expected: PASS, có `dist/cli.js`, `dist/server.js`, `dist/electron/main.js`.
Run: `npm run package:linux`
Expected: artifact Linux tạo thành công.
Run: `node scripts/smoke-electron.mjs --app release/linux-unpacked/wenji-jobs` (hoặc prefix `xvfb-run -a`)
Expected: `Electron smoke OK`.
Run: `PLAYWRIGHT_BROWSERS_PATH="$PWD/build/browsers" node scripts/smoke-browsers.mjs`
Expected: `Bundled browsers OK`.

- [ ] **Step 5: Commit**

```js
// eval (js)
const d = await commit.draft();
await d.only(
  "THIRD_PARTY_NOTICES.md",
  "README.md",
  "docs/04-setup-and-firefox-guide.md",
  "docs/06-changes-and-limitations.md",
);
await d.commit("docs: document Electron desktop packaging", [
  "- Add build, package and installer instructions for Windows and Linux",
  "- Record unsigned/no-auto-update limitations and bundled browsers",
]);
```
