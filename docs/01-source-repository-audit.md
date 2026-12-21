# Báo cáo phân tích repository nguồn — Jobs_Applier_AI_Agent (AIHawk)

- Repository: `https://github.com/hieuvngn/Jobs_Applier_AI_Agent.git`
- Commit khảo sát: `7dddf39a54e95fb2e3d3c10fa41e230af9179b95` (2026-12-10, nhánh upstream `feder-cr/Jobs_Applier_AI_Agent`)
- Giấy phép: MIT (Copyright (c) 2026 feder-cr); bản quyền và NOTICE được giữ trong `job-agent/THIRD_PARTY_NOTICES.md`.
- Ngôn ngữ/runtime: Python >= 3.11, package `aihawk` (≈ 5.900 dòng trong `src/aihawk`).

## 1. Kiến trúc nguồn

| Thành phần | File chính | Cơ chế |
|---|---|---|
| Vòng lặp điền form bằng LLM | `src/aihawk/apply.py` (`fill_form`, `run_on_page`) | Gửi system prompt + mô tả công việc + CV + answers cho model qua OpenAI-compatible API; model gọi tool của MCP server `invisible-playwright-mcp` (`browser_snapshot`, `browser_click`, `browser_type`, `browser_upload_files`, `browser_evaluate`, ...) và kết thúc bằng `finish_form` (`ready`/`blocked`, `blocked_by`, `summary`, `submit_selector`, `submit_frame`). |
| Browser automation | `apply.py` (`_server`, `_open_browser`, `server_parameters`) + dependency `invisible-playwright-mcp` | Spawn MCP server stdio; `STEALTHFOX_HEADLESS=0` buộc mở cửa sổ Firefox thật; profile Firefox được giữ giữa các lần chạy để lưu cookie/phiên đăng nhập. |
| Gửi đơn & xác minh | `apply.py` (`submit_and_verify`, `_settled`, `_read_result`, `INVALID_FIELDS`) | Click đúng một lần vào selector submit; chờ trang ổn định; đọc URL + text; hỏi model structured verdict `submitted / rejected / next_step / unknown`; lưu `Proof` (thời điểm, URL cuối, verdict, evidence, text, screenshot). Không bao giờ coi "đã click" là "đã Applied" nếu trang chưa xác nhận. Sau khi đã click, không tự retry như thể chưa gửi. |
| Plugin theo website | `src/aihawk/plugins/*.md` + `plugins.py` | Mỗi website/ATS là một file Markdown (front matter `name`, `hosts`, `apply_path`, `when`), phần thân là hướng dẫn cho model (selector submit, upload CV, nút đóng cookie, dấu hiệu job đóng, câu xác nhận sau khi gửi). Không phải code. |
| Chống lặp/đốt chi phí | `apply.py` (`_Watch`) | Dừng khi model nói 3 lần không gọi tool; phát hiện lặp đúng chu kỳ; cờ `STUCK`; giới hạn 2 lần vào mailbox. |
| Dry-run / trace | `apply.py` (`AIHAWK_DRY_RUN`, `AIHAWK_TRACE`, `_Traced`) | Fill form, tìm nút submit nhưng không click; log từng tool call, che `account_password`. |
| Chấm điểm việc làm | `scoring.py` | Gọi endpoint Jev (`/systemone`) qua OrcaRouter, batch tối đa 512 posting, trả xác suất phù hợp → điểm 1–5. |
| Hồ sơ/CV | `profile.py` | Đọc PDF/DOCX/text CV, gọi LLM structured để tạo search profile; quản lý `answers` và `account_password`. |
| Kho dữ liệu việc làm | `pipeline/build.py`, `library.py`, `database.py` | Tải dataset HuggingFace `feder-cr/jobs` (38 nguồn công khai, chủ yếu quốc tế), DuckDB local; không có board Việt Nam nào trong danh sách nguồn. |
| Lưu trạng thái | `store.py` + SQLite `data/jobs.db` | Trạng thái `new/scored/blocked/refused/unconfirmed/submitted/...`; `answers`; `accounts`; `applied.csv`; `Proof` + screenshot. |
| Bí mật | `secret.py` | Mã hoá `account_password` bằng Fernet (key file quyền 0600). |
| Giao diện | `tui.py` (Textual) | Chọn job, chạy apply, xem lỗi. |
| Telemetry | `telemetry.py` | PostHog (không phù hợp công cụ cá nhân, bị loại bỏ). |
| Mailbox tự động | `apply.py` (`MAILBOXES`, `sign_in`) | Đọc mã xác minh Gmail/Outlook. Bị loại bỏ vì yêu cầu không vượt MFA/xác minh bảo mật. |

## 2. Website tuyển dụng nguồn hỗ trợ

AIHawk hỗ trợ 16 ATS/quốc tế qua plugin Markdown (kinh nghiệm thực tế trong `docs/sites.md`):

Greenhouse, Ashby, Lever, JazzHR, BambooHR, Personio, SmartRecruiters, Recruitee, Teamtailor, Workable, Paylocity, Breezy, Workday, iCIMS, Gem, Pinpoint.

