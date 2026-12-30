# Danh sách thay đổi, ánh xạ yêu cầu và giới hạn

## 1. Thay đổi trong phiên bản 1.2.0 (2026-12-19) — Đăng nhập Google & đồng bộ website

Bản 1.2.0 thay thế hoàn toàn cơ chế đọc PostgreSQL read-only + cấu hình owner của 1.1.0 bằng đăng nhập Google trên website (Auth.js) và đồng bộ một chiều website → tool qua HTTP API có Bearer token + PKCE, lưu snapshot cục bộ. Tool không còn phụ thuộc `pg`, `DATABASE_URL`, `OBJECT_STORAGE_ROOT`, `JOB_AGENT_OWNER_EMAIL`/`JOB_AGENT_OWNER_ID`.

### 1.1. Website — thêm mới

| File | Thay đổi |
|---|---|
| `migrations/0022_job_agent_sync.sql` | Tạo bảng `job_agent_tokens` (token_hash, expires_at, revoked_at, last_used_at, label) và `job_agent_auth_codes` (code_hash, redirect_uri, code_challenge, expires_at, consumed_at) cùng index theo owner; idempotent `IF NOT EXISTS`. |
| `src/db/schema.ts` | Thêm định nghĩa Drizzle `jobAgentTokens`, `jobAgentAuthCodes` + index. |
| `src/server/job-agent-sync/service.ts` | Sinh/kiểm tra PKCE `S256`, allowlist redirect loopback, tạo auth code (5 phút, một lần) và đổi thành Bearer token (90 ngày, lưu hash SHA-256), resolve/revoke token; dựng payload sync một chiều (profile/kỹ năng/CV + public ACTIVE listings kèm JD, keyset cursor giữ độ chính xác microsecond, limit clamp 1–200); đọc PDF CV base và resume export hiện hành trong `withOwner`. |
| `src/server/job-agent-sync/actions.ts` | Server action phê duyệt (sinh auth code, redirect loopback kèm `code`+`state`) / từ chối (`error=access_denied`), kiểm tra phiên và tham số. |
| `src/app/(public)/job-agent/connect/page.tsx` | Trang đồng ý `GET /job-agent/connect` (`force-dynamic`): chuyển `/signin?callbackUrl=...` nếu chưa đăng nhập, hiển thị email tài khoản + loại dữ liệu chia sẻ (tin công khai, hồ sơ, kỹ năng, CV), nút Cho phép/Từ chối; tham số sai → thông báo lỗi. |
| `src/app/api/job-agent/auth.ts` | Helper parse `Authorization: Bearer`, xác thực qua `resolveTokenOwner`, trả 401 `UNAUTHENTICATED`. |
| `src/app/api/job-agent/token/route.ts` | `POST /api/job-agent/token`: rate limit theo IP, body JSON giới hạn 4 KB, đổi code + `code_verifier` → `{ token, tokenType, expiresAt, account }`, 400 `INVALID_CODE` khi thất bại. |
| `src/app/api/job-agent/sync/route.ts` | `GET /api/job-agent/sync?cursor=&limit=`: Bearer bắt buộc; limit clamp 1–200 (mặc định 200); cursor lỗi → 400 `INVALID_CURSOR`; `Cache-Control: no-store`. |
| `src/app/api/job-agent/revoke/route.ts` | `POST /api/job-agent/revoke`: thu hồi token idempotent (204 kể cả token đã thu hồi/không tồn tại; thiếu/sai header → 401). |
| `src/app/api/job-agent/cv/base/route.ts` | `GET /api/job-agent/cv/base`: trả PDF CV base hiện hành của owner (200 `application/pdf`, 404 `NOT_FOUND`). |
| `src/app/api/job-agent/cv/resumes/[documentId]/export/route.ts` | `GET /api/job-agent/cv/resumes/[documentId]/export`: validate UUID, trả PDF export hiện hành (`getCurrentExport`), không tạo export mới. |

### 1.2. Website — sửa đổi / thêm test / phát hành

| File | Thay đổi |
|---|---|
| `src/app/signin/page.tsx` | Đọc `searchParams.callbackUrl`, dùng `signinRedirectTarget` truyền `redirectTo` vào `signIn("google")` (mặc định `/onboarding`). |
| `src/lib/safe-return-to.ts` | Thêm `signinRedirectTarget`: chỉ cho phép `/job-agent/connect` và `/onboarding` (chống open redirect). |
| `src/server/resume-builder/service.ts` | Thêm `getCurrentExport(ownerUserId, documentId)`: tìm export khớp `(documentId, currentVersion, templateId)` không tạo mới, đọc object storage trong `withOwner`, kiểm tra owner prefix. |
| `src/app/(public)/job-agent/page.tsx` | Cập nhật nội dung landing 1.2.0: hướng dẫn đăng nhập Google + đồng bộ, yêu cầu hệ thống bỏ PostgreSQL/owner, thêm bước `job-agent account login`/Cài đặt kết nối tài khoản. |
| `src/lib/job-agent-release.ts` | Metadata phát hành 1.2.0 (`personal-job-agent-1.2.0.zip`, size, sizeLabel, sha256, `releasedOn: 21/12/2026`). |
| `tests/job-agent-landing.test.ts` | Kiểm tra archive/hash/size/nội dung zip 1.2.0 và landing CTA `Tải xuống bản 1.2.0`. |
| `public/downloads/personal-job-agent-1.2.0.zip` | Gói tải xuống tĩnh 1.2.0 (mã nguồn `job-agent/` + `docs/job-agent/`, loại trừ `node_modules`, `.env*`, runtime state/secrets, các profile `firefox-profile`/`chrome-profile`/`brave-profile`, `cv`/`proofs`/`logs`/`sync` và file tạm). |
| `tests/job-agent-sync-service.test.ts`, `tests/job-agent-sync-routes.test.ts`, `tests/job-agent-connect.test.ts`, `tests/safe-return-to.test.ts` | Test service token/PKCE/sync payload/CV helper, route HTTP với DB test, trang đồng ý + server actions, allowlist `callbackUrl`. |

