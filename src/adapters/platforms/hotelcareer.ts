import type { PlatformAdapter } from "../types";

export const adapterHotelcareer: PlatformAdapter = {
  id: "hotelcareer",
  label: "HotelCareer",
  sources: ["hotelcareer"],
  hosts: ["hotelcareer.vn"],
  loginUrl: "https://hotelcareer.vn/login",
  supportLevel: "A",
  requiresLogin: "unknown",
  verification: "form-public-checked",
  notes: "Checked 2026-12-30 (HTTP + headless Chromium on job 2222): the detail page has a public 'Nộp CV' section #apply-job with a multipart form (hidden job_id; name, email, phone; file input name=attachment id=upload accepting images/pdf; message). The header 'Nộp CV' anchor only scrolls to #apply-job. The #openResumeModal 'Mở CV' costs account points and /candidate plus /employee are account areas; submit not verified.",
  guidance: `The application form is the "Nộp CV" section with id apply-job (the header "Nộp CV" link only scrolls to it). Fill name (Họ tên), email, phone and optionally the message, then upload the prepared CV PDF to the file input (name "attachment", id "upload"; the input also accepts images but use the PDF). The submit control is the submit button inside #apply-job; report it in finish_form, never click it.
Ignore the "Mở CV"/openResumeModal points dialog and the /candidate and /employee account links. If submission asks for login, finish blocked_by login; if a captcha appears, blocked_by captcha.`,
};
