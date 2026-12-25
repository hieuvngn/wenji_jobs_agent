# Hướng dẫn cài đặt, cấu hình trình duyệt và tài khoản tuyển dụng

## 1. Cài đặt tool

Có hai cách dùng tool:

- **Bản desktop Electron** (khuyến nghị cho người dùng cuối, Windows/Linux): cài bằng bộ cài đóng gói, đã kèm sẵn Firefox/Chromium headless shell — không cần Node.js hay Playwright (xem **mục 1.1**).
- **Từ mã nguồn / CLI** (cho phát triển hoặc dùng CLI): cần Node.js >= 22.13 và Playwright Firefox (xem **mục 1.2**).

### 1.1. Cài bản desktop (Windows & Linux)

Bản đóng gói Electron đã đi kèm **Playwright Firefox** và **Playwright Chromium headless shell** (dùng để render CV/PDF), nên **không cần** chạy `npx playwright install firefox` hay cài Node.js trên máy đích.

- **Windows x64 (NSIS)**: chạy `Wenji-Jobs-Setup-1.2.0-x64.exe`, chọn thư mục cài đặt; bộ cài tạo lối tắt Desktop và Start Menu. Bản này **chưa ký số** nên Windows SmartScreen có thể cảnh báo.
- **Linux x64 (deb, khuyến nghị)**: `sudo apt install ./Wenji-Jobs-1.2.0-amd64.deb` (apt tự cài dependency GTK/GBM/ALSA... và tích hợp sandbox/desktop entry).
- **Linux x64 (AppImage)**: `chmod +x Wenji-Jobs-1.2.0-x86_64.AppImage && ./Wenji-Jobs-1.2.0-x86_64.AppImage`. AppImage cần FUSE: cài `libfuse2` (Ubuntu < 24.04) hoặc `libfuse2t64`/gói tương ứng, hoặc chạy `./Wenji-Jobs-1.2.0-x86_64.AppImage --appimage-extract-and-run` nếu không có FUSE. Trên Ubuntu 23.10+/24.04, nếu AppImage báo lỗi SUID sandbox/AppArmor (unprivileged user namespaces), hãy dùng bản `.deb`, hoặc workaround bằng `--no-sandbox` (không khuyến nghị — giảm bảo mật) hoặc `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.
- Artifact nằm trong `release/`; bản chạy trực tiếp trên Linux là `release/linux-unpacked/wenji-jobs`.

Sau khi cài, mở **Wenji Jobs** từ menu/Desktop là vào ngay giao diện (cửa sổ Electron). Dữ liệu vẫn lưu ở `~/.personal-job-agent` (Windows: `%USERPROFILE%\.personal-job-agent`), dùng chung với CLI nếu bạn chạy thêm từ mã nguồn. Đăng nhập Google mở trình duyệt hệ thống. Bản đầu chưa có auto-update và chưa hỗ trợ macOS; kích thước bộ cài lớn (khoảng vài trăm MB) do đóng gói Electron + Firefox + Chromium headless shell. Hướng dẫn tự build bộ cài trên Windows xem `docs/07-windows-build-guide.md`; hướng dẫn chung/Linux xem `README.md`, mục **Đóng gói app desktop (Windows & Linux)**.

### 1.2. Cài từ mã nguồn / CLI

Từ repo tool (clone riêng), chạy tại thư mục gốc repo; từ gói tải xuống, `cd job-agent` trước.

```bash
npm install
npx playwright install firefox
```

- `npm install` cài các dependency của tool (`playwright@1.65.2`, `zod`, `tsx`, `typescript`, `vitest`). Tool là package riêng; không sửa dependency của website. Tool **không** cần `pg` hay chuỗi kết nối PostgreSQL.
- `npx playwright install firefox` tải bản Firefox do Playwright điều khiển (khoảng 110–150 MB) và **chỉ cần khi dùng Firefox** (trình duyệt mặc định) từ mã nguồn/CLI — người dùng bản desktop đã có sẵn Firefox đi kèm. Nếu chọn **Google Chrome** hoặc **Brave**, tool dùng bản cài trên hệ thống nên **không cần** `npx playwright install chromium` và có thể bỏ qua bước tải Firefox; nếu tool không tự phát hiện được, nhập đường dẫn thực thi trong **Cài đặt → Trình duyệt** (xem mục 4).
- Trên Linux, khi chạy từ mã nguồn/CLI và thiếu thư viện hệ thống mới chạy `npx playwright install-deps` (với Firefox có thể dùng `npx playwright install-deps firefox`; cần quyền sudo). Người dùng bản desktop không cần Node/Playwright: nên cài bản `.deb` (khai báo sẵn dependency) hoặc cài các gói hệ thống tương ứng (GTK/GBM/ALSA/NSS/ATK...) nếu dùng AppImage.
- Kiểm tra nhanh: `./bin/job-agent.mjs doctor` (báo trình duyệt đang chọn, nguồn, đường dẫn, profile và việc phát hiện Chrome/Brave). `./bin/job-agent.mjs` cần chạy `npm run build` trước (dùng `dist/cli.js`); `npm run cli -- ...` vẫn chạy trực tiếp qua `tsx`.

### 1.3. Mở giao diện đồ hoạ (không cần gõ lệnh)

```bash
./bin/job-agent.mjs ui          # hoặc: npm run ui
```

Lệnh mở giao diện web cục bộ (mặc định `http://127.0.0.1:4310/?token=...`, tự chọn cổng trống nếu bận) và tự mở trình duyệt. Token chỉ dùng cho phiên cục bộ này; không mở cổng ra LAN. Trong giao diện:

