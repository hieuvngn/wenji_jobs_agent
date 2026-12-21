# Báo cáo kết quả kiểm thử

Ngày kiểm thử: 2026-12-18. Môi trường: Linux x86_64, Node v24.22.1, Playwright Firefox 159 (build Playwright v1572), PostgreSQL local của project.

Cập nhật 2026-12-20: kiểm tra lại sau phiên bản 1.2.0 — `cd job-agent && npm run typecheck` PASS; `cd job-agent && npm test` PASS — **20 test files, 187 tests** (~23s). Các bảng chi tiết bên dưới là báo cáo gốc ngày 2026-12-18.

## 1. Kiểm thử tự động của tool (`job-agent/`)

| Lệnh | Kết quả |
|---|---|
| `cd job-agent && npm run typecheck` | PASS — `tsc --noEmit` không lỗi |
| `cd job-agent && npm test` | PASS — **14 test files, 102 tests** (≈18s) |

Chi tiết file test:

| File | Nội dung kiểm thử |
|---|---|
| `tests/config.test.ts` (6) | Mặc định an toàn (5/giờ, 20/ngày, autoSubmit=false), `config.json`, ưu tiên `JOB_AGENT_*`, đọc `.env` không ghi đè biến sẵn có, quyền thư mục 0700; secret `llm_api_key` mã hoá fallback sau config/nhưng trước `.env`; `writeConfigFile` validate + quyền 0600 |
| `tests/ui-server.test.ts` (6) | Local Web UI: token/cookie `HttpOnly`/static shell; jobs list/detail/select/skip; recommend deterministic + lưu match; settings config validate/ghi `config.json`; LLM key lưu mã hoá không lộ plaintext; answers/secrets; upload CV PDF (chặn non-PDF); apply run có cổng xác nhận: approve → `Applied` + proof PNG + ảnh bằng chứng, decline → `Requires Action` không submit, cancel → trả record về `Pending`; start trùng khi đang chạy bị chặn 400 |
| `tests/secrets.test.ts` (4) | Mã hoá AES-256-GCM, không lộ plaintext trên đĩa, key bị thay → lỗi, redaction secret/`sk-`/Bearer/Cookie/JSON password, log 0600 |
| `tests/state-store.test.ts` (7) | 6 trạng thái + history, ghi nguyên tử 0600, dedup theo listing/job/URL chuẩn hoá, bảo vệ Applied/submit-attempted, retry sau login-required, rate limit giờ/ngày, phục hồi Processing sau crash (trước/sau khi click) |
| `tests/adapters.test.ts` (10) | Đủ 17 adapter + generic, mapping source/host, CareerViet resolve apply URL, 14 ATS plugin + menus, `apply_path` một lần, từ chối plugin lỗi, không còn hướng dẫn click CAPTCHA/tạo tài khoản/mailbox, phát hiện login URL & trang challenge Cloudflare/403, trạng thái pilot (eaut/neu submit-verified, vieclamnhamay login-required) |
| `tests/matching.test.ts` (7) | Deterministic chỉ dùng kỹ năng đã xác nhận, fallback khi LLM lỗi/sai schema, xếp hạng AI + deterministic, lọc min-score |
| `tests/llm.test.ts` (6) | Request OpenAI-compatible, retry 5xx có backoff, không retry 401, redact API key trong lỗi, forced tool call + fallback fenced JSON, tôn trọng AbortSignal |
| `tests/cv.test.ts` (7) | Ưu tiên override → PDF export có sẵn → render resume document → CV base PDF → render text; kiểm tra magic `%PDF-`; chặn path traversal/owner khác |
| `tests/gateway.test.ts` (7) | Map listing; chỉ đọc listing public ACTIVE; query tham số hoá; non-UUID trả null; transaction `READ ONLY` + `set_config('app.owner_user_id', ..., true)` trước khi đọc bảng cá nhân; rollback khi lỗi; kiểm tra owner config |
| `tests/form-filler.test.ts` (10) | Tool-calling loop, finish_form thiếu selector / selector trùng bị trả lại cho model, blocked captcha/missing_info, idle stop 3 lần, phát hiện lặp chu kỳ 5 lần + cảnh báo lần 3, maxSteps, JSON lỗi/unknown tool, AbortSignal |
| `tests/submit.test.ts` (8) | Trial-click trước khi ghi nhận submit; beforeClick chạy trước click; không click nếu không actionable/hook từ chối (rate limit); page đổi + verdict submitted mới Applied; page không đổi không chấp nhận submitted; page không đổi + `:invalid` → rejected; next_step; LLM lỗi → unknown |
| `tests/apply.test.ts` (13) | Happy path Applied có evidence; từ chối xác nhận không click; dry-run không click; mapping captcha/login/missing_info/closed/stuck; retry validation 1 lần không hỏi lại; next_step rồi submitted; next_step lặp trang cũ → Requires Action; unknown sau click không resubmit; preflight challenge/login/password không gọi LLM; manual-only Ybox; navigation failure; AbortSignal; freehire redirect → Lever `/apply` + plugin lever |
| `tests/cli-commands.test.ts` (8) | jobs list/show + deterministic match; profile show; cv prepare override; answers/secrets; doctor; platforms; select/queue/skip/status + duplicate; recommend deterministic; validate apply args & empty queue; CLI help/unknown command |
| `tests/firefox-e2e.test.ts` (3) | **Firefox thật (Playwright)** + HTTP server local: mở form thật, snapshot/type/upload CV/tick checkbox, submit POST multipart 1 lần, redirect `/thanks`, xác minh trang + evidence, screenshot PNG 0600; từ chối upload `/etc/passwd`; tool DOM (`read_html`, `evaluate`, `read_text`, password field); **cookie tồn tại qua lần đóng/mở lại cùng profile** |

