# Bảng tương thích nền tảng tuyển dụng

Ngày kiểm chứng công khai: 2026-12-18. Mỗi nền tảng được mở 1 trang chi tiết/job thật (không đăng nhập, không nhập liệu, không gửi đơn) bằng Chromium headless qua Playwright, sau đó bấm thử nút ứng tuyển công khai (nếu có) để quan sát phản ứng.

**Pilot gửi đơn thật ngày 2026-12-18 (danh tính test, email `demo-ui@local.test`, không dùng thông tin thật):** đã gửi thành công trên `eaut` (FPT Software Fresher Data Engineer) và `neu` (IT Freshers 2027 — F88). `vieclamnhamay` được xác nhận lại là **cần đăng nhập** (nút công khai mở modal đăng nhập; form chỉ nằm trong modal ẩn). `itviec` và `topdev` chỉ mới mở được trang đăng nhập trong Firefox hiển thị qua `job-agent login`; chưa đăng nhập vì không có tài khoản test. Không tạo tài khoản giả trên bất kỳ nền tảng nào.

**Cập nhật 2026-12-30:** đối chiếu với website `wenji_jobs` (đợt CSV 2026-12-24 đã bật 19 nguồn mới, tổng **36 nguồn**), tool bổ sung đủ **19 adapter còn thiếu**, nâng từ 17 lên 36 adapter nguồn (+ `generic`). Mức hỗ trợ của đợt mới được gắn nhãn theo bằng chứng thu được cùng ngày bằng HTTP đọc và Chromium headless mở đúng trang chi tiết thật (lấy từ DB dev của website): chỉ quan sát/nút bấm/hiển thị form, **không nhập liệu, không gửi đơn, không tạo tài khoản**. Bảng chi tiết đợt mới ở mục "Đợt mở rộng 2026-12-30" bên dưới.

## Mức hỗ trợ

- **A — On-site form (public-checked)**: trang/tin có form ứng tuyển công khai (hoặc form lộ ra khi bấm nút ứng tuyển) và có thể điền bằng browser engine. Chưa xác nhận submit thật.
- **B — Login required**: ứng tuyển cần đăng nhập tài khoản của nền tảng. Adapter hỗ trợ đăng nhập thủ công một lần (`job-agent login <platform>`), phiên lưu trong Firefox profile; sau đó engine điền form. Luồng sau đăng nhập chưa kiểm chứng nếu không có tài khoản.
- **C — Anti-bot / CAPTCHA**: trang có Cloudflare/403/CAPTCHA. Engine không vượt; dừng ở `Requires Action` để người dùng xử lý thủ công trong cửa sổ Firefox đang mở.
- **D — Redirect/ATS**: nền tảng chuyển sang ATS bên ngoài (Greenhouse, Lever, Workday, ...) → dùng plugin ATS đã port từ AIHawk + fallback generic.
- **E — Manual-assisted**: chỉ hỗ trợ mở việc làm trong Firefox/soạn sẵn, người dùng tự hoàn tất (ví dụ yêu cầu link CV công khai hoặc chat với nhà tuyển dụng).
- **submit-verified** (trạng thái `verification` của adapter): đã gửi thử thành công với dữ liệu test và nhận được xác nhận từ chính website (redirect/trang cảm ơn hoặc response thành công).

## 17 nguồn đầu (kiểm chứng công khai 2026-12-18)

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

## Đợt mở rộng 2026-12-30 — 19 nguồn CSV mới (tổng 36)