### 1.3. `job-agent/` — thêm mới

| File | Thay đổi |
|---|---|
| `src/integration/website-sync.ts` | Sync client HTTP: sinh PKCE/state, dựng URL `/job-agent/connect`, đổi code (`/api/job-agent/token`), đồng bộ phân trang (`/api/job-agent/sync`, tối đa 50 trang × 200), tải PDF CV base/resume export, thu hồi token, `getAccountStatus`, `ensureFreshSync` (tự sync khi snapshot thiếu/cũ, fallback snapshot cũ kèm cảnh báo). |
| `src/integration/sync-store.ts` | Đọc/ghi atomic `sync/snapshot.json` (0600, validate schema), ghi PDF vào `sync/objects/<ownerUserId>/...` (chống path traversal/owner sai, 0600/0700), `deleteSyncCache`, `snapshotIsStale`. |
| `src/integration/snapshot-gateway.ts` | `SnapshotGateway implements PlatformGateway`: lọc `listJobs` local (source/location/query/limit), `getJob`, `getCandidateProfile`; lỗi rõ ràng khi chưa có snapshot / chưa có hồ sơ. |
| `src/integration/gateway.ts` | Interface `PlatformGateway` chuyển ra khỏi module Postgres cũ. |
| `src/commands/account.ts` | CLI `account login [--no-open]`, `account status`, `account sync`, `account logout`: mở callback server loopback, kiểm tra `state` constant-time, đổi code, lưu token vào SecretStore, in tóm tắt; logout thu hồi token + xoá token/cache. |
| `tests/website-sync.test.ts`, `tests/sync-store.test.ts`, `tests/snapshot-gateway.test.ts`, `tests/account-command.test.ts` | Test mock HTTP website (PKCE, phân trang, tải PDF, 401 giữ snapshot cũ, lỗi giữa chừng không ghi đè snapshot, warning PDF, revoke), snapshot store, gateway, lệnh account/CLI. |

### 1.4. `job-agent/` — sửa đổi

| File | Thay đổi |
|---|---|
| `package.json`, `package-lock.json` | `version: 1.2.0`; bỏ dependency `pg` và `@types/pg`; mô tả package cập nhật theo đồng bộ website. |
| `src/config.ts` | Bỏ `databaseUrl`/`objectStorageRoot`/`owner`; thêm `siteUrl`, `syncTtlMinutes` (mặc định 15), `syncDir`, `syncObjectsDir`; `PROJECT_ENV_KEYS` chỉ còn `APP_URL`; ưu tiên `JOB_AGENT_SITE_URL` > `config.json.siteUrl` > `.env` `APP_URL` > `http://localhost:3000`; schema strict với khoá lạ, tự bỏ qua khoá legacy `ownerEmail`/`ownerId`/`databaseUrl`/`objectStorageRoot`/`owner` khi đọc file. |
| `src/types.ts` | Thêm `SyncAccount`, `SyncSnapshot`; `RuntimeConfig` thay field DB/owner bằng site/sync. |
| `src/cli.ts`, `src/commands/common.ts` | Thêm lệnh `account`; bỏ `--owner-email`/`--owner-id`; context dùng `SnapshotGateway`. |
| `src/commands/inspect.ts`, `workflow.ts`, `apply.ts`, `src/engine/application-runner.ts` | Đọc dữ liệu qua snapshot; `doctor` bỏ check database/owner, thêm check `site` + `account`; `recommend`/`apply` gọi `ensureFreshSync`; CV dùng `sync/objects`. |
| `src/ui/server.ts`, `src/ui/service.ts` | API `GET /api/account`, `POST /api/account/login/start`, `GET /api/account/callback`, `POST /api/account/sync`, `POST /api/account/logout`; overview/settings bỏ owner, thêm trạng thái tài khoản + `siteUrl`/`syncTtlMinutes`; tự đồng bộ stale snapshot khi tải overview; callback state pending (TTL 10 phút, tối đa 5). |
| `web/app.js` | Thẻ "Kết nối tài khoản website" trong Cài đặt (siteUrl, đăng nhập Google, đồng bộ ngay, đăng xuất), thông báo callback, banner dữ liệu cũ trên Tổng quan, bỏ owner, footer v1.2.0. |
| `src/integration/cv.ts` | Đọc PDF từ `cvObjectsDir` = `config.syncObjectsDir` (object đã đồng bộ) thay cho object storage nội bộ; giữ fallback render resume/CV text. |
| `tests/config.test.ts`, `tests/cli-commands.test.ts`, `tests/ui-server.test.ts` | Cập nhật cho config site/sync, snapshot fixture, doctor site/account, account callback/sync/logout, bỏ test owner/DB. |
| `README.md`, `docs/job-agent/02-integration-architecture.md`, `04-setup-and-firefox-guide.md`, `06-changes-and-limitations.md` | Tài liệu v1.2.0: đăng nhập Google & đồng bộ, snapshot/offline, cấu hình `siteUrl`/TTL, bảo mật token, giới hạn mới. |