### 1.1. Kiểm thử giao diện cục bộ (Local Web UI) — 2026-12-18

Ngoài 6 API integration test ở trên, giao diện được kiểm tra trên trình duyệt thật (Playwright Chromium headless) với server `job-agent ui`:

| Kịch bản | Kết quả |
|---|---|
| Mở URL có token ngẫu nhiên, token bị xoá khỏi URL, cookie phiên hoạt động | PASS — `GET /` không token → 403; `/api/overview` thiếu token → 401; có token → 200 + `Set-Cookie: ja_session=...; HttpOnly; SameSite=Strict` |
| Dashboard + dữ liệu thật (DB read-only, owner `demo-ui@local.test`) | PASS — không lỗi console; hiển thị 3549 active listings trong doctor, 30 việc tải được, 2 bản ghi pilot `Applied`, 17 platform cards; ảnh bằng chứng NEU tải đúng trong modal (`1366×900`) |
| Tab Việc làm: tìm/lọc, job card, modal chi tiết JD + điểm kỹ năng | PASS — 30 job cards, mở modal, nút Chọn/Bỏ qua/Mở tin gốc/Mở thủ công hiển thị |
| Tab AI gợi ý (deterministic) | PASS — chạy xong, hiển thị điểm %, lý do/thiếu kỹ năng, lưu match vào state |
| Tab Hàng đợi + chạy tiến trình | PASS — chọn job → hàng đợi; hộp xác nhận hiện đúng nút gửi/tóm tắt; bấm **Không gửi** → `Requires Action` (không submit); **Đưa lại hàng đợi** → `Pending`; bấm **Gửi đơn ứng tuyển** → `Applied` + log tiến trình + proof modal; chạy bằng harness Playwright với `applyJob` mô phỏng (LLM thật vẫn bị chặn bởi key `.env` hết hạn) |
| Tab Firefox & đăng nhập | PASS — bấm **Mở đăng nhập** cho ITviec mở **Firefox hiển thị thật** tới `https://itviec.com/sign_in`; SSE cập nhật banner trạng thái; bấm **Đóng Firefox** đóng browser và lưu profile |
| Tab Cài đặt | PASS — các form hồ sơ/LLM/giới hạn/CV/answers/secrets hiển thị; lưu config, đổi LLM key mã hoá, upload CV PDF kiểm tra qua API test (không đổi key thật của người dùng khi kiểm tra trình duyệt) |
| Responsive mobile 390px | PASS — sau khi sửa `minmax(0, 1fr)` cho grid, dashboard/jobs/queue không tràn ngang (`scrollWidth = innerWidth = 390`) |