Đối chiếu với 36 provider đang đăng ký trong `wenji_jobs/src/server/sources/providers/index.ts`, tool còn thiếu 19 adapter và đã bổ sung đủ. Con số 19 = **12 nền tảng tuyển dụng** (`chefjob`, `chotca`, `glints`, `hotelcareer`, `muaban`, `sanketoan`, `tuoitre`, `tuyencongnhan`, `vieclam-gov`, `vieclambinhduong`, `vieclamdongnai`, `viecoday`) + **7 cổng việc làm trường** (`tmu`, `hanu`, `hus`, `uet`, `ussh`, `utc`, `seibconnect` = FTU); 3 trường còn lại (`eaut`, `neu`, `hust`) đã có adapter từ trước. Bằng chứng dưới đây thu ngày 2026-12-30 trên đúng URL tin thật (lấy từ bảng `listings` của DB dev website) bằng fetch HTTP đọc và Chromium headless; không đăng nhập, không nhập liệu, không gửi đơn. Cột "Mức" dùng đúng thang A–E ở trên; các adapter JobOKO dùng chung factory `src/adapters/platforms/joboko.ts`.

| Nguồn (`source id`) | Host | Bằng chứng apply (2026-12-30) | Mức / hành vi tool |
|---|---|---|---|
| `tuyencongnhan` | tuyencongnhan.vn | CTA chính "Đăng nhập để nộp hồ sơ ứng tuyển" mở `#loginModal` (email/SĐT + mật khẩu, POST `/auth/api/login`; `/auth/login` 200). HTML có sẵn `#applyJobModal` với form guest `/api/guest/apply` (full_name, email, phone, file, terms) nhưng không thấy nút mở trên tin mẫu. | **B** — gặp mật khẩu/OTP là dừng `login`; nếu form guest "Nộp CV nhanh" lộ ra thì engine điền. |
| `vieclam-gov` | vieclam.gov.vn | SPA: bấm "Ứng tuyển" chuyển sang `/personal-login?returnUrl=...` với ô **Số CCCD** + Mật khẩu. | **B** — không nhập CCCD/mật khẩu; dừng `login`. |
| `glints` | glints.com | Chromium thật vào được trang; APPLY → `/vn/en/signup?jobTitle=...` (Google/email); Login → `/vn/en/login`. Fetch HTTP thường có thể nhận Glints Firewall/Cloudflare 403. | **B/C** — đăng nhập thủ công; gặp challenge là dừng `captcha`. |
| `muaban` | muaban.net | "Ứng tuyển ngay" mở modal "Đăng nhập / Đăng ký" nhập **số điện thoại** để nhận OTP; không có trang `/login` riêng (GET 404); SSO có thể qua `id.chotot.com`. | **B** — OTP/SĐT → dừng `login`. |
| `chotca` | chotca.com | "Ứng tuyển" mở modal "Đăng nhập để ứng tuyển" (ô `worker-email`, bước "Tiếp theo"); link `/dang-nhap?next=...`. | **B** — email/OTP → dừng `login`. |
| `viecoday` | www.viecoday.com | "Ứng tuyển ngay" điều hướng tới `/job/<slug>/apply?apply_flow_id=<uuid>`: form **công khai 2 bước** "Tạo hồ sơ ứng tuyển" (Họ tên, Zalo, Giới tính, Ngày sinh, radio kinh nghiệm, email, textarea); tin mẫu không đòi CV. | **A** — form công khai; được bấm "Tiếp tục" giữa các bước, không bấm gửi cuối. |
| `tuoitre` | vieclam.tuoitre.vn | White-label **CareerViet**: `/vi/jobseekers/jobs/apply?job_id=<id>` trả 200 với `attach_file`, firstname/lastname/email, `chkAgree`, ô captcha text. | **A/C** — cùng guidance với CareerViet; captcha → dừng. |
| `chefjob` | chefjob.vn | "Ứng Tuyển Ngay" trỏ `/dang-nhap?return=<base64>&msg=require_login`. Nút "Đăng Ký Hỗ Trợ/Tư Vấn" là form tư vấn, **không phải** ứng tuyển. | **B** — login. |
| `hotelcareer` | hotelcareer.vn | Khu `#apply-job` có form multipart công khai: `job_id` ẩn, name/email/phone, file `attachment` (`#upload`, nhận pdf/ảnh), message. | **A** — điền + upload CV; chưa gửi thử. |
| `sanketoan` | sanketoan.vn | "ỨNG TUYỂN NHANH" → `/ung-tuyen-ngay/<slug>-<id>` với `#form_register` POST `/ung-tuyen-ngay/job_now` (name, email, phone, file, `information_verifier`), không có mật khẩu trong form. | **A** — adapter tự đổi `/cong-viec/` → `/ung-tuyen-ngay/`. |
| `seibconnect` (**FTU**) | seibconnect.com | **Cổng việc làm sinh viên ĐH Ngoại thương (FTU)** — website giữ source id/nhãn `seibconnect`/"SEIB Connect"; nền **JobOKO**: "Ứng tuyển" → `/ung-tuyen-j<id>`; trang là wizard "Bước 1" tạo tài khoản joboko.com (Email + Mật khẩu + họ tên/SĐT/...). | **B** — không tạo tài khoản; login thủ công rồi apply. |
| `tmu` | vieclam.tmu.edu.vn | Cùng nền JobOKO (link `/ung-tuyen-j<id>`, `/dang-nhap?rurl=...apply=true`). | **B** |
| `hus` | vieclam.hus.vnu.edu.vn | Cùng JobOKO; endpoint `/ung-tuyen-j6904550` đã fetch trực tiếp, chứa form đăng ký + mật khẩu. | **B** |
| `uet` | vieclam.uet.vnu.edu.vn | Cùng JobOKO. | **B** |
| `ussh` | vieclam.ussh.vnu.edu.vn | Cùng JobOKO. | **B** |
| `utc` | vieclam.fit.utc.edu.vn | Cùng JobOKO; thời điểm khảo sát chỉ có 2 tin và đều "Hết hạn". | **B**; tin đóng → `closed`. |
| `hanu` | hanu.vn (+ `fmt.hanu.edu.vn`) | Bài đăng `/a/<id>/...?c=7002` là thông báo, không form/nút ứng tuyển; lối vào tài khoản duy nhất là `connections.hanu.vn`. | **E** — `manualOnly`, chỉ mở trang. |
| `vieclambinhduong` | vieclambinhduong.com.vn | Handler `.callNopHoSo`: chưa login → modal login ứng viên; hồ sơ chưa đủ → `/ung-vien/cap-nhat-ho-so`; `hinhthuc=2` (tin mẫu 18269) → thông báo **nộp trực tiếp tại địa chỉ**, không nhận email; `hinhthuc=1/3` → form `#frmNopHS` trong `#modalPublic` kèm reCAPTCHA. Trang login `/dang-nhap/ung-vien`. | **B/E** — login trước; tin offline thì dừng `other` kèm địa chỉ/SĐT; form online có captcha thì dừng. |
| `vieclamdongnai` | vieclamdongnai.com.vn | Bài viết WordPress chỉ chứa SĐT/Zalo/email liên hệ (tin Pepsi: SĐT/Zalo trong bài), không form, không login. | **E** — `manualOnly`, liên hệ thủ công. |

