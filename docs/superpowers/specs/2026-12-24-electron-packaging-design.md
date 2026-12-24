# Thiết kế đóng gói Wenji Jobs thành ứng dụng desktop Electron (Windows & Linux)

Ngày: 2026-12-24
Trạng thái: đã được người dùng duyệt hướng (Electron + bundle Firefox; ưu tiên Windows x64 và Linux x64 trước; giữ `~/.personal-job-agent`; bundle Chromium headless shell cho CV PDF; bản đầu chưa ký số/auto-update).

## 1. Bối cảnh

`personal-job-agent` hiện là package Node/TypeScript chạy bằng `tsx` từ source (`bin/job-agent.mjs:7-12`), kèm Local Web UI (`job-agent ui`) mở trong trình duyệt hệ thống. Tool chưa có bản build desktop, chưa compile TypeScript, chưa đóng gói asset hay Playwright browser, và chưa có installer.

Mục tiêu của thiết kế này là tạo ra bản ứng dụng desktop thật:

- Người dùng tải installer, cài đặt, mở từ menu/desktop shortcut và dùng giao diện trong cửa sổ ứng dụng riêng; **không cần cài Node.js, npm, tsx hay Playwright**.
- Giữ nguyên toàn bộ nghiệp vụ hiện có: sync website một chiều, snapshot, matching, queue, apply engine, local UI, secrets, browser profiles.
- Dùng chung dữ liệu với CLI hiện tại tại `~/.personal-job-agent` (`%USERPROFILE%\.personal-job-agent` trên Windows; `JOB_AGENT_HOME` vẫn ghi đè được).
- Bản phát hành đầu hỗ trợ **Windows x64** (NSIS installer) và **Linux x64** (AppImage + `.deb`).

## 2. Phạm vi

### Trong phạm vi

- Electron main process khởi chạy local HTTP server hiện có và hiển thị UI trong `BrowserWindow`.
- Bundle Playwright Firefox để dùng làm trình duyệt mặc định cho automation/đăng nhập thủ công.
- Bundle Chromium headless shell để render CV PDF fallback (không bundle toàn bộ Chromium headed).
- Compile TypeScript bằng `esbuild`, đóng gói `web/`, plugin ATS, browser binaries và `node_modules/playwright*`.
- Installer/artifact cho Windows x64 và Linux x64; icon, metadata, third-party notices.
- Script build/package local và CI GitHub Actions matrix Windows + Ubuntu.
- Kiểm thử tự động cho build, packaged runtime, browser bundled và hành vi Electron shell.

### Ngoài phạm vi (MVP)

- macOS (`dmg`, notarization), Windows ARM64, Linux ARM64.
- Ký số Windows Authenticode, macOS notarization, auto-update (`electron-updater`), Microsoft Store/Snap/Flatpak.
- Tray/background running sau khi đóng cửa sổ; chế độ CLI/headless bên trong bản app đóng gói (CLI tiếp tục tồn tại dạng source/npm package).
- Nhúng Google OAuth hoặc website Wenji vào webview; đổi giao thức sync/website API.
- Viết lại backend bằng Rust/Tauri; thay đổi engine, adapter, matching, state store, secret store.

## 3. Kiến trúc tổng thể

```
┌──────────────────────── Electron main process ────────────────────────┐
│  enforce single instance                                              │
│  set runtime env (JOB_AGENT_APP_ROOT, PLAYWRIGHT_BROWSERS_PATH, ...)  │
│  startUiServer({ openBrowser: false, externalOpener })                │
│    ├─ HTTP server 127.0.0.1:<port> (UI + JSON API + SSE)              │
│    └─ core job-agent (state, secrets, sync, matching, apply engine)   │
│  BrowserWindow ──load──> http://127.0.0.1:<port>/?token=<runToken>    │
└───────────────────────────────────────────────────────────────────────┘
          │ shell.openExternal                  │ Playwright
          ▼                                     ▼
   Trình duyệt hệ thống              Firefox bundled / Chromium headless shell
   - Google OAuth website            - apply, login thủ công, CV PDF
   - link việc làm ngoài
```

