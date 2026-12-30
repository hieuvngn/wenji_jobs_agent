# Kiến trúc tích hợp Personal AI Job Application Tool

## 1. Nguyên tắc

- Công cụ là package độc lập `job-agent/` (Node/TypeScript, CLI + **Local Web UI**) và **không** import `src/` của website lúc chạy; website vẫn hoạt động bình thường khi tool không cài/không chạy/lỗi. `tsconfig.json` gốc thêm `"job-agent"` vào `exclude` để typecheck website tách biệt.
- Giao diện đồ hoạ chạy như một web app cục bộ độc lập (`job-agent ui`, bind `127.0.0.1`, token ngẫu nhiên mỗi lần chạy), mở trong trình duyệt người dùng và có thể tạo lối tắt Desktop/menu; không phải một trang/module được nhúng vào website.
- **Không đọc PostgreSQL trực tiếp**: tool không dùng `DATABASE_URL`/role DB chỉ đọc và không còn `pg`; mọi lệnh đọc dữ liệu qua **snapshot cục bộ** đã đồng bộ từ website. Tầng này cô lập trong `SnapshotGateway` (`src/integration/snapshot-gateway.ts`), các phần còn lại làm việc với interface `PlatformGateway` (`src/integration/gateway.ts`).
- **Đồng bộ một chiều website → tool**: khi người dùng đồng ý kết nối trên website, tool nhận Bearer token qua luồng authorization code + PKCE (redirect loopback) rồi tải tin tuyển dụng công khai `ACTIVE`, hồ sơ/kỹ năng và CV/resume về `~/.personal-job-agent/sync/`. Không có đồng bộ ngược, không ghi vào DB website.
- **Không crawl lại việc làm**: tool dùng danh sách việc đã đồng bộ từ website (kèm full JD), không chạy crawler riêng.
- **Offline-friendly**: sau lần đồng bộ đầu, các thao tác đọc (`jobs list/show`, `profile show`, `cv prepare`) dùng snapshot cục bộ không cần mạng; khi snapshot quá hạn, `recommend`/`apply`/UI Tổng quan tự đồng bộ lại hoặc dùng snapshot cũ kèm cảnh báo.
- Trạng thái hàng đợi/kết quả ứng tuyển nằm trong state riêng của tool (`~/.personal-job-agent/state.json`), không ghi ngược `application_tracking`/CV/hồ sơ lên website — giữ vòng đời tách biệt và không phá service invariants/RLS của website.
- Tái sử dụng logic thuần đã có trong project: `extractRequirements` + `matchSkills` (đối chiếu kỹ năng), `resumeToPlainText`, `buildResumeHtml`, `createPlaywrightPdfRenderer` (tạo CV PDF dự phòng từ CV đã đồng bộ).

## 2. Kiến trúc thành phần

```mermaid
flowchart LR
  subgraph Tool["job-agent (máy người dùng)"]
    CLI[Local Control Interface\nCLI job-agent] --> AM[Application Manager\nqueue + state + secrets]
    UI[Local Control Interface\nLocal Web UI job-agent ui] --> AM
    UI --> REC[AI Matching Engine]
    UI --> BR[Browser Automation Layer\nPlaywright Firefox headed]
    CLI --> REC
    CLI --> BR
    CLI --> SYNC[Sync Client\nwebsite-sync.ts]
    UI --> SYNC
    AM --> SYNC
    SYNC --> STORE[Snapshot Store\nsync-store.ts]
    STORE --> SNAP[SnapshotGateway\nPlatformGateway]
    AM --> SNAP
    REC --> SNAP
    CLI --> SNAP
    AM --> ENG[Job Application Engine\nform fill + submit verify]
    ENG --> BR
    BR --> AD[Job Platform Adapters\n17 VN boards + ATS plugins]
    AD --> WEBSITES[(Job sites)]
    REC --> LLM[OpenAI-compatible / Anthropic LLM\noptional]
    ENG --> LLM
    STORE --> FS[(~/.personal-job-agent/sync\nsnapshot.json + objects/)]
  end
  SYNC -->|"HTTPS + Bearer token\n/api/job-agent/*"| API[Website Job-Agent Sync API\n/job-agent/connect · /api/job-agent/token|sync|revoke|cv/*]
  API --> SERVICE[job-agent-sync service\nwithOwner RLS + token hash]
  SERVICE --> DB[(Website PostgreSQL\njob_agent_tokens · job_agent_auth_codes)]
```