Các host bị website từ chối/bật không thành công trong đợt CSV (`topcv.vn`, `vn.indeed.com`, `jobstreet.vn`, `careerbuilder.vn`, `timviecnhanh.com`, `timviec365.vn`, `vn.linkedin.com`, `vlance.vn`, ...) **không có adapter riêng** vì chính website cũng không bật provider; các tin lọt vào tool từ nguồn khác vẫn được `generic` adapter xử lý.

## Đối chiếu 26 nền tảng + 10 cổng trường (xác nhận lại 2026-12-30)

Website đăng ký đúng **36 provider** trong `registerAllSources()` (`src/server/sources/providers/index.ts`), khớp với cách chủ dự án phân loại: **26 nền tảng tuyển dụng + 10 cổng việc làm của trường**. Tool có đúng 36 adapter nguồn; bảng dưới là ánh xạ 10 cổng trường (mã trường → source id → adapter).

| Trường | Source id website | Host việc làm công khai | Adapter tool | Ghi chú |
|---|---|---|---|---|
| EAUT | `eaut` | `career.eaut.edu.vn` | `eaut` — EAUT Career Portal | Đã gửi thử thành công 2026-12-18. |
| NEU | `neu` | `jobs.neu.edu.vn` | `neu` — NEU Job Portal | Đã gửi thử thành công 2026-12-18. |
| HUST | `hust` | `work.hust.edu.vn` | `hust` — HUST Work Portal | Host API `ctsv.hust.edu.vn` chỉ dùng lấy JSON, URL tin công khai ở `work.hust.edu.vn/chi-tiet/<id>/tuyen-dung`. |
| TMU | `tmu` | `vieclam.tmu.edu.vn` | `tmu` — TMU Careers | JobOKO. |
| HANU | `hanu` | `hanu.vn`, `fmt.hanu.edu.vn` | `hanu` — HANU Careers | Chỉ là bảng thông báo + HANU Connections; adapter `manualOnly`. |
| HUS | `hus` | `vieclam.hus.vnu.edu.vn` | `hus` — HUS Career Portal | JobOKO (core dùng chung `vnu-joboko.ts` của website). |
| UET | `uet` | `vieclam.uet.vnu.edu.vn` | `uet` — UET Career Portal | JobOKO. |
| USSH | `ussh` | `vieclam.ussh.vnu.edu.vn` | `ussh` — USSH Career Portal | JobOKO. |
| UTC | `utc` | `vieclam.fit.utc.edu.vn` | `utc` — UTC FIT Career Portal | JobOKO; thời điểm khảo sát tin đều hết hạn. |
| FTU | `seibconnect` | `seibconnect.com` | `seibconnect` — SEIB Connect (FTU) | **SEIB Connect chính là cổng việc làm FTU** (xác nhận trong chú thích đầu `providers/seibconnect.ts`); cùng nền JobOKO. |