- **Electron main** chạy cùng tiến trình với local server và core (cùng Node runtime của Electron). Không cần thêm Node runtime cho MVP.
- **BrowserWindow** chỉ hiển thị UI local tại `127.0.0.1`; không bật Node integration.
- **Google OAuth và link ngoài** mở bằng trình duyệt hệ thống qua `shell.openExternal`; callback vẫn là loopback `http://127.0.0.1:<port>/api/account/callback` hiện có.
- **Playwright** chạy trong main process. Nếu kiểm thử thực tế phát hiện lỗi tương thích Node/Electron, fallback là chạy backend thành sidecar bằng chính Electron binary với `ELECTRON_RUN_AS_NODE=1`; đây là phương án dự phòng, không phải hướng mặc định.

## 4. Đường dẫn runtime và asset

### Quy tắc mới

Thêm hai biến môi trường nội bộ do Electron main đặt **trước khi import server/core**:

| Biến | Dev Electron | Packaged app |
|---|---|---|
| `JOB_AGENT_APP_ROOT` | thư mục `job-agent/` của repo | `<process.resourcesPath>` |
| `JOB_AGENT_PACKAGED` | không đặt | `"1"` |
| `PLAYWRIGHT_BROWSERS_PATH` | không đặt (dùng cache Playwright dev) | `<resources>/browsers` |

- `src/config.ts`:
  - `packageRoot()` trả `JOB_AGENT_APP_ROOT` nếu có; nếu không giữ cách suy ra hiện tại từ `import.meta.dirname` (đúng cho dev tsx và bundle `dist/cli.js`).
  - `repoRoot()`: khi bundled CLI/dev giữ nguyên; khi `JOB_AGENT_PACKAGED=1` trả về `packageRoot()`.
  - `loadConfig()` khi `JOB_AGENT_PACKAGED=1` **bỏ qua hoàn toàn** `.env` của repo/thư mục cha; chỉ dùng env `JOB_AGENT_*`, `config.json`, SecretStore và mặc định. Ngoài packaged, hành vi `.env` giữ nguyên.
- `webDir` mặc định tiếp tục là `path.join(packageRoot(), "web")`; Electron main có thể truyền `webDir` tường minh qua `UiServerOptions`.
- Plugin ATS được chuyển từ `src/plugins/ats/*.md` sang thư mục top-level `plugins/ats/*.md` để dev và packaged dùng cùng layout dưới `packageRoot()`. `src/adapters/ats.ts` đổi `PLUGIN_DIR` thành `path.join(packageRoot(), "plugins", "ats")`. Không còn đường dẫn phụ thuộc `import.meta.dirname` của source.
- Không thay đổi plugin Markdown, nội dung guidance hay adapter registry.
- Không ghi bất kỳ file nào vào thư mục cài đặt/asar; mọi ghi dữ liệu vẫn vào `~/.personal-job-agent`.

### Layout resource khi đóng gói

```
<resources>/
  app.asar                              # dist/, package.json, node_modules (trừ phần unpack)
  app.asar.unpacked/node_modules/
    playwright/**
    playwright-core/**
  web/                                  # index.html, app.js, app.css, icon.png, fonts/
  plugins/ats/*.md
  browsers/
    firefox-<revision>/
    chromium_headless_shell-<revision>/
```

Bản dev Electron dùng layout tương đương ngay trong repo: `web/`, `plugins/ats/`; browser lấy từ cache Playwright dev.

## 5. Build, đóng gói và runtime Node

### Build TypeScript

- Thêm `esbuild` làm devDependency (đang có transitively qua Vite/Vitest nhưng phải khai báo tường minh).
- Script `npm run build` tạo:
  - `dist/cli.js` — bundle `src/cli.ts`, phục vụ packaged CLI test/doctor và binary CLI; thay việc chạy `tsx src/cli.ts`.
  - `dist/electron/main.js` — bundle `electron/main.ts`, là `main` trong `package.json`; chỉ chứa logic Electron shell, không gộp server/core.
  - `dist/server.js` — bundle `src/ui/server.ts` + core, export `startUiServer`/`openExternalUrl`; được Electron main **dynamic import sau khi đã đặt env** (`await import("../server.js")`).