### 1.5. Đã xoá

- `job-agent/src/integration/postgres-gateway.ts` (thay bằng `snapshot-gateway.ts`); `tests/gateway.test.ts` cũ thay bằng `snapshot-gateway.test.ts`/`sync-store.test.ts`.
- Dependency `pg`, `@types/pg` khỏi `job-agent/package.json` và `package-lock.json`.
- Cấu hình/luồng `JOB_AGENT_OWNER_EMAIL`, `JOB_AGENT_OWNER_ID`, `JOB_AGENT_DATABASE_URL`, `DATABASE_URL` (đọc trong tool), `OBJECT_STORAGE_ROOT`, `ownerEmail`, `ownerId`.
- `public/downloads/personal-job-agent-1.1.0.zip` (thay bằng bản 1.2.0).

### 1.6. Nền tảng giữ từ 1.1.0

- Landing page `/job-agent`, metadata `src/lib/job-agent-release.ts`, ảnh chụp giao diện hiện tại (WebP) + video demo/poster trong `public/job-agent/`, mục điều hướng `INFO_PAGES`/footer trong `src/lib/site-info.ts`, `tsconfig.json` exclude `"job-agent"`.
- Package CLI + Local Web UI: `src/engine/application-runner.ts`, `src/engine/{form-filler,submit,apply,prompts}.ts`, `src/browser/{session,tools}.ts`, `src/adapters/*` (17 nguồn + 14 plugin ATS), `src/plugins/ats/*`, `src/matching/*`, `src/store/{state-store,secrets}.ts`, `src/ui/*`, `web/{index.html,app.js,app.css,icon.png,fonts/*}`, `bin/{job-agent.mjs,install-desktop.mjs}`, `src/commands/{inspect,workflow,apply,ui}.ts`, `src/integration/{cv,answers}.ts`.
- `docs/job-agent/01..06` (01–05 là tài liệu nền từ 1.1.0; 02/04/06 đã cập nhật cho 1.2.0), `THIRD_PARTY_NOTICES.md`.

### 1.7. Bổ sung sau 1.2.0 (19/12/2026)

| File | Thay đổi |
|---|---|
| `job-agent/src/browser/login-status.ts`, `job-agent/src/browser/session.ts` | Thêm `platformCookieHosts`, `removePlatformLogin` và `BrowserSession.clearCookiesForHosts`: xoá cookie thuộc domain nền tảng (kể cả domain cha/con khớp phạm vi) khỏi profile của trình duyệt đang chọn. |
| `job-agent/src/ui/server.ts` | Thêm `POST /api/browser/logout` (`{ platform }`): xoá cookie phiên của nền tảng khỏi profile trình duyệt đang chọn (dùng cửa sổ đang mở nếu có, nếu không mở headless cùng profile), xoá trạng thái của engine đó trong `browser-logins.json`, phát sự kiện làm mới; chặn khi tiến trình ứng tuyển đang chạy. |
| `job-agent/web/app.js`, `job-agent/web/app.css` | Thẻ nền tảng đã đăng nhập trong **Trình duyệt & đăng nhập** có nút **Đăng xuất**; chân thanh bên có nút **Đăng xuất** cho tài khoản website khi đã kết nối. |
| `job-agent/README.md`, `docs/job-agent/04-setup-and-firefox-guide.md` | Ghi chú thao tác đăng xuất nền tảng và đăng xuất tài khoản website. |

### 1.8. Bổ sung sau 1.2.0 (19/12/2026) — Chọn trình duyệt Firefox/Chrome/Brave