| Thành phần | File | Trách nhiệm |
|---|---|---|
| Local Control Interface (CLI) | `job-agent/src/cli.ts`, `src/commands/*` | Lệnh `ui`, `doctor`, `account login|status|sync|logout`, `jobs`, `profile`, `recommend`, `select`, `skip`, `queue`, `status`, `login`, `open`, `apply`, `answers`, `secrets`. |
| Local Control Interface (GUI) | `src/commands/ui.ts`, `src/ui/server.ts`, `src/ui/service.ts`, `web/index.html`, `web/app.js`, `web/app.css`, `bin/install-desktop.mjs` | Web app cục bộ tại `127.0.0.1`: auth token + cookie, static SPA, JSON API, SSE tiến trình, thẻ kết nối tài khoản website, hộp xác nhận gửi, quản lý Firefox thủ công, cài đặt LLM key/CV/answers, lối tắt Desktop. |
| Shared application runner | `src/engine/application-runner.ts` | Vòng lặp ứng tuyển dùng chung CLI/GUI: resolve target, chuẩn bị CV, cập nhật state, cổng xác nhận, hủy, log/trace redacted, kết quả trung thực. |
| Sync Client | `src/integration/website-sync.ts` | Sinh PKCE/state, dựng URL `/job-agent/connect`, đổi auth code lấy Bearer token (`/api/job-agent/token`), đồng bộ phân trang `/api/job-agent/sync`, tải PDF CV (`/api/job-agent/cv/base`, `/api/job-agent/cv/resumes/[id]/export`), thu hồi token (`/api/job-agent/revoke`), `getAccountStatus`, `ensureFreshSync`. |
| Snapshot Store | `src/integration/sync-store.ts` | Đọc/ghi nguyên tử `sync/snapshot.json` (0600), ghi object PDF theo `objects/<ownerUserId>/...` kiểm tra owner/chống path traversal (0600/0700), xoá cache khi logout, tính `snapshotIsStale`. |
| Integration Layer | `src/integration/gateway.ts`, `src/integration/snapshot-gateway.ts`, `src/integration/cv.ts`, `src/integration/answers.ts` | `PlatformGateway` đọc danh sách việc/hồ sơ từ snapshot; chuẩn bị CV text/PDF từ dữ liệu đã đồng bộ (PDF export đã tải, render resume document, CV base PDF/text); ghép answers từ hồ sơ + cấu hình cá nhân. |
| Application Manager | `src/store/state-store.ts`, `src/store/secrets.ts`, `src/config.ts` | State JSON nguyên tử (quyền 0600), 6 trạng thái, lịch sử, dedup, rate limit, chống retry sau khi đã click, mã hoá secret AES-256-GCM + key file 0600 (`llm_api_key`, `site_sync_token`), redaction. |
| AI Matching Engine | `src/matching/engine.ts`, `src/matching/llm.ts` | Deterministic skill match (tái sử dụng module website) + LLM score 1–5 có lý do; hoạt động không cần LLM key ở chế độ deterministic. |
| Browser Automation Layer | `src/browser/session.ts`, `src/browser/tools.ts` | `firefox.launchPersistentContext({ headless: false })`, profile bền (`firefox-profile/`), snapshot DOM + iframe, tool cho LLM, giới hạn upload đúng file CV, screenshot. |
| Job Application Engine | `src/engine/form-filler.ts`, `src/engine/submit.ts`, `src/engine/apply.ts`, `src/engine/prompts.ts` | Vòng lặp LLM điền form kiểu AIHawk; `finish_form`; loop watch; cổng xác nhận; submit một lần; verify bằng trang + LLM; proof + trạng thái; dry-run; hủy bằng Ctrl+C. |
| Job Platform Adapters | `src/adapters/registry.ts`, `src/adapters/platforms/*.ts` (guidance là chuỗi trong từng adapter; portal cùng nền dùng factory chung như `joboko.ts`), `plugins/ats/*.md` | Adapter khai báo cho 36 nguồn VN + adapter ATS cho redirect (freehire) + fallback generic. Thêm nền tảng mới = thêm file adapter + đăng ký registry/test, không sửa engine. |
| Website Consent & OAuth | `src/app/(public)/job-agent/connect/page.tsx`, `src/server/job-agent-sync/actions.ts`, `src/app/signin/page.tsx`, `src/lib/safe-return-to.ts` | Trang đồng ý hiển thị tài khoản Google + loại dữ liệu chia sẻ; chưa đăng nhập → `/signin?callbackUrl=...`; server action phê duyệt/từ chối sinh auth code hoặc redirect `access_denied`. |
| Website Sync API | `src/app/api/job-agent/{auth,token,sync,revoke}.ts`, `src/app/api/job-agent/cv/**` | `POST /api/job-agent/token` (đổi code + PKCE, rate limit IP), `GET /api/job-agent/sync?cursor=&limit=`, `GET /api/job-agent/cv/base`, `GET /api/job-agent/cv/resumes/[documentId]/export`, `POST /api/job-agent/revoke`; xác thực Bearer theo `token_hash`, trả `Cache-Control: no-store`. |
| Website Sync Service | `src/server/job-agent-sync/service.ts`, `src/server/resume-builder/service.ts`, `migrations/0022_job_agent_sync.sql` | Sinh/lưu hash auth code (5 phút, một lần) và token (90 ngày, thu hồi được); payload sync một chiều (profile/skills/CV + public ACTIVE listings kèm JD, cursor keyset giữ độ chính xác microsecond); đọc PDF CV/resume export hiện hành trong `withOwner`; bảng `job_agent_tokens`/`job_agent_auth_codes`. |