1. **Cài đặt → Kết nối tài khoản website**: nhập/kiểm tra **Địa chỉ website** (`siteUrl`, ví dụ `http://localhost:3000`), bấm **Lưu địa chỉ**, rồi bấm **Đăng nhập với Google (website)**. Trình duyệt mở trang đồng ý của website (nếu chưa có phiên sẽ qua `/signin?callbackUrl=...` để đăng nhập Google); bấm **Cho phép kết nối**. Sau khi kết nối, tool lưu token, đồng bộ lần đầu và hiển thị tên/email, lần đồng bộ gần nhất, số việc cùng nút **Đồng bộ ngay** / **Đăng xuất**.
2. **Tổng quan**: xem trạng thái tài khoản/đồng bộ (banner **Dữ liệu đồng bộ đã cũ** nếu snapshot quá hạn), trạng thái LLM/trình duyệt/hồ sơ, kiểm tra hệ thống.
3. **Cài đặt** → nhập LLM API key (lưu mã hoá), chọn/tạo CV, câu trả lời ứng tuyển, giới hạn giờ/ngày.
4. **Việc làm & gợi ý** → tìm/lọc việc từ snapshot đã đồng bộ, xem chi tiết, chạy AI gợi ý, bấm **Chọn ứng tuyển** hoặc **Bỏ qua**.
5. **Hàng đợi ứng tuyển** → chọn phạm vi, CV, bật/tắt **Chạy thử (dry run)**, bấm **Bắt đầu**; khi AI điền xong, hộp thoại xác nhận hiện ra để bạn bấm **Gửi đơn ứng tuyển** hoặc **Không gửi**; có thể bấm **Hủy tiến trình** giữa chừng.
6. **Trình duyệt & đăng nhập** → bấm **Mở đăng nhập** cạnh một nền tảng để mở trình duyệt đang chọn (Firefox/Google Chrome/Brave), tự đăng nhập thủ công rồi quay lại bấm **Đóng** (nút ghi tên trình duyệt, ví dụ **Đóng Google Chrome**). Khi nền tảng đã hiện **Đã đăng nhập**, dùng nút **Đăng xuất** trên thẻ nền tảng để xoá cookie phiên trong profile của trình duyệt đang chọn và trạng thái đã lưu của trình duyệt đó; nút **Đăng xuất** ở chân thanh bên dùng để ngắt kết nối tài khoản website.
7. **Cài đặt → Trình duyệt**: chọn **Firefox (Playwright)**, **Google Chrome** hoặc **Brave**; xem trạng thái tự phát hiện từng trình duyệt; với Chrome/Brave nhập **Đường dẫn thực thi (tùy chọn)** nếu cần rồi bấm **Lưu trình duyệt**. Chi tiết xem mục 4.

Tạo lối tắt mở giao diện mà không cần terminal (Linux desktop entry):

```bash
npm run install-desktop
```