Không có website Việt Nam nào (ITviec, VietnamWorks, TopDev, CareerViet, JobsGO, ...) trong plugin hay pipeline dữ liệu. Trong khi đó project hiện tại có 17 nguồn Việt Nam. Vì vậy **không thể chỉ sao chép toàn bộ repo**; cần tách core và xây adapter riêng cho từng nguồn hiện có.

## 3. Phân loại tái sử dụng

### 3.1. Tái sử dụng / port sang TypeScript (giá trị cốt lõi)

| Thành phần | Cách xử lý trong `job-agent/` |
|---|---|
| Contract `finish_form` + system prompt điền form | Port sang TypeScript (`src/engine/prompts.ts`), siết chặt hơn: cấm mọi CAPTCHA/MFA/đăng nhập hộ; không tự tạo tài khoản, không đọc mailbox. |
| Vòng lặp tool-calling + loop watch + idle stop | Port (`src/engine/form-filler.ts`), thêm `maxSteps` cấu hình được (mặc định 80) để kiểm soát chi phí. |
| Quy trình submit-verify - proof | Port (`src/engine/submit.ts`): click một lần, chờ trang ổn định, verdict structured `submitted/rejected/next_step/unknown`, kiểm tra `:invalid`, lưu screenshot + evidence; nguyên tắc "đã click thì không retry mù". |
| Plugin Markdown theo ATS + `menus.md` | Port 14 plugin ATS (bỏ `gmail.md`, `outlook.md`), sửa tên tool cho khớp browser layer mới; thêm guidance cho 17 nền tảng Việt Nam. |
| Dry-run, trace che mật khẩu | Port (`--dry-run`, redaction trong `src/store/secrets.ts` và logger). |
| Lưu bí mật mã hoá | Port ý tưởng key-file 0600 + mã hoá; dùng AES-256-GCM (Node `crypto`) thay Fernet. |
| Proof/screenshot theo từng đơn | Port vào Application Manager (`proofs/*.png`, `confirmation` trong state). |

### 3.2. Viết lại / thay thế

| Thành phần nguồn | Lý do thay thế | Cách thay thế |
|---|---|---|
| `invisible-playwright-mcp` (Python MCP server) | Tool hiện tại là TypeScript, đã có Playwright; cần kiểm soát tool/arg an toàn hơn và Firefox hiển thị | `BrowserSession` trực tiếp dùng `playwright.firefox.launchPersistentContext({ headless: false })`; profile lưu cookie/phiên; tool schema tự định nghĩa (`browser_snapshot`, `browser_click`, `browser_type`, `browser_select`, `browser_upload_files`, `browser_evaluate`, `browser_read_text`, `browser_navigate`, `browser_press_key`, `browser_screenshot`, `browser_scroll`). |
| Nguồn việc từ HuggingFace/DuckDB | Project hiện tại đã có pool việc làm + crawler/parser cho 17 nguồn VN; yêu cầu tránh thu thập trùng lặp | `PostgresPlatformGateway` đọc read-only từ `listings`/`jobs` của project hiện tại (toàn bộ JD, kể cả phần public API không trả). Không crawl lại. |
| Chấm điểm Jev qua OrcaRouter | Phụ thuộc endpoint độc quyền | LLM OpenAI-compatible cấu hình được + chấm điểm deterministic tái sử dụng `extractRequirements` và `matchSkills` của project hiện tại. |
| SQLite store + TUI | Cần trạng thái 6 mức theo yêu cầu, CLI vận hành riêng, không đụng website | JSON state store nguyên tử (`state.json` quyền 0600) + CLI (`src/cli.ts`). |
| Answers/account tự động | Không tự tạo tài khoản/vượt xác minh | `answers.json` + `secrets.json` (mã hoá); đăng nhập thủ công một lần qua `job-agent login <platform>` vào Firefox profile. |

### 3.3. Loại bỏ

- Pipeline 38 nguồn + HuggingFace dataset + DuckDB (trùng mục đích, không có VN boards).
- TUI Textual, PostHog telemetry, quảng cáo proxy, referral link.
- Tự động đọc Gmail/Outlook, tự tạo tài khoản Workday, click CAPTCHA (kể cả checkbox) — không phù hợp yêu cầu bảo mật tại mục 6.

## 4. Giới hạn kỹ thuật & phụ thuộc của repo nguồn

- Python + nhiều dependency nặng (`invisible-playwright-mcp`, `duckdb`, `textual`, `mcp`, `openai`, `cryptography`, `pypdf`, `rich`) → khó nhúng vào project Next.js/TS.
- Browser chỉ chạy Linux/Windows (README nêu macOS chưa gửi được đơn).
- Plugin là prompt nên độ tin cậy phụ thuộc model; docs nguồn ghi rõ "sent and confirmed" chỉ dựa trên 1 lần gửi thật/site.
- Không có giới hạn số đơn theo thời gian, không có hàng đợi bền, không có cơ chế xác nhận trước khi gửi ngoài thao tác chọn job + Enter.
- Không hỗ trợ nền tảng Việt Nam, không có adapter theo cấu trúc DOM/API của từng nền tảng VN.
- Không thể tái sử dụng dữ liệu job vì dataset không chứa các nguồn mà project hiện tại đang crawl.