Thêm lựa chọn trình duyệt chung cho toàn tool: giữ **Playwright Firefox** làm mặc định và bổ sung **Google Chrome**/**Brave** dùng bản cài trên hệ thống. Không thêm Chromium bundle, không tự fallback sang trình duyệt khác; mỗi trình duyệt có profile và trạng thái đăng nhập riêng.

| File | Thay đổi |
|---|---|
| `job-agent/src/types.ts`, `job-agent/src/config.ts` | Thêm `BROWSER_ENGINES` (`firefox`, `chrome`, `brave`), `BrowserEngine`, `BrowserRuntimeConfig`; `RuntimeConfig.browser` (`engine`, `executablePath`, `profileDir`) thay cho `browserProfileDir`; `browser` optional trong `config.json` (schema strict), env `JOB_AGENT_BROWSER` (mặc định `firefox`, sai giá trị → `ConfigError`) và `JOB_AGENT_BROWSER_EXECUTABLE_PATH`; helper `browserProfileDir(homeDir, engine)` ánh xạ `firefox-profile`/`chrome-profile`/`brave-profile`; `ensureHomeDirs` tạo profile của engine đang chọn. |
| `job-agent/src/browser/resolver.ts` | `resolveBrowserBinary`: Firefox luôn lấy `firefox.executablePath()` của Playwright; Chrome/Brave ưu tiên `executablePath` thủ công (hỗ trợ `~`; phải tồn tại, là file, thực thi được — sai thì trả `invalidManualPath`) rồi tự phát hiện trên Linux/macOS/Windows (PATH + vị trí cài phổ biến); không tìm thấy trả `path: null`, không fallback. |
| `job-agent/src/browser/session.ts`, `job-agent/src/browser/tools.ts` | `FirefoxBrowser` thay bằng `BrowserSession`: Playwright `firefox.launchPersistentContext` cho Firefox, Playwright `chromium.launchPersistentContext({ executablePath })` cho Chrome/Brave hệ thống; lỗi `BROWSER_NOT_FOUND`/`BROWSER_LAUNCH_FAILED` nêu tên trình duyệt, profile, executable và hướng dẫn; giữ `clearCookiesForHosts` cho đăng xuất nền tảng. |
| `job-agent/src/engine/application-runner.ts`, `job-agent/src/commands/apply.ts`, `job-agent/src/cli.ts` | `login`/`open`/`apply` mở `BrowserSession` theo `config.browser`; thông báo/help dùng tên trình duyệt đang chọn, không hardcode Firefox. |
| `job-agent/src/browser/login-status.ts` | `browser-logins.json` nâng lên schema v2 `{ version: 2, browsers: { firefox/chrome/brave: { platforms } } }`; API `loadBrowserLoginStatus(homeDir, engine)`, `markPlatformLoggedIn(homeDir, engine, ...)`, `removePlatformLogin(homeDir, engine, platform)`; file v1 cũ đọc như của Firefox; ghi atomic 0600, không lưu giá trị cookie. |
| `job-agent/src/ui/server.ts`, `job-agent/src/ui/service.ts` | `GET /api/settings` trả `browser` (`engine`, `configuredPath`, `resolvedPath`, `available`, `profileDir`, `detected` cho cả 3 engine); `POST /api/settings/config` nhận `browserEngine`/`browserExecutablePath`, validate trước khi ghi (chặn khi tiến trình ứng tuyển chạy hoặc cửa sổ thủ công mở; Firefox phải có Playwright Firefox; Chrome/Brave phải tìm thấy hoặc đường dẫn thực thi hợp lệ), lỗi thì giữ nguyên config; mở/đăng xuất dùng engine đang chọn, lưu/xoá trạng thái đăng nhập theo engine và không xoá trạng thái của engine khác. |
| `job-agent/web/app.js` | Mục **Cài đặt → Trình duyệt**: chọn Firefox (Playwright)/Google Chrome/Brave, trạng thái phát hiện từng trình duyệt, ô **Đường dẫn thực thi (tùy chọn)** cho Chrome/Brave, nút **Lưu trình duyệt**, ghi chú đổi trình duyệt phải đăng nhập lại; tab/nhãn **Trình duyệt & đăng nhập** hiển thị tên trình duyệt đang dùng. |
| `job-agent/src/commands/inspect.ts` | `doctor` thêm check `browser` (engine, nguồn `playwright`/`manual`/`auto`, đường dẫn, profile, `invalidManualPath` nếu có) và check `firefox`/`chrome`/`brave` (Playwright Firefox đã cài; Chrome/Brave tự phát hiện hoặc cảnh báo). |
| `job-agent/tests/browser-resolver.test.ts`, `browser-session.test.ts`, `browser-login-status.test.ts`, `config.test.ts`, `ui-server.test.ts`, `cli-commands.test.ts`, `firefox-e2e.test.ts` | Test cấu hình/env `browser`, profile theo engine, resolver (Playwright/manual/auto/invalid, đa nền tảng), `BrowserSession` (engine, lỗi thiếu/đường dẫn không hợp lệ, dùng `executablePath` với Chromium), login status v2 + đọc v1, API settings browser/validation, doctor. |
| `job-agent/README.md`, `docs/job-agent/04-setup-and-firefox-guide.md`, `docs/job-agent/06-changes-and-limitations.md` | Tài liệu chọn trình duyệt: `browser.engine`/`executablePath`, `JOB_AGENT_BROWSER`/`JOB_AGENT_BROWSER_EXECUTABLE_PATH`, tự phát hiện, profile riêng, `browser-logins.json` v2, đổi trình duyệt cần đăng nhập lại, không Chromium bundle/không fallback, xử lý sự cố. |

### 1.9. Bổ sung sau 1.2.0 (25/12/2026) — Đóng gói app desktop Electron (Windows & Linux)

Thêm ứng dụng desktop **Electron** (productName `Wenji Jobs`) dùng chính giao diện web cục bộ hiện có trong cửa sổ riêng, đóng gói kèm Playwright Firefox và Chromium headless shell để máy đích không cần Node.js/Playwright. Windows x64 dùng NSIS, Linux x64 dùng AppImage + deb; bản đầu chưa ký số, chưa auto-update, chưa hỗ trợ macOS.

| File | Thay đổi |
|---|---|
| `electron/main.ts`, `electron/window-policy.ts` | Main process Electron: khoá single-instance, khởi động UI server cục bộ (`127.0.0.1`, `openBrowser: false`, `skipEnvFile` khi đã đóng gói), mở `BrowserWindow` với `contextIsolation`/`sandbox`/`nodeIntegration: false`, điều hướng ngoài origin qua `shell.openExternal`, cửa sổ con cùng origin, hộp thoại lỗi khi khởi động thất bại; đặt `JOB_AGENT_APP_ROOT`, `JOB_AGENT_PACKAGED`, `PLAYWRIGHT_BROWSERS_PATH=<resources>/browsers`. |
| `scripts/build.mjs` | Bundle esbuild (`dist/cli.js`, `dist/server.js`, `dist/electron/main.js`; external `playwright`, `playwright-core`, `electron`). |
| `scripts/prepare-browsers.mjs`, `scripts/smoke-browsers.mjs`, `scripts/smoke-electron.mjs` | Tải Playwright Firefox + Chromium headless shell vào `build/browsers`; smoke test browser đi kèm (PDF render) và smoke test app Electron đã đóng gói. |
| `electron-builder.yml` | `appId: com.wenjijobs.desktop`, `productName: Wenji Jobs`; Windows x64 NSIS (`oneClick: false`, chọn thư mục cài, shortcut Desktop/Start Menu, `Wenji-Jobs-Setup-${version}-x64.exe`); Linux x64 AppImage + deb (`executableName: wenji-jobs`, `syncDesktopName: true`, desktopName `wenji-jobs.desktop`, dependency GTK/NSS/GBM/ALSA…, `Wenji-Jobs-${version}-${arch}.${ext}`); `extraResources` copy `web/`, `plugins/`, `build/browsers` và `THIRD_PARTY_NOTICES.md` vào app resources; `asarUnpack` cho `dist/server.js` + `playwright`/`playwright-core`. |
| `build/icon.ico`, `build/icons/*.png` | Icon cho Windows installer và Linux desktop (16–512 px). |
| `package.json`, `package-lock.json` | Thêm `electron@45.8.2`, `electron-builder`, `esbuild` (devDependencies) và scripts `build`, `prepare:browsers`, `smoke:browsers`, `smoke:electron`, `package:win`, `package:linux`; thêm `desktopName: wenji-jobs.desktop`, `homepage` tạm `https://wenji.local` (chờ tên miền chính thức). |
| `bin/job-agent.mjs` | Chạy `dist/cli.js` do `npm run build` tạo ra (báo lỗi nếu chưa build); `npm run cli` vẫn chạy qua `tsx`. |
| `.github/workflows/package.yml` | Workflow "Package desktop app" (manual + tag `v*`): Linux build + smoke (xvfb) + upload AppImage/deb; Windows build NSIS + smoke + upload `.exe`. |
| `THIRD_PARTY_NOTICES.md` | Sửa đường dẫn plugin ATS thành `plugins/ats/*.md`; thêm mục **Desktop packaging** (Electron MIT, electron-builder MIT, Playwright Apache-2.0 + browser builds, `THIRD_PARTY_NOTICES.md` được copy vào app resources). |
| `README.md`, `docs/04-setup-and-firefox-guide.md`, `docs/06-changes-and-limitations.md` | Hướng dẫn cài/build bản desktop Windows/Linux, ghi chú bản đã kèm Firefox/Chromium headless shell (bỏ `npx playwright install firefox` cho người dùng app, giữ cho CLI dev), giới hạn bản đầu. |

## 2. Ánh xạ yêu cầu → triển khai

| Yêu cầu | Triển khai |
|---|---|
| Đăng nhập Google website không cần mật khẩu/DB | `/job-agent/connect` dùng phiên Auth.js hiện có (chưa đăng nhập → `/signin?callbackUrl=...`); phê duyệt sinh auth code một lần (5 phút, hash SHA-256) + PKCE `S256` + redirect loopback; tool đổi code lấy Bearer token (90 ngày) qua `/api/job-agent/token` |
| Thay thế hoàn toàn DB gateway | Xoá `postgres-gateway.ts` + `pg` + owner/DB/object-storage config; mọi đọc dữ liệu qua `SnapshotGateway`; không còn đọc PostgreSQL trực tiếp |
| Đồng bộ một chiều website → tool | `GET /api/job-agent/sync` (phân trang keyset, public ACTIVE listings kèm full JD, profile/kỹ năng/CV) + `/api/job-agent/cv/base` + `/api/job-agent/cv/resumes/[id]/export`; `website-sync.ts` tải về `sync/snapshot.json` + `sync/objects/` |
| Tận dụng job data hiện có, không crawl trùng | Sync chỉ đọc `listings.scope='public' AND active AND lifecycle_status='ACTIVE'` từ website; không thêm crawler trong tool |
| Offline & tự đồng bộ | Snapshot cục bộ dùng không cần mạng; TTL mặc định 15 phút (`syncTtlMinutes`/`JOB_AGENT_SYNC_TTL_MINUTES`); `recommend`/`apply`/UI Tổng quan gọi `ensureFreshSync`; lỗi mạng/token giữ snapshot cũ kèm cảnh báo; banner "Dữ liệu đồng bộ đã cũ" |
| Bảo mật token & đồng bộ | Auth code/token DB chỉ lưu SHA-256 hash; code một lần 5 phút; token 90 ngày, revoke idempotent; owner lấy từ session/token (không query/body); loopback allowlist; không CORS, Bearer only, rate limit token theo IP; dữ liệu cá nhân đọc qua `withOwner` RLS; tool lưu token mã hoá AES-256-GCM `site_sync_token` trong SecretStore, không trả qua API/log/URL |
| Đăng xuất & thu hồi | `account logout`/nút Đăng xuất: gọi `/api/job-agent/revoke` (best effort), xoá secret `site_sync_token`, xoá toàn bộ cache `sync/`; 401 khi sync → báo đăng nhập lại, giữ snapshot cũ để đọc |
| CV từ dữ liệu đồng bộ | `cv.ts` ưu tiên override → PDF export đã đồng bộ → render resume document → CV base PDF đã đồng bộ → render CV base text; không còn đọc object storage nội bộ |
| Giao diện dùng không cần gõ lệnh | `job-agent ui` SPA cục bộ + API nội bộ + SSE; token ngẫu nhiên/cookie HttpOnly/SameSite Strict/Origin check; thẻ kết nối tài khoản website, nút đăng nhập Google/đồng bộ/đăng xuất, banner dữ liệu cũ; `npm run install-desktop` tạo lối tắt Desktop/menu |
| Manual selection | `jobs list`, `jobs show`, `select` (→ Pending), `skip` (→ Skipped), `queue`, `status` |
| AI recommendation | `recommend`: deterministic match tái sử dụng `extractJobRequirements` + `matchSkills` của website; LLM score 1–5 khi có key; lưu kết quả |
| Xem mức độ phù hợp CV/JD | `jobs show`/`recommend` hiển thị % kỹ năng khớp, thiếu required/preferred, lý do AI |
| Auto apply flow | `applyJob` + `fillForm` (browser tools + finish_form) + CV upload + `submitAndVerify` + lưu proof/trạng thái |
| Trình duyệt chính, quan sát được | `BrowserSession` dùng `playwright.firefox.launchPersistentContext({ headless: false })` cho Firefox (mặc định) hoặc `playwright.chromium.launchPersistentContext({ executablePath })` cho Chrome/Brave hệ thống; không có chế độ headless cho CLI |
| Quản lý phiên/cookie nền tảng | Profile bền riêng theo trình duyệt `~/.personal-job-agent/{firefox,chrome,brave}-profile`; `login <platform>` đăng nhập thủ công một lần; trạng thái đăng nhập tách theo engine trong `browser-logins.json` v2; test cookie persistence |
| Chọn trình duyệt Firefox/Chrome/Brave | `browser.engine`/`browser.executablePath` + env `JOB_AGENT_BROWSER`/`JOB_AGENT_BROWSER_EXECUTABLE_PATH`; resolver tự phát hiện Chrome/Brave hệ thống hoặc đường dẫn thủ công; `BrowserSession`; profile riêng từng engine; Settings UI/API validate; `doctor` báo trạng thái; không bundle Chromium, không fallback |
| Quản lý 6 trạng thái + lịch sử + chống trùng | `StateStore`: Pending/Processing/Applied/Failed/Requires Action/Skipped; lưu job, platform, timestamps, CV đã dùng, lỗi, confirmation, screenshot; dedup listing/jobId/URL; `submitAttemptedAt` chặn resubmit |
| Không mark Applied nếu chưa có xác nhận site | `submitAndVerify`: chỉ `submitted` khi trang đổi + LLM verdict có evidence; page không đổi → unknown → Requires Action |
| 36 nguồn hiện có + adapter architecture | `adapters/platforms/*.ts` cho 36 nguồn (đợt mở rộng 2026-12-30 thêm 19 adapter, gồm factory chung cho 6 portal JobOKO), `registry.ts` khớp source/host, `generic` fallback; thêm site = thêm file adapter |
| Không giả định site hỗ trợ auto apply | Bảng tương thích + `verification`/`supportLevel`; Ybox manual-only; login/CAPTCHA/anti-bot → Requires Action + hướng dẫn `login`/`open` thủ công |
| Gửi đơn cần xác nhận | Mặc định `autoSubmit=false`, hỏi `[y/N]` trước mỗi lần click; non-TTY từ chối gửi; chỉ bỏ qua khi `autoSubmit=true`/`--auto-submit` rõ ràng |
| Website không bị ảnh hưởng khi tool lỗi | Tool không import `src/` lúc chạy; landing page và file tải xuống tĩnh không gọi tool; website chỉ thêm route/API/bảng token độc lập, vẫn hoạt động khi tool không cài/không chạy |
| App desktop cho người dùng cuối | Electron `Wenji Jobs` dùng UI server cục bộ trong `BrowserWindow` (contextIsolation/sandbox, link ngoài qua trình duyệt hệ thống), bundle Playwright Firefox + Chromium headless shell; Windows x64 NSIS và Linux x64 AppImage/deb qua `electron-builder.yml`; dữ liệu vẫn ở `~/.personal-job-agent` |
| Đóng gói lặp lại được (local/CI) | `npm run build` (esbuild `dist/cli.js`, `dist/server.js`, `dist/electron/main.js`), `prepare:browsers`, `package:linux`/`package:win`, smoke `smoke:browsers`/`smoke:electron`; workflow `.github/workflows/package.yml` build artifact Linux + Windows |

## 3. Giới hạn & chức năng chưa hoàn thành/kiểm chứng

1. **Kiểm chứng trên site thật (1.1.0)**: đã gửi thử thật thành công trên 2 nền tảng công khai (2026-12-18, danh tính test `demo-ui@local.test`): **EAUT** (FPT Software Fresher Data Engineer — chuyển `/job-thank-you`, xác nhận "Chúc mừng! Đơn ứng tuyển của bạn đã được gửi thành công") và **NEU** (F88 IT Freshers 2027 — `POST /upload-cv` trả `{"error":false,"message":"Nộp CV thành công!"}` trong Firefox hiển thị). **Chưa kiểm chứng** các nền tảng cần đăng nhập, CAPTCHA/anti-bot, ATS quốc tế và luồng AI `job-agent apply` trên site thật. **Luồng đăng nhập Google + đồng bộ 1.2.0** được kiểm thử tự động (service/route với DB test, mock HTTP website trong `website-sync.test.ts`, UI server/CLI tests, smoke UI headless); chưa thực hiện đăng nhập Google thật + đồng bộ với website live trong quá trình phát triển 1.2.0.
2. **Adapter Việt Nam chủ yếu là guidance + preflight + generic LLM engine**, không hardcode từng bước DOM cho từng site. Khi site đổi DOM/nút bấm, độ tin cậy phụ thuộc model và guidance có thể cần cập nhật file adapter.
3. **Các nền tảng cần đăng nhập (ITviec, 123job, CareerLink, HRChannels, Hoteljob, TopDev, Vieclam24h, VietnamWorks, Vieclamtot, Vieclamnhamay, ...)** yêu cầu người dùng tự đăng nhập thủ công một lần (`job-agent login <platform>` hoặc `job-agent open <jobRef>`), sau đó phiên được giữ trong profile của trình duyệt đang chọn. Pilot 1.1.0 đã mở được trang đăng nhập ITviec (`https://itviec.com/sign_in`) và TopDev (`https://topdev.vn/`) trong Firefox hiển thị; **chưa đăng nhập thật** vì không có tài khoản test. `vieclamnhamay` cần đăng nhập, form chỉ nằm trong modal.
4. **CAPTCHA/MFA/anti-bot** (Cloudflare, reCAPTCHA, Turnstile, captcha text của CareerViet): tool dừng ở `Requires Action`, không có cơ chế giải/bypass. Nếu captcha xuất hiện ngay trong form (không phải trang challenge), việc dừng đúng phụ thuộc model tuân thủ prompt; chưa có bộ phát hiện DOM deterministic riêng cho mọi loại widget CAPTCHA.
5. **ATS quốc tế**: 14 plugin port từ AIHawk giữ mô tả selector theo kinh nghiệm của AIHawk; chưa chạy lại live trong môi trường này. Các luồng Workday/iCIMS tự tạo tài khoản + đọc mã email của AIHawk đã bị loại bỏ có chủ đích → cần đăng nhập thủ công.
6. **Freehire**: endpoint `/api/v1/go/...` bị connection reset từ môi trường khảo sát; xử lý redirect + ATS apply_path được unit test với fake browser, chưa live.
7. **Không ghi ngược tracking vào website**: đồng bộ chỉ một chiều website → tool; kết quả ứng tuyển nằm trong `state.json` của tool. Chưa có đồng bộ `application_tracking` hay bất kỳ ghi ngược nào lên website.
8. **CV**: dùng resume document mới nhất (`--doc` để chọn) hoặc CV base đã đồng bộ; **không đồng bộ "Hồ sơ ứng tuyển may đo" (`cv_tailoring_drafts`)** — có thể truyền `--cv <pdf>` nếu muốn dùng bản tailored đã xuất.
9. **Cookie trong profile trình duyệt** được bảo vệ bằng quyền thư mục 0700, không mã hoá thêm bởi tool; secrets riêng của tool (LLM key, token đồng bộ) mới được mã hoá AES-256-GCM 0600.
10. **Chất lượng phụ thuộc LLM**: form filling/verification cần model hỗ trợ tool-calling + JSON schema; model yếu có thể điền sai hoặc dừng sớm; loop watch/step cap/validation retry giảm rủi ro nhưng không loại bỏ hoàn toàn. LLM tiêu tốn chi phí theo số bước; `maxFormSteps` mặc định 80. Tool không đọc `LLM_API_KEY`/`LLM_*` của website nên cần key riêng hợp lệ (nhập trong Cài đặt hoặc `JOB_AGENT_LLM_API_KEY`); `doctor` chỉ kiểm tra key tồn tại, không xác thực với provider.
11. **Giới hạn tự động hoá theo nền tảng**: người dùng cần tự đánh giá ToS/giới hạn automation của từng site; tool không né tránh cơ chế chống bot và chỉ gửi số lượng nhỏ (5/giờ, 20/ngày mặc định).
12. **Desktop app Electron (Windows/Linux) & Local Web UI**: đã có bản đóng gói Electron 45.8.2 (`Wenji Jobs`, Windows x64 NSIS `Wenji-Jobs-Setup-1.2.0-x64.exe` build qua CI; Linux x64 AppImage `Wenji-Jobs-1.2.0-x86_64.AppImage` + deb `Wenji-Jobs-1.2.0-amd64.deb`) dùng cùng giao diện web cục bộ trong cửa sổ riêng, không cần Node/Playwright trên máy đích. Giới hạn bản đầu: **chưa ký số** (Windows SmartScreen cảnh báo); **chưa có auto-update**; **macOS ngoài phạm vi** (chưa build/đóng gói); **kích thước lớn** (~286 MB deb, ~360 MB AppImage) do bundle Electron + Playwright Firefox + Chromium headless shell; trên Windows `secret.key` vẫn là file mã hoá đơn thuần của tool, **chưa dùng DPAPI/safeStorage** của OS. `job-agent ui` từ mã nguồn vẫn mở SPA trong trình duyệt, bind `127.0.0.1`, token mỗi lần chạy; `npm run install-desktop` tạo lối tắt Desktop/menu nhưng vẫn cần Node/Playwright. Mỗi lần `ui` là một tiến trình/port riêng, dùng chung state/snapshot; đóng app/tiến trình UI thì giao diện ngừng hoạt động. Bản Windows mới được cấu hình và đưa vào workflow CI, **chưa build/smoke trực tiếp trên máy Windows** trong môi trường này.
13. **Chỉ đồng bộ/ứng tuyển listing công khai ACTIVE**: không hỗ trợ private job (tin dán tay) của website và không đồng bộ hồ sơ tailored drafts.
14. **Trình duyệt headed**: Firefox hiển thị đã được chạy thật trong pilot 1.1.0 (NEU submit thành công, mở trang đăng nhập ITviec/TopDev, mở trang xác nhận EAUT và chụp screenshot); CLI luôn mở headed khi người dùng chạy `login`/`open`/`apply` với trình duyệt đang chọn (Firefox/Google Chrome/Brave).
15. **Video demo trên landing page là video mô phỏng giao diện tool** (dựng bằng Playwright + ffmpeg, có nhãn "Demo mô phỏng quy trình" và dữ liệu demo), không phải bản ghi ứng tuyển thật trên website tuyển dụng. Hình minh họa SVG cũng dùng dữ liệu demo (`demo@example.test`, `Nguyễn Văn Demo`).
16. **Snapshot TTL & offline (1.2.0)**: snapshot có thể trễ tối đa `syncTtlMinutes` (mặc định 15 phút; UI cho 1–1440, env nhận số nguyên dương). Khi offline hoặc sync lỗi, tool dùng snapshot cũ kèm cảnh báo nên dữ liệu việc/CV có thể chưa phải mới nhất; nếu chưa từng đồng bộ thì không có dữ liệu để đọc. Snapshot + PDF là bản sao dữ liệu cá nhân trên máy, cần bảo vệ thư mục home (0700); logout xoá toàn bộ cache `sync/`.
17. **Token website 90 ngày, không refresh (1.2.0)**: token hết hạn hoặc bị thu hồi thì phải đăng nhập lại; chưa có refresh token, trang quản lý thiết bị/token trong `/settings` hay đăng nhập trên thiết bị từ xa (redirect chỉ chấp nhận loopback `127.0.0.1|localhost`). Website phải truy cập được từ máy lần đầu để đăng nhập/đồng bộ.
18. **Nâng cấp từ 1.1.0**: `config.json` dùng schema strict với khoá lạ nhưng tự động bỏ qua các khoá legacy `ownerEmail`/`ownerId`/`databaseUrl`/`objectStorageRoot`/`owner` khi đọc — không cần xoá thủ công; các biến `DATABASE_URL`/`JOB_AGENT_OWNER_*`/`OBJECT_STORAGE_ROOT` không còn tác dụng. Website cần chạy migration `0022_job_agent_sync.sql` trước khi kết nối.
19. **Không đồng bộ hai chiều**: không ghi trạng thái ứng tuyển/CV/hồ sơ ngược lên website; mọi thay đổi trên tool chỉ nằm cục bộ.
20. **Chọn trình duyệt (Firefox/Chrome/Brave)**: không kèm Chromium bản đầy đủ (bản desktop chỉ kèm Chromium headless shell để render CV/PDF), không hỗ trợ Edge/Opera/Safari, không tự fallback khi trình duyệt đã chọn thiếu hoặc đường dẫn thực thi không hợp lệ. Chrome/Brave dùng bản cài trên hệ thống (tự phát hiện hoặc nhập đường dẫn trong Cài đặt); luồng resolver/`BrowserSession`/UI được kiểm thử tự động (launcher giả lập cho Chrome/Brave, e2e Firefox thật), **chưa chạy live** với bản cài Google Chrome/Brave thật trong môi trường này. Mỗi engine có profile riêng (`firefox-profile`, `chrome-profile`, `brave-profile`) và `browser-logins.json` v2 tách trạng thái đăng nhập theo engine; đổi trình duyệt cần đăng nhập lại, không chuyển cookie giữa các trình duyệt; đổi trình duyệt/đường dẫn bị chặn khi tiến trình ứng tuyển chạy hoặc cửa sổ trình duyệt thủ công đang mở.