Lệnh tạo `~/.local/share/applications/personal-job-agent.desktop` và bản sao trên `~/Desktop/` (nếu có) trỏ tới `node .../bin/job-agent.mjs ui`. Lối tắt này dành cho cách chạy từ mã nguồn (vẫn cần Node/Playwright đã cài một lần và đã chạy `npm run build` vì `bin/job-agent.mjs` dùng `dist/cli.js`); nếu dùng bản desktop Electron thì mở app **Wenji Jobs** trực tiếp. CLI `job-agent ...` vẫn hoạt động song song và dùng chung state/profile trình duyệt/snapshot.

### 1.4. Chuẩn bị phía website & đăng nhập Google

- Website cần đã chạy migration `migrations/0022_job_agent_sync.sql` (tạo bảng `job_agent_tokens`, `job_agent_auth_codes`): `npm run db:migrate` ở thư mục gốc project.
- Cấu hình Google OAuth trên website **không đổi**: Authorized redirect URI vẫn là `${APP_URL}/api/auth/callback/google` (ví dụ `http://localhost:3000/api/auth/callback/google`).
- Redirect của tool khi kết nối là loopback `http://127.0.0.1:<port>/api/account/callback` (cổng lấy động, không cần khai báo trước trên Google Console). Trang đồng ý là `{siteUrl}/job-agent/connect`; tool chỉ chấp nhận redirect loopback, không hỗ trợ đăng nhập từ thiết bị từ xa.
- Đăng nhập website bằng CLI (tuỳ chọn):

```bash
./bin/job-agent.mjs account login          # mở trình duyệt; --no-open để tự copy URL
./bin/job-agent.mjs account status         # email, siteUrl, syncedAt, stale, số job, tóm tắt hồ sơ
./bin/job-agent.mjs account sync           # đồng bộ lại snapshot + CV
./bin/job-agent.mjs account logout         # thu hồi token website + xoá token/cache sync/
```

- Dữ liệu đồng bộ (một chiều website → tool): tin công khai `ACTIVE` kèm full JD; hồ sơ (vị trí/địa điểm/lương/active/phiên bản/ngôn ngữ CV), kỹ năng đã duyệt; CV base text + PDF gốc, resume documents và PDF export hiện hành. Không gồm private jobs hay hồ sơ ứng tuyển may đo (`cv_tailoring_drafts`).
- Snapshot nằm ở `~/.personal-job-agent/sync/snapshot.json` (0600) + `~/.personal-job-agent/sync/objects/<ownerUserId>/...` (0600). Token lưu mã hoá trong SecretStore (`site_sync_token`), hạn 90 ngày, không có refresh token; hết hạn/bị thu hồi thì đăng nhập lại. Logout xoá token và toàn bộ cache `sync/`.

## 2. Biến môi trường và `config.json`