## 2. Kiểm thử tích hợp với dữ liệu project thật (read-only)

Thực hiện bằng CLI thật (`job-agent/bin/job-agent.mjs`) với `JOB_AGENT_HOME` tạm và tài khoản có sẵn trong DB local:

| Lệnh | Kết quả quan sát |
|---|---|
| `bin/job-agent.mjs --help` | Exit 0, in hướng dẫn |
| `bin/job-agent.mjs doctor --json` | `ok=true`; 8 checks; `database=ok`, `firefox=ok` |
| `bin/job-agent.mjs jobs list --source itviec --limit 3` | Exit 0, trả 3 listing ACTIVE từ DB |
| `bin/job-agent.mjs profile show --owner-id <uuid> --json` | Exit 0; resumeDocs=2, cvTextChars=140, đọc được profile qua RLS |
| `bin/job-agent.mjs recommend --no-ai --limit 3 --json` | Exit 0; method=deterministic; 3 kết quả; lưu match vào state |
| `bin/job-agent.mjs cv prepare --owner-id <uuid> --json` | Exit 0 (≈1.4s); kind=`resume_pdf`; PDF 22.656 bytes; magic `%PDF-`; sha256 64 hex; không treo tiến trình |
| `bin/job-agent.mjs select <listingId>` → `queue` | selected=1; trạng thái `pending` |
| `bin/job-agent.mjs skip <listingId>` → `status <listingId>` | outcome=`skipped`; history=2 entry; trạng thái `skipped` |

Không ghi bất kỳ dữ liệu nào vào DB project (chỉ SELECT + transaction READ ONLY); state nằm trong home tạm đã xoá sau smoke test.

## 3. Khảo sát công khai 17 nền tảng (2026-12-18)

Mỗi nền tảng được mở 1 trang chi tiết tin thật (không đăng nhập, không nhập liệu, không gửi đơn) bằng Playwright Chromium headless; bấm thử nút ứng tuyển công khai (nếu có) để quan sát phản ứng. Kết quả chi tiết trong `03-platform-compatibility.md`:

- Form công khai phát hiện được: **careerviet** (form apply + captcha text), **eaut** (form Odoo), **neu** (bấm "Nộp CV" mở modal `#apply_job_popup` + form `#formUploadCV`), **hust** (form sau khi bấm Ứng tuyển ngay, hỏi link CV thay vì file).
- Cần đăng nhập: **itviec**, **123job**, **careerlink**, **hrchannels**, **hoteljob**, **topdev**, **vieclam24h**, **vietnamworks** (một phần), **vieclamtot** (Chợ Tốt ID), **vieclamnhamay** (đính chính sau pilot: nút công khai mở `#loginModal`; form `#w0` chỉ nằm trong modal ẩn `#modal-apply-job`).
- Chặn anti-bot/CAPTCHA: **jobsgo** (403), **vieclamtot** (Cloudflare), **vietnamworks** (403 không ổn định), **vieclam24h/neu** (reCAPTCHA), **careerviet** (captcha text).
- Manual-assisted: **ybox** (không thấy form ứng tuyển công khai).
- Redirect ATS: **freehire** (`/api/v1/go/...`; endpoint reset kết nối từ môi trường khảo sát).

