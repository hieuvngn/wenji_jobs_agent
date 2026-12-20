import type { PlatformAdapter } from "../types";

export const adapterHust: PlatformAdapter = {
  id: "hust",
  label: "HUST Work Portal",
  sources: ["hust"],
  hosts: ["work.hust.edu.vn"],
  loginUrl: "https://work.hust.edu.vn/login",
  supportLevel: "A",
  requiresLogin: "unknown",
  verification: "form-public-checked",
  notes: "Checked 2026-12-18: clicking 'Ứng tuyển ngay' reveals a 'Nộp hồ sơ ứng tuyển' form asking for phone, a CV URL ('Link CV của bạn'), a textarea and 'Gửi hồ sơ'. The form accepts a CV link, not a file upload; submit not verified end-to-end.",
  guidance: `Click "Ứng tuyển ngay" if the application form is not visible. The form "Nộp hồ sơ ứng tuyển" asks for: phone number, "Link CV của bạn" (a URL to the candidate's CV), optional textarea/message, and the "Gửi hồ sơ" send control.
This site does not accept a CV file upload. For "Link CV của bạn", use the answer key cv_public_url only. If cv_public_url is missing from the answers, do not invent or upload a URL via another service: call finish_form with status blocked, blocked_by missing_info, missing other, and explain that a public CV link is required. Do not use the navigation search form or the representative's mailto link.
Report "Gửi hồ sơ" as the submit control; never click it. If a login page/password field is required, call finish_form blocked, blocked_by login.`,
};