Thứ tự ưu tiên: CLI (`--home`) > biến `JOB_AGENT_*` > `~/.personal-job-agent/config.json` > secret mã hoá `llm_api_key` (nhập từ giao diện) > mặc định. Riêng `siteUrl`: `JOB_AGENT_SITE_URL` > `siteUrl` trong `config.json` > `APP_URL` trong `.env` của repo (tool chỉ tự đọc `.env` cho `APP_URL`) > `http://localhost:3000`. Tool **không** đọc `DATABASE_URL`, `OBJECT_STORAGE_ROOT`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` hay biến `LLM_*` khác của website.

| Biến | Mặc định | Ý nghĩa |
|---|---|---|
| `JOB_AGENT_HOME` | `~/.personal-job-agent` | Thư mục state, secrets, sync snapshot/CV, profile trình duyệt (`firefox-profile`, `chrome-profile`, `brave-profile`), CV, proofs, logs |
| `JOB_AGENT_BROWSER` | `firefox` | Trình duyệt dùng cho toàn tool: `firefox`, `chrome` hoặc `brave` (ghi đè `config.json` `browser.engine`) |
| `JOB_AGENT_BROWSER_EXECUTABLE_PATH` | trống (tự động phát hiện) | Đường dẫn thực thi thủ công cho Chrome/Brave (hỗ trợ `~`); bỏ qua với Firefox (ghi đè `config.json` `browser.executablePath`) |
| `JOB_AGENT_SITE_URL` | `APP_URL` trong repo `.env`, rồi `http://localhost:3000` | Địa chỉ website Wenji jobs để đăng nhập/đồng bộ (phải là `http://` hoặc `https://` hợp lệ) |
| `JOB_AGENT_SYNC_TTL_MINUTES` | `15` | Snapshot cũ hơn số phút này thì `recommend`/`apply`/UI Tổng quan tự đồng bộ lại (UI giới hạn 1–1440) |
| `JOB_AGENT_LLM_PROVIDER` | `openai` | Nhà cung cấp: `openai`, `anthropic`, `google` (Gemini OpenAI-compatible) hoặc `custom` |
| `JOB_AGENT_LLM_API_FORMAT` | theo provider; `openai` với custom | Định dạng API cho Custom provider: `openai` (OpenAI Compatible) hoặc `anthropic` (Anthropic Compatible) |
| `JOB_AGENT_LLM_BASE_URL` | theo provider; bắt buộc với `custom` | Base URL (OpenAI: `https://api.openai.com/v1`, Anthropic: `https://api.anthropic.com`, Google: `https://generativelanguage.googleapis.com/v1beta/openai`) |
| `JOB_AGENT_LLM_API_KEY` | — (hoặc nhập ở Cài đặt giao diện) | API key LLM riêng của bạn (không bắt buộc cho deterministic matching, bắt buộc cho auto-apply) |
| `JOB_AGENT_LLM_MODEL` | theo provider: `gpt-4o-mini` / `claude-sonnet-4-5` / `gemini-2.5-flash` | Model điền form |
| `JOB_AGENT_MATCH_MODEL` | bằng model trên | Model chấm điểm phù hợp (có thể dùng model rẻ hơn) |
| `JOB_AGENT_LLM_TIMEOUT_MS` | `180000` | Timeout mỗi request LLM |
| `JOB_AGENT_MAX_APPLICATIONS_PER_HOUR` | `5` | Giới hạn số lần click gửi mỗi giờ |
| `JOB_AGENT_MAX_APPLICATIONS_PER_DAY` | `20` | Giới hạn số lần click gửi mỗi ngày |
| `JOB_AGENT_MAX_FORM_STEPS` | `80` | Số bước tool-calling tối đa cho một form |
| `JOB_AGENT_AUTO_SUBMIT` | `false` | `1` để bỏ qua câu hỏi xác nhận trước khi gửi (không khuyến nghị) |
| `JOB_AGENT_DRY_RUN` | `false` | `1` để mặc định điền thử, không gửi |
| `JOB_AGENT_DELAY_BETWEEN_JOBS_MS` | `2000` | Nghỉ giữa các việc trong một lượt `apply --all` |
| `JOB_AGENT_TRACE` | tắt | `1` để ghi trace đã redact vào `logs/` |

`config.json` trong home hỗ trợ các khoá: `siteUrl`, `syncTtlMinutes`, `browser` (`engine`, `executablePath`), `llm` (`provider`, `apiFormat`, `baseUrl`, `apiKey`, `model`, `matchModel`, `timeoutMs`), `maxApplicationsPerHour`, `maxApplicationsPerDay`, `maxFormSteps`, `autoSubmit`, `dryRun`, `delayBetweenJobsMs`. Schema là strict với khoá lạ, nhưng khi nâng cấp từ v1.1.0 các khoá legacy `ownerEmail`, `ownerId` (và `databaseUrl`, `objectStorageRoot`, `owner` nếu có) được tự động bỏ qua khi đọc `config.json` — không cần xoá thủ công. Khuyến nghị **không** đặt `apiKey` trong `config.json`; hãy nhập qua **Cài đặt → LLM API key & nhà cung cấp** trong giao diện để lưu mã hoá trong `secrets.json` (tên `llm_api_key`, quyền 0600). Key này là key riêng của tool, không bị ảnh hưởng bởi `LLM_API_KEY` trong `.env` của website (tool không đọc); vẫn thấp hơn `JOB_AGENT_LLM_API_KEY` / `config.json`.

Không cần tạo role PostgreSQL hay khai báo `DATABASE_URL`/`JOB_AGENT_OWNER_EMAIL`/`JOB_AGENT_OWNER_ID`. Người dùng chỉ cần đăng nhập Google trên website một lần để tool nhận Bearer token (xem mục 1.4). Token nằm trong SecretStore (`site_sync_token`), không nằm trong `config.json`.

## 3. Cấu hình LLM