## 3. Luồng dữ liệu chính

### 3.1. Đăng nhập Google & đồng bộ snapshot

```mermaid
sequenceDiagram
  participant U as Người dùng
  participant T as job-agent (127.0.0.1:PORT)
  participant B as Trình duyệt hệ thống
  participant W as Website (Next.js)
  participant G as Google OAuth
  participant DB as Website DB

  U->>T: Bấm "Đăng nhập với Google (website)" / account login
  T->>T: Sinh state + PKCE S256, lưu pending (TTL 10 phút)
  T->>B: Mở {siteUrl}/job-agent/connect?redirect_uri=http://127.0.0.1:PORT/api/account/callback&state=...&code_challenge=...
  B->>W: GET /job-agent/connect
  alt Chưa có phiên website
    W->>B: 302 /signin?callbackUrl=/job-agent/connect...
    B->>W: Google sign-in (Auth.js)
    W->>B: Quay lại /job-agent/connect
  end
  U->>W: Bấm "Cho phép kết nối"
  W->>DB: Lưu hash auth code (5 phút, một lần)
  W->>B: 302 http://127.0.0.1:PORT/api/account/callback?code=...&state=...
  B->>T: GET /api/account/callback
  T->>T: Kiểm tra state, lấy code_verifier
  T->>W: POST /api/job-agent/token { code, code_verifier }
  W->>DB: Tiêu thụ code, lưu hash bearer token (hạn 90 ngày)
  W-->>T: { token, expiresAt, account }
  T->>T: Lưu token mã hoá SecretStore (site_sync_token)
  T->>W: GET /api/job-agent/sync?limit=200 (Bearer) + trang tiếp theo
  T->>W: GET /api/job-agent/cv/base + /cv/resumes/:id/export (Bearer)
  T->>T: Ghi sync/objects/* rồi ghi atomic sync/snapshot.json
  T->>B: 302 /?token=<runToken>&account=connected
  U->>T: Dùng UI/CLI trên snapshot cục bộ
```

