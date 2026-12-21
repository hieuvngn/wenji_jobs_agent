# Bảng tương thích nền tảng tuyển dụng

Ngày kiểm chứng công khai: 2026-12-18. Mỗi nền tảng được mở 1 trang chi tiết/job thật (không đăng nhập, không nhập liệu, không gửi đơn) bằng Chromium headless qua Playwright, sau đó bấm thử nút ứng tuyển công khai (nếu có) để quan sát phản ứng.

**Pilot gửi đơn thật ngày 2026-12-18 (danh tính test, email `demo-ui@local.test`, không dùng thông tin thật):** đã gửi thành công trên `eaut` (FPT Software Fresher Data Engineer) và `neu` (IT Freshers 2027 — F88). `vieclamnhamay` được xác nhận lại là **cần đăng nhập** (nút công khai mở modal đăng nhập; form chỉ nằm trong modal ẩn). `itviec` và `topdev` chỉ mới mở được trang đăng nhập trong Firefox hiển thị qua `job-agent login`; chưa đăng nhập vì không có tài khoản test. Không tạo tài khoản giả trên bất kỳ nền tảng nào.

## Mức hỗ trợ

- **A — On-site form (public-checked)**: trang/tin có form ứng tuyển công khai (hoặc form lộ ra khi bấm nút ứng tuyển) và có thể điền bằng browser engine. Chưa xác nhận submit thật.
- **B — Login required**: ứng tuyển cần đăng nhập tài khoản của nền tảng. Adapter hỗ trợ đăng nhập thủ công một lần (`job-agent login <platform>`), phiên lưu trong Firefox profile; sau đó engine điền form. Luồng sau đăng nhập chưa kiểm chứng nếu không có tài khoản.
- **C — Anti-bot / CAPTCHA**: trang có Cloudflare/403/CAPTCHA. Engine không vượt; dừng ở `Requires Action` để người dùng xử lý thủ công trong cửa sổ Firefox đang mở.
- **D — Redirect/ATS**: nền tảng chuyển sang ATS bên ngoài (Greenhouse, Lever, Workday, ...) → dùng plugin ATS đã port từ AIHawk + fallback generic.
- **E — Manual-assisted**: chỉ hỗ trợ mở việc làm trong Firefox/soạn sẵn, người dùng tự hoàn tất (ví dụ yêu cầu link CV công khai hoặc chat với nhà tuyển dụng).
- **submit-verified** (trạng thái `verification` của adapter): đã gửi thử thành công với dữ liệu test và nhận được xác nhận từ chính website (redirect/trang cảm ơn hoặc response thành công).

## 17 nguồn hiện có trong project

