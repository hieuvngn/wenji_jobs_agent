import type { PlatformAdapter } from "../types";

export const adapterEaut: PlatformAdapter = {
  id: "eaut",
  label: "EAUT Career Portal",
  sources: ["eaut"],
  hosts: ["career.eaut.edu.vn"],
  loginUrl: "https://career.eaut.edu.vn/web/login",
  supportLevel: "A",
  requiresLogin: "unknown",
  verification: "submit-verified",
  notes: "Checked 2026-12-18: 'Ứng tuyển ngay' opens /jobs/apply/<slug>-<id> with a public Odoo form (partner_name, student_code_application, email_from, partner_phone, required select, File CV, applicant_notes, consent checkbox). Pilot submit with test data succeeded and redirected to /job-thank-you ('Chúc mừng! Đơn ứng tuyển của bạn đã được gửi thành công').",
  guidance: `The job page has "Ứng tuyển ngay" / "Nộp hồ sơ" linking to /jobs/apply/<slug>-<id>. If the application form is not visible, click that link and wait for the page to finish loading before acting.
The form "#hr_recruitment_form" fields are partner_name (full name), student_code_application (student code), email_from, partner_phone, a required select labelled "Em đã nhận thông tin về vị trí này qua đâu?" (choose one option; the select has no name attribute, which is normal for this site), a file input for "File CV" (upload the prepared CV PDF) and applicant_notes (a short note only if useful), plus the required consent checkbox "Đồng ý cho TT sử dụng thông tin cho việc tuyển dụng". Tick the consent checkbox.
The send control is the link/button "Ứng tuyển" (#apply-btn, class s_website_form_send). Report it in finish_form; never click it. A successful submission redirects to /job-thank-you with a thank-you message; the error "Vui lòng điền biểu mẫu chính xác." means a required field was not accepted, so re-check required fields and allow one retry.
If a login page or password field is required instead of the form, call finish_form blocked, blocked_by login. If any captcha or verification challenge appears, call finish_form blocked, blocked_by captcha; never solve it.`,
};