- Quy tắc bundle:
  - Bundle `zod`, code trong `src/` và module vendored `src/website/` (alias `@/*`).
  - Externalize `electron`, `playwright`, `playwright-core`; không bundle browser driver/registry của Playwright.
  - Format ESM, target Node 22+, map `@/*` → `src/website/*`.
  - Không đưa source map/dev dependency vào artifact phát hành.
- `bin/job-agent.mjs` chạy `node dist/cli.js` (không còn phụ thuộc `tsx` khi chạy CLI đã build). `npm run cli` vẫn dùng `tsx` cho dev; README cập nhật yêu cầu `npm run build` trước khi gọi `./bin/job-agent.mjs`.
- `tsconfig.json` include thêm `electron/**/*.ts` và scripts TS nếu có; `npm run typecheck` phải phủ code Electron.

### Cấu trúc code mới

- `electron/main.ts`: vòng đời app, tạo cửa sổ, single instance, đặt env, khởi động/dừng `startUiServer`, mở URL ngoài.
- `electron/window-policy.ts` (hoặc trong `main.ts`): kiểm tra URL cùng origin/loopback, quyết định chặn điều hướng và mở cửa sổ con.
- `scripts/build.mjs`: gọi esbuild cho 2 entry, copy/validate asset nếu cần.
- `electron-builder.yml`: cấu hình đóng gói Windows/Linux.
- Không cần preload script trong MVP vì renderer chỉ dùng HTTP/SSE tới server local.

### `package.json` (dự kiến)

- `main`: `dist/electron/main.js`.
- devDependencies thêm: `electron`, `electron-builder`, `esbuild`.
- scripts thêm: `build`, `build:cli`, `build:electron`, `prepare:browsers`, `package:win`, `package:linux`.
- `build` (electron-builder config) có `files`, `extraResources`, `asarUnpack`, `win`, `linux`, `directories` (`output: release`, `buildResources: build`).
- `.gitignore` thêm `build/`, `release/`, thư mục browser staging.

## 6. Trình duyệt đi kèm

- Build từng OS chạy Playwright CLI (cùng version đã pin `playwright@1.65.2`) để cài vào `build/browsers/`:
  - Firefox (bản Playwright Firefox — không phải Firefox hệ thống).
  - Chromium headless shell (chỉ shell cho CV PDF; không cài Chromium headed).
- `electron-builder.yml` copy `build/browsers/` thành `extraResources` → `<resources>/browsers`.
- Electron main đặt `PLAYWRIGHT_BROWSERS_PATH = path.join(process.resourcesPath, "browsers")` **trước** khi dynamic-import module server (vì `playwright` đọc registry lúc sử dụng/import).
- Hệ quả:
  - `firefox.executablePath()` trả đường dẫn trong resources; `resolveBrowserBinary("firefox")` và `doctor` coi là `source=playwright`.
  - `chromium.launch({ headless: true })` trong `src/website/server/cv-export/playwright-renderer.ts` dùng đúng headless shell bundled, không cần Chrome hệ thống cho CV PDF.
  - Chrome/Brave hệ thống vẫn hoạt động như hiện tại cho engine apply nếu người dùng chọn.
- Revision browser phải khớp chính xác version Playwright; nâng cấp Playwright kéo theo build lại browser và chạy lại e2e.
- Thông báo lỗi/hướng dẫn theo runtime:
  - Packaged: nếu thiếu Firefox/Chromium bundled → báo "Bản cài đặt thiếu trình duyệt đi kèm; hãy cài đặt lại Wenji Jobs", không nhắc `npx playwright install`.
  - Dev: giữ hướng dẫn `npx playwright install firefox` hiện tại.
  - Cập nhật tại `src/browser/session.ts`, `src/commands/inspect.ts` (doctor) và `src/ui/server.ts` (kiểm tra khi đổi/lưu trình duyệt).
- Kiểm tra `doctor` trong packaged mode xác nhận cả Firefox và Chromium headless shell tồn tại dưới `PLAYWRIGHT_BROWSERS_PATH`.

## 7. Electron shell

### Khởi động

1. `app.requestSingleInstanceLock()`; instance thứ hai focus cửa sổ hiện có rồi thoát.
2. Xác định `isPackaged = app.isPackaged`, `appRoot = isPackaged ? process.resourcesPath : <job-agent repo root>`.
3. Đặt env runtime trước khi import server:
   - `JOB_AGENT_APP_ROOT=appRoot`
   - packaged: `JOB_AGENT_PACKAGED=1`, `PLAYWRIGHT_BROWSERS_PATH=<resources>/browsers`