- Website không import package `job-agent`; tool chỉ giao tiếp qua HTTP API bằng Bearer token. Code/token raw chỉ tồn tại ở client; DB website chỉ lưu hash SHA-256 (`code_hash`, `token_hash`).
- Auth code hạn 5 phút, tiêu thụ một lần trong transaction (`SELECT ... FOR UPDATE`), kiểm tra PKCE `S256`; token hạn 90 ngày, không có refresh token, thu hồi bằng `POST /api/job-agent/revoke`.
- `redirect_uri` chỉ chấp nhận loopback `http://127.0.0.1|localhost:<port>/api/account/callback` (không username/password, không query/hash). Query `limit` của sync clamp `1..200`, mặc định 200; cursor keyset giữ nguyên độ chính xác microsecond để không bỏ sót bản ghi khi phân trang. `profile` chỉ có ở trang đầu; các trang sau `profile: null`.
- Sync ghi object PDF trước, snapshot sau cùng: lỗi giữa chừng không ghi đè snapshot cũ; file đã tải dở dang có thể còn trong `objects/` nhưng không được tham chiếu và sẽ bị ghi đè/idempotent ở lần sync sau.
- Khi 401 (token hết hạn/bị thu hồi): sync dừng với thông báo đăng nhập lại, snapshot cũ vẫn dùng được, token không tự xoá để người dùng thấy trạng thái. Khi lỗi mạng và đã có snapshot: dùng snapshot cũ kèm cảnh báo (`syncWarning`/`error`).

### 3.2. Lựa chọn việc làm

1. `job-agent jobs list` gọi `SnapshotGateway.listJobs()` → lọc local trên snapshot (source khớp tuyệt đối, location/query chứa chuỗi case-insensitive, limit clamp 1–200, mặc định 30), giữ thứ tự snapshot (website đã lọc `scope='public' AND active AND lifecycle_status='ACTIVE'`).
2. `job-agent jobs show <id>` xem chi tiết + đối chiếu kỹ năng deterministic.
3. `job-agent select <id...>` thêm vào hàng đợi với trạng thái `Pending`; `job-agent skip <id...>` → `Skipped`.
4. `job-agent recommend` (và UI Gợi ý) gọi `ensureFreshSync` nếu snapshot thiếu/cũ, rồi chạy deterministic match + (nếu cấu hình LLM) AI score trên CV/JD/target; lưu kết quả vào `state.json` để xem lại.

### 3.3. Tự động ứng tuyển

```mermaid
sequenceDiagram
  participant U as User/CLI
  participant M as Application Manager
  participant G as SnapshotGateway
  participant E as Apply Engine
  participant F as Firefox (visible, persistent profile)
  participant L as LLM
  participant W as Job site

  U->>M: job-agent apply <id> (hoặc --all)
  M->>M: ensureFreshSync nếu snapshot thiếu/cũ
  M->>M: kiểm tra trùng, rate limit, trạng thái
  M->>G: lấy profile + CV đã đồng bộ + chuẩn bị PDF
  M->>E: applyJob(job, profile, cv, adapter)
  E->>F: launchPersistentContext(headless:false)
  E->>F: mở URL việc làm
  E->>E: preflight (login / challenge / closed)
  loop tối đa maxSteps
    E->>L: messages + browser tools + finish_form
    L->>E: tool calls
    E->>F: thực thi tool
    E->>L: kết quả tool (text)
  end
  L->>E: finish_form(ready, submit_selector) hoặc blocked
  E->>U: hiển thị tóm tắt + hỏi xác nhận (trừ khi --dry-run / autoSubmit)
  U->>E: xác nhận
  E->>F: click submit (1 lần)
  E->>F: chờ trang ổn định + text + :invalid + screenshot
  E->>L: structured verdict submitted/rejected/next_step/unknown
  E->>M: lưu proof + trạng thái (Applied / Failed / Requires Action)
```

- Chỉ `verdict=submitted` (bằng chứng từ website) mới chuyển `Applied`. Nếu chỉ click mà không xác nhận → `Requires Action`, lưu `submitAttemptedAt`, không tự gửi lại.
- `dry-run`: điền form, tìm nút gửi, **không click**; trạng thái `Requires Action` với lý do `dry_run` (chưa có `submitAttemptedAt`, có thể chạy lại).
- `autoSubmit` mặc định `false`; chỉ bật bằng `config.json` hoặc cờ `--auto-submit`.
- CAPTCHA/MFA/login page: không cố vượt; engine dừng với `Requires Action` và hướng dẫn người dùng đăng nhập thủ công qua `job-agent login <platform>` (phiên lưu trong Firefox profile) rồi chạy lại.