Tool hỗ trợ giao thức kiểu OpenAI và Anthropic:
- **OpenAI** — `POST {baseUrl}/chat/completions`, mặc định `https://api.openai.com/v1`, model `gpt-4o-mini`.
- **Anthropic** — Anthropic Messages API `POST {baseUrl}/v1/messages` (`x-api-key`, `anthropic-version`), mặc định `https://api.anthropic.com`, model `claude-sonnet-4-5`.
- **Google** — Gemini qua endpoint tương thích OpenAI, mặc định `https://generativelanguage.googleapis.com/v1beta/openai`, model `gemini-2.5-flash`.
- **Custom provider** — tự nhập Base URL và chọn **OpenAI Compatible** hoặc **Anthropic Compatible**; model mặc định theo định dạng (`gpt-4o-mini` / `claude-sonnet-4-5`).

Tool **không** sử dụng LLM API key/endpoint của website: mỗi người dùng tự nhập key riêng ở **Cài đặt → LLM API key & nhà cung cấp** (lưu mã hoá) hoặc đặt `JOB_AGENT_LLM_API_KEY`. Dữ liệu gửi cho LLM gồm: JD/tin tuyển dụng, CV text, câu trả lời form, và nội dung trang ứng tuyển trong lúc điền/xác minh. Chỉ cấu hình nhà cung cấp mà bạn chấp nhận xử lý dữ liệu cá nhân này.

Không có API key: `recommend` vẫn chạy bằng đối chiếu kỹ năng deterministic (tái sử dụng `extractJobRequirements` + `matchSkills` của website); lệnh `apply` sẽ báo lỗi cấu hình trước khi mở trình duyệt.

## 4. Cấu hình trình duyệt và phiên đăng nhập

### 4.1. Chọn trình duyệt

Tool dùng **một trình duyệt chung** cho đăng nhập thủ công, ứng tuyển, đăng xuất và CLI: **Playwright Firefox** (mặc định), **Google Chrome** hoặc **Brave** (bản cài trên hệ thống). Không có Chromium bản đầy đủ đi kèm (bản desktop chỉ kèm Chromium headless shell để render CV/PDF) và tool **không tự fallback** sang trình duyệt khác: nếu trình duyệt đã chọn thiếu hoặc đường dẫn sai, tool báo lỗi kèm hướng dẫn.

- `browser.engine` (`firefox` mặc định | `chrome` | `brave`) hoặc `JOB_AGENT_BROWSER`; ưu tiên biến môi trường > `config.json` > mặc định.
- `browser.executablePath` hoặc `JOB_AGENT_BROWSER_EXECUTABLE_PATH`: đường dẫn thực thi thủ công cho Chrome/Brave (hỗ trợ `~`); trống = tự động phát hiện. Không áp dụng cho Firefox (Firefox luôn dùng Playwright Firefox).
- `npx playwright install firefox` chỉ cần khi dùng Firefox từ mã nguồn/CLI (bản desktop đã kèm sẵn). Chrome/Brave dùng bản cài trên máy (Playwright Chromium chỉ điều khiển tiến trình đó) nên **không cần** `npx playwright install chromium`. Nếu Linux thiếu thư viện hệ thống, người dùng mã nguồn/CLI mới cần `npx playwright install-deps` (hoặc `npx playwright install-deps firefox`); người dùng bản desktop nên cài bản `.deb` (khai báo dependency) hoặc cài các gói hệ thống tương ứng (GTK/GBM/ALSA/NSS...) nếu dùng AppImage.
- Tự động phát hiện (khi `executablePath` trống): Chrome/Brave được tìm theo PATH và các vị trí cài phổ biến trên Linux, macOS, Windows (danh sách đầy đủ trong `job-agent/README.md`, mục 5). Không tìm thấy → cài trình duyệt hoặc nhập đường dẫn thực thi trong **Cài đặt → Trình duyệt**. Đường dẫn thủ công phải tồn tại, là file và (trên Linux/macOS) có quyền thực thi.
- Mỗi trình duyệt có profile riêng trong `~/.personal-job-agent/` (0700): `firefox-profile/`, `chrome-profile/`, `brave-profile/`. Cookie/phiên không dùng chung; `browser-logins.json` v2 lưu trạng thái **Đã đăng nhập** riêng cho từng trình duyệt (file v1 cũ được đọc như của Firefox). **Khi đổi trình duyệt**, profile mới chưa có phiên nên bạn cần đăng nhập lại thủ công từng nền tảng; quay lại trình duyệt cũ thì phiên/trạng thái cũ vẫn còn.
- Không thể đổi trình duyệt/đường dẫn khi tiến trình ứng tuyển đang chạy hoặc cửa sổ trình duyệt thủ công đang mở. Khi lưu, tool kiểm tra Playwright Firefox (nếu chọn Firefox) hoặc Chrome/Brave phải tồn tại và thực thi được; nếu lỗi, cấu hình cũ giữ nguyên.