4. Dynamic import module server đã bundle, gọi `startUiServer`:
   - `host: "127.0.0.1"`, port mặc định 4310 (server tự chọn cổng trống kế tiếp), `openBrowser: false`.
   - `webDir` mặc định từ `packageRoot()/web`.
   - truyền `externalOpener` dùng `shell.openExternal`.
   - packaged: `configOverrides.skipEnvFile = true` (phòng trường hợp env root chưa đủ).
5. Tạo `BrowserWindow` với URL `http://127.0.0.1:<port>/?token=<token>`.

### Cửa sổ & điều hướng

- Kích thước mặc định khoảng 1280×860, min 1024×700; cho phép resize/maximize; tiêu đề "Wenji Jobs".
- `webPreferences`: `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`; không preload, không remote module.
- Chỉ cho phép điều hướng trong cùng origin `http://127.0.0.1:<port>`.
  - `will-navigate` tới URL khác origin: `preventDefault()`; nếu là `http:`/`https:` thì `shell.openExternal`.
  - `setWindowOpenHandler`:
    - URL cùng origin (CV preview, proof, PDF): tạo cửa sổ con `BrowserWindow` an toàn với cùng `webPreferences` (hoặc cho phép mở cửa sổ mới đã cấu hình) và trả `deny` cho handler mặc định nếu dùng cửa sổ con tự tạo.
    - URL `http:`/`https:` khác origin (job link, website): `shell.openExternal`, trả `deny`.
    - Scheme khác (`file:`, `javascript:`, `data:` trừ nội dung UI): chặn.
- Không nhúng nội dung website tuyển dụng/Google OAuth trong cửa sổ app.

### Mở URL ngoài

- Thêm `externalOpener?: (url: string) => void | Promise<void>` vào `UiServerOptions` (và truyền vào `UiApp`), mặc định giữ `openExternalUrl` hiện tại cho CLI.
- Mọi nơi UI server cần mở trình duyệt ngoài (`/api/account/login/start`, auto-open ban đầu) dùng opener được inject.
- Electron main cung cấp opener kiểm tra chỉ nhận `http:`/`https:` rồi gọi `shell.openExternal`.
- CLI `account login` vẫn dùng `openExternalUrl` hiện tại.

### Đóng app và sự cố

- Đóng cửa sổ chính → gọi `started.close()` (dừng `RunManager`, browser thủ công, context) rồi `app.quit()`. Run đang chạy bị hủy theo đúng semantics `AbortSignal`/recovery hiện có của `application-runner`; không có tray/background ở MVP.
- `before-quit` đảm bảo `started.close()` chỉ chạy một lần và chờ hoàn tất (timeout an toàn nếu cần).
- Lỗi khởi động server (bind port, thiếu `web/`, lỗi asset): hiện `dialog.showErrorBox` với thông điệp đã redact, thoát mã lỗi khác 0.
- Không tự động gộp token vào log; server vẫn giữ cơ chế auth token/cookie/Origin hiện có.

## 8. Luồng dữ liệu & OAuth

- Dữ liệu người dùng: giữ `~/.personal-job-agent` (Windows: `%USERPROFILE%\.personal-job-agent`), `JOB_AGENT_HOME` vẫn ghi đè. Không migrate, không đổi schema `state.json`, `config.json`, `secrets.json`, `sync/snapshot.json`, `browser-logins.json`, profile trình duyệt.
- App và CLI dùng chung dữ liệu; chạy đồng thời có thể tranh chấp state/profile như hành vi hiện tại (không thay đổi trong phạm vi này).
- Đăng nhập website: UI gọi `/api/account/login/start` → server sinh PKCE/state → mở URL website bằng trình duyệt hệ thống qua opener → người dùng phê duyệt → callback loopback `127.0.0.1:<port>/api/account/callback` → server đổi code/token, lưu `site_sync_token`, sync, redirect về UI bằng `/?token=<runToken>&account=...` trong cửa sổ app.
- Website không cần thay đổi; redirect loopback với port động đã được hỗ trợ.
- Nếu không mở được trình duyệt hệ thống hoặc người dùng muốn sao chép URL, UI hiện có `pendingAuthorizeUrl` tiếp tục là fallback; không đổi giao thức.
- Browser profile vẫn nằm trong `~/.personal-job-agent/{firefox,chrome,brave}-profile`; Playwright Firefox dùng bundled binary nhưng profile/cookie giữ nguyên.

