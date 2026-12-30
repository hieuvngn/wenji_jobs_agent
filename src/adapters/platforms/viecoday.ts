import type { PlatformAdapter } from "../types";

export const adapterViecoday: PlatformAdapter = {
  id: "viecoday",
  label: "Viecoday",
  sources: ["viecoday"],
  hosts: ["viecoday.com"],
  supportLevel: "A",
  requiresLogin: false,
  verification: "form-public-checked",
  notes: "Checked 2026-12-30 (headless Chromium on job 730e6ecdf9dc): 'Ứng tuyển ngay' navigates to /job/<slug>/apply?apply_flow_id=<uuid> showing the public two-step 'Tạo hồ sơ ứng tuyển' form; the sampled posting explicitly does not require a CV and asks Họ tên, Zalo, Giới tính, Ngày sinh, experience radios, email and a textarea. No login wall observed; other postings may add a CV step.",
  guidance: `Click "Ứng tuyển ngay" once; the site navigates to /job/<slug>/apply?apply_flow_id=... with a public multi-step "Tạo hồ sơ ứng tuyển" form (Bước 1/2). Fill Họ tên (full name), Zalo (use the candidate phone number), email, and gender/date-of-birth only when the candidate profile supplies them; answer the experience radios truthfully from the profile and write the intro textarea from the candidate summary. You may click the step-continue button ("Tiếp tục"/"Bước tiếp theo") to reveal later steps, but never click the final submit ("Ứng tuyển"/"Hoàn tất"/"Gửi"); report that control in finish_form.
If a CV/upload step appears, upload the prepared CV PDF. If the form instead demands login or an OTP, finish blocked_by login; if a captcha appears, blocked_by captcha; if the posting is closed, blocked_by closed.`,
};