## 4. Giao diện cục bộ (Local Web UI)

- `job-agent ui [--port n] [--no-open]` tạo HTTP server chỉ bind `127.0.0.1` (mặc định cổng 4310, tự chọn cổng trống nếu bận), phục vụ SPA tĩnh trong `job-agent/web/` và tự mở trình duyệt.
- **Xác thực**: mỗi lần chạy sinh token ngẫu nhiên 24 byte; URL mở đầu có `?token=...`, server đặt cookie `ja_session` (`HttpOnly`, `SameSite=Strict`, `Path=/`) rồi frontend xoá token khỏi thanh địa chỉ. API chấp nhận token qua header `X-Job-Agent-Token`, query (cho SSE/ảnh) hoặc cookie; POST/PUT/DELETE kiểm tra `Origin` thuộc localhost. Không có CORS mở.
- **API nội bộ**: `/api/overview`, `/api/jobs`, `/api/recommend`, `/api/queue/*`, `/api/apply/start`, `/api/apply/:id/confirm`, `/api/apply/:id/cancel`, `/api/browser/*`, `/api/settings/*`, `/api/account`, `/api/account/login/start`, `/api/account/sync`, `/api/account/logout`, `/api/answers`, `/api/secrets`, `/api/cv/prepare`, `/api/proofs/:ref`, `/api/events` (SSE). Xử lý nghiệp vụ tái sử dụng các command/engine hiện có qua `src/ui/service.ts`.
- **Callback đăng nhập website**: `GET /api/account/callback` nằm ngoài cổng kiểm tra token UI (trình duyệt quay về từ website), chỉ hợp lệ với `state` đang chờ trong bộ nhớ server (TTL 10 phút, tối đa 5 pending, state dùng một lần). Callback đổi code + PKCE verifier, lưu `site_sync_token`, chạy sync đầu tiên (lỗi sync vẫn giữ token và redirect `account=connected&sync=failed`), rồi redirect `/?token=<runToken>&account=...`; lỗi được redact trước khi đưa vào query. `POST /api/account/login/start` trả `authorizeUrl` và mở trình duyệt hệ thống. `GET /api/account` trả trạng thái tài khoản/sync (không bao giờ trả token).
- **Tổng quan & stale banner**: `/api/overview` trả `account` (`hasToken`, `account`, `siteUrl`, `syncedAt`, `stale`, `jobCount`, `profileSummary`, lỗi/cảnh báo); nếu có token và snapshot cũ, server tự gọi `ensureFreshSync`; lỗi sync không làm fail overview mà gắn `syncWarning`/`error`. Giao diện hiển thị banner "Dữ liệu đồng bộ đã cũ" và nút mở Cài đặt.
- **Chạy nền & xác nhận**: `RunManager` gọi `runApplications` trong background, phát snapshot qua SSE (log đã redact, tiến độ, job kết quả). Khi engine tới cổng xác nhận, `RunManager` chuyển trạng thái `awaiting_confirmation` và chờ API confirm true/false tương ứng nút "Gửi đơn ứng tuyển"/"Không gửi"; hủy tiến trình abort signal và trả record chưa click về `Pending`/sau click về `Requires Action`.
- **Firefox thủ công**: nút đăng nhập/mở việc mở `FirefoxBrowser.open` visible persistent profile và giữ cửa sổ mở cho tới khi người dùng bấm "Đóng Firefox"; không chạy đồng thời với tiến trình apply (tránh khoá profile).
- **Cài đặt**: thẻ "Kết nối tài khoản website" lưu `siteUrl` qua `POST /api/settings/config` (validate `http(s)` trước khi ghi), nút đăng nhập Google/đồng bộ ngay/đăng xuất; các form LLM/giới hạn/CV/answers/secrets dùng `writeConfigFile` (validate zod strict, quyền 0600); LLM API key lưu mã hoá AES-256-GCM dưới tên `llm_api_key` và được `loadConfig` đọc làm fallback sau env/config, là nguồn key riêng của tool (tool không đọc `LLM_API_KEY`/`LLM_BASE_URL`/`LLM_MODEL` từ `.env` hay biến `LLM_*` của website). API không bao giờ trả lại giá trị secret.
- **Giới hạn**: không phải bản desktop đóng gói bằng Electron; người dùng cần cài Node/Playwright một lần (hướng dẫn/desktop launcher được tạo bằng `npm run install-desktop`). Giao diện tự tắt khi tiến trình `job-agent ui` dừng; mọi dữ liệu đến từ snapshot cục bộ, không đọc DB website.