## 9. Đóng gói, phân phối và CI

### Artifact

- **Windows x64**: NSIS installer, per-user install, tạo shortcut Start Menu/Desktop, uninstaller; tên artifact `Wenji-Jobs-Setup-<version>-x64.exe`.
- **Linux x64**:
  - `.deb` (khai báo dependencies hệ thống cần cho Electron/Playwright: GTK/NSS/X11/Wayland/GBM/ALSA...).
  - `.AppImage` (ghi chú FUSE hoặc chạy `--appimage-extract-and-run` nếu thiếu FUSE).
  - Desktop entry + icon cho cả hai.
- Icon: tạo `build/icon.ico` (Windows), `build/icons/*.png` (Linux) từ `web/icon.png`; giữ icon UI hiện có.
- Bao gồm `THIRD_PARTY_NOTICES.md` (và notice cho Playwright Firefox/Chromium, Electron) trong artifact hoặc thư mục cài đặt.
- Metadata: productName `Wenji Jobs`, appId thống nhất (ví dụ `com.wenjijobs.desktop`), version lấy từ `package.json`, copyright.

### Trạng thái ký/update

- Bản đầu phát hành **unsigned** (không ký Windows, không ký/notarize macOS vì macOS ngoài phạm vi).
- Windows SmartScreen có thể cảnh báo; ghi rõ trong release notes/hướng dẫn.
- Không cấu hình auto-update; thiết kế giữ version/artifact naming sẵn sàng để thêm `electron-updater` sau.

### CI

- Thêm GitHub Actions workflow matrix:
  - `windows-latest`: cài dependency, build, `prepare:browsers` cho Windows, `package:win`, upload artifact, chạy smoke test app unpackaged/packaged.
  - `ubuntu-latest`: cài thư viện hệ thống + xvfb, build, `prepare:browsers` cho Linux, `package:linux`, upload artifact, chạy smoke test với xvfb.
- Browser binaries và installer luôn build trên đúng OS đích; không cross-compile Playwright browser.
- Script local `npm run package:win` / `npm run package:linux` cho phát triển.

## 10. Bảo mật

- Renderer không có Node/Electron API; mọi giao tiếp qua HTTP/SSE loopback hiện có (token một lần + cookie `HttpOnly`/`SameSite=Strict` + kiểm tra `Origin`).
- `BrowserWindow` chỉ load `http://127.0.0.1:<port>`; mọi điều hướng ngoài bị chặn và mở bằng trình duyệt hệ thống.
- `shell.openExternal` chỉ nhận URL `http:`/`https:` đã parse; chặn scheme lạ.
- OAuth/Google login không chạy trong webview Electron.
- SecretStore giữ nguyên (AES-256-GCM, `secret.key` 0600). Trên Windows mode bits không thay thế ACL; đây là giới hạn được ghi nhận, không thay đổi trong MVP để giữ tương thích CLI. Nâng lên DPAPI/Electron `safeStorage` là hạng mục sau.
- Các biện pháp hiện có (redaction log, chống path traversal CV, không trả secret qua API, không bypass CAPTCHA/MFA) giữ nguyên.
- Không ship source `.env`; packaged runtime bỏ qua `.env`.

## 11. Kiểm thử

### Giữ nguyên

- `npm run typecheck` (bao gồm code Electron mới) PASS.
- `npm test` (20 file, 187 test hiện có) PASS.

### Thêm mới

- Unit test cho:
  - `packageRoot()` chịu `JOB_AGENT_APP_ROOT`; `loadConfig()` bỏ qua `.env` khi `JOB_AGENT_PACKAGED=1`.
  - `PLUGIN_DIR`/`loadAtsPlugins()` hoạt động với layout `plugins/ats`.
  - `UiServerOptions.externalOpener` được gọi cho account login thay cho `openExternalUrl` mặc định.
  - Chính sách URL của Electron shell: cùng origin được phép, ngoài origin `http/https` mở ngoài, scheme lạ bị chặn (hàm thuần, test không cần Electron runtime).