## 4. Pilot thực tế 2026-12-18 (danh tính test, không dùng thông tin thật)

Hồ sơ test sử dụng: `demo-ui@local.test` (tài khoản demo trong DB), tên trên form "Nguyễn Văn Test", điện thoại `0900000000`, địa chỉ "Số 1 Đường Test, Hà Nội", CV PDF test tự tạo `~/.personal-job-agent/cv/pilot-test-cv.pdf` (49.264 bytes, không chứa thông tin thật), ghi chú "...thử nghiệm tự động (pilot)... không phải ứng viên thật.". Không dùng email/tên/điện thoại/CV của các tài khoản thật trong DB.

| Website | Tin / URL | Cách chạy | Kết quả |
|---|---|---|---|
| `eaut` | TD.202610.1150_FPT Software_Fresher Data Engineer (`/recruitment/detail/1188`) | Điền form công khai bằng Playwright với dữ liệu test. Lần thử đầu trong Firefox hiển thị bấm khi JS form chưa tải xong → site báo "Vui lòng điền biểu mẫu chính xác."; lần submit được thực hiện trong Chromium headless sau khi chờ trang ổn định, sau đó mở lại trang xác nhận + chụp ảnh bằng Firefox hiển thị persistent profile. | **Applied** — chuyển `/job-thank-you`; nội dung "Chúc mừng! Đơn ứng tuyển của bạn đã được gửi thành công". Bằng chứng: `~/.personal-job-agent/proofs/pilot-eaut-evidence.json`, `eaut-2026-12-18T13-34-24-657Z-thankyou.png`. |
| `neu` | IT Freshers 2027 — F88 (`/jobs/it-freshers-2027-f88-1202612111724`) | **Firefox hiển thị** persistent profile (`firefox-profile`), bấm "Nộp CV", điền `#formUploadCV`, upload CV test, submit "Gửi" (reCAPTCHA invisible tự chạy, không có challenge hiển thị). | **Applied** — `POST /upload-cv` trả `{"error":false,"message":"Nộp CV thành công!"}`, modal đóng. Bằng chứng: `pilot-neu-evidence.json`, ảnh before/after `neu-2026-12-18T13-41-54-788Z-*.png`. |
| `vieclamnhamay` | Kỹ Sư Lập Trình PLC (`/viec-lam/252362-ky-su-lap-trinh-plc`) | Khảo sát DOM: nút hiển thị "Đăng nhập để nộp hồ sơ" mở `#loginModal`; form `#w0` nằm trong `#modal-apply-job` đang `display:none`. | **Không submit** — xác nhận cần đăng nhập; adapter được sửa từ A (public form) → **B (login required)**. |
| `itviec` | Trang đăng nhập | `job-agent login itviec` mở Firefox hiển thị tại `https://itviec.com/sign_in` (title "Sign in into your account to apply jobs | ITviec"), tự đóng sau 10s (pipe Enter). | **Chưa đăng nhập** — cơ chế mở trang + lưu profile hoạt động; không có tài khoản test nên chưa xác thực. |
| `topdev` | Trang chủ | `job-agent login topdev` mở Firefox hiển thị tại `https://topdev.vn/` (adapter chưa có URL đăng nhập chính xác), tự đóng sau 10s. | **Chưa đăng nhập** — cần bổ sung/đăng nhập thủ công bằng tài khoản test. |

Ghi chú blocker LLM: chạy `job-agent apply 0ea5a94f-... --dry-run --cv ...` (Firefox hiển thị) đã mở trang EAUT nhưng request LLM đầu tiên trả **HTTP 401 "API key expired"** từ `https://openrouter.ai/api/v1` (khóa `LLM_API_KEY` trong `.env` của website đã hết hạn; tool hiện không còn đọc key này mà dùng key riêng người dùng nhập trong Cài đặt hoặc `JOB_AGENT_LLM_API_KEY`). Vì vậy 2 đơn pilot thành công ở trên được gửi bằng harness Playwright điều khiển form trực tiếp với dữ liệu test (không phải bằng vòng lặp LLM của `job-agent apply`); state của tool đã ghi nhận 2 record `applied` kèm confirmation/evidence để `queue`/`status` phản ánh đúng.