## 5. Trạng thái ứng tuyển

| Trạng thái hiển thị | Mã | Ý nghĩa |
|---|---|---|
| Pending | `pending` | Đã chọn, chờ ứng tuyển |
| Processing | `processing` | Đang chạy; nếu tiến trình chết: chưa click → về `pending`, đã click → `requires_action` |
| Applied | `applied` | Website xác nhận đã nhận đơn (evidence + URL + screenshot) |
| Failed | `failed` | Lỗi trước khi gửi được (job đóng, trang lỗi, lỗi mạng, form từ chối) |
| Requires Action | `requires_action` | Cần người dùng: đăng nhập, CAPTCHA, thiếu thông tin, đã click nhưng chưa xác nhận, dry-run, cần xác nhận gửi |
| Skipped | `skipped` | Người dùng bỏ qua, trùng lặp, hoặc tin đã đóng |

Mỗi bản ghi lưu: snapshot công việc (listingId, jobId, source, title, company, URL), nền tảng, thời gian tạo/bắt đầu/kết thúc, CV đã dùng (loại, id, đường dẫn, sha256), trạng thái, lý do/lỗi, `confirmation` (verdict, evidence, finalUrl, screenshotPath, trích text), `submitAttemptedAt`, `steps`, lịch sử chuyển trạng thái.

## 6. Bảo mật & an toàn