| Nguồn | Host chính | Bằng chứng công khai 2026-12-18 | Adapter / hỗ trợ thực tế | Trạng thái |
|---|---|---|---|---|
| `itviec` | itviec.com | Trang chi tiết 200; nút "Apply now" trỏ `/sign_in?applying=true&job=...`; nút Sign In. | **B** — login thủ công; sau đăng nhập điền form bằng engine + guidance. | Đã kiểm chứng cần đăng nhập; luồng sau login chưa kiểm chứng. |
| `careerviet` | careerviet.vn | Trang chi tiết 200; link "NỘP ĐƠN ỨNG TUYỂN" → `/vi/jobseekers/jobs/apply?job_id=...`. Trang apply 200 có form: upload file, lastname, firstname, email, checkbox, **captcha text**, chkAgree; có tuỳ chọn đăng nhập. | **A/C** — engine điền được form công khai; gặp ô CAPTCHA dừng `Requires Action` (người dùng nhập tay) hoặc đăng nhập trước để dùng hồ sơ tài khoản. | Đã kiểm chứng form công khai; submit thật chưa kiểm chứng. |
| `eaut` | career.eaut.edu.vn | Trang chi tiết 200; link "Ứng tuyển ngay" → `/jobs/apply/<slug>-<id>`. Form Odoo `#hr_recruitment_form`: partner_name, student_code_application, email_from, partner_phone, select bắt buộc "Em đã nhận thông tin…" (không có thuộc tính name), file CV, applicant_notes, checkbox đồng ý; nút gửi là link `#apply-btn` ("Ứng tuyển"). | **A** — form công khai; engine điền + đính CV PDF. | **Đã gửi thử thành công (submit-verified)** ngày 2026-12-18 với dữ liệu test; site chuyển `/job-thank-you` (xác nhận "Chúc mừng! Đơn ứng tuyển của bạn đã được gửi thành công"). Lưu ý: click khi trang chưa tải xong JS form có thể báo "Vui lòng điền biểu mẫu chính xác.". |
| `vieclamnhamay` | vieclamnhamay.vn | Pilot 2026-12-18: nút hiển thị là "ĐĂNG NHẬP" / "Đăng nhập để nộp hồ sơ" mở `#loginModal` (form `/dang-nhap`). Form `Resume[...]` (trong `#modal-apply-job`, POST về URL tin) tồn tại trong DOM nhưng **ẩn**, không dùng được khi chưa đăng nhập. | **B** — login thủ công; sau đăng nhập mới thấy/điền form `#w0`. | Đã kiểm chứng cần đăng nhập (đính chính kết quả probe trước chỉ thấy form ẩn); luồng sau login chưa kiểm chứng. |
| `neu` | jobs.neu.edu.vn | Trang chi tiết có link hiển thị "Nộp CV" mở modal `#apply_job_popup`; form `#formUploadCV` (name, email, note, file PDF) + reCAPTCHA invisible; nút "Gửi". | **A** — form công khai sau khi bấm "Nộp CV"; engine điền + upload PDF; reCAPTCHA invisible tự chạy (nếu hiện challenge thì `Requires Action`). | **Đã gửi thử thành công (submit-verified)** ngày 2026-12-18 với dữ liệu test trong Firefox hiển thị; `POST /upload-cv` trả `{"error":false,"message":"Nộp CV thành công!"}`, modal đóng. |
| `hust` | work.hust.edu.vn | Trang chi tiết 200; bấm "Ứng tuyển ngay" hiện form "Nộp hồ sơ ứng tuyển": điện thoại, **Link CV của bạn** (URL), textarea, "Gửi hồ sơ". | **E/A** — engine điền được nếu người dùng cung cấp link CV công khai trong answers; không upload file. Thiếu link → `Requires Action`. | Đã kiểm chứng form; submit thật chưa kiểm chứng. |
| `careerlink` | www.careerlink.vn | Trang chi tiết 200; bấm "Nộp đơn ngay" hiện form đăng nhập `/jobseeker/login_check` (email/password). | **B** — login thủ công. | Đã kiểm chứng cần đăng nhập. |
| `hrchannels` | hrchannels.com | Trang chi tiết 200; bấm "ỨNG TUYỂN" hiện popup login `/Account/LoginPopup` (email/password). | **B** — login thủ công. | Đã kiểm chứng cần đăng nhập. |
| `hoteljob` | www.hoteljob.vn | Trang chi tiết 200; "Nộp hồ sơ ứng tuyển" mở modal form `/dang-nhap` (email/password). | **B** — login thủ công. | Đã kiểm chứng cần đăng nhập. |
| `123job` | 123job.vn | Trang chi tiết 200; "Nộp hồ sơ online" và "Đăng nhập để xem chi tiết" đều trỏ `/auth/login?redirect=...`. | **B** — login thủ công. | Đã kiểm chứng cần đăng nhập. |
| `vieclam24h` | vieclam24h.vn | Trang chi tiết 200; nút "Ứng tuyển ngay", có reCAPTCHA iframe; sau click xuất hiện input phone / yêu cầu đăng nhập. | **B/C** — login thủ công; CAPTCHA → `Requires Action`. | Đã kiểm chứng sơ bộ; luồng apply chưa đầy đủ. |
| `topdev` | topdev.vn | Trang chi tiết 200: nút "APPLY NOW"/"EASY APPLY"; bấm "APPLY NOW" không mở form công khai (yêu cầu đăng nhập/không phản hồi headless). | **B** — login thủ công; guidance cho nút APPLY/EASY APPLY. | Đã kiểm chứng nút; luồng sau login chưa kiểm chứng. |
| `vietnamworks` | www.vietnamworks.com | Lần đầu 200 có nút "Nộp đơn"/"Đăng nhập"; lần sau 403 Forbidden (anti-bot). | **B/C** — login thủ công; nếu gặp 403/challenge → `Requires Action`, không bypass. | Đã kiểm chứng một phần; bị chặn bot không ổn định. |
| `vieclamtot` | www.vieclamtot.com | Trang chi tiết 200 có nút "Ứng tuyển"/chat; lần sau gặp trang Cloudflare "Thực hiện xác minh bảo mật". | **C/E** — không vượt Cloudflare; người dùng xử lý thủ công trong cửa sổ Firefox; fallback mở trang. | Đã kiểm chứng anti-bot Cloudflare. |
| `jobsgo` | jobsgo.vn | Trang chi tiết trả **HTTP 403 / Cloudflare challenge** qua headless Chromium. | **C** — engine mở bằng Firefox hiển thị; nếu challenge còn → `Requires Action`; không bypass. | Đã kiểm chứng bị anti-bot chặn khỏi headless. |
| `ybox` | ybox.vn | Trang chi tiết 200; không thấy nút ứng tuyển trực tiếp, có "LIÊN HỆ" và đăng nhập. | **E** — manual-assisted: mở trang trong Firefox, hướng dẫn người dùng liên hệ/nộp theo hướng dẫn của tin. | Đã kiểm chứng không có form apply công khai. |
| `freehire` | freehire.me | Link canonical là `/api/v1/go/<slug>` redirect sang trang ứng tuyển của nhà tuyển dụng (ATS bên ngoài); probe từ môi trường này bị `ERR_CONNECTION_RESET`. | **D** — khi trình duyệt mở link, đọc URL cuối và chọn plugin ATS tương ứng (Greenhouse/Ashby/Lever/Workable/...); nếu không nhận diện → generic form engine. | Chưa kiểm chứng redirect trực tiếp từ môi trường này; cơ chế ATS đã port từ AIHawk. |

