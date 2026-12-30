# Personal AI Job Application Tool (`job-agent`) — v1.2.0

Công cụ độc lập (Node/TypeScript, CLI + **giao diện web cục bộ**) giúp cá nhân tự động tìm, đánh giá và ứng tuyển việc làm bằng **trình duyệt hiển thị** (**Firefox** mặc định qua Playwright, hoặc **Google Chrome**/**Brave** đã cài trên máy). Tool đồng bộ **một chiều website → tool** dữ liệu việc làm/CV/hồ sơ từ website Wenji jobs qua **đăng nhập Google** (Bearer token cấp qua trang đồng ý), lưu snapshot cục bộ, và tái sử dụng core của [AIHawk / Jobs_Applier_AI_Agent](https://github.com/hieuvngn/Jobs_Applier_AI_Agent) (vòng lặp LLM điền form, plugin ATS, xác minh sau khi gửi, proof/redaction).

- **Không phải module của website**: tool không import `src/` lúc chạy và website vẫn hoạt động bình thường khi tool không cài/không chạy/lỗi. Website chỉ thêm các route đồng bộ `/api/job-agent/*`, trang đồng ý `/job-agent/connect` và bảng token riêng. Repo tool tự chứa: các module resume/matching dùng chung được vendor trong `src/website/`.
- **Giao diện đồ hoạ cục bộ**: `job-agent ui` mở web UI tại `127.0.0.1` (token ngẫu nhiên mỗi lần chạy, cookie `HttpOnly`/`SameSite=Strict`), hoặc tạo lối tắt Desktop/menu bằng `npm run install-desktop` — dùng bằng nút bấm, không cần gõ lệnh.
- **Không crawl lại việc làm**: đồng bộ tin tuyển dụng công khai ACTIVE (kèm full JD) từ website qua API có Bearer token.
- **Không đọc PostgreSQL trực tiếp**: tool không dùng `DATABASE_URL`, không cần role DB chỉ đọc; mọi lệnh đọc dữ liệu qua snapshot đã đồng bộ (`~/.personal-job-agent/sync/`).
- **Một chiều, không ghi vào website**: trạng thái hàng đợi/kết quả nằm ở `~/.personal-job-agent/state.json`; tool không ghi ngược tracking/CV/hồ sơ lên website.
- **Hoạt động offline sau khi đã đồng bộ**: đọc snapshot vẫn chạy khi mất mạng; khi snapshot cũ cần đồng bộ lại mà không kết nối được, tool dùng snapshot cũ kèm cảnh báo.
- **An toàn mặc định**: hỏi xác nhận trước khi gửi, không tự gửi nếu thiếu xác nhận, không vượt CAPTCHA/MFA, không tự đăng nhập/tạo tài khoản trên nền tảng tuyển dụng, giới hạn 5 đơn/giờ và 20 đơn/ngày, chống gửi trùng.

Tài liệu chi tiết (trong `docs/` của repo này và trong gói tải xuống):

- `docs/01-source-repository-audit.md` — phân tích repo nguồn AIHawk.
- `docs/02-integration-architecture.md` — kiến trúc tích hợp website API + sync client + snapshot gateway.
- `docs/03-platform-compatibility.md` — bảng tương thích 36 nền tảng + ATS.
- `docs/04-setup-and-firefox-guide.md` — cài đặt, đăng nhập Google/website, cấu hình trình duyệt/tài khoản.
- `docs/05-test-report.md` — kết quả kiểm thử thực tế.
- `docs/06-changes-and-limitations.md` — file thay đổi, giới hạn, việc chưa kiểm chứng.
- `docs/07-windows-build-guide.md` — hướng dẫn build bộ cài desktop Windows x64 trên máy Windows (PowerShell, kiểm tra, xử lý lỗi).

## 1. Yêu cầu

- Node.js >= 22.13 (đã test trên Node 24).
- `npm` (hoặc pnpm/yarn tương đương).
- Trình duyệt: mặc định là **Playwright Firefox** — chạy `npx playwright install firefox` khi chạy từ mã nguồn/CLI (bản desktop đóng gói đã kèm sẵn, không cần bước này). **Google Chrome** hoặc **Brave** dùng bản cài trên hệ thống và **không cần** `npx playwright install chromium`; nếu tool không tự phát hiện được, nhập đường dẫn thực thi trong **Cài đặt → Trình duyệt**. Chi tiết lựa chọn trình duyệt xem mục **5. Chọn trình duyệt**.
- Tài khoản Google của bạn trên website Wenji jobs và địa chỉ website truy cập được từ máy (mặc định `http://localhost:3000`; xem `siteUrl` bên dưới). Website cần đã chạy migration `0022_job_agent_sync.sql`.
- LLM API tương thích OpenAI/Anthropic cho tính năng điền form; người dùng tự chọn nhà cung cấp **OpenAI**, **Anthropic**, **Google Gemini** hoặc **Custom provider** (Base URL dạng OpenAI Compatible / Anthropic Compatible) và nhập key riêng trong giao diện Cài đặt (tool không dùng API/key của website). Chấm điểm phù hợp vẫn chạy deterministic nếu không có key.
- Môi trường desktop để cửa sổ trình duyệt hiển thị (Linux cần `DISPLAY`/Wayland). Chỉ khi chạy từ mã nguồn/CLI và thiếu thư viện hệ thống mới chạy `npx playwright install-deps` (với Firefox có thể dùng `npx playwright install-deps firefox`); người dùng bản desktop Linux nên cài bản `.deb` (khai báo sẵn dependency) hoặc cài các gói hệ thống tương ứng (GTK/GBM/ALSA/NSS…) nếu dùng AppImage.

## 2. Cài đặt

Từ repo tool (clone riêng), chạy tại thư mục gốc repo; từ gói tải xuống, `cd job-agent` trước.

```bash
npm install
npm run build                    # cần trước khi gọi ./bin/job-agent.mjs (dùng dist/cli.js)
npx playwright install firefox   # chỉ cần cho Firefox (mặc định); Chrome/Brave dùng bản cài hệ thống
```

Chạy thử:

```bash
npm run cli -- --help
npm run cli -- doctor
```

Hoặc sau khi `npm link` (hoặc gọi `./bin/job-agent.mjs`, sau khi đã chạy `npm run build`):

```bash
./bin/job-agent.mjs doctor
```

## 3. Đăng nhập Google & đồng bộ dữ liệu

Tool không còn đọc DB website. Lần đầu sử dụng, bạn kết nối tool với tài khoản website bằng Google (Auth.js) để website cấp Bearer token, sau đó tool tải dữ liệu về snapshot cục bộ:

1. Trong giao diện: **Cài đặt → Kết nối tài khoản website**, kiểm tra/nhập **Địa chỉ website** (`siteUrl`), bấm **Lưu địa chỉ**, rồi bấm **Đăng nhập với Google (website)**.
2. Tool mở `{siteUrl}/job-agent/connect` kèm PKCE (`S256`), `state` và redirect loopback `http://127.0.0.1:<port>/api/account/callback`. Nếu trình duyệt chưa có phiên website, website chuyển sang `/signin?callbackUrl=...` để bạn đăng nhập Google.
3. Bạn bấm **Cho phép kết nối** trên trang đồng ý; website sinh auth code một lần (hạn 5 phút), chuyển về loopback; tool đổi code + `code_verifier` thành Bearer token (hạn **90 ngày**) qua `POST /api/job-agent/token`, lưu token vào SecretStore và đồng bộ lần đầu.
4. Khi đã kết nối, thẻ tài khoản hiển thị tên/email, lần đồng bộ gần nhất, số việc làm và hai nút **Đồng bộ ngay** / **Đăng xuất**; **Tổng quan** hiển thị banner **Dữ liệu đồng bộ đã cũ** khi snapshot quá hạn với nút mở Cài đặt.

Bằng CLI (tuỳ chọn):

```bash
./bin/job-agent.mjs account login          # mở trình duyệt; thêm --no-open để tự copy URL
./bin/job-agent.mjs account status         # tài khoản, siteUrl, lần sync, stale, số job, hồ sơ (không gọi mạng)
./bin/job-agent.mjs account sync           # đồng bộ lại toàn bộ snapshot + CV
./bin/job-agent.mjs account logout         # thu hồi token trên website (best effort) + xoá token và cache sync/
```

Cấu hình `siteUrl`: `JOB_AGENT_SITE_URL` (env) > `siteUrl` trong `~/.personal-job-agent/config.json` > `APP_URL` trong `.env` của repo > mặc định `http://localhost:3000`. URL phải là `http://` hoặc `https://` hợp lệ.

**Dữ liệu được đồng bộ** (một chiều website → tool):

- Tin tuyển dụng công khai `ACTIVE` kèm full JD (`listings` công khai) — không crawl lại, không gồm private jobs.
- Hồ sơ cá nhân (vị trí/địa điểm/lương mong muốn, trạng thái, phiên bản, ngôn ngữ CV), kỹ năng đã duyệt.
- CV: CV base text + PDF gốc, resume documents kèm `data`, và các PDF export hiện hành. Không gồm "hồ sơ ứng tuyển may đo" (`cv_tailoring_drafts`).

**Snapshot & tự đồng bộ**:

- Snapshot nằm tại `~/.personal-job-agent/sync/snapshot.json` (quyền 0600) và PDF CV tại `~/.personal-job-agent/sync/objects/<ownerUserId>/...` (0600, thư mục 0700).
- TTL mặc định **15 phút**, đổi bằng `JOB_AGENT_SYNC_TTL_MINUTES` hoặc `syncTtlMinutes` trong `config.json`/giao diện Cài đặt (1–1440 phút).
- `recommend`, `apply` và lần tải Tổng quan của giao diện tự động gọi đồng bộ khi snapshot thiếu hoặc cũ hơn TTL.
- Offline: các thao tác đọc snapshot (`jobs list`, `jobs show`, `profile show`, `cv prepare`) vẫn chạy. Nếu cần đồng bộ lại nhưng mất mạng hoặc token hết hạn, tool dùng snapshot cũ kèm cảnh báo; nếu chưa từng đồng bộ, tool báo lỗi rõ ràng.
- Token lưu mã hoá AES-256-GCM trong SecretStore dưới tên `site_sync_token`; không ghi token vào `config.json`, snapshot, state hay log và API giao diện không bao giờ trả lại token. Token trên website chỉ lưu hash SHA-256, hết hạn sau 90 ngày và có thể thu hồi. **Đăng xuất** thu hồi token trên website, xoá token cục bộ và xoá toàn bộ cache `sync/`.

**Lưu ý cấu hình website**: Google OAuth trên website vẫn cấu hình redirect `${APP_URL}/api/auth/callback/google`; redirect của tool luôn là loopback `http://127.0.0.1:<port>/api/account/callback` (không hỗ trợ đăng nhập từ thiết bị từ xa). Website cần chạy migration `0022_job_agent_sync.sql` (bảng `job_agent_tokens`, `job_agent_auth_codes`).

## 4. Cấu hình tối thiểu

Tool chỉ tự đọc `.env` của repo cho khoá `APP_URL` làm fallback cho `siteUrl` nếu biến môi trường và `config.json` chưa đặt. Tool **không** đọc `DATABASE_URL`, `OBJECT_STORAGE_ROOT`, `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL` hay biến `LLM_*` của website: LLM chỉ dùng key riêng do bạn nhập trong **Cài đặt** của giao diện (lưu mã hoá), trong `config.json`, hoặc qua biến `JOB_AGENT_LLM_*`.

```bash
export JOB_AGENT_SITE_URL="http://localhost:3000"  # địa chỉ website Wenji jobs (mặc định http://localhost:3000)
export JOB_AGENT_SYNC_TTL_MINUTES="15"             # snapshot cũ hơn bao nhiêu phút thì tự đồng bộ lại (mặc định 15)
export JOB_AGENT_BROWSER="firefox"                 # firefox (mặc định) | chrome | brave
export JOB_AGENT_BROWSER_EXECUTABLE_PATH=""        # tùy chọn cho chrome/brave; bỏ trống để tự phát hiện
export JOB_AGENT_LLM_PROVIDER="openai"             # openai | anthropic | google | custom
export JOB_AGENT_LLM_API_KEY="..."                 # key LLM riêng của bạn (hoặc nhập trong giao diện Cài đặt)
export JOB_AGENT_LLM_MODEL="gpt-4o-mini"           # mặc định: OpenAI gpt-4o-mini, Anthropic claude-sonnet-4-5, Google gemini-2.5-flash

# Custom provider: tự nhập Base URL và chọn định dạng API
export JOB_AGENT_LLM_PROVIDER="custom"
export JOB_AGENT_LLM_API_FORMAT="openai"           # openai = OpenAI Compatible | anthropic = Anthropic Compatible
export JOB_AGENT_LLM_BASE_URL="https://your-llm.example/v1"
```

Hoặc tạo `~/.personal-job-agent/config.json`:

```json
{
  "siteUrl": "http://localhost:3000",
  "syncTtlMinutes": 15,
  "browser": {
    "engine": "firefox"
  },
  "maxApplicationsPerHour": 5,
  "maxApplicationsPerDay": 20,
  "maxFormSteps": 80,
  "autoSubmit": false,
  "delayBetweenJobsMs": 2000
}
```

Schema `config.json` là strict với khoá lạ, nhưng khi đọc file tool tự động bỏ qua các khoá legacy từ v1.1.0 (`ownerEmail`, `ownerId`, `databaseUrl`, `objectStorageRoot`, `owner`) — không cần xoá thủ công khi nâng cấp. `JOB_AGENT_HOME` đổi thư mục lưu trữ (mặc định `~/.personal-job-agent`). Xem bảng biến đầy đủ trong `docs/04-setup-and-firefox-guide.md`.

## 5. Chọn trình duyệt

Tool dùng **một trình duyệt chung** cho đăng nhập thủ công, ứng tuyển, đăng xuất và CLI: **Firefox** (mặc định, qua Playwright), **Google Chrome** hoặc **Brave** (dùng bản cài trên hệ thống). Không có Chromium bản đầy đủ đi kèm (bản đóng gói desktop chỉ kèm Chromium headless shell để render CV/PDF) và **không tự fallback** sang trình duyệt khác: nếu trình duyệt đã chọn thiếu hoặc đường dẫn không hợp lệ, tool báo lỗi kèm hướng dẫn.

**Cấu hình** (ưu tiên `JOB_AGENT_*` > `config.json` > mặc định):

| Khoá / biến môi trường | Giá trị | Ý nghĩa |
|---|---|---|
| `browser.engine` / `JOB_AGENT_BROWSER` | `firefox` (mặc định) \| `chrome` \| `brave` | Trình duyệt dùng cho toàn tool |
| `browser.executablePath` / `JOB_AGENT_BROWSER_EXECUTABLE_PATH` | đường dẫn file thực thi (hỗ trợ `~`) hoặc trống | Đường dẫn thủ công cho Chrome/Brave; trống = tự động phát hiện. Không áp dụng cho Firefox (Firefox luôn dùng Playwright Firefox) |

```json
{
  "browser": {
    "engine": "chrome",
    "executablePath": "/usr/bin/google-chrome"
  }
}
```

```bash
export JOB_AGENT_BROWSER="chrome"                                  # firefox | chrome | brave
export JOB_AGENT_BROWSER_EXECUTABLE_PATH="/usr/bin/google-chrome"  # tùy chọn; bỏ trống để tự phát hiện
```

**Tự động phát hiện** (khi `executablePath` trống):

- **Google Chrome**: PATH `google-chrome`/`google-chrome-stable`; Linux thêm `/usr/bin/google-chrome`, `/usr/bin/google-chrome-stable`, `/opt/google/chrome/google-chrome`; macOS `/Applications/Google Chrome.app/Contents/MacOS/Google Chrome` và `~/Applications/...`; Windows `%PROGRAMFILES%`, `%PROGRAMFILES(X86)%`, `%LOCALAPPDATA%` + PATH.
- **Brave**: PATH `brave-browser`/`brave`; Linux thêm `/usr/bin/brave-browser`, `/usr/bin/brave`, `/opt/brave.com/brave/brave-browser`, `/snap/bin/brave`; macOS `/Applications/Brave Browser.app/Contents/MacOS/Brave Browser` và `~/Applications/...`; Windows `%PROGRAMFILES%`, `%PROGRAMFILES(X86)%`, `%LOCALAPPDATA%` + PATH.
- **Firefox**: bản Playwright Firefox (`npx playwright install firefox`).

Chrome/Brave dùng bản cài trên máy (Playwright Chromium chỉ điều khiển tiến trình đó), **không cần** `npx playwright install chromium`. Đường dẫn thực thi thủ công phải tồn tại, là file và (trên Linux/macOS) có quyền thực thi; nếu không, tool báo lỗi thay vì âm thầm chuyển sang trình duyệt khác.

**Profile & trạng thái đăng nhập theo trình duyệt**:

| Trình duyệt | Thư mục profile trong `~/.personal-job-agent/` (0700) |
|---|---|
| Firefox (mặc định) | `firefox-profile/` |
| Google Chrome | `chrome-profile/` |
| Brave | `brave-profile/` |

- Mỗi trình duyệt dùng profile riêng; cookie/phiên đăng nhập **không dùng chung** giữa các trình duyệt.
- `browser-logins.json` (0600) dùng **phiên bản 2**, lưu trạng thái **Đã đăng nhập** riêng cho từng trình duyệt dưới `browsers.<engine>.platforms` (chỉ tên cookie phát hiện được và thời điểm, không lưu giá trị cookie). File v1 cũ được tự đọc như của Firefox; khi ghi sẽ ghi v2.
- **Khi đổi trình duyệt**, profile mới chưa có phiên nên trạng thái đăng nhập của trình duyệt mới bắt đầu rỗng — bạn cần đăng nhập lại thủ công từng nền tảng trong trình duyệt mới. Quay lại trình duyệt cũ thì phiên/trạng thái cũ vẫn còn.
- **Không thể đổi trình duyệt/đường dẫn** khi tiến trình ứng tuyển đang chạy hoặc cửa sổ trình duyệt thủ công đang mở; hãy chờ, hủy hoặc đóng cửa sổ trước. Khi lưu, tool kiểm tra Playwright Firefox (nếu chọn Firefox) hoặc Chrome/Brave phải tồn tại và thực thi được; nếu lỗi, cấu hình cũ giữ nguyên.
- Trong **Cài đặt → Trình duyệt**: chọn trình duyệt, xem trạng thái tự phát hiện của từng trình duyệt, nhập **Đường dẫn thực thi (tùy chọn)** cho Chrome/Brave và bấm **Lưu trình duyệt**. `doctor` báo trình duyệt đang chọn, nguồn (`playwright`/`manual`/`auto`), đường dẫn, profile và việc phát hiện Chrome/Brave.

## 6. Giao diện đồ hoạ (không cần gõ lệnh)

```bash
./bin/job-agent.mjs ui
# hoặc: npm run ui
```

Lệnh này khởi động giao diện web cục bộ tại `http://127.0.0.1:4310` (nếu bận tự chọn cổng trống kế tiếp) và tự mở trình duyệt. Mỗi lần chạy tạo token truy cập ngẫu nhiên trong URL; server chỉ nghe `127.0.0.1`, không mở ra mạng LAN.

Để mở bằng biểu tượng mà không cần terminal:

```bash
npm run install-desktop
# tạo ~/.local/share/applications/personal-job-agent.desktop
# và ~/Desktop/personal-job-agent.desktop (nếu thư mục Desktop tồn tại)
```

Giao diện gồm:

- **Tổng quan**: trạng thái tài khoản/đồng bộ website (email, lần sync, số việc, banner dữ liệu cũ hoặc phiên hết hạn), LLM/trình duyệt/hồ sơ, số liệu hàng đợi, kiểm tra hệ thống.
- **Việc làm & gợi ý**: tìm/lọc việc từ snapshot đã đồng bộ, xem chi tiết JD, chọn/bỏ qua, chạy AI gợi ý (deterministic hoặc LLM) và xem điểm phù hợp; danh sách tin chia trang **20 tin/trang** kèm tổng số tin và điều hướng trang.
- **Hàng đợi ứng tuyển**: chọn phạm vi, CV, dry-run/tự động gửi, chạy tác vụ nền có tiến trình trực tiếp, **hộp xác nhận trước khi gửi** (hiển thị và xem trước CV PDF sẽ đính kèm ngay trong hộp thoại, kèm nút mở tab mới), nút hủy tiến trình, lịch sử trạng thái và xem ảnh bằng chứng.
- **Trình duyệt & đăng nhập**: mở trình duyệt hiển thị (Firefox/Google Chrome/Brave theo **Cài đặt → Trình duyệt**) tới trang đăng nhập từng nền tảng (36 nguồn), giữ phiên trong profile bền của trình duyệt đó, đóng trình duyệt bằng nút khi đã đăng nhập xong; tool tự phát hiện phiên đăng nhập thành công và hiển thị trạng thái **Đã đăng nhập** trên từng nền tảng (lưu riêng theo từng trình duyệt trong `browser-logins.json` v2, không lưu cookie/mật khẩu). Nút **Đăng xuất** trên từng nền tảng đã đăng nhập sẽ xoá cookie phiên của nền tảng đó khỏi profile trình duyệt đang chọn và xoá trạng thái đã lưu của trình duyệt đó. Nút **Đăng xuất** ở chân thanh bên dùng để ngắt kết nối tài khoản website. Tool không nhập mật khẩu, không vượt CAPTCHA/MFA.
- **Cài đặt**: kết nối tài khoản website (`siteUrl`, đăng nhập Google, đồng bộ ngay, đăng xuất), sửa **hồ sơ cơ bản** (họ tên, email, điện thoại, địa điểm, headline, website, vị trí/địa điểm/lương mong muốn) chỉ lưu trên máy tại `profile.local.json` — **không đồng bộ lên website**; **xem CV hiện tại trong popup bằng nút “Xem CV”** (iframe PDF + nút mở tab mới, không chiếm chỗ trực tiếp trên trang); giới hạn giờ/ngày, số bước form, CV (tạo PDF từ resume document hoặc upload PDF), câu trả lời ứng tuyển, secrets/redaction và mục **Trình duyệt** (chọn Firefox/Google Chrome/Brave, đường dẫn thực thi tùy chọn cho Chrome/Brave, trạng thái tự phát hiện).
- **LLM API key & nhà cung cấp**: chọn nhà cung cấp **OpenAI**, **Anthropic**, **Google Gemini** hoặc **Custom provider**; với Custom provider nhập Base URL và chọn định dạng **OpenAI Compatible** hoặc **Anthropic Compatible**; đổi baseUrl/model/timeout; **LLM API key lưu mã hoá AES-256-GCM**.

LLM API key nhập trong giao diện được lưu trong SecretStore dưới tên `llm_api_key` và là nguồn key mặc định của tool (không lấy từ `.env` hay biến `LLM_*` của website; vẫn thấp hơn `JOB_AGENT_LLM_API_KEY` / `config.json`). Request LLM được gửi tới nhà cung cấp/Base URL đã chọn bằng giao thức tương ứng (OpenAI-compatible cho OpenAI/Google Gemini, Anthropic Messages API cho Anthropic/Anthropic Compatible). Không có key: vẫn xem việc, chọn/bỏ qua, xếp hạng kỹ năng; `apply` sẽ báo lỗi cấu hình trước khi mở trình duyệt.

## Đóng gói app desktop (Windows & Linux)

Ngoài cách chạy từ mã nguồn, tool có thể đóng gói thành **ứng dụng desktop Electron** (cửa sổ riêng, không cần trình duyệt ngoài để mở giao diện). Bản đóng gói đi kèm sẵn **Playwright Firefox** và **Playwright Chromium headless shell** (Chromium headless shell dùng cho render CV/PDF nội bộ), nên máy đích **không cần Node.js, npm, tsx hay Playwright**.

Yêu cầu build (máy phát triển): Node.js >= 22.13, npm.

```bash
npm install
npm run build
npm run package:linux   # Linux x64: AppImage + .deb
npm run package:win     # Windows x64: NSIS (chạy trên Windows)
```

- Hướng dẫn chi tiết build trên máy Windows (PowerShell, kiểm tra, xử lý lỗi): `docs/07-windows-build-guide.md`.
- Artifact nằm trong `release/`: Linux `Wenji-Jobs-1.2.0-x86_64.AppImage`, `Wenji-Jobs-1.2.0-amd64.deb` và bản chạy trực tiếp `release/linux-unpacked/wenji-jobs`; Windows (build trên Windows/CI) `Wenji-Jobs-Setup-1.2.0-x64.exe`.
- **Phát hành cho người dùng Windows**: cập nhật `version` trong `package.json`, push tag `v<version>` (phải khớp version) — workflow **Release Windows** (`.github/workflows/release.yml`) tự build, smoke test và đăng GitHub Release với `Wenji-Jobs-Setup-<version>-x64.exe` + `SHA256SUMS.txt`. Người dùng tải từ trang Releases (link `/releases/latest` luôn trỏ bản mới nhất); có thể chạy tay workflow với một tag có sẵn. Xem `docs/07-windows-build-guide.md` mục 10.
- Cài đặt: Windows chạy file NSIS (chọn thư mục cài đặt, tạo lối tắt Desktop/Start Menu). Trên Linux, **`.deb` là cách cài khuyến nghị** cho Ubuntu/Debian (apt tự cài dependency và tích hợp sandbox/desktop entry): `sudo apt install ./release/Wenji-Jobs-1.2.0-amd64.deb`. AppImage cần FUSE: cài `libfuse2` (Ubuntu < 24.04) hoặc `libfuse2t64`/gói tương ứng, hoặc chạy `./Wenji-Jobs-1.2.0-x86_64.AppImage --appimage-extract-and-run` nếu không có FUSE. Trên Ubuntu 23.10+/24.04, nếu AppImage báo lỗi SUID sandbox/AppArmor (unprivileged user namespaces), hãy dùng bản `.deb`, hoặc workaround bằng `--no-sandbox` (không khuyến nghị — giảm bảo mật) hoặc `sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0`.
- Dữ liệu vẫn ở `~/.personal-job-agent` (Windows: `%USERPROFILE%\.personal-job-agent`), dùng chung với CLI/UI chạy từ mã nguồn. Đăng nhập Google mở **trình duyệt hệ thống** (không nhúng trang đăng nhập Google trong app).
- **Chưa ký số**: Windows SmartScreen có thể cảnh báo khi chạy installer; chưa có auto-update; chưa hỗ trợ macOS.
- Kích thước artifact lớn (khoảng vài trăm MB) do bundle Electron, Playwright Firefox và Chromium headless shell.
- `prepare:browsers` tải Firefox + Chromium headless shell vào `build/browsers` trước khi đóng gói; `smoke:browsers` kiểm tra hai bản này với `PLAYWRIGHT_BROWSERS_PATH="$PWD/build/browsers"`.
- CLI từ mã nguồn (không kèm trong installer): `./bin/job-agent.mjs` yêu cầu chạy `npm run build` trước (dùng `dist/cli.js`); `npm run cli -- ...` vẫn chạy trực tiếp qua `tsx` trong môi trường dev.
- `THIRD_PARTY_NOTICES.md` được copy vào app resources bởi `electron-builder.yml`.

## 7. Luồng sử dụng CLI (tuỳ chọn cho người dùng nâng cao)

```bash
# 1) Kiểm tra cấu hình, website, tài khoản/snapshot, trình duyệt, LLM
./bin/job-agent.mjs doctor

# 1b) Đăng nhập Google trên website và đồng bộ dữ liệu (nếu chưa làm trong giao diện)
./bin/job-agent.mjs account login
./bin/job-agent.mjs account status

# 2) Xem việc làm từ snapshot đã đồng bộ (không cần mạng)
./bin/job-agent.mjs jobs list --limit 20
./bin/job-agent.mjs jobs show <listingId>

# 3) Xem hồ sơ + CV mà tool sẽ dùng
./bin/job-agent.mjs profile show
./bin/job-agent.mjs cv prepare

# 4) Đề xuất việc làm (deterministic + AI nếu có LLM key)
./bin/job-agent.mjs recommend --limit 15 --ai-limit 10

# 5) Chọn / loại bỏ
./bin/job-agent.mjs select <listingId> [<listingId>...]
./bin/job-agent.mjs skip <jobRef> [--reason "không phù hợp"]
./bin/job-agent.mjs queue

# 6) Đăng nhập thủ công một lần vào profile trình duyệt đang chọn (cookie/phiên được giữ)
./bin/job-agent.mjs login itviec

# 7) Ứng tuyển
./bin/job-agent.mjs apply --all --dry-run      # điền thử, KHÔNG gửi
./bin/job-agent.mjs apply --all                # hỏi xác nhận trước mỗi lần gửi
./bin/job-agent.mjs status <jobRef>            # trạng thái, bằng chứng, screenshot, lịch sử
```

`recommend`/`apply` tự đồng bộ lại nếu snapshot thiếu hoặc cũ hơn TTL; có thể gọi tay `./bin/job-agent.mjs account sync`.
Điền trực tiếp theo ID: `./bin/job-agent.mjs apply <listingId>` (không cần `select` trước).
Tự động gửi không hỏi: đặt `autoSubmit: true` trong `config.json` hoặc dùng cờ `--auto-submit` (chỉ khi bạn thực sự muốn).
Bỏ qua giới hạn chống gửi lại sau khi đã click: chỉ dùng `--allow-resubmit` sau khi bạn đã tự kiểm tra website là đơn chưa được gửi.

## 8. Trạng thái ứng tuyển

| Trạng thái | Ý nghĩa |
|---|---|
| Pending | Đã chọn, chờ ứng tuyển |
| Processing | Đang chạy; nếu crash: chưa click → về Pending, đã click → Requires Action |
| Applied | Website xác nhận đã nhận đơn (có evidence, URL cuối, screenshot) |
| Failed | Lỗi/không gửi được (tin đóng, trang lỗi, form từ chối, lỗi mạng) |
| Requires Action | Cần bạn xử lý: đăng nhập, CAPTCHA, thiếu thông tin, dry-run, chưa xác nhận được sau khi click, cần xác nhận gửi |
| Skipped | Bạn bỏ qua hoặc trùng lặp |

## 9. Lưu trữ & bảo mật

| Đường dẫn | Nội dung & quyền |
|---|---|
| `~/.personal-job-agent/sync/snapshot.json` (0600) | Snapshot một chiều từ website: tài khoản, hồ sơ/kỹ năng, danh sách việc công khai ACTIVE kèm JD, metadata CV/resume. Có thể chứa dữ liệu cá nhân — không chia sẻ. |
| `~/.personal-job-agent/sync/objects/<ownerUserId>/` (0600, dir 0700) | PDF CV đã tải từ website (CV base gốc, PDF resume hiện hành); đường dẫn object key được kiểm tra thuộc đúng owner, chống path traversal. |
| `~/.personal-job-agent/state.json` (0600) | Hàng đợi, lịch sử, evidence/screenshot path (không chứa mật khẩu/token). |
| `~/.personal-job-agent/firefox-profile/`, `chrome-profile/`, `brave-profile/` (0700) | Cookie/phiên đăng nhập riêng của từng trình duyệt (profile chuẩn; profile mới 0700); không dùng chung giữa các trình duyệt. Không chia sẻ các thư mục này. |
| `~/.personal-job-agent/secrets.json` + `secret.key` (0600) | Secret mã hoá AES-256-GCM: `llm_api_key` và token đồng bộ `site_sync_token` (`job-agent secrets set <name> <value>` hoặc nhập trong Cài đặt của giao diện). Secret **không** được gửi vào prompt LLM; giá trị không bao giờ trả lại qua API giao diện. |
| `~/.personal-job-agent/proofs/` (0600) | Ảnh chụp bằng chứng sau khi gửi. |
| `~/.personal-job-agent/logs/` | Trace chỉ bật khi `--dry-run` hoặc `JOB_AGENT_TRACE=1`, đã redact secret/token/cookie. |
| `~/.personal-job-agent/answers.json` | Câu trả lời bổ sung cho form (không phải secret). |
| `~/.personal-job-agent/profile.local.json` (0600) | Phần hồ sơ cơ bản người dùng tự sửa trên máy (họ tên, email, điện thoại, địa điểm, headline, website, mục tiêu); **chỉ cục bộ**, không đồng bộ lên website và không bị ghi đè khi sync. |
| `~/.personal-job-agent/browser-logins.json` (0600) | Trạng thái đăng nhập thành công gần nhất theo từng nền tảng, lưu riêng cho từng trình duyệt (schema v2: `browsers.firefox/chrome/brave.platforms`; file v1 cũ đọc như của Firefox). Chỉ lưu tên cookie phát hiện được và thời điểm; không lưu giá trị cookie. |
| `~/.personal-job-agent/config.json` (0600) | Cấu hình không bí mật (`siteUrl`, `syncTtlMinutes`, `browser` (`engine`, `executablePath`), LLM model/baseUrl được phép, giới hạn, cờ mặc định). Không chứa token. |

Đăng xuất (`account logout` hoặc nút **Đăng xuất**) thu hồi token trên website (best effort), xoá `site_sync_token` khỏi SecretStore và xoá toàn bộ thư mục `sync/`. Con người có thể đăng xuất và đăng nhập lại bất cứ lúc nào; token sống 90 ngày, không có refresh token.

**Bảo mật đồng bộ**:

- Đăng nhập website dùng authorization code + PKCE `S256` + `state`; auth code một lần, hạn 5 phút, DB website chỉ lưu hash SHA-256; redirect chỉ chấp nhận loopback `http://127.0.0.1:<port>/api/account/callback`.
- Bearer token 32 byte sinh ngẫu nhiên, website chỉ lưu `token_hash` + hạn 90 ngày + trạng thái thu hồi; owner luôn suy ra từ token, không lấy từ query/body; API `/api/job-agent/*` không mở CORS và chỉ nhận Bearer (không dùng cookie phiên website). Endpoint đổi code có rate limit theo IP.
- Dữ liệu cá nhân trên website (hồ sơ, CV, resume) đọc qua `withOwner` để RLS tiếp tục chặn chéo tài khoản; danh sách việc chỉ gồm public `ACTIVE`.
- Token đồng bộ phía tool lưu mã hoá AES-256-GCM trong SecretStore (`site_sync_token`), không vào `config.json`/snapshot/state/log/URL redirect; `account status` và API `/api/account` không trả token.
- Snapshot là bản sao dữ liệu cá nhân trên máy; bảo vệ thư mục home 0700. Tool không ghi ngược lên website.

Giao diện cục bộ chỉ nghe `127.0.0.1`, xác thực bằng token ngẫu nhiên mỗi lần chạy (header `X-Job-Agent-Token`, query token cho SSE/ảnh, hoặc cookie `ja_session` HttpOnly/SameSite=Strict); request thay đổi dữ liệu kiểm tra `Origin`. Body JSON giới hạn 12 MB; ảnh bằng chứng chỉ được phục vụ từ thư mục `proofs/` của tool. Callback đăng nhập website (`GET /api/account/callback`) được phép không cần token UI nhưng chỉ chấp nhận `state` đang chờ hợp lệ (TTL 10 phút, tối đa 5 login chờ) và luôn trả redirect kèm `Cache-Control: no-store`.

Tool không ghi mật khẩu/cookie/token vào log, không click/solve CAPTCHA, không vượt MFA/OTP, không tự tạo tài khoản, không đọc email.

## 10. Giới hạn chính

- **Một chiều website → tool**: không ghi ngược trạng thái ứng tuyển/CV/hồ sơ lên website; tracking vẫn nằm trong `state.json` của tool.
- **Không có private jobs hay tailored drafts**: chỉ đồng bộ tin công khai `ACTIVE` và CV/hồ sơ/resume hiện có; "hồ sơ ứng tuyển may đo" không được đồng bộ (có thể truyền `--cv <pdf>` nếu muốn dùng bản đã xuất).
- **Snapshot có TTL** (mặc định 15 phút): dữ liệu có thể trễ tối đa một chu kỳ nếu offline; tool tự đồng bộ khi cần và cảnh báo khi phải dùng snapshot cũ.
- **Token 90 ngày, không refresh**: hết hạn/bị thu hồi thì phải đăng nhập lại; đăng xuất xoá cache nên cần đồng bộ lại.
- **Chỉ hỗ trợ redirect loopback**: không đăng nhập từ thiết bị từ xa; cần website truy cập được từ máy lần đầu để đăng nhập/đồng bộ.
- **Không đọc PostgreSQL**: không còn `DATABASE_URL`/`JOB_AGENT_OWNER_EMAIL`/`JOB_AGENT_OWNER_ID`; nếu chưa đồng bộ, các lệnh cần dữ liệu sẽ yêu cầu đăng nhập/đồng bộ trước.
- **Chọn trình duyệt**: chỉ hỗ trợ Playwright Firefox (mặc định) và Google Chrome/Brave cài trên hệ thống; không kèm Chromium bản đầy đủ (bản desktop chỉ kèm Chromium headless shell để render CV/PDF), không hỗ trợ Edge/Opera/Safari, không tự fallback sang trình duyệt khác khi trình duyệt đã chọn thiếu/hỏng. Mỗi trình duyệt có profile và trạng thái đăng nhập riêng nên khi đổi trình duyệt phải đăng nhập lại thủ công từng nền tảng.
- Các giới hạn khác về nền tảng tuyển dụng, CAPTCHA/MFA, chất lượng LLM và giao diện xem `docs/06-changes-and-limitations.md`.

## 11. Phát triển & kiểm thử

```bash
npm run typecheck
npm test
```

Bộ test gồm unit test cho store/secrets/matching/llm/adapters/form engine/submit/apply; test đồng bộ website (`website-sync.test.ts` với HTTP server giả lập: PKCE, đổi code, phân trang, tải CV, 401 giữ snapshot cũ, revoke), `sync-store.test.ts`, `snapshot-gateway.test.ts`, config strict; test CLI `account login/status/sync/logout` và `doctor`; test tích hợp API giao diện (auth token, jobs, queue, settings, account login callback/sync/logout, mã hoá LLM key, luồng apply có xác nhận/hủy/bằng chứng) và test tích hợp Firefox thật với form local (upload CV, submit, xác nhận, screenshot, cookie persistence); test chọn trình duyệt (cấu hình/env `browser`, resolver tự phát hiện/đường dẫn thủ công cho Chrome/Brave, `BrowserSession`, profile riêng, `browser-logins.json` v2 theo engine, API Cài đặt Trình duyệt, doctor). Phía website có test cho service/routes/connect page/safe-return-to. Xem `docs/05-test-report.md` (báo cáo ngày 2026-12-18 cho nền tảng 1.1.0) và `docs/06-changes-and-limitations.md`.