- **Website — token & code**: auth code 32 byte base64url chỉ trả một lần, DB lưu SHA-256 hash, hạn 5 phút, tiêu thụ một lần (`FOR UPDATE` + `consumed_at`); Bearer token 32 byte, DB lưu `token_hash`, hạn 90 ngày, `revoked_at`, cập nhật `last_used_at`. Không log raw code/token/verifier; DB website không lưu dữ liệu cá nhân ngoài `owner_user_id` + metadata token; hai bảng token/code không bật RLS vì cần tra theo hash trước khi biết owner, xoá user cascade cả hai.
- **Website — OAuth/PKCE & scope**: chỉ chấp nhận redirect loopback port tường minh `/api/account/callback`; PKCE `S256` + `state`; owner lấy từ session khi phê duyệt và từ token khi gọi API, không từ query/body; API `/api/job-agent/*` chỉ nhận Bearer (không dùng cookie phiên website), không mở CORS, trả `Cache-Control: no-store`; `POST /api/job-agent/token` có rate limit IP; revoke idempotent trả 204 kể cả token đã thu hồi/không tồn tại, thiếu/sai header trả 401. Dữ liệu cá nhân (hồ sơ, CV, resume) đọc trong `withOwner` nên RLS tiếp tục chặn chéo tài khoản; jobs chỉ lọc `scope='public' AND active AND lifecycle_status='ACTIVE'`.
- **Tool — token & snapshot**: token đồng bộ lưu mã hoá AES-256-GCM trong `secrets.json` (khoá `site_sync_token`, key file `secret.key` 0600); không nằm trong `config.json`, snapshot, state, log hay URL redirect; API UI không trả token. Snapshot `sync/snapshot.json` và PDF trong `sync/objects/` ghi nguyên tử quyền 0600, thư mục 0700; object key phải bắt đầu bằng `<ownerUserId>/`, chặn `..`/backslash/absolute. Logout thu hồi token trên website, xoá secret và xoá toàn bộ thư mục `sync/`.
- **Secrets khác**: `~/.personal-job-agent/secrets.json` mã hoá AES-256-GCM; key file `secret.key` quyền 0600; state/proof/log cũng 0600/0700. Không ghi mật khẩu/cookie/token vào log, trace hay state; redaction lọc các giá trị secret đã biết + pattern `sk-...`, `Authorization: Bearer ...`, `Cookie: ...` trong mọi output ghi file.
- **CV upload**: browser tool chỉ chấp nhận upload từ danh sách file CV/attachment đã chuẩn bị (không cho model upload đường dẫn tuỳ ý). CV PDF đồng bộ chỉ được đọc/ghi trong thư mục `sync/objects` của tool.
- **Không bypass CAPTCHA/MFA/anti-bot**; không tự đăng ký tài khoản; không đăng nhập bằng Google/LinkedIn và không đọc mailbox; phiên đăng nhập trên nền tảng tuyển dụng chỉ đến từ Firefox profile do người dùng đăng nhập thủ công. (Đăng nhập Google chỉ dùng để kết nối tài khoản website Wenji jobs, không cấp quyền cho nền tảng tuyển dụng.)
- **Giới hạn tần suất**: mặc định 5 đơn/giờ, 20 đơn/ngày (tính theo lần đã click submit), cấu hình được.
- **Chống trùng**: chặn theo `listingId`, `jobId` (job đã gom nhóm), canonical URL; bản ghi đã `applied`/`processing` hoặc đã có `submitAttemptedAt` không tự chạy lại; muốn chạy lại sau khi đã click phải dùng cờ `--allow-resubmit` sau khi người dùng tự kiểm tra website.
- **Hủy**: Ctrl+C đặt cờ abort; trước khi click → trả về `Pending`; sau khi click → tiếp tục ghi nhận/đánh dấu `Requires Action`, không giả vờ đã hủy.

## 7. Lựa chọn kiến trúc & đánh đổi

- **Thay DB gateway read-only bằng API đồng bộ + snapshot (v1.2.0)**: cách cũ (`PostgresPlatformGateway` đọc `DATABASE_URL`) buộc người dùng giữ chuỗi kết nối DB, cấu hình owner thủ công, phụ thuộc schema nội bộ và không dùng được khi website ở xa/qua mạng hoặc không có quyền DB. Cách mới dùng chính Google Auth.js của website, cấp token qua trang đồng ý (PKCE + loopback + consent), đồng bộ qua HTTP API có phân trang, lưu snapshot cục bộ: không cần credentials DB trên máy người dùng, dữ liệu cá nhân vẫn qua RLS `withOwner` phía website, token thu hồi được, hoạt động offline sau lần sync đầu, và quyền truy cập dữ liệu được người dùng phê duyệt rõ ràng. Đánh đổi: phát sinh tầng sync/token + migration `job_agent_tokens`/`job_agent_auth_codes`, dữ liệu có thể trễ theo TTL (mặc định 15 phút), snapshot là bản sao dữ liệu cá nhân trên máy cần bảo vệ (0600/0700), và không gồm private jobs/tailored drafts. Việc đọc DB trực tiếp được loại bỏ hoàn toàn (`pg` đã xoá khỏi `job-agent/package.json`).
- **Port core sang TypeScript thay vì gọi Python AIHawk**: tránh runtime Python/dependency nặng, tận dụng trực tiếp Playwright đã có, kiểm soát được Firefox persistent context/tool schema/redaction; giữ nguyên giá trị cốt lõi của AIHawk (prompt/plugin/verify/loop-watch/proof).
- **JSON store + snapshot thay vì SQLite**: đủ cho quy mô cá nhân, không thêm native dependency; ghi nguyên tử bằng file tạm + rename; dễ test/backup.
- **Một chiều website → tool, không ghi ngược**: giữ vòng đời ứng tuyển độc lập, tránh xung đột tracking/RLS của website. Kết quả đầy đủ nằm trong state của tool; đồng bộ tracking hai chiều không nằm trong phạm vi 1.2.0.