26 nền tảng còn lại: `123job`, `careerlink`, `careerviet`, `chefjob`, `chotca`, `freehire`, `glints`, `hotelcareer`, `hoteljob`, `hrchannels`, `itviec`, `jobsgo`, `muaban`, `sanketoan`, `topdev`, `tuoitre`, `tuyencongnhan`, `vieclam-gov`, `vieclam24h`, `vieclambinhduong`, `vieclamdongnai`, `vieclamnhamay`, `vieclamtot`, `viecoday`, `vietnamworks`, `ybox`.

Ghi chú đối soát host: adapter khớp theo host chính và mọi subdomain (`host === wanted || host.endsWith("." + wanted)`), nên các host API/`www`/`ms.` như `api.vieclam.gov.vn`, `www.vieclamtot.com`, `ms.vietnamworks.com`, `www.careerlink.vn` đều thuộc adapter tương ứng; `vnu-joboko.ts` của website là core parse dùng chung cho HUS/UET/USSH, không phải nguồn đăng ký riêng. Trong DB dev ngày kiểm tra có 33/36 nguồn đã có tin (`topdev`, `vieclam24h`, `hotelcareer` chưa có row) nhưng cả 3 vẫn là provider/adapter hợp lệ. Test `tests/adapters.test.ts` khóa ánh xạ 10 trường và tỷ lệ 26/10 này.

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

Thêm 1 file trong `src/adapters/platforms/<id>.ts` khai báo `id`, `label`, `sources`, `hosts`, `loginUrl`, `guidance`, `verification`, rồi export trong `platforms/index.ts` và thêm vào `PLATFORM_ADAPTERS` trong `adapters/registry.ts`; cập nhật `EXPECTED_SOURCES`/số lượng trong `tests/adapters.test.ts` và số adapter trong `tests/cli-commands.test.ts`. Không cần sửa engine/browser layer. Các portal dùng chung một nền tảng (như JobOKO) nên dùng factory dùng chung thay vì copy guidance.