Ghi chú: `topcv` không phải nguồn đang bật trong project (xem `docs/source-verification.md`); không có adapter riêng.

## ATS quốc tế hỗ trợ qua plugin (port từ AIHawk)

| ATS | Host khớp | Trạng thái gốc AIHawk (docs/sites.md) | Trong tool |
|---|---|---|---|
| Greenhouse | `greenhouse.io`, `boards.greenhouse.io`, `job-boards.greenhouse.io` | Đã gửi + xác nhận trên form thật | Plugin Markdown + browser engine |
| Ashby | `jobs.ashbyhq.com` | Đã gửi + xác nhận | Plugin |
| Lever | `jobs.lever.co`, `jobs.eu.lever.co` | Đã gửi + xác nhận | Plugin |
| Workable | `apply.workable.com` | Click gửi, chưa xác nhận | Plugin (đã bỏ hướng dẫn click CAPTCHA) |
| Teamtailor | `teamtailor.com` | Đã gửi + xác nhận | Plugin |
| Recruitee | `recruitee.com` | Đã gửi + xác nhận | Plugin |
| Breezy | `breezy.hr` | Đã gửi + xác nhận | Plugin |
| SmartRecruiters | `jobs.smartrecruiters.com` | Tới nút gửi (có thể bị DataDome) | Plugin; challenge → Requires Action |
| Personio | `jobs.personio.de`, `jobs.personio.com` | Dừng ở captcha ~50% | Plugin; CAPTCHA → Requires Action |
| JazzHR | `applytojob.com` | CAPTCHA hay gặp | Plugin; CAPTCHA → Requires Action |
| BambooHR | `bamboohr.com` | CAPTCHA/đóng tin | Plugin |
| Paylocity | `recruiting.paylocity.com` | Tới nút gửi, chậm | Plugin |
| Workday | `myworkdayjobs.com`, `myworkdaysite.com` | Cần tài khoản theo từng công ty | Plugin; **không tự tạo tài khoản/đọc mail** — nếu cần đăng nhập → Requires Action |
| iCIMS | `icims.com` | Cần tài khoản | Plugin; login → Requires Action |

## Thêm nền tảng mới

Thêm 1 file trong `job-agent/src/adapters/platforms/<id>.ts` khai báo `id`, `label`, `sources`, `hosts`, `loginUrl`, `guidance`, `verification`, rồi đăng ký trong `platforms/index.ts`. Không cần sửa engine/browser layer.
