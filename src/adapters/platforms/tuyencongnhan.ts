import type { PlatformAdapter } from "../types";

export const adapterTuyencongnhan: PlatformAdapter = {
  id: "tuyencongnhan",
  label: "Tuyển Công Nhân",
  sources: ["tuyencongnhan"],
  hosts: ["tuyencongnhan.vn"],
  loginUrl: "https://tuyencongnhan.vn/auth/login",
  loginUrlPatterns: [/\/auth\/login(?:[?#/]|$)/i, /\/auth\/api\/login/i],
  supportLevel: "B",
  requiresLogin: "unknown",
  verification: "login-required-checked",
  notes: "Checked 2026-12-30 (HTTP + headless Chromium on job 12244): the primary CTA 'Đăng nhập để nộp hồ sơ ứng tuyển' opens #loginModal (email/phone + password; login POST /auth/api/login; standalone /auth/login returns 200). The page HTML also contains #applyJobModal with a 'Nộp CV nhanh' tab and a guest form POST /api/guest/apply (job_id, full_name, info_contact[email], info_contact[phone], file, terms), but no visible control on the sampled job opens that modal, so the guest path is unverified.",
  guidance: `The main apply control is "Đăng nhập để nộp hồ sơ ứng tuyển"; clicking it opens #loginModal or navigates to /auth/login with email/phone plus password. If a password field, OTP step, or /auth/login appears, call finish_form with status blocked and blocked_by login; never sign in, register, or request an OTP.
The page may instead open the "Nộp hồ sơ ứng tuyển" modal with a "Nộp CV nhanh" tab containing the guest form that POSTs to /api/guest/apply (fields full_name, info_contact[email], info_contact[phone], address, the CV file input and the terms checkbox). If that guest form is visible, fill the candidate's full name, email and phone, upload the prepared CV PDF to the file input, and tick the terms/consent checkbox.
Report the final send control in finish_form; never click it. If a captcha or verification challenge appears, stop with blocked_by captcha. Do not use the site's "Tạo hồ sơ"/CV-builder or the comment form.`,
};