- Build smoke:
  - `npm run build` tạo `dist/cli.js`, `dist/electron/main.js`; bundle không chứa `tsx` runtime; `@/*` alias resolve đúng.
  - Chạy `dist/cli.js doctor --json` với `JOB_AGENT_PACKAGED=1`, `JOB_AGENT_APP_ROOT=<layout giả lập>`, `PLAYWRIGHT_BROWSERS_PATH=<browsers>` báo Firefox + Chromium headless shell ok.
- E2E Electron (Linux CI dùng xvfb; Windows runner chạy trực tiếp):
  - Launch app (unpackaged hoặc packaged) bằng Playwright `_electron`; chờ cửa sổ, xác nhận URL local + UI load, `/api/overview` trả 200 sau auth.
  - Mở cửa sổ CV preview/proof cùng origin không đi ra trình duyệt ngoài.
  - `doctor`/UI thấy Firefox bundled tại `<resources>/browsers`.
  - Chạy form e2e thật (dùng local HTTP server như `tests/firefox-e2e.test.ts`): upload CV, submit, screenshot, cookie persistence — với Firefox lấy từ resources.
  - Render CV PDF fallback bằng Chromium headless shell bundled thành file `%PDF-`.
  - OAuth callback loopback + sync với mock website.
  - Đóng app: tiến trình con/server/browser kết thúc, không treo.
- Kiểm tra artifact trên VM sạch (Windows 10/11 x64, Ubuntu 22.04/24.04 x64):
  - Không cài Node/Playwright; cài NSIS hoặc `.deb`/chạy AppImage; mở app, kết nối/sync, đăng nhập thủ công một nền tảng, apply dry-run, CV PDF.
  - Dữ liệu ghi vào `%USERPROFILE%\.personal-job-agent` / `~/.personal-job-agent`.
  - Uninstall sạch (không xoá dữ liệu người dùng trừ khi người dùng chọn).

## 12. Tiêu chí chấp nhận

1. Trên Windows x64 và Linux x64 sạch (không Node/npm/tsx/Playwright), cài artifact và chạy app không cần terminal; giao diện, sync, browser, CV PDF hoạt động.
2. App không đọc source repo hay `.env`; mọi asset (UI, plugin ATS, Firefox, Chromium headless shell) nằm trong resources.
3. Dữ liệu tương thích 100% với `~/.personal-job-agent` hiện có; CLI dev trong repo không bị mất chức năng.
4. BrowserWindow không có Node integration; điều hướng bị giới hạn; OAuth/link ngoài mở bằng trình duyệt hệ thống.
5. `npm run typecheck`, `npm test`, build smoke, Electron e2e và packaged browser/CV PDF smoke đều xanh.
6. Đóng app dừng sạch server, browser và tiến trình con, không để lại tiến trình mồ côi.
7. Artifact Windows/Linux được tạo bởi script và CI; không yêu cầu ký số/auto-update trong bản đầu.

## 13. Rủi ro & giới hạn đã biết

- Kích thước artifact lớn (ước tính ~350–500 MB) do Electron + Firefox + Chromium headless shell.
- Playwright Firefox/Chromium phải khớp version Playwright; nâng cấp Playwright cần build lại browser và chạy lại e2e.
- Trên Linux, Firefox/Electron cần thư viện hệ thống; `.deb` khai báo dependency, AppImage có thể cần FUSE hoặc cách chạy extract.
- Windows unsigned bị SmartScreen cảnh báo; chưa có auto-update.
- Secret key trên Windows không được bảo vệ bằng ACL/DPAPI như trên Unix; giữ nguyên vì tương thích CLI.
- Chạy đồng thời app + CLI trên cùng `JOB_AGENT_HOME` vẫn có thể tranh chấp state/profile như hiện tại.
- Đóng cửa sổ app khi đang chạy apply sẽ hủy run theo `AbortSignal`; không có tray chạy nền.
- macOS chưa được hỗ trợ trong đợt này.