**Thiết lập trong giao diện**: vào **Cài đặt → Trình duyệt**, chọn **Firefox (Playwright)**, **Google Chrome** hoặc **Brave**; xem trạng thái tự phát hiện (“Tìm thấy: …” hoặc “Không tìm thấy”) cho từng trình duyệt; với Chrome/Brave có thể nhập **Đường dẫn thực thi (tùy chọn)** (để trống = tự phát hiện) rồi bấm **Lưu trình duyệt**. Khi chọn Firefox, ô đường dẫn bị ẩn nhưng đường dẫn đã lưu cho Chrome/Brave vẫn được giữ nguyên.

```json
{
  "browser": {
    "engine": "chrome",
    "executablePath": "/usr/bin/google-chrome"
  }
}
```

### 4.2. Phiên đăng nhập

- Tool **luôn mở trình duyệt hiển thị** (`headless: false`) từ CLI để bạn quan sát; không dùng cửa sổ ẩn danh. Profile của trình duyệt đang chọn nằm ở `~/.personal-job-agent/<engine>-profile/` (quyền 0700) và được giữ giữa các lần chạy, nên cookie/phiên đăng nhập còn hiệu lực không cần đăng nhập lại — miễn là vẫn dùng cùng trình duyệt.
- Đăng nhập thủ công một lần cho từng nền tảng:

```bash
./bin/job-agent.mjs login itviec
./bin/job-agent.mjs login careerviet
./bin/job-agent.mjs login topdev
# ... xem danh sách: ./bin/job-agent.mjs login <không truyền tham số>
```

Lệnh này mở trang đăng nhập (hoặc trang chủ nền tảng nếu chưa xác định được URL đăng nhập chính xác) trong trình duyệt đang chọn (Firefox/Google Chrome/Brave); bạn tự đăng nhập (kể cả MFA/captcha nếu có), xong bấm Enter ở terminal. Trong giao diện, làm tương tự bằng nút **Mở đăng nhập** ở tab **Trình duyệt & đăng nhập**, rồi bấm **Đóng** (nút ghi tên trình duyệt đang dùng, ví dụ **Đóng Google Chrome**) khi đăng nhập xong — không cần thao tác terminal. Tool **không** nhập mật khẩu, **không** tạo tài khoản, **không** đọc email/OTP và **không** vượt CAPTCHA.

- Với trang công ty/ATS (Workday, iCIMS, ...) được chuyển hướng từ freehire: dùng `./bin/job-agent.mjs open <jobRef>` mở trang trong cùng profile của trình duyệt đang chọn, đăng nhập thủ công rồi đóng; sau đó chạy lại `apply` — phiên sẽ được tái sử dụng.
- Không có lệnh nào bật headless cho apply; test tích hợp dùng Firefox headless cục bộ trên form localhost (chỉ trong test, không phải hành vi của CLI).
- Cookie trong profile trình duyệt không được mã hoá bởi tool; hãy bảo vệ thư mục home (0700) và không chia sẻ/backup công khai. Với Firefox, có thể đặt master password nếu muốn.

## 5. Tài khoản tuyển dụng & bí mật

- Tạo tài khoản trực tiếp trên website tuyển dụng bằng trình duyệt (không cần đưa mật khẩu cho tool).
- Nếu cần lưu một secret tham khảo (token, mã nội bộ), dùng:

```bash
./bin/job-agent.mjs secrets set my_token "..."
./bin/job-agent.mjs secrets list        # chỉ hiện tên
```

Secret được mã hoá AES-256-GCM trong `secrets.json`, khoá ở `secret.key` (0600), không được gửi vào prompt LLM và không xuất hiện trong log/state. Token đồng bộ website được tool tự lưu dưới tên `site_sync_token` trong cùng SecretStore; `secrets list` chỉ hiện tên, không bao giờ hiện giá trị.

- Câu trả lời bổ sung cho form (không phải bí mật) nằm ở `answers.json`:

```bash
./bin/job-agent.mjs answers set phone "+84..."
./bin/job-agent.mjs answers set expected_salary "20 triệu"
./bin/job-agent.mjs answers set cv_public_url "https://..."   # cần cho HUST (form hỏi link CV)
```

Thông tin cơ bản (họ tên, email, điện thoại, địa điểm, website) được tự suy ra từ resume document mới nhất + profile đồng bộ từ website; `answers.json` ghi đè khi trùng khoá.

## 6. CV sử dụng khi ứng tuyển

`cv prepare` (và `apply`) chuẩn bị file PDF từ dữ liệu đã đồng bộ:

1. `--cv <path>` nếu truyền.
2. Resume document (`--doc <id>` hoặc mới nhất): dùng bản PDF đã xuất hiện hành đã đồng bộ về `~/.personal-job-agent/sync/objects/<ownerUserId>/...` (`resume_pdf_exports` + file tải qua `/api/job-agent/cv/resumes/[id]/export`); nếu chưa có thì render bằng chính HTML renderer của website (`buildResumeHtml` + `createPlaywrightPdfRenderer`, Chromium headless cục bộ, đã tắt JS) và lưu vào `~/.personal-job-agent/cv/`.
3. CV base đã upload (`cv_bases.original_object_key`): dùng PDF gốc đã đồng bộ qua `/api/job-agent/cv/base` nếu có.
4. Render text CV base (`cv_bases.content` đã đồng bộ trong snapshot/profile) thành PDF đơn giản.

Không có "hồ sơ ứng tuyển may đo" (`cv_tailoring_drafts`) trong snapshot; nếu muốn dùng bản tailored đã xuất, truyền `--cv <pdf>` hoặc upload ở giao diện. Chỉ file CV đã chuẩn bị mới được phép upload qua browser tool; model không thể upload đường dẫn tuỳ ý khác. Trong giao diện, tab **Cài đặt → CV & tài liệu** cho phép tạo PDF từ resume document hoặc tải lên PDF khác (tối đa 10 MB, kiểm tra magic `%PDF-`); ở tab **Hàng đợi** có thể chọn CV cụ thể cho lượt chạy.