## 5. Hồi quy website

| Kiểm tra | Kết quả |
|---|---|
| `npm run typecheck` ở repo root | PASS |
| `npx vitest run tests/jobs-page.test.ts` | PASS — 21 tests |
| `grep -rn "job-agent" src` | Không có import nào từ `src/` sang tool |
| Thay đổi duy nhất ngoài `job-agent/` và `docs/` | `tsconfig.json` thêm `"job-agent"` vào `exclude` để website không typecheck package độc lập |

## 6. Những gì chưa kiểm chứng / không chạy

- **Đăng nhập thật trên website cần tài khoản chưa chạy**: không có tài khoản test cho các nền tảng ngoài (không tạo tài khoản giả, không dùng tài khoản thật). `job-agent login itviec`/`topdev` và nút **Mở đăng nhập** trong giao diện đã mở được trang đăng nhập trong Firefox hiển thị và lưu profile; cần tài khoản test do người dùng cung cấp (hoặc tự đăng nhập một lần trong cửa sổ Firefox) để kiểm chứng luồng sau đăng nhập.
- **Luồng AI `job-agent apply` chưa chạy thành công trên site thật**: `LLM_API_KEY` trong `.env` của website hết hạn (HTTP 401 "API key expired" khi gọi OpenRouter). Tool hiện không đọc `LLM_*` của website; cần key riêng hợp lệ (nhập trong Cài đặt hoặc `JOB_AGENT_LLM_API_KEY`) để chạy lại end-to-end bằng vòng lặp LLM. `doctor` chỉ kiểm tra key có tồn tại (đã sửa text cảnh báo "presence only"). Hai submit pilot thật (EAUT, NEU) được thực hiện bằng harness Playwright trực tiếp với dữ liệu test; NEU chạy trong Firefox hiển thị, EAUT submit trong Chromium headless rồi xác nhận bằng Firefox hiển thị. Giao diện đã kiểm chứng luồng xác nhận/hủy/bằng chứng bằng harness `applyJob` mô phỏng và API test; nhập key mới trong tab Cài đặt sẽ lưu mã hoá và được tool dùng.
- **Chưa gửi đơn thật trên các nền tảng còn lại** (login-required, CAPTCHA, anti-bot, ATS quốc tế) vì thiếu tài khoản test hoặc bị cơ chế bảo vệ chặn; các luồng này vẫn được kiểm chứng bằng unit test/fake browser.
- **Chưa gọi LLM thật để điền form trên site thật**: test dùng `ScriptedLlmClient` (mô hình kịch bản) để kiểm soát hành vi tool; client OpenAI-compatible được test bằng HTTP mock. Chưa đo chi phí/độ ổn định thực tế của model được cấu hình.
- **Firefox headed** đã được chạy thực tế trong pilot: submit NEU thành công, mở trang đăng nhập ITviec/TopDev, chụp trang xác nhận EAUT; nhưng chưa chạy `job-agent apply` (vòng lặp AI) thành công trong headed Firefox do blocker LLM key.
- Freehire redirect chưa kiểm chứng live (connection reset trong môi trường khảo sát); xử lý redirect + `apply_path` được test bằng fake browser.
- **Giao diện** là Local Web UI trong trình duyệt (`job-agent ui`), không phải bản Electron/Tauri đóng gói; chưa test trên Windows/macOS. `npm run install-desktop` tạo desktop entry Linux (đã chạy thử script tạo file `.desktop`), chưa kiểm tra trên desktop environment không có `xdg-open`/không có trình duyệt mặc định.