## 7. Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| `Playwright Firefox is not installed` | Chỉ gặp khi chạy từ mã nguồn/CLI với Firefox (mặc định): chạy `npx playwright install firefox`; bản desktop đóng gói đã kèm Firefox nên không cần bước này. Hoặc chuyển sang Google Chrome/Brave đã cài trong **Cài đặt → Trình duyệt** |
| `cannot open display` / thiếu thư viện hệ thống | Cần desktop session (DISPLAY/Wayland) để mở trình duyệt hiển thị; khi chạy từ mã nguồn/CLI và thiếu thư viện mới chạy `npx playwright install-deps` (hoặc `npx playwright install-deps firefox`); người dùng bản desktop cài bản `.deb` (khai báo dependency) hoặc cài các gói hệ thống tương ứng (GTK/GBM/ALSA/NSS...) nếu dùng AppImage |
| `Không tìm thấy Google Chrome` / `Không tìm thấy Brave` / `Không tìm thấy trình duyệt ...` | Trình duyệt đang chọn chưa được cài hoặc không tự phát hiện được: cài trình duyệt đó, hoặc nhập **Đường dẫn thực thi (tùy chọn)** trong **Cài đặt → Trình duyệt** rồi bấm **Lưu trình duyệt**. Với Firefox từ mã nguồn/CLI, chạy `npx playwright install firefox` |
| `Đường dẫn thực thi ... không hợp lệ hoặc không thể thực thi` / `đường dẫn "..." không tồn tại hoặc không thể thực thi` | Đường dẫn Chrome/Brave đã nhập không phải file thực thi được (hoặc không tồn tại): kiểm tra lại đường dẫn (hỗ trợ `~`), sửa hoặc xoá trống để tự phát hiện trong **Cài đặt → Trình duyệt** |
| `Không mở được ... (profile ..., executable ...)` (`BROWSER_LAUNCH_FAILED`) | Trình duyệt đã tìm thấy nhưng không khởi chạy được: kiểm tra trình duyệt còn hoạt động, đường dẫn đúng, đóng cửa sổ khác đang dùng cùng profile (`firefox-profile`/`chrome-profile`/`brave-profile`), rồi thử lại; `doctor` báo đường dẫn/profile đang dùng |
| `Không thể đổi trình duyệt khi ...` / `Không thể đổi cấu hình khi tiến trình ứng tuyển đang chạy` | Đang có tiến trình ứng tuyển chạy hoặc cửa sổ trình duyệt thủ công mở; chờ/hủy tiến trình hoặc đóng cửa sổ rồi lưu lại trong **Cài đặt → Trình duyệt** |
| `Chưa có dữ liệu đồng bộ từ website...` | Đăng nhập website: **Cài đặt → Đăng nhập với Google (website)** hoặc `job-agent account login`, rồi `job-agent account sync` |
| `Chưa đăng nhập website...` | Chạy `job-agent account login` hoặc đăng nhập lại trong giao diện Cài đặt |
| `Phiên đăng nhập website đã hết hạn hoặc bị thu hồi` | Token 90 ngày hết hạn hoặc đã logout/thu hồi; đăng nhập lại bằng `job-agent account login` hoặc nút đăng nhập trong Cài đặt. Snapshot cũ vẫn đọc được cho tới khi đăng nhập lại |
| `Không kết nối được website` / `siteUrl` sai | Kiểm tra website đang chạy và `siteUrl` (`JOB_AGENT_SITE_URL`, `config.json.siteUrl`, `APP_URL` trong `.env`, hoặc ô **Địa chỉ website** trong Cài đặt); `doctor` kiểm tra `site` |
| Không thấy trang đồng ý / lỗi Google OAuth | Kiểm tra Google Console của website vẫn có redirect `${APP_URL}/api/auth/callback/google`; đảm bảo đã chạy migration `0022_job_agent_sync.sql` (`npm run db:migrate`) và đăng nhập website bằng Google |
| Banner `Dữ liệu đồng bộ đã cũ` | Snapshot cũ hơn `syncTtlMinutes` (mặc định 15 phút) hoặc lần tự đồng bộ gần nhất lỗi; bấm **Đồng bộ ngay** hoặc `job-agent account sync` khi có mạng |
| `Invalid config.json` khi nâng cấp từ 1.1.0 | Các khoá legacy `ownerEmail`/`ownerId` (và `databaseUrl`/`objectStorageRoot`/`owner`) được tự động bỏ qua khi đọc; lỗi còn lại thường do khoá gõ sai trong `~/.personal-job-agent/config.json` |
| `Requires Action` lý do `login` | Chạy `job-agent login <platform>` (hoặc `job-agent open <jobRef>` với ATS), đăng nhập tay, chạy lại `apply <jobRef>` |
| `Requires Action` lý do `captcha` | Không có cơ chế vượt CAPTCHA; mở `job-agent open <jobRef>` xử lý tay nếu nền tảng cho phép, hoặc đăng nhập để dùng luồng tài khoản, rồi chạy lại |
| `Requires Action` `unconfirmed_after_submit` | Đã click nhưng trang chưa xác nhận. **Kiểm tra website trước**; chỉ dùng `--allow-resubmit` nếu chắc chắn đơn chưa được gửi |
| `Rate limit reached` | Chờ tới thời điểm reset hoặc tăng giới hạn trong `config.json` (cân nhắc tuân thủ ToS) |
| `LLM request failed (HTTP 401): API key expired` | Nhập key mới ở giao diện **Cài đặt → LLM API key** (lưu mã hoá) hoặc đặt `JOB_AGENT_LLM_API_KEY` bằng key còn hiệu lực; tool không dùng `LLM_API_KEY` trong `.env` của website. `doctor` chỉ kiểm tra key có tồn tại, không gọi provider để xác thực |
| Giao diện báo `Phiên làm việc không hợp lệ` (403) | Token hết hiệu lực khi server dừng/khởi động lại; mở lại từ lệnh `job-agent ui` hoặc lối tắt desktop |
| Cổng 4310 đang dùng | Tool tự thử cổng kế tiếp (tối đa +20); URL đúng được in ra ở terminal |
| Nút `Mở đăng nhập` bị khoá | Đang có tiến trình ứng tuyển chạy hoặc đã có cửa sổ trình duyệt thủ công mở; đóng cửa sổ/hủy trước khi mở tiếp |
| `State file corrupt` | Khôi phục/backup `state.json`; tool không tự xoá dữ liệu |
